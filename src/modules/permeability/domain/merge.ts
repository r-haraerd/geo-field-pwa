import type { Project, ProjectSnapshot, Reading, Test } from './types';

/**
 * 複数の端末で分担して記録した同じ案件を、1 台に結合するための判定（画面・DB に依存しない純粋な処理）。
 *
 * 照合方法
 * - 'id'            : 案件 ID が同じ（代表者が作った案件をバックアップで配った場合）。試験も ID で照合し、
 *                     ID で見つからない試験は試験番号で照合する。
 * - 'projectNumber' : 業務番号が同じ別の案件（それぞれが案件を作った場合）。試験は試験番号で照合する。
 *
 * 試験ごとの判定
 * - 片方が空の枠（条件も記録もない）         → 入力がある方
 * - 条件と記録が同じ                         → 変更なし（計算に使う点の選択・終了状態だけ違えば、新しい方）
 * - 条件が同じで、片方が記録を書き足しただけ → 多い方
 * - 条件だけ違い記録は同じ                   → 新しく更新された方
 * - それ以外（両方が別々に記録・修正）       → 競合（利用者がどちらを残すか選ぶ）
 * 試験番号と調査件名は、結合する側（この端末）のものを使う。
 */

export type MatchBy = 'id' | 'projectNumber';
export type Side = 'local' | 'incoming';

export interface TestData {
  test: Test;
  readings: Reading[];
}

export type TestMergeItem =
  | { kind: 'add'; testNumber: number; incoming: TestData }
  | { kind: 'take'; testNumber: number; local: TestData; incoming: TestData; reason: 'localEmpty' | 'incomingExtends' | 'incomingNewer' }
  | { kind: 'keep'; testNumber: number; local: TestData; incoming: TestData | null; reason: 'same' | 'incomingEmpty' | 'localExtends' | 'localNewer' | 'notInFile' }
  | { kind: 'conflict'; testNumber: number; local: TestData; incoming: TestData };

export interface MergePlan {
  project: Project;
  matchBy: MatchBy;
  items: TestMergeItem[];
  /** 照合先がなく、番号も端末で使われているため取り込めない試験（ファイル側の番号）。入力がある場合だけ */
  skipped: number[];
}

const isEmptySlot = (t: TestData) => !t.test.conditions && t.readings.length === 0;

export function planMerge(local: ProjectSnapshot, incoming: ProjectSnapshot, matchBy: MatchBy): MergePlan {
  const unmatched = new Map(incoming.tests.map((t) => [t.test.id, t]));
  const pairs: Array<[TestData, TestData | null]> = [];
  const matchedLocal = new Set<string>();
  if (matchBy === 'id') {
    for (const lt of local.tests) {
      const it = unmatched.get(lt.test.id);
      if (it) { pairs.push([lt, it]); matchedLocal.add(lt.test.id); unmatched.delete(it.test.id); }
    }
  }
  const localByNumber = new Map(local.tests.map((t) => [t.test.testNumber, t]));
  for (const it of [...unmatched.values()]) {
    const lt = localByNumber.get(it.test.testNumber);
    if (lt && !matchedLocal.has(lt.test.id)) { pairs.push([lt, it]); matchedLocal.add(lt.test.id); unmatched.delete(it.test.id); }
  }
  for (const lt of local.tests) if (!matchedLocal.has(lt.test.id)) pairs.push([lt, null]);

  const items: TestMergeItem[] = pairs.map(([lt, it]) => judge(lt, it));
  const used = new Set(local.tests.map((t) => t.test.testNumber));
  const skipped: number[] = [];
  for (const it of unmatched.values()) {
    const n = it.test.testNumber;
    if (!used.has(n)) { used.add(n); items.push({ kind: 'add', testNumber: n, incoming: it }); }
    else if (!isEmptySlot(it)) skipped.push(n);
  }
  items.sort((a, b) => a.testNumber - b.testNumber);
  return { project: local.project, matchBy, items, skipped: skipped.sort((a, b) => a - b) };
}

function judge(lt: TestData, it: TestData | null): TestMergeItem {
  const testNumber = lt.test.testNumber;
  if (!it) return { kind: 'keep', testNumber, local: lt, incoming: null, reason: 'notInFile' };
  if (isEmptySlot(it)) return { kind: 'keep', testNumber, local: lt, incoming: it, reason: isEmptySlot(lt) ? 'same' : 'incomingEmpty' };
  if (isEmptySlot(lt)) return { kind: 'take', testNumber, local: lt, incoming: it, reason: 'localEmpty' };
  const newer = (): TestMergeItem => it.test.updatedAt > lt.test.updatedAt
    ? { kind: 'take', testNumber, local: lt, incoming: it, reason: 'incomingNewer' }
    : { kind: 'keep', testNumber, local: lt, incoming: it, reason: 'localNewer' };
  const sameConditions = lt.test.method === it.test.method && JSON.stringify(lt.test.conditions) === JSON.stringify(it.test.conditions);
  const L = lt.readings, I = it.readings;
  const sameReadings = L.length === I.length && isPrefix(L, I);
  if (!sameConditions) return sameReadings ? newer() : { kind: 'conflict', testNumber, local: lt, incoming: it };
  if (sameReadings) {
    const sameExtras = lt.test.status === it.test.status &&
      JSON.stringify(lt.test.slopePointIds) === JSON.stringify(it.test.slopePointIds) && lt.test.steadyReadingId === it.test.steadyReadingId;
    return sameExtras ? { kind: 'keep', testNumber, local: lt, incoming: it, reason: 'same' } : newer();
  }
  if (isPrefix(L, I)) return { kind: 'take', testNumber, local: lt, incoming: it, reason: 'incomingExtends' };
  if (isPrefix(I, L)) return { kind: 'keep', testNumber, local: lt, incoming: it, reason: 'localExtends' };
  return { kind: 'conflict', testNumber, local: lt, incoming: it };
}

/** a の記録が、b の先頭から同じ ID・同じ値で並んでいるか */
function isPrefix(a: Reading[], b: Reading[]): boolean {
  if (a.length > b.length) return false;
  return a.every((r, i) => sameReading(r, b[i]));
}

function sameReading(a: Reading, b: Reading): boolean {
  const strip = (r: Reading) => {
    const { projectId: _p, testId: _t, updatedAt: _u, sequence: _s, ...rest } = r;
    void _p; void _t; void _u; void _s;
    return JSON.stringify(rest);
  };
  return strip(a) === strip(b);
}

export function conflictsOf(plan: MergePlan): Array<Extract<TestMergeItem, { kind: 'conflict' }>> {
  return plan.items.filter((i): i is Extract<TestMergeItem, { kind: 'conflict' }> => i.kind === 'conflict');
}

export interface MergeResult {
  /** 書き込む試験（端末の案件 ID・試験 ID・試験番号に付け替え済み） */
  tests: TestData[];
  summary: { added: number[]; taken: number[]; kept: number[]; unchanged: number[] };
}

/** 判定と競合の選択結果から、書き込む内容を作る。取り込む記録は端末の試験 ID に付け替え、記録順を振り直す */
export function resolveMerge(plan: MergePlan, choices: Record<number, Side>, now: string): MergeResult {
  const projectId = plan.project.id;
  const summary: MergeResult['summary'] = { added: [], taken: [], kept: [], unchanged: [] };
  const tests: TestData[] = [];
  const adopt = (target: Test, source: TestData): TestData => ({
    test: {
      ...source.test, id: target.id, projectId, testNumber: target.testNumber, createdAt: target.createdAt, updatedAt: now,
    },
    readings: source.readings.map((r, i) => ({ ...r, projectId, testId: target.id, sequence: i + 1 })),
  });

  for (const item of plan.items) {
    switch (item.kind) {
      case 'add':
        tests.push(adopt({ ...item.incoming.test, projectId, testNumber: item.testNumber }, item.incoming));
        summary.added.push(item.testNumber);
        break;
      case 'take':
        tests.push(adopt(item.local.test, item.incoming));
        summary.taken.push(item.testNumber);
        break;
      case 'keep':
        (item.reason === 'localExtends' || item.reason === 'localNewer' ? summary.kept : summary.unchanged).push(item.testNumber);
        break;
      case 'conflict': {
        const side = choices[item.testNumber];
        if (side !== 'local' && side !== 'incoming') throw new Error(`試験 ${item.testNumber} の結合方法が選ばれていません`);
        if (side === 'incoming') { tests.push(adopt(item.local.test, item.incoming)); summary.taken.push(item.testNumber); }
        else summary.kept.push(item.testNumber);
        break;
      }
    }
  }
  return { tests, summary };
}

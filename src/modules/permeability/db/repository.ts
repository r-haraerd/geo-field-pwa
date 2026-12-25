import { conditionProblems } from '../domain/conditions';
import type { MergeResult } from '../domain/merge';
import { newId, nowIso } from '../../../domain/ids';
import {
  MAX_READINGS_PER_TEST,
  MAX_TESTS,
  testLabel,
  type Project,
  type ProjectSnapshot,
  type Reading,
  type SlopeReading,
  type SteadyReading,
  type Test,
  type TestConditions,
  type TestMethod,
} from '../domain/types';
import { isNonNegativeInt, isPositiveInt } from '../domain/validation';
import { db as defaultDb, type FieldDatabase } from './database';

/** 業務ルール違反。message はそのまま画面に表示できる日本語 */
export class DomainError extends Error {}

export interface ProjectSummary extends Project {
  /** 試験数量 */
  testCount: number;
  /** 記録が 1 件以上ある試験の数 */
  measuredTestCount: number;
}

export interface TestSummary extends Test {
  readingCount: number;
}

export interface TestView {
  project: Project;
  test: Test;
  /** 記録順 */
  readings: Reading[];
}

/**
 * データ操作の唯一の窓口。画面から IndexedDB を直接触らない。
 * 書き込みはすべてトランザクション内で行い、途中で失敗しても半端な状態を残さない。
 */
export class Repository {
  constructor(private readonly db: FieldDatabase = defaultDb) {}

  // ---------- 案件 ----------

  async listProjectSummaries(): Promise<ProjectSummary[]> {
    return this.db.transaction('r', this.db.projects, this.db.tests, this.db.readings, async () => {
      const projects = await this.db.projects.orderBy('updatedAt').reverse().toArray();
      return Promise.all(projects.map(async (p) => {
        const tests = await this.db.tests.where('projectId').equals(p.id).toArray();
        const measured = new Set((await this.db.readings.where('projectId').equals(p.id).toArray()).map((r) => r.testId));
        return { ...p, testCount: tests.length, measuredTestCount: tests.filter((t) => measured.has(t.id)).length };
      }));
    });
  }

  /** 案件を作成し、試験数量ぶんの試験枠（試験 1〜n）を用意する。どの試験からでも記録できる */
  async createProject(projectNumber: string, projectName: string, testCount: number): Promise<Project> {
    const number = projectNumber.trim();
    const name = projectName.trim();
    if (!number) throw new DomainError('業務番号を入力してください');
    if (!name) throw new DomainError('調査件名を入力してください');
    assertTestCount(testCount);
    const now = nowIso();
    const project: Project = { id: newId(), projectNumber: number, projectName: name, createdAt: now, updatedAt: now };
    await this.db.transaction('rw', this.db.projects, this.db.tests, async () => {
      await this.db.projects.add(project);
      await this.db.tests.bulkAdd(Array.from({ length: testCount }, (_, i) => newTest(project.id, i + 1, now)));
    });
    return project;
  }

  /**
   * 試験数量を変更する。増やすと末尾に枠を追加し、減らすと末尾の枠を削除する。
   * 削除される枠に条件や記録があれば減らせない（データを失わないため）。
   */
  async setTestCount(projectId: string, testCount: number): Promise<void> {
    assertTestCount(testCount);
    await this.db.transaction('rw', this.db.projects, this.db.tests, this.db.readings, async () => {
      await this.getProject(projectId);
      const tests = await this.db.tests.where('projectId').equals(projectId).sortBy('testNumber');
      const now = nowIso();
      if (testCount > tests.length) {
        const used = new Set(tests.map((t) => t.testNumber));
        const added: Test[] = [];
        for (let n = 1; added.length < testCount - tests.length; n++) if (!used.has(n)) added.push(newTest(projectId, n, now));
        await this.db.tests.bulkAdd(added);
      } else if (testCount < tests.length) {
        const removing = tests.slice(testCount);
        for (const t of removing) {
          const count = await this.db.readings.where('testId').equals(t.id).count();
          if (count > 0 || t.conditions) {
            throw new DomainError(`${testLabel(t)} に入力があるため、試験数量を ${testCount} に減らせません`);
          }
        }
        await this.db.tests.bulkDelete(removing.map((t) => t.id));
      } else {
        return;
      }
      await this.touchProject(projectId, now);
    });
  }

  async getProject(projectId: string): Promise<Project> {
    const project = await this.db.projects.get(projectId);
    if (!project) throw new DomainError('案件が見つかりません');
    return project;
  }

  /** 電子納品情報（調査件名・発注機関・調査業者・試験者）を保存する */
  async updateDeliveryInfo(projectId: string, info: NonNullable<Project['delivery']>): Promise<void> {
    const trimmed = {
      surveyTitle: info.surveyTitle.trim(), clientName: info.clientName.trim(),
      contractorName: info.contractorName.trim(), testerName: info.testerName.trim(),
    };
    await this.db.transaction('rw', this.db.projects, async () => {
      await this.getProject(projectId);
      await this.db.projects.update(projectId, { delivery: trimmed, updatedAt: nowIso() });
    });
  }

  async deleteProject(projectId: string): Promise<void> {
    await this.db.transaction('rw', this.db.projects, this.db.tests, this.db.readings, async () => {
      await this.db.readings.where('projectId').equals(projectId).delete();
      await this.db.tests.where('projectId').equals(projectId).delete();
      await this.db.projects.delete(projectId);
    });
  }

  async getProjectSnapshot(projectId: string): Promise<ProjectSnapshot> {
    return this.db.transaction('r', this.db.projects, this.db.tests, this.db.readings, async () => {
      const project = await this.getProject(projectId);
      const tests = await this.db.tests.where('projectId').equals(projectId).sortBy('testNumber');
      return { project, tests: await Promise.all(tests.map(async (test) => ({ test, readings: await this.readingsOf(test.id) }))) };
    });
  }

  async projectExists(projectId: string): Promise<boolean> {
    return (await this.db.projects.get(projectId)) !== undefined;
  }

  /** JSON バックアップを保存した日時を記録する（更新日時は変えない） */
  async markBackedUp(projectId: string, at: string = nowIso()): Promise<void> {
    await this.db.projects.update(projectId, { lastBackupAt: at });
  }

  /**
   * 検証済みのスナップショットを 1 トランザクションで書き込む。
   * replace=true なら同じ ID の案件を丸ごと置き換える。途中で失敗したら何も変わらない。
   */
  async importSnapshot(snapshot: ProjectSnapshot, replace: boolean): Promise<void> {
    await this.db.transaction('rw', this.db.projects, this.db.tests, this.db.readings, async () => {
      const projectId = snapshot.project.id;
      const exists = await this.db.projects.get(projectId);
      if (exists && !replace) throw new DomainError('同じ案件が既にこの端末にあります');
      const testIds = snapshot.tests.map((t) => t.test.id);
      const readingIds = snapshot.tests.flatMap((t) => t.readings.map((r) => r.id));
      const clashTest = (await this.db.tests.bulkGet(testIds)).find((t) => t && t.projectId !== projectId);
      const clashReading = (await this.db.readings.bulkGet(readingIds)).find((r) => r && r.projectId !== projectId);
      if (clashTest || clashReading) throw new DomainError('別の案件と ID が重複しているため復元できません');
      if (exists) {
        await this.db.readings.where('projectId').equals(projectId).delete();
        await this.db.tests.where('projectId').equals(projectId).delete();
      }
      await this.db.projects.put(snapshot.project);
      await this.db.tests.bulkPut(snapshot.tests.map((t) => t.test));
      await this.db.readings.bulkPut(snapshot.tests.flatMap((t) => t.readings));
    });
  }

  /** 業務番号が同じ（別 ID の）案件。結合の候補を探すために使う */
  async findProjectsByNumber(projectNumber: string, excludeId: string): Promise<Project[]> {
    const key = projectNumber.trim().toLowerCase();
    return (await this.db.projects.toArray()).filter((p) => p.id !== excludeId && p.projectNumber.trim().toLowerCase() === key);
  }

  /** 結合結果を 1 トランザクションで書き込む。対象の試験は端末の記録をいったん消してから書き込む */
  async applyMerge(result: MergeResult): Promise<void> {
    await this.db.transaction('rw', this.db.projects, this.db.tests, this.db.readings, async () => {
      const projectIds = new Set(result.tests.map((t) => t.test.projectId));
      if (projectIds.size > 1) throw new DomainError('結合データが不正です');
      const [projectId] = [...projectIds];
      if (!projectId) return;
      await this.getProject(projectId);
      for (const { test, readings } of result.tests) {
        const existing = await this.db.tests.get(test.id);
        if (existing && existing.projectId !== projectId) throw new DomainError('別の案件と試験 ID が重複しているため結合できません');
        const clash = await this.db.tests.where('[projectId+testNumber]').equals([projectId, test.testNumber]).first();
        if (clash && clash.id !== test.id) throw new DomainError(`試験 ${test.testNumber} が重複するため結合できません`);
        const readingClash = (await this.db.readings.bulkGet(readings.map((r) => r.id))).find((r) => r && r.testId !== test.id && r.projectId !== projectId);
        if (readingClash) throw new DomainError('別の案件と記録 ID が重複しているため結合できません');
        await this.db.readings.where('testId').equals(test.id).delete();
        await this.db.tests.put(test);
        await this.db.readings.bulkPut(readings);
      }
      await this.touchProject(projectId, nowIso());
    });
  }

  // ---------- 試験 ----------

  async listTestSummaries(projectId: string): Promise<TestSummary[]> {
    return this.db.transaction('r', this.db.tests, this.db.readings, async () => {
      const tests = await this.db.tests.where('projectId').equals(projectId).sortBy('testNumber');
      return Promise.all(tests.map(async (t) => ({ ...t, readingCount: await this.db.readings.where('testId').equals(t.id).count() })));
    });
  }

  async getTestView(testId: string): Promise<TestView> {
    return this.db.transaction('r', this.db.projects, this.db.tests, this.db.readings, async () => {
      const test = await this.getTest(testId);
      const project = await this.getProject(test.projectId);
      return { project, test, readings: await this.readingsOf(testId) };
    });
  }

  /**
   * 試験方法と試験条件を保存する。記録がある試験の方法は変えられない（記録の形が違うため）。
   * 終了済みの試験でも条件は直せる（平衡水位を試験後に測る場合など）。
   */
  async saveConditions(testId: string, method: TestMethod, conditions: TestConditions): Promise<Test> {
    const problems = conditionProblems(method, conditions);
    if (problems.length > 0) throw new DomainError(problems.join('\n'));
    const clean: TestConditions = {
      ...conditions,
      holeName: conditions.holeName.trim(),
      weather: conditions.weather.trim(),
      notes: conditions.notes.trim(),
      // 定常法では d・de を使わない
      pipeInnerDiameterTenthMm: method === 'slope' ? conditions.pipeInnerDiameterTenthMm : null,
      equivalentDiameterTenthMm: method === 'slope' ? conditions.equivalentDiameterTenthMm : null,
    };
    return this.db.transaction('rw', this.db.projects, this.db.tests, this.db.readings, async () => {
      const test = await this.getTest(testId);
      if (test.method && test.method !== method && (await this.db.readings.where('testId').equals(testId).count()) > 0) {
        throw new DomainError('記録がある試験の試験方法は変更できません');
      }
      const now = nowIso();
      const updated: Test = { ...test, method, conditions: clean, updatedAt: now };
      if (test.method !== method) {
        updated.slopePointIds = null;
        updated.steadyReadingId = null;
      }
      await this.db.tests.put(updated);
      await this.touchProject(test.projectId, now);
      return updated;
    });
  }

  async finishTest(testId: string): Promise<void> {
    await this.db.transaction('rw', this.db.projects, this.db.tests, this.db.readings, async () => {
      const test = await this.getTest(testId);
      if (test.status === 'finished') return;
      if ((await this.db.readings.where('testId').equals(testId).count()) === 0) {
        throw new DomainError('記録が 1 件もない試験は終了できません');
      }
      const now = nowIso();
      await this.db.tests.update(testId, { status: 'finished', finishedAt: now, updatedAt: now });
      await this.touchProject(test.projectId, now);
    });
  }

  async reopenTest(testId: string): Promise<void> {
    await this.db.transaction('rw', this.db.projects, this.db.tests, async () => {
      const test = await this.getTest(testId);
      if (test.status === 'active') return;
      const now = nowIso();
      await this.db.tests.update(testId, { status: 'active', finishedAt: null, updatedAt: now });
      await this.touchProject(test.projectId, now);
    });
  }

  // ---------- 記録 ----------

  /** 直線勾配法の記録を末尾に追加する。経過時間は前の記録より大きくなければならない */
  async addSlopeReading(testId: string, elapsedSec: number, readingMm: number): Promise<SlopeReading> {
    if (!isNonNegativeInt(elapsedSec)) throw new DomainError('経過時間は 0 以上の整数（秒）です');
    if (!isNonNegativeInt(readingMm)) throw new DomainError('水位の読みは 0 以上（m）です');
    return this.db.transaction('rw', this.db.projects, this.db.tests, this.db.readings, async () => {
      const { test, existing } = await this.prepareAdd(testId, 'slope');
      const last = existing[existing.length - 1] as SlopeReading | undefined;
      if (last && elapsedSec <= last.elapsedSec) {
        throw new DomainError(`経過時間は前の記録（${last.elapsedSec} 秒）より大きくしてください`);
      }
      const now = nowIso();
      const reading: SlopeReading = {
        kind: 'slope', id: newId(), projectId: test.projectId, testId, sequence: existing.length + 1,
        elapsedSec, readingMm, recordedAt: now, updatedAt: now,
      };
      await this.db.readings.add(reading);
      await this.touchTestAndProject(test, now);
      return reading;
    });
  }

  /** 定常法の記録を末尾に追加する。段階は前の記録と同じか、それより後 */
  async addSteadyReading(testId: string, step: number, volumeMl: number, durationCs: number, readingMm: number): Promise<SteadyReading> {
    if (!isPositiveInt(step)) throw new DomainError('段階は 1 以上の整数です');
    if (!isPositiveInt(volumeMl)) throw new DomainError('揚水量 V は 0 より大きい値（m³）です');
    if (!isPositiveInt(durationCs)) throw new DomainError('揚水時間 t は 0 より大きい値（秒）です');
    if (!isNonNegativeInt(readingMm)) throw new DomainError('水位の読みは 0 以上（m）です');
    return this.db.transaction('rw', this.db.projects, this.db.tests, this.db.readings, async () => {
      const { test, existing } = await this.prepareAdd(testId, 'steady');
      const last = existing[existing.length - 1] as SteadyReading | undefined;
      if (last && step < last.step) throw new DomainError(`段階は前の記録（${last.step} 回目）以降にしてください`);
      const now = nowIso();
      const reading: SteadyReading = {
        kind: 'steady', id: newId(), projectId: test.projectId, testId, sequence: existing.length + 1,
        step, volumeMl, durationCs, readingMm, recordedAt: now, updatedAt: now,
      };
      await this.db.readings.add(reading);
      await this.touchTestAndProject(test, now);
      return reading;
    });
  }

  /** 直線勾配法：直線上の 2 点を選ぶ（null で解除） */
  async setSlopePoints(testId: string, ids: [string, string] | null): Promise<void> {
    await this.db.transaction('rw', this.db.projects, this.db.tests, this.db.readings, async () => {
      const test = await this.getTest(testId);
      if (test.method !== 'slope') throw new DomainError('直線勾配法の試験ではありません');
      if (ids) {
        if (ids[0] === ids[1]) throw new DomainError('異なる 2 点を選んでください');
        const found = await this.db.readings.bulkGet(ids);
        if (found.some((r) => !r || r.testId !== testId)) throw new DomainError('選んだ記録が見つかりません');
      }
      const now = nowIso();
      await this.db.tests.update(testId, { slopePointIds: ids, updatedAt: now });
      await this.touchProject(test.projectId, now);
    });
  }

  /** 定常法：定常状態の記録を選ぶ（null で解除） */
  async setSteadyReading(testId: string, readingId: string | null): Promise<void> {
    await this.db.transaction('rw', this.db.projects, this.db.tests, this.db.readings, async () => {
      const test = await this.getTest(testId);
      if (test.method !== 'steady') throw new DomainError('定常法の試験ではありません');
      if (readingId) {
        const r = await this.db.readings.get(readingId);
        if (!r || r.testId !== testId) throw new DomainError('選んだ記録が見つかりません');
      }
      const now = nowIso();
      await this.db.tests.update(testId, { steadyReadingId: readingId, updatedAt: now });
      await this.touchProject(test.projectId, now);
    });
  }

  // ---------- 記録の修正・削除（Phase 3） ----------

  async getReadingView(readingId: string): Promise<{ project: Project; test: Test; reading: Reading; previous: Reading | null; next: Reading | null }> {
    return this.db.transaction('r', this.db.projects, this.db.tests, this.db.readings, async () => {
      const reading = await this.getReading(readingId);
      const test = await this.getTest(reading.testId);
      const project = await this.getProject(test.projectId);
      const all = await this.readingsOf(test.id);
      const i = all.findIndex((r) => r.id === readingId);
      return { project, test, reading, previous: all[i - 1] ?? null, next: all[i + 1] ?? null };
    });
  }

  /** 直線勾配法の記録を修正する。経過時間は前後の記録の間でなければならない。終了済みの試験でも修正できる */
  async updateSlopeReading(readingId: string, elapsedSec: number, readingMm: number): Promise<SlopeReading> {
    if (!isNonNegativeInt(elapsedSec)) throw new DomainError('経過時間は 0 以上の整数（秒）です');
    if (!isNonNegativeInt(readingMm)) throw new DomainError('水位の読みは 0 以上（m）です');
    return this.db.transaction('rw', this.db.projects, this.db.tests, this.db.readings, async () => {
      const { target, previous, next } = await this.neighbors(readingId);
      if (target.kind !== 'slope') throw new DomainError('直線勾配法の記録ではありません');
      if (previous && elapsedSec <= (previous as SlopeReading).elapsedSec) {
        throw new DomainError(`経過時間は前の記録（${(previous as SlopeReading).elapsedSec} 秒）より大きくしてください`);
      }
      if (next && elapsedSec >= (next as SlopeReading).elapsedSec) {
        throw new DomainError(`経過時間は次の記録（${(next as SlopeReading).elapsedSec} 秒）より小さくしてください`);
      }
      const now = nowIso();
      const updated: SlopeReading = { ...target, elapsedSec, readingMm, updatedAt: now };
      await this.db.readings.put(updated);
      await this.touchTestAndProject(await this.getTest(target.testId), now);
      return updated;
    });
  }

  /** 定常法の記録を修正する。段階は前後の記録の段階の間でなければならない */
  async updateSteadyReading(readingId: string, step: number, volumeMl: number, durationCs: number, readingMm: number): Promise<SteadyReading> {
    if (!isPositiveInt(step)) throw new DomainError('段階は 1 以上の整数です');
    if (!isPositiveInt(volumeMl)) throw new DomainError('揚水量 V は 0 より大きい値（m³）です');
    if (!isPositiveInt(durationCs)) throw new DomainError('揚水時間 t は 0 より大きい値（秒）です');
    if (!isNonNegativeInt(readingMm)) throw new DomainError('水位の読みは 0 以上（m）です');
    return this.db.transaction('rw', this.db.projects, this.db.tests, this.db.readings, async () => {
      const { target, previous, next } = await this.neighbors(readingId);
      if (target.kind !== 'steady') throw new DomainError('定常法の記録ではありません');
      if (previous && step < (previous as SteadyReading).step) throw new DomainError(`段階は前の記録（${(previous as SteadyReading).step} 回目）以降にしてください`);
      if (next && step > (next as SteadyReading).step) throw new DomainError(`段階は次の記録（${(next as SteadyReading).step} 回目）以前にしてください`);
      const now = nowIso();
      const updated: SteadyReading = { ...target, step, volumeMl, durationCs, readingMm, updatedAt: now };
      await this.db.readings.put(updated);
      await this.touchTestAndProject(await this.getTest(target.testId), now);
      return updated;
    });
  }

  /** 記録を削除し、以降の記録順を振り直す。計算に選んでいた記録なら選択を解除する */
  async deleteReading(readingId: string): Promise<void> {
    await this.db.transaction('rw', this.db.projects, this.db.tests, this.db.readings, async () => {
      const target = await this.db.readings.get(readingId);
      if (!target) return; // 既に削除済み
      const test = await this.getTest(target.testId);
      await this.db.readings.delete(readingId);
      const now = nowIso();
      const remaining = await this.readingsOf(test.id);
      const renumbered = remaining
        .map((r, i) => ({ r, sequence: i + 1 }))
        .filter(({ r, sequence }) => r.sequence !== sequence)
        .map(({ r, sequence }) => ({ ...r, sequence, updatedAt: now }));
      if (renumbered.length > 0) await this.db.readings.bulkPut(renumbered);
      const patch: Partial<Test> = { updatedAt: now };
      if (test.slopePointIds?.includes(readingId)) patch.slopePointIds = null;
      if (test.steadyReadingId === readingId) patch.steadyReadingId = null;
      await this.db.tests.update(test.id, patch);
      await this.touchProject(test.projectId, now);
    });
  }

  /**
   * 試験の記録をすべて削除して未測定に戻す。withConditions なら試験条件も消して、空の試験枠に戻す
   * （別の孔・区間を入力してしまった場合や、試験方法を変えたい場合）。
   */
  async clearTest(testId: string, withConditions: boolean): Promise<void> {
    await this.db.transaction('rw', this.db.projects, this.db.tests, this.db.readings, async () => {
      const test = await this.getTest(testId);
      const now = nowIso();
      await this.db.readings.where('testId').equals(testId).delete();
      await this.db.tests.put({
        ...test, status: 'active', finishedAt: null, slopePointIds: null, steadyReadingId: null, updatedAt: now,
        ...(withConditions ? { method: null, conditions: null } : {}),
      });
      await this.touchProject(test.projectId, now);
    });
  }

  // ---------- 内部 ----------

  private async prepareAdd(testId: string, method: TestMethod): Promise<{ test: Test; existing: Reading[] }> {
    const test = await this.getTest(testId);
    if (!test.conditions || !test.method) throw new DomainError('先に試験条件を入力してください');
    if (test.method !== method) throw new DomainError('試験方法が違います');
    if (test.status !== 'active') throw new DomainError(`${testLabel(test)} は終了済みです`);
    const existing = await this.readingsOf(testId);
    if (existing.length >= MAX_READINGS_PER_TEST) throw new DomainError(`1 試験の記録は最大 ${MAX_READINGS_PER_TEST} 件です`);
    return { test, existing };
  }

  private async getReading(readingId: string): Promise<Reading> {
    const reading = await this.db.readings.get(readingId);
    if (!reading) throw new DomainError('記録が見つかりません（削除された可能性があります）');
    return reading;
  }

  private async neighbors(readingId: string): Promise<{ target: Reading; previous: Reading | null; next: Reading | null }> {
    const target = await this.getReading(readingId);
    const all = await this.readingsOf(target.testId);
    const i = all.findIndex((r) => r.id === readingId);
    return { target, previous: all[i - 1] ?? null, next: all[i + 1] ?? null };
  }

  private async getTest(testId: string): Promise<Test> {
    const test = await this.db.tests.get(testId);
    if (!test) throw new DomainError('試験が見つかりません');
    return test;
  }

  private readingsOf(testId: string): Promise<Reading[]> {
    return this.db.readings.where('[testId+sequence]').between([testId, -Infinity], [testId, Infinity]).toArray();
  }

  private async touchTestAndProject(test: Test, now: string): Promise<void> {
    await this.db.tests.update(test.id, { updatedAt: now });
    await this.touchProject(test.projectId, now);
  }

  private async touchProject(projectId: string, now: string): Promise<void> {
    await this.db.projects.update(projectId, { updatedAt: now });
  }
}

function assertTestCount(n: number): void {
  if (!Number.isInteger(n) || n < 1 || n > MAX_TESTS) throw new DomainError(`試験数量は 1～${MAX_TESTS} の整数で入力してください`);
}

function newTest(projectId: string, testNumber: number, now: string): Test {
  return {
    id: newId(), projectId, testNumber, method: null, conditions: null, status: 'active',
    slopePointIds: null, steadyReadingId: null, createdAt: now, finishedAt: null, updatedAt: now,
  };
}

export const repository = new Repository();

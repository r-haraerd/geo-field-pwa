import { recordCount, type Hole, type Project, type ProjectSnapshot } from './types';

/**
 * 複数の端末で分担して記録した同じ案件を、孔ごとに 1 台へ結合するための判定（画面・DB に依存しない）。
 * 孔は ID で照合し、見つからなければ孔名で照合する。
 * - 片方にしかない・片方にしか記録がない → ある方
 * - 同じ内容                               → 変更なし
 * - 前に取り込んでから片方だけ変わっている → 変わった方
 * - 両方で変わっている                     → 競合（利用者が選ぶ）
 */
export type Side = 'local' | 'incoming';
export type HoleMergeItem =
  | { kind: 'add'; incoming: Hole }
  | { kind: 'take'; local: Hole; incoming: Hole }
  | { kind: 'keep'; local: Hole; incoming: Hole | null; reason: 'same' | 'newer' | 'notInFile' }
  | { kind: 'conflict'; local: Hole; incoming: Hole };

export interface MergePlan {
  project: Project;
  items: HoleMergeItem[];
}

/** 記録と孔の情報が同じか（日時・ID・並び順は比べない） */
function sameContent(a: Hole, b: Hole): boolean {
  const pick = (x: Hole) => JSON.stringify([x.name, x.header, x.runs, x.spts, x.days, x.waters, x.layers, x.bores, x.tubes, x.samples]);
  return pick(a) === pick(b);
}

function judge(local: Hole, incoming: Hole): HoleMergeItem {
  if (sameContent(local, incoming)) return { kind: 'keep', local, incoming, reason: 'same' };
  if (recordCount(incoming) === 0 && recordCount(local) > 0) return { kind: 'keep', local, incoming, reason: 'newer' };
  if (recordCount(local) === 0 && recordCount(incoming) > 0) return { kind: 'take', local, incoming };
  if (local.id === incoming.id) {
    const localUntouched = local.importedAt === local.updatedAt;
    const incomingUntouched = incoming.importedAt === incoming.updatedAt || incoming.updatedAt === local.importedAt;
    if (localUntouched && incoming.updatedAt > local.updatedAt) return { kind: 'take', local, incoming };
    if (incomingUntouched && local.updatedAt > incoming.updatedAt) return { kind: 'keep', local, incoming, reason: 'newer' };
  }
  return { kind: 'conflict', local, incoming };
}

export function planMerge(local: ProjectSnapshot, incoming: ProjectSnapshot): MergePlan {
  const rest = new Map(incoming.holes.map((x) => [x.id, x]));
  const items: HoleMergeItem[] = [];
  const pairs = new Map<string, Hole>();
  for (const l of local.holes) {
    const same = rest.get(l.id);
    if (same) { pairs.set(l.id, same); rest.delete(same.id); }
  }
  for (const l of local.holes) {
    if (pairs.has(l.id)) continue;
    const byName = [...rest.values()].find((x) => x.name === l.name);
    if (byName) { pairs.set(l.id, byName); rest.delete(byName.id); }
  }
  for (const l of local.holes) {
    const i = pairs.get(l.id);
    items.push(i ? judge(l, i) : { kind: 'keep', local: l, incoming: null, reason: 'notInFile' });
  }
  for (const i of rest.values()) items.push({ kind: 'add', incoming: i });
  return { project: local.project, items };
}

export interface MergeResult {
  holes: Hole[];
}

export function resolveMerge(plan: MergePlan, choices: Record<string, Side>): MergeResult {
  const holes: Hole[] = [];
  const locals = plan.items.flatMap((i) => (i.kind === 'add' ? [] : [i.local]));
  let nextNumber = Math.max(0, ...locals.map((x) => x.holeNumber));
  const names = new Set(locals.map((x) => x.name));
  const adopt = (local: Hole, incoming: Hole): Hole => {
    // 孔名が別の孔と重なる場合は、この端末の名前を残す
    const clash = locals.some((x) => x.id !== local.id && x.name === incoming.name);
    return { ...incoming, id: local.id, projectId: local.projectId, holeNumber: local.holeNumber, name: clash ? local.name : incoming.name, importedAt: incoming.updatedAt };
  };
  for (const item of plan.items) {
    if (item.kind === 'add') {
      let name = item.incoming.name;
      for (let n = 2; names.has(name); n++) name = `${item.incoming.name}(${n})`;
      names.add(name);
      holes.push({ ...item.incoming, name, projectId: plan.project.id, holeNumber: ++nextNumber, importedAt: item.incoming.updatedAt });
    } else if (item.kind === 'take') {
      holes.push(adopt(item.local, item.incoming));
    } else if (item.kind === 'conflict') {
      const side = choices[item.local.id];
      if (!side) throw new Error(`${item.local.name} の結合方法が選ばれていません`);
      if (side === 'incoming') holes.push(adopt(item.local, item.incoming));
    }
  }
  return { holes };
}

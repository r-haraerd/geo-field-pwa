import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FieldDatabase } from '../../src/modules/permeability/db/database';
import { Repository } from '../../src/modules/permeability/db/repository';
import { planMerge, resolveMerge, conflictsOf } from '../../src/modules/permeability/domain/merge';
import type { ProjectSnapshot, SlopeReading } from '../../src/modules/permeability/domain/types';
import { sampleSnapshot } from './helpers/sample';

const now = '2026-10-11T00:00:00.000Z';
const clone = (s: ProjectSnapshot): ProjectSnapshot => structuredClone(s);
const kinds = (s: ProjectSnapshot, o: ProjectSnapshot, by: 'id' | 'projectNumber' = 'id') =>
  planMerge(s, o, by).items.map((i) => `${i.testNumber}:${i.kind}${'reason' in i ? `/${i.reason}` : ''}`);

describe('結合の判定', () => {
  it('同じ内容なら変更なし', () => {
    const a = sampleSnapshot();
    expect(kinds(a, clone(a))).toEqual(['1:keep/same', '2:keep/same', '3:keep/same']);
  });

  it('空の枠にファイル側の入力を取り込み、書き足した記録は多い方を採る', () => {
    const local = sampleSnapshot();
    const incoming = clone(local);
    local.tests[0].readings = local.tests[0].readings.slice(0, 3); // 端末は途中まで
    incoming.tests[2].test = { ...incoming.tests[2].test, method: 'slope', conditions: local.tests[0].test.conditions, updatedAt: now };
    expect(kinds(local, incoming)).toEqual(['1:take/incomingExtends', '2:keep/same', '3:take/localEmpty']);
  });

  it('両方で別々に記録した試験は競合になり、選んだ方が残る', () => {
    const local = sampleSnapshot();
    const incoming = clone(local);
    (incoming.tests[0].readings[2] as SlopeReading).readingMm += 5;
    const plan = planMerge(local, incoming, 'id');
    expect(conflictsOf(plan).map((c) => c.testNumber)).toEqual([1]);
    expect(() => resolveMerge(plan, {}, now)).toThrow('試験 1');
    const r = resolveMerge(plan, { 1: 'incoming' }, now);
    expect(r.summary.taken).toEqual([1]);
    expect(r.tests[0].readings[2].readingMm).toBe(local.tests[0].readings[2].readingMm + 5);
  });

  it('条件だけ・点の選択だけ違うときは新しく更新された方', () => {
    const local = sampleSnapshot();
    const incoming = clone(local);
    incoming.tests[0].test = { ...incoming.tests[0].test, conditions: { ...incoming.tests[0].test.conditions!, weather: '曇り' }, updatedAt: now };
    incoming.tests[1].test = { ...incoming.tests[1].test, steadyReadingId: incoming.tests[1].readings[0].id, updatedAt: '2000-01-01T00:00:00.000Z' };
    expect(kinds(local, incoming)).toEqual(['1:take/incomingNewer', '2:keep/localNewer', '3:keep/same']);
  });

  it('業務番号で照合した別案件は、試験番号で照合し端末の ID に付け替える', () => {
    const local = sampleSnapshot();
    const incoming = clone(local);
    incoming.project.id = '00000000-0000-4000-8000-0000000000aa';
    incoming.tests.forEach((t, i) => { t.test.id = `00000000-0000-4000-8000-00000000bb0${i}`; });
    local.tests[0].readings = [];
    local.tests[0].test = { ...local.tests[0].test, method: null, conditions: null, slopePointIds: null };
    const plan = planMerge(local, incoming, 'projectNumber');
    const r = resolveMerge(plan, {}, now);
    expect(r.tests.map((t) => [t.test.id, t.test.projectId])).toEqual([[local.tests[0].test.id, local.project.id]]);
    expect(r.tests[0].readings.every((x) => x.testId === local.tests[0].test.id)).toBe(true);
  });
});

describe('結合・復元の書き込み', () => {
  let db: FieldDatabase;
  let repo: Repository;
  beforeEach(() => { db = new FieldDatabase(`merge-${Math.random()}`); repo = new Repository(db); });
  afterEach(async () => { await db.delete(); });

  it('復元 → 端末で記録を追加 → 古いファイルを結合しても端末の記録は残る', async () => {
    const snap = sampleSnapshot();
    await repo.importSnapshot(snap, false);
    await expect(repo.importSnapshot(snap, false)).rejects.toThrow('既にこの端末');
    await repo.reopenTest(snap.tests[0].test.id);
    await repo.addSlopeReading(snap.tests[0].test.id, 50, 5760);
    const local = await repo.getProjectSnapshot(snap.project.id);
    const plan = planMerge(local, snap, 'id');
    await repo.applyMerge(resolveMerge(plan, {}, now));
    expect((await repo.getTestView(snap.tests[0].test.id)).readings.length).toBe(6);
  });

  it('ファイル側で書き足した記録を結合すると、端末に増える', async () => {
    const snap = sampleSnapshot();
    const shorter = clone(snap);
    shorter.tests[0].readings = shorter.tests[0].readings.slice(0, 2);
    shorter.tests[0].test.slopePointIds = null;
    await repo.importSnapshot(shorter, false);
    const local = await repo.getProjectSnapshot(snap.project.id);
    await repo.applyMerge(resolveMerge(planMerge(local, snap, 'id'), {}, now));
    const v = await repo.getTestView(snap.tests[0].test.id);
    expect([v.readings.length, v.test.slopePointIds?.length]).toEqual([5, 2]);
  });
});

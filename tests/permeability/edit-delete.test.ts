import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FieldDatabase } from '../../src/modules/permeability/db/database';
import { Repository } from '../../src/modules/permeability/db/repository';
import { slopeResult } from '../../src/modules/permeability/domain/calc';
import type { SlopeReading, TestConditions } from '../../src/modules/permeability/domain/types';

let db: FieldDatabase;
let repo: Repository;
let counter = 0;
beforeEach(() => { db = new FieldDatabase(`edit-${++counter}`); repo = new Repository(db); });
afterEach(async () => { await db.delete(); });

const cond: TestConditions = {
  holeName: 'BV-1', testDate: '2026-10-09', weather: '', operation: 'withdraw',
  sectionTopMm: 4000, sectionBottomMm: 5000, pipeTopMm: 1100, upperSeparationMm: null, lowerSeparationMm: null,
  boreDiameterTenthMm: 860, pipeInnerDiameterTenthMm: 960, equivalentDiameterTenthMm: 960,
  equilibriumTiming: 'before', equilibriumReadingMm: 1400, aquitardNearby: false, notes: '',
};

async function slopeTest(times = [0, 10, 20, 30]) {
  const project = await repo.createProject('99999', 'x', 1);
  const [t] = await repo.listTestSummaries(project.id);
  await repo.saveConditions(t.id, 'slope', cond);
  const rs: SlopeReading[] = [];
  for (const [i, sec] of times.entries()) rs.push(await repo.addSlopeReading(t.id, sec, 5790 - i * 10));
  return { testId: t.id, rs };
}

describe('記録の修正', () => {
  it('直線勾配法：経過時間は前後の記録の間でなければならない', async () => {
    const { testId, rs } = await slopeTest();
    await expect(repo.updateSlopeReading(rs[1].id, 0, 5780)).rejects.toThrow('前の記録（0 秒）');
    await expect(repo.updateSlopeReading(rs[1].id, 20, 5780)).rejects.toThrow('次の記録（20 秒）');
    await repo.updateSlopeReading(rs[1].id, 15, 5775);
    const view = await repo.getTestView(testId);
    expect((view.readings[1] as SlopeReading).elapsedSec).toBe(15);
    expect(view.readings[1].readingMm).toBe(5775);
  });

  it('修正は計算にすぐ反映される（計算値は保存しない）', async () => {
    const { testId, rs } = await slopeTest([0, 40]);
    await repo.setSlopePoints(testId, [rs[0].id, rs[1].id]);
    let v = await repo.getTestView(testId);
    const before = slopeResult(v.test.conditions!, v.readings as SlopeReading[], v.test.slopePointIds);
    await repo.updateSlopeReading(rs[1].id, 40, 5770);
    v = await repo.getTestView(testId);
    const after = slopeResult(v.test.conditions!, v.readings as SlopeReading[], v.test.slopePointIds);
    expect(before.ok && after.ok && after.value.s2).toBe(4.37);
    expect(before.ok && before.value.s2).toBe(4.38);
  });

  it('定常法：段階は前後の記録の間。終了した試験でも直せる', async () => {
    const project = await repo.createProject('99999', 'x', 1);
    const [t] = await repo.listTestSummaries(project.id);
    await repo.saveConditions(t.id, 'steady', cond);
    const a = await repo.addSteadyReading(t.id, 1, 12000, 905, 2750);
    const b = await repo.addSteadyReading(t.id, 2, 12000, 1342, 2670);
    await repo.finishTest(t.id);
    await expect(repo.updateSteadyReading(a.id, 3, 12000, 905, 2750)).rejects.toThrow('次の記録（2 回目）');
    await expect(repo.updateSteadyReading(b.id, 0, 12000, 905, 2750)).rejects.toThrow('段階');
    const fixed = await repo.updateSteadyReading(a.id, 1, 11000, 844, 2750);
    expect([fixed.volumeMl, fixed.durationCs]).toEqual([11000, 844]);
    expect((await repo.getTestView(t.id)).test.status).toBe('finished');
  });
});

describe('記録の削除', () => {
  it('以降の番号を振り直し、選んでいた点なら選択を解除する', async () => {
    const { testId, rs } = await slopeTest();
    await repo.setSlopePoints(testId, [rs[1].id, rs[3].id]);
    await repo.deleteReading(rs[1].id);
    const v = await repo.getTestView(testId);
    expect(v.readings.map((r) => [r.sequence, (r as SlopeReading).elapsedSec])).toEqual([[1, 0], [2, 20], [3, 30]]);
    expect(v.test.slopePointIds).toBeNull();
    // 削除済みをもう一度消してもエラーにならない
    await repo.deleteReading(rs[1].id);
  });

  it('選んでいない点を消しても選択は残る', async () => {
    const { testId, rs } = await slopeTest();
    await repo.setSlopePoints(testId, [rs[0].id, rs[3].id]);
    await repo.deleteReading(rs[2].id);
    expect((await repo.getTestView(testId)).test.slopePointIds).toEqual([rs[0].id, rs[3].id]);
  });

  it('削除後に追加すると、番号は欠番なしで続く', async () => {
    const { testId, rs } = await slopeTest();
    await repo.deleteReading(rs[3].id);
    const added = await repo.addSlopeReading(testId, 40, 5750);
    expect(added.sequence).toBe(4);
  });
});

describe('試験の記録の全削除・空の枠に戻す', () => {
  it('記録だけ消すと条件は残り、未測定・未終了に戻る', async () => {
    const { testId } = await slopeTest();
    await repo.finishTest(testId);
    await repo.clearTest(testId, false);
    const v = await repo.getTestView(testId);
    expect([v.readings.length, v.test.status, v.test.method, v.test.conditions?.holeName]).toEqual([0, 'active', 'slope', 'BV-1']);
  });

  it('条件ごと消すと試験方法も変えられる', async () => {
    const { testId } = await slopeTest();
    await repo.clearTest(testId, true);
    const v = await repo.getTestView(testId);
    expect([v.readings.length, v.test.method, v.test.conditions]).toEqual([0, null, null]);
    await repo.saveConditions(testId, 'steady', cond);
    expect((await repo.getTestView(testId)).test.method).toBe('steady');
  });
});

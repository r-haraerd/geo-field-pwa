import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FieldDatabase } from '../../src/modules/permeability/db/database';
import { Repository } from '../../src/modules/permeability/db/repository';
import type { TestConditions } from '../../src/modules/permeability/domain/types';

let db: FieldDatabase;
let repo: Repository;
let counter = 0;

beforeEach(() => {
  db = new FieldDatabase(`test-${++counter}`);
  repo = new Repository(db);
});
afterEach(async () => {
  await db.delete();
});

const cond: TestConditions = {
  holeName: 'R6-No.2', testDate: '2026-10-09', weather: '晴れ', operation: 'withdraw',
  sectionTopMm: 7000, sectionBottomMm: 8000, pipeTopMm: 1000, upperSeparationMm: null, lowerSeparationMm: null,
  boreDiameterTenthMm: 660, pipeInnerDiameterTenthMm: 720, equivalentDiameterTenthMm: 720,
  equilibriumTiming: 'before', equilibriumReadingMm: 5570, aquitardNearby: false, notes: '',
};

async function setup(n = 3) {
  const project = await repo.createProject('99999', '○○地区地質調査', n);
  const tests = await repo.listTestSummaries(project.id);
  return { project, tests };
}

describe('案件と試験数量', () => {
  it('試験数量ぶんの試験枠が用意され、条件は未入力', async () => {
    const { tests } = await setup(4);
    expect(tests.map((t) => t.testNumber)).toEqual([1, 2, 3, 4]);
    expect(tests.every((t) => t.method === null && t.conditions === null && t.readingCount === 0)).toBe(true);
  });

  it('業務番号・調査件名・試験数量（1〜30）は必須で、失敗時は何も残らない', async () => {
    await expect(repo.createProject('', 'x', 2)).rejects.toThrow('業務番号');
    await expect(repo.createProject('1', ' ', 2)).rejects.toThrow('調査件名');
    await expect(repo.createProject('1', 'x', 31)).rejects.toThrow('試験数量');
    expect(await db.projects.count()).toBe(0);
    expect(await db.tests.count()).toBe(0);
  });

  it('条件を入力した枠は試験数量を減らしても消さない', async () => {
    const { project, tests } = await setup(3);
    await repo.saveConditions(tests[2].id, 'slope', cond);
    await expect(repo.setTestCount(project.id, 2)).rejects.toThrow('入力があるため');
    await repo.setTestCount(project.id, 5);
    expect((await repo.listTestSummaries(project.id)).length).toBe(5);
  });
});

describe('試験条件', () => {
  it('必須項目と矛盾を検出する', async () => {
    const { tests } = await setup(1);
    await expect(repo.saveConditions(tests[0].id, 'slope', { ...cond, holeName: ' ' })).rejects.toThrow('孔番');
    await expect(repo.saveConditions(tests[0].id, 'slope', { ...cond, sectionBottomMm: 7000 })).rejects.toThrow('下端');
    await expect(repo.saveConditions(tests[0].id, 'slope', { ...cond, equivalentDiameterTenthMm: null })).rejects.toThrow('等価内径');
    // 定常法では d・de は不要（保存時に消す）
    const saved = await repo.saveConditions(tests[0].id, 'steady', { ...cond, equivalentDiameterTenthMm: null });
    expect(saved.conditions?.pipeInnerDiameterTenthMm).toBeNull();
  });

  it('記録がある試験の方法は変えられない', async () => {
    const { tests } = await setup(1);
    await repo.saveConditions(tests[0].id, 'slope', cond);
    await repo.addSlopeReading(tests[0].id, 0, 8950);
    await expect(repo.saveConditions(tests[0].id, 'steady', cond)).rejects.toThrow('変更できません');
    // 同じ方法なら直せる（平衡水位を試験後に入れる場合など）
    const saved = await repo.saveConditions(tests[0].id, 'slope', { ...cond, equilibriumReadingMm: 5600 });
    expect(saved.conditions?.equilibriumReadingMm).toBe(5600);
  });
});

describe('記録の追加', () => {
  it('条件入力前は記録できない', async () => {
    const { tests } = await setup(1);
    await expect(repo.addSlopeReading(tests[0].id, 0, 1000)).rejects.toThrow('試験条件');
  });

  it('直線勾配法：経過時間は増えていく必要がある', async () => {
    const { tests } = await setup(1);
    await repo.saveConditions(tests[0].id, 'slope', cond);
    await repo.addSlopeReading(tests[0].id, 0, 8950);
    await repo.addSlopeReading(tests[0].id, 15, 8930);
    await expect(repo.addSlopeReading(tests[0].id, 15, 8925)).rejects.toThrow('15 秒');
    await expect(repo.addSteadyReading(tests[0].id, 1, 1000, 100, 1000)).rejects.toThrow('試験方法');
    const view = await repo.getTestView(tests[0].id);
    expect(view.readings.map((r) => r.sequence)).toEqual([1, 2]);
  });

  it('定常法：V と t を別々に保存し、段階は戻せない', async () => {
    const { tests } = await setup(1);
    await repo.saveConditions(tests[0].id, 'steady', cond);
    const r = await repo.addSteadyReading(tests[0].id, 2, 12000, 905, 2750);
    expect([r.volumeMl, r.durationCs, r.step]).toEqual([12000, 905, 2]);
    await expect(repo.addSteadyReading(tests[0].id, 1, 12000, 905, 2750)).rejects.toThrow('段階');
    await expect(repo.addSteadyReading(tests[0].id, 2, 0, 905, 2750)).rejects.toThrow('揚水量');
  });

  it('終了した試験には追加できず、再開すれば続けられる', async () => {
    const { tests } = await setup(1);
    const id = tests[0].id;
    await repo.saveConditions(id, 'slope', cond);
    await expect(repo.finishTest(id)).rejects.toThrow('1 件もない');
    await repo.addSlopeReading(id, 0, 8950);
    await repo.finishTest(id);
    await expect(repo.addSlopeReading(id, 10, 8940)).rejects.toThrow('終了済み');
    await repo.reopenTest(id);
    await repo.addSlopeReading(id, 10, 8940);
    expect((await repo.getTestView(id)).readings.length).toBe(2);
  });
});

describe('計算に使う点の選択', () => {
  it('直線勾配法の 2 点・定常法の 1 件を保存できる', async () => {
    const { tests } = await setup(2);
    await repo.saveConditions(tests[0].id, 'slope', cond);
    const a = await repo.addSlopeReading(tests[0].id, 0, 8950);
    const b = await repo.addSlopeReading(tests[0].id, 15, 8930);
    await expect(repo.setSlopePoints(tests[0].id, [a.id, a.id])).rejects.toThrow('異なる');
    await repo.setSlopePoints(tests[0].id, [a.id, b.id]);
    expect((await repo.getTestView(tests[0].id)).test.slopePointIds).toEqual([a.id, b.id]);

    await repo.saveConditions(tests[1].id, 'steady', cond);
    const s = await repo.addSteadyReading(tests[1].id, 1, 12000, 905, 2750);
    await expect(repo.setSteadyReading(tests[1].id, a.id)).rejects.toThrow('見つかりません');
    await repo.setSteadyReading(tests[1].id, s.id);
    expect((await repo.getTestView(tests[1].id)).test.steadyReadingId).toBe(s.id);
  });
});

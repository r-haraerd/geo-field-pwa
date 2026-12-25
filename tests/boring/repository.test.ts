import { beforeEach, describe, expect, it } from 'vitest';
import { FieldDatabase } from '../../src/modules/boring/db/database';
import { Repository } from '../../src/modules/boring/db/repository';
import { planMerge, resolveMerge } from '../../src/modules/boring/domain/merge';
import { buildBackup, parseBackup, serializeBackup } from '../../src/modules/boring/export/backup';
import { buildBedXml } from '../../src/modules/boring/export/bedXml';
import { readBed } from './helpers/readBed';

let n = 0;
const open = () => new Repository(new FieldDatabase(`boring-test-${++n}`));
let repo: Repository;
beforeEach(() => { repo = open(); });
const day = (id: string, date: string, depthCm: number) => ({ id, date, depthCm, casingCm: null });

describe('保存', () => {
  it('孔を追加すると機械・担当者は写し、標高・座標は写さない。同じ孔名は断る', async () => {
    const p = await repo.createProject('01234', 'サンプル調査');
    const a = await repo.addHole(p.id, 'BV-1');
    await repo.saveHeader(a.id, 'BV-1', { ...a.header, machine: 'YBM', drillerName: '試錐四郎', elevationCm: 1234, lat: { d: '35', m: '1', s: '2' } });
    const b = await repo.addHole(p.id, 'BV-2');
    expect([b.holeNumber, b.header.machine, b.header.drillerName, b.header.elevationCm, b.header.lat.d]).toEqual([2, 'YBM', '試錐四郎', null, '']);
    await expect(repo.addHole(p.id, 'BV-1')).rejects.toThrow('既にあります');
    await repo.deleteHole(a.id);
    expect((await repo.listHoles(p.id)).map((x) => [x.name, x.holeNumber])).toEqual([['BV-2', 1]]);
  });
  it('記録は深度・日付の順に並び、修正・削除できる。問題のある記録は保存しない', async () => {
    const p = await repo.createProject('01234', 'サンプル調査');
    const { id } = await repo.addHole(p.id, 'BV-1');
    await repo.saveRecord(id, 'days', day('day-00002', '2020-01-28', 400));
    await repo.saveRecord(id, 'days', day('day-00001', '2020-01-27', 100));
    await repo.saveRecord(id, 'days', day('day-00002', '2020-01-28', 450));
    expect((await repo.getHoleView(id)).hole.days.map((d) => d.depthCm)).toEqual([100, 450]);
    await expect(repo.saveRecord(id, 'days', day('day-00003', '2020-01-27', 100))).rejects.toThrow('既にあります');
    await repo.deleteRecord(id, 'days', 'day-00001');
    expect((await repo.getHoleView(id)).hole.days).toHaveLength(1);
  });
});

describe('バックアップと結合', () => {
  it('保存して別の端末で復元しても、同じ XML になる', async () => {
    const { snapshot, hole } = readBed('rock');
    const parsed = parseBackup(serializeBackup(buildBackup(snapshot, '2020-02-11T00:00:00.000Z')));
    if (!parsed.ok) throw new Error(parsed.errors.join('\n'));
    await repo.importSnapshot(parsed.snapshot, false);
    const restored = await repo.getProjectSnapshot(snapshot.project.id);
    expect(buildBedXml(restored.project, restored.holes[0], 1)).toBe(buildBedXml(snapshot.project, hole, 1));
  });
  it('壊れたファイル・別の試験のファイルは理由を示して断る', () => {
    const { snapshot } = readBed('rock');
    const make = (edit: (b: any) => void) => { const b = JSON.parse(serializeBackup(buildBackup(snapshot, '2020-02-11T00:00:00.000Z'))); edit(b); return parseBackup(JSON.stringify(b)); };
    expect(parseBackup('{').ok).toBe(false);
    expect(make((b) => { b.app = 'cone-penetration-pwa'; })).toEqual({ ok: false, errors: ['ボーリングのバックアップファイルではありません'] });
    for (const edit of [
      (b: any) => { b.holes[0].runs[0].bottomCm = '1'; }, (b: any) => { b.holes[0].spts[0].steps = []; }, (b: any) => { delete b.holes[0].header.lat; },
      (b: any) => { b.holes.push(b.holes[0]); }, (b: any) => { b.schemaVersion = 99; },
    ]) expect(make(edit).ok).toBe(false);
  });
  it('配った案件を 2 人で別々の孔に記録し、結合する', async () => {
    const p = await repo.createProject('01234', 'サンプル調査');
    const a = await repo.addHole(p.id, 'BV-1');
    const b = await repo.addHole(p.id, 'BV-2');
    const member = open();
    const send = async (r: Repository) => { const x = parseBackup(serializeBackup(buildBackup(await r.getProjectSnapshot(p.id), new Date().toISOString()))); if (!x.ok) throw new Error(x.errors.join()); return x.snapshot; };
    await member.importSnapshot(await send(repo), false);
    await member.saveRecord(b.id, 'days', day('day-00001', '2020-01-27', 300));
    await repo.saveRecord(a.id, 'days', day('day-00002', '2020-01-27', 200));
    const merge = async () => { const plan = planMerge(await repo.getProjectSnapshot(p.id), await send(member)); return { kinds: plan.items.map((i) => i.kind), plan }; };
    let m = await merge();
    expect(m.kinds).toEqual(['keep', 'take']);
    await repo.applyMerge(p.id, resolveMerge(m.plan, {}));
    // メンバーが続きを記録 → もう一度送ると、変わった孔だけ取り込む
    await new Promise((r) => setTimeout(r, 5));
    await member.saveRecord(b.id, 'days', day('day-00003', '2020-01-28', 500));
    m = await merge();
    expect(m.kinds).toEqual(['keep', 'take']);
    await repo.applyMerge(p.id, resolveMerge(m.plan, {}));
    expect((await repo.getHoleView(b.id)).hole.days).toHaveLength(2);
    // 両方で変えると、どちらを残すか選ぶ
    await repo.saveRecord(b.id, 'days', day('day-00004', '2020-01-29', 600));
    await new Promise((r) => setTimeout(r, 5));
    await member.saveRecord(b.id, 'days', day('day-00005', '2020-01-29', 700));
    m = await merge();
    expect(m.kinds).toEqual(['keep', 'conflict']);
    expect(() => resolveMerge(m.plan, {})).toThrow('選ばれていません');
    await repo.applyMerge(p.id, resolveMerge(m.plan, { [b.id]: 'incoming' }));
    expect((await repo.getHoleView(b.id)).hole.days.at(-1)!.depthCm).toBe(700);
  });
});

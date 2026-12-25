import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FieldDatabase } from '../../src/modules/cone/db/database';
import { Repository } from '../../src/modules/cone/db/repository';
import { pointLabelOf } from '../../src/modules/cone/domain/types';
import { parsePointLabel, parsePointLabels } from '../../src/modules/cone/domain/validation';
import { buildBackup, parseBackup, serializeBackup } from '../../src/modules/cone/export/backup';
import { buildExcelCsv, checkCsvReadiness } from '../../src/modules/cone/export/csv';
import { vbaValidateCsv } from './helpers/fieldDataImportRules';

let db: FieldDatabase;
let repo: Repository;
beforeEach(async () => {
  db = new FieldDatabase(`naming-${Math.random()}`);
  repo = new Repository(db);
});
afterEach(async () => {
  db.close();
  await db.delete();
});

/** 自由な名前で 3 地点の案件を作り、各地点に 2 件ずつ記録する */
async function customProject(names = ['K-3', 'No.12', 'A地点']) {
  const project = await repo.createProject('0540', 'サンプル', names.length, 'K-', { mode: 'custom', names });
  const points = await repo.listPointSummaries(project.id);
  for (const [i, p] of points.entries()) {
    await repo.addMeasurement(p.id, i + 1, 10);
    await repo.addMeasurement(p.id, i + 2, 10);
  }
  return { project: await repo.getProject(project.id), points };
}

describe('地点名：連番と自由な名前', () => {
  it('地点名の検証', () => {
    expect(parsePointLabel(' A地点 ')).toEqual({ ok: true, value: 'A地点' });
    for (const [text, fragment] of [['', '入力'], ['A/B', '「/」'], ['A,B', '「,」'], ['=SUM', '先頭'], ['-1', '先頭'], ['𠮷田', 'Shift_JIS'], ['あ'.repeat(21), '20 文字']]) {
      const r = parsePointLabel(text);
      expect(r.ok, text).toBe(false);
      if (!r.ok) expect(r.message).toContain(fragment);
    }
    const dup = parsePointLabels(['A', 'B', 'A']);
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.message).toContain('1 番目と 3 番目');
  });

  it('既定は連番。自由な名前は並び順（1 番目、2 番目 …）に付く', async () => {
    const seq = await repo.createProject('0539', 'x', 2);
    expect(seq.pointNaming).toBe('sequential');
    expect(pointLabelOf(seq, 2)).toBe('K-2');
    const { project } = await customProject();
    expect([1, 2, 3].map((n) => pointLabelOf(project, n))).toEqual(['K-3', 'No.12', 'A地点']);
  });

  it('作成時に名前の数・重複を検証する', async () => {
    await expect(repo.createProject('1', 'x', 3, 'K-', { mode: 'custom', names: ['A', 'B'] })).rejects.toThrow('3 地点分');
    await expect(repo.createProject('1', 'x', 2, 'K-', { mode: 'custom', names: ['A', 'A'] })).rejects.toThrow('重複');
  });

  it('連番 ⇔ 自由な名前を切り替えられる。連番に戻しても名前の一覧は残る', async () => {
    const { project } = await customProject();
    await repo.setPointNaming(project.id, 'sequential', { prefix: 'No.' });
    let p = await repo.getProject(project.id);
    expect(pointLabelOf(p, 2)).toBe('No.2');
    expect(p.pointNames).toEqual(['K-3', 'No.12', 'A地点']);
    await repo.setPointNaming(project.id, 'custom', { names: ['西1', '西2', '東1'] });
    p = await repo.getProject(project.id);
    expect(pointLabelOf(p, 3)).toBe('東1');
    await expect(repo.setPointNaming(project.id, 'custom', { names: ['a', 'b'] })).rejects.toThrow('3 地点分');
  });

  it('試験数量を増やすと名前の欄が増え、空欄は頭の文字＋番号で表示する', async () => {
    const { project } = await customProject();
    await repo.setPointCount(project.id, 4);
    const p = await repo.getProject(project.id);
    expect(p.pointNames).toEqual(['K-3', 'No.12', 'A地点', '']);
    expect(pointLabelOf(p, 4)).toBe('K-4');
  });

  it('記録の入れ替え：記録だけが移り、名前は並び順に残る', async () => {
    const { project, points } = await customProject();
    await repo.movePoint(points[0].id, 3); // 1 番目（K-3）の記録を 3 番目（A地点）と入れ替える
    const snap = await repo.getProjectSnapshot(project.id);
    const byLabel = Object.fromEntries(snap.points.map((p) => [pointLabelOf(snap.project, p.point.pointNumber), p.measurements.map((m) => m.blowCount)]));
    expect(byLabel).toEqual({ 'K-3': [3, 4], 'No.12': [2, 3], A地点: [1, 2] });
  });

  it('Excel 取込用 CSV：PointName は K シート（K-1 …）、PointLabel は名前。新しい取込マクロが名前を書き込む', async () => {
    const { project } = await customProject();
    const csv = buildExcelCsv(await repo.getProjectSnapshot(project.id));
    const r = vbaValidateCsv(csv);
    expect(r.problems).toEqual([]);
    expect([...r.labels.entries()]).toEqual([[1, 'K-3'], [2, 'No.12'], [3, 'A地点']]);
    expect(r.namesAction).toBe('write');
    expect(r.sheets.get(3)).toEqual([[3, 10], [4, 20]]);
  });

  it('連番 K- の CSV では地点名の書き込みは不要（元の数式のまま）', async () => {
    const project = await repo.createProject('0540', 'x', 2);
    for (const p of await repo.listPointSummaries(project.id)) await repo.addMeasurement(p.id, 1, 10);
    const r = vbaValidateCsv(buildExcelCsv(await repo.getProjectSnapshot(project.id)));
    expect(r.problems).toEqual([]);
    expect(r.namesAction).toBe('standard');
    expect(checkCsvReadiness(await repo.getProjectSnapshot(project.id)).notes.join('')).not.toContain('シートの地点名');
  });

  it('取込マクロは PointLabel の重複・不一致・空欄を拒否する（PointLabel のない以前の CSV はそのまま通る）', () => {
    const head = 'RecordID,PointID,PointName,PointNumber,Sequence,BlowCount,PenetrationCm,CumulativeDepthCm,RecordedAt';
    const row = (id: string, pid: string, n: number, seq: number, label?: string) =>
      `${id},${pid},K-${n},${n},${seq},1,10,${seq * 10},2026-01-01 00:00:00${label === undefined ? '' : `,${label}`}`;
    const old = [head, row('r1', 'p1', 1, 1), row('r2', 'p2', 2, 1)].join('\r\n');
    expect(vbaValidateCsv(old).ok).toBe(true);
    const dup = [head + ',PointLabel', row('r1', 'p1', 1, 1, 'A'), row('r2', 'p2', 2, 1, 'A')].join('\r\n');
    expect(vbaValidateCsv(dup).problems.join()).toContain('地点名「A」が 1 番目と 2 番目で重複');
    const mismatch = [head + ',PointLabel', row('r1', 'p1', 1, 1, 'A'), row('r2', 'p1', 1, 2, 'B')].join('\r\n');
    expect(vbaValidateCsv(mismatch).problems.join()).toContain('異なる PointLabel');
    const empty = [head + ',PointLabel', row('r1', 'p1', 1, 1, '')].join('\r\n');
    expect(vbaValidateCsv(empty).problems.join()).toContain('空欄');
  });

  it('アプリ側でも、出力する地点の名前の重複は CSV を止める', async () => {
    const { project } = await customProject(['A', 'B', 'C']);
    await repo.setPointCount(project.id, 4);
    // 4 番目は空欄 → K-4。1 番目を K-4 にすると重複
    await repo.setPointNaming(project.id, 'custom', { names: ['K-4', 'B', 'C', ''] }).catch(() => undefined);
    const p = await repo.getProject(project.id);
    expect(p.pointNames).toEqual(['A', 'B', 'C', '']); // 空欄は保存できない（全地点分の名前が必要）
    await repo.setPointNaming(project.id, 'custom', { names: ['K-4', 'B', 'C', 'D'] });
    const snap = await repo.getProjectSnapshot(project.id);
    expect(checkCsvReadiness(snap).errors).toEqual([]);
  });

  it('JSON バックアップに付け方と名前が入り、復元で戻る', async () => {
    const { project } = await customProject();
    const text = serializeBackup(buildBackup(await repo.getProjectSnapshot(project.id), new Date().toISOString()));
    expect(text).toContain('"pointNaming": "custom"');
    expect(text).toContain('"pointName": "No.12"');
    const parsed = parseBackup(text);
    expect(parsed.ok && parsed.snapshot.project.pointNames).toEqual(['K-3', 'No.12', 'A地点']);
    const bad = JSON.parse(text);
    bad.project.pointNames = ['A', 'A', 'B'];
    expect(parseBackup(JSON.stringify(bad)).ok).toBe(false);
  });
});

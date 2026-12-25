import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FieldDatabase } from '../../src/modules/cone/db/database';
import { Repository } from '../../src/modules/cone/db/repository';
import { pointNameOf, pointPrefixOf } from '../../src/modules/cone/domain/types';
import { parsePointPrefix } from '../../src/modules/cone/domain/validation';
import { buildBackup, parseBackup, serializeBackup } from '../../src/modules/cone/export/backup';
import { buildColumnSheetDxf } from '../../src/modules/cone/export/columnDxf';
import { buildExcelCsv, checkCsvReadiness } from '../../src/modules/cone/export/csv';
import { buildJgs1433Xml, jgsXmlFileName } from '../../src/modules/cone/export/jgsXml';
import { vbaValidateCsv } from './helpers/fieldDataImportRules';

let db: FieldDatabase;
let repo: Repository;
beforeEach(async () => {
  db = new FieldDatabase(`prefix-${Math.random()}`);
  repo = new Repository(db);
});
afterEach(async () => {
  db.close();
  await db.delete();
});

/** 頭の文字 "No." で 2 地点に記録した案件 */
async function sample(prefix = 'No.') {
  const project = await repo.createProject('0540', 'サンプル', 2, prefix);
  const points = await repo.listPointSummaries(project.id);
  for (const p of points) {
    await repo.addMeasurement(p.id, 5, 10);
    await repo.addMeasurement(p.id, 8, 10);
  }
  return { project, snapshot: await repo.getProjectSnapshot(project.id) };
}

describe('地点名の頭の文字', () => {
  it('既定は K-。未設定の古い案件も K-', () => {
    expect(pointNameOf(3)).toBe('K-3');
    expect(pointPrefixOf({})).toBe('K-');
    expect(pointPrefixOf({ pointPrefix: '' })).toBe('');
    expect(pointNameOf(3, 'No.')).toBe('No.3');
  });

  it('入力の検証', () => {
    expect(parsePointPrefix(' B- ')).toEqual({ ok: true, value: 'B-' });
    expect(parsePointPrefix('')).toEqual({ ok: true, value: '' });
    expect(parsePointPrefix('簡貫-')).toEqual({ ok: true, value: '簡貫-' });
    for (const [text, fragment] of [['K/', '「/」'], ['A B', '空白'], ['K,', '「,」'], ['B2', '数字で終わらない'], ['ABCDEFGHIJK', '10 文字'], ['𠮷-', 'Shift_JIS']]) {
      const r = parsePointPrefix(text);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.message).toContain(fragment);
    }
  });

  it('案件の作成時に設定でき、あとから変更できる', async () => {
    const created = await repo.createProject('0540', 'サンプル', 2);
    expect(created.pointPrefix).toBe('K-');
    await repo.setPointPrefix(created.id, ' No. ');
    expect((await repo.getProject(created.id)).pointPrefix).toBe('No.');
    await expect(repo.setPointPrefix(created.id, 'A/B')).rejects.toThrow('使えません');
    await expect(repo.createProject('0541', 'x', 1, 'B2')).rejects.toThrow('数字で終わらない');
  });

  it('Excel 取込用 CSV：PointName は K-n のまま、PointLabel に設定した地点名（取込マクロが受け付ける）', async () => {
    const { snapshot } = await sample('No.');
    const csv = buildExcelCsv(snapshot);
    expect(csv).toContain(',K-1,1,1,');
    expect(csv).toMatch(/,No\.1\r\n/);
    const r = vbaValidateCsv(csv);
    expect(r.problems).toEqual([]);
    expect(r.sheets.get(2)).toEqual([[5, 10], [8, 20]]);
    expect([...r.labels.values()]).toEqual(['No.1', 'No.2']);
    expect(r.namesAction).toBe('write');
    // Excel の地点名が変わることを案内する
    expect(checkCsvReadiness(snapshot).notes.join('\n')).toContain('K-1 シートの地点名を「No.1」');
  });

  it('電子納品 XML と柱状図 DXF は設定した地点名', async () => {
    const { snapshot } = await sample('No.');
    const [{ point, measurements }] = snapshot.points;
    const info = { surveyTitle: 'a', clientName: 'b', contractorName: 'c', testerName: 'd' };
    expect(jgsXmlFileName(point, 'No.1')).toBe('No.1.XML');
    expect(buildJgs1433Xml(info, point, measurements, 'No.1')).toContain('<地点名>No.1</地点名>');
    const dxf = buildColumnSheetDxf(snapshot.points, (n) => `No.${n}`);
    expect(dxf).toContain('\r\n1\r\nNo.1\r\n');
    expect(dxf).toContain('\r\n1\r\nNo.2\r\n');
  });

  it('JSON バックアップに保存され、復元で戻る。古いファイル（設定なし）は K-', async () => {
    const { snapshot } = await sample('No.');
    const text = serializeBackup(buildBackup(snapshot, new Date().toISOString()));
    expect(text).toContain('"pointPrefix": "No."');
    expect(text).toContain('"pointName": "No.1"');
    const parsed = parseBackup(text);
    expect(parsed.ok && parsed.snapshot.project.pointPrefix).toBe('No.');

    const old = JSON.parse(text);
    delete old.project.pointPrefix;
    const parsedOld = parseBackup(JSON.stringify(old));
    expect(parsedOld.ok && pointPrefixOf(parsedOld.snapshot.project)).toBe('K-');

    const bad = JSON.parse(text);
    bad.project.pointPrefix = 'A/B';
    expect(parseBackup(JSON.stringify(bad)).ok).toBe(false);
  });
});

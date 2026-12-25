import { describe, expect, it } from 'vitest';
import { buildExcelCsv, checkCsvReadiness, CSV_COLUMNS, plainSig } from '../../src/modules/permeability/export/csv';
import { slopeResult, steadyResult } from '../../src/modules/permeability/domain/calc';
import type { SlopeReading, SteadyReading } from '../../src/modules/permeability/domain/types';
import { sampleSnapshot } from './helpers/sample';

/** 簡単な CSV 読み取り（引用符対応）。取込マクロと同じ規則 */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\r' && text[i + 1] === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; }
    else field += ch;
  }
  return rows;
}

describe('Excel 取込用 CSV', () => {
  const text = buildExcelCsv(sampleSnapshot());
  const rows = parseCsv(text.replace(/^﻿/, ''));
  const header = rows[0];
  const col = (r: string[], name: (typeof CSV_COLUMNS)[number]) => r[header.indexOf(name)];
  const snap = sampleSnapshot();
  const slopeK = (slopeResult(snap.tests[0].test.conditions!, snap.tests[0].readings as SlopeReading[], snap.tests[0].test.slopePointIds) as { ok: true; value: { k: number } }).value.k;
  const steadyK = (steadyResult(snap.tests[1].test.conditions!, snap.tests[1].readings as SteadyReading[], snap.tests[1].test.steadyReadingId) as { ok: true; value: { k: number } }).value.k;

  it('UTF-8 BOM・CRLF・見出し行・記録のある試験だけ（1 行 1 記録）', () => {
    expect(text.startsWith('﻿')).toBe(true);
    expect(text.endsWith('\r\n')).toBe(true);
    expect(text.replace(/\r\n/g, '')).not.toMatch(/\n/);
    expect(header).toEqual([...CSV_COLUMNS]);
    expect(rows.length).toBe(1 + 5 + 2);
    expect(rows.every((r) => r.length === CSV_COLUMNS.length)).toBe(true);
  });

  it('直線勾配法：条件・GL 換算・計算に使う 2 点（経過時間の順）が入る', () => {
    const r = rows[1];
    expect([col(r, 'Method'), col(r, 'Operation'), col(r, 'SectionTopM'), col(r, 'SectionBottomM'), col(r, 'PipeTopM')]).toEqual(['直線勾配法', '汲み上げ（回復）', '4.00', '5.00', '1.10']);
    expect([col(r, 'ProjectName'), col(r, 'Tester'), col(r, 'Weather'), col(r, 'UpperSeparationM')]).toEqual(['テスト調査', '', '晴れ', '']);
    expect([col(r, 'BoreDiameterM'), col(r, 'EquivalentDiameterM'), col(r, 'EquilibriumGLM'), col(r, 'Aquitard')]).toEqual(['0.086', '0.096', '-0.300', '0']);
    expect([col(r, 'T1Sec'), col(r, 'S1M'), col(r, 'T2Sec'), col(r, 'S2M')]).toEqual(['0', '4.390', '40', '4.370']);
    expect([col(r, 'ElapsedSec'), col(r, 'ReadingFromPipeM'), col(r, 'LevelGLM'), col(r, 'DrawdownM'), col(r, 'UsedForK')]).toEqual(['0', '5.790', '-4.690', '4.390', '1']);
    expect(rows.slice(1, 6).map((x) => col(x, 'UsedForK'))).toEqual(['1', '0', '0', '0', '1']);
    expect(col(r, 'KMs')).toBe(plainSig(slopeK));
    expect(col(r, 'KMs')).toMatch(/^0\.0+\d{1,6}$/);
    expect(col(r, 'Notes')).toBe('砂礫, 透明'); // カンマを含む値は引用符で囲まれ、正しく読める
  });

  it('定常法：V と t をそのまま出し、定常時の記録の値を入れる', () => {
    const r = rows[7];
    expect([col(r, 'Method'), col(r, 'Operation'), col(r, 'Step'), col(r, 'VolumeM3'), col(r, 'DurationSec')]).toEqual(['定常法', '揚水', '1', '0.00591', '15.00']);
    expect([col(r, 'SteadyVolumeM3'), col(r, 'SteadyDurationSec'), col(r, 'SteadyLevelGLM'), col(r, 'S0M')]).toEqual(['0.00591', '15.00', '-2.890', '0.440']);
    expect(col(r, 'ElapsedSec')).toBe('');
    expect(col(r, 'KMs')).toBe(plainSig(steadyK));
  });

  it('出力前の確認：k が出ない試験・未終了・記録のない試験を知らせる', () => {
    const snap = sampleSnapshot();
    snap.tests[1].test.steadyReadingId = null;
    const check = checkCsvReadiness(snap);
    expect(check.errors).toEqual([]);
    expect([check.testCount, check.readingCount]).toEqual([2, 7]);
    expect(check.notes.join('\n')).toContain('定常状態の記録を選んでください');
    expect(check.notes.join('\n')).toContain('試験 2（BV-1');
    const empty = sampleSnapshot();
    for (const t of empty.tests) t.readings = [];
    expect(checkCsvReadiness(empty).errors).toEqual(['記録のある試験がありません。']);
  });
});

import { validateLikeMacro, parseCsvLikeMacro } from './helpers/importRules';

describe('取込マクロの規則（PermeabilityImport.bas を移植）', () => {
  it('アプリが出力した CSV は取り込める', () => {
    expect(validateLikeMacro(buildExcelCsv(sampleSnapshot()))).toEqual([]);
  });

  it('改行やカンマ・引用符を含む備考も 1 つの欄として読める', () => {
    const snap = sampleSnapshot();
    snap.tests[0].test.conditions!.notes = '1 行目, "砂礫"\n2 行目';
    const text = buildExcelCsv(snap);
    expect(validateLikeMacro(text)).toEqual([]);
    const rows = parseCsvLikeMacro(text);
    expect(rows[1][CSV_COLUMNS.indexOf('Notes')]).toBe('1 行目, "砂礫"\n2 行目');
  });

  it('列が足りない・数値でない・記録 No. の重複を拒否する', () => {
    const text = buildExcelCsv(sampleSnapshot());
    expect(validateLikeMacro(text.replace('TestID,', 'Test,'))[0]).toContain('足りない列');
    expect(validateLikeMacro(text.replace(',5.790,', ',5,790,')).join()).toContain('列の数');
    const lines = text.split('\r\n');
    expect(validateLikeMacro([...lines.slice(0, 2), lines[1], ...lines.slice(2)].join('\r\n')).join()).toContain('重複');
    expect(validateLikeMacro(text.replace(',4.390,', ',4.39x,')).join()).toContain('数値ではありません');
  });
});

describe('透水係数の書き方', () => {
  it('有効数字 6 桁・指数なし', () => {
    expect(plainSig(4.128656695e-7)).toBe('0.000000412866');
    expect(plainSig(0.00453)).toBe('0.00453');
    expect(plainSig(1.5)).toBe('1.5');
  });
});

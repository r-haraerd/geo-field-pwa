import { drawdownM, slopeResult, steadyResult } from '../domain/calc';
import {
  operationLabel, TIMING_LABEL, testLabel,
  type ProjectSnapshot, type Reading, type SlopeReading, type SteadyReading, type Test,
} from '../domain/types';
import { formatScaled } from '../domain/validation';

/**
 * Excel 取込用 CSV（0520_現場透水試験_現場データ取込.xlsm の「現場データ取込」ボタン用）。
 *
 * 1 行 = 記録 1 件。試験の条件と、透水係数の計算に使う値（直線勾配法の 2 点・定常法の定常時の記録）は
 * 同じ試験の行に繰り返して入れる。透水係数 k（KMs、m/s）はアプリで計算した値（4 通りの式。定常法は定常状態に選んだ記録から）。
 * 取込マクロは試験ごとに透水係数一覧表へ 1 行（孔番・試験区間・試験方法・透水係数）を書く。
 *
 * - UTF-8（BOM 付き）・CRLF。1 ファイル = 1 案件。記録のある試験だけを出力する
 * - 数値は保存単位の整数から文字列で作る（m・m³・秒。浮動小数点の誤差を出さない）
 * - 列を変えるときは取込マクロ（excel/PermeabilityImport.bas）と tests/csv.test.ts も直すこと
 */
export const CSV_COLUMNS = [
  'TestID', 'ProjectNumber', 'ProjectName', 'Tester', 'TestNumber', 'HoleName', 'TestDate', 'Weather', 'Method', 'Operation',
  'SectionTopM', 'SectionBottomM', 'PipeTopM', 'UpperSeparationM', 'LowerSeparationM',
  'BoreDiameterM', 'PipeInnerDiameterM', 'EquivalentDiameterM',
  'EquilibriumTiming', 'EquilibriumGLM', 'Aquitard',
  'T1Sec', 'S1M', 'T2Sec', 'S2M', 'SteadyVolumeM3', 'SteadyDurationSec', 'SteadyLevelGLM', 'S0M', 'KMs',
  'ReadingID', 'Sequence', 'ElapsedSec', 'Step', 'VolumeM3', 'DurationSec', 'ReadingFromPipeM', 'LevelGLM', 'DrawdownM',
  'UsedForK', 'RecordedAt', 'Notes',
] as const;

export const METHOD_CSV: Record<NonNullable<Test['method']>, string> = { slope: '直線勾配法', steady: '定常法' };

const BOM = '﻿';
const NEWLINE = '\r\n';

const m3 = (mm: number | null) => formatScaled(mm, 3, 3);
const d4 = (tenth: number | null) => formatScaled(tenth, 4, 3);

export function buildExcelCsv(snapshot: ProjectSnapshot): string {
  const lines: string[] = [CSV_COLUMNS.join(',')];
  // データシートの見出し（調査件名・試験者）。電子納品情報があればそれを使う
  const surveyTitle = snapshot.project.delivery?.surveyTitle || snapshot.project.projectName;
  const tester = snapshot.project.delivery?.testerName ?? '';
  for (const { test, readings } of snapshot.tests) {
    const c = test.conditions;
    if (!c || !test.method || readings.length === 0) continue;
    const h0 = c.equilibriumReadingMm === null ? null : c.pipeTopMm - c.equilibriumReadingMm;
    // 透水係数の計算に使う値（選択がなければ空欄）
    let t1 = '', s1 = '', t2 = '', s2 = '', vol = '', dur = '', level = '', s0 = '', k = '';
    const used = new Set<string>();
    if (test.method === 'slope') {
      const r = slopeResult(c, readings as SlopeReading[], test.slopePointIds);
      if (r.ok) {
        const [p, q] = (test.slopePointIds!.map((id) => readings.find((x) => x.id === id)) as SlopeReading[]).sort((a, b) => a.elapsedSec - b.elapsedSec);
        t1 = String(p.elapsedSec); s1 = m3(Math.abs(p.readingMm - c.equilibriumReadingMm!));
        t2 = String(q.elapsedSec); s2 = m3(Math.abs(q.readingMm - c.equilibriumReadingMm!));
        used.add(p.id); used.add(q.id);
        k = plainSig(r.value.k);
      }
    } else {
      const r = steadyResult(c, readings as SteadyReading[], test.steadyReadingId);
      if (r.ok) {
        const x = readings.find((y) => y.id === test.steadyReadingId) as SteadyReading;
        vol = formatScaled(x.volumeMl, 6); dur = formatScaled(x.durationCs, 2, 2);
        level = m3(c.pipeTopMm - x.readingMm); s0 = m3(Math.abs(x.readingMm - c.equilibriumReadingMm!));
        used.add(x.id);
        k = plainSig(r.value.k);
      }
    }
    for (const r of readings) {
      const s = drawdownM(c, r.readingMm);
      lines.push([
        test.id, snapshot.project.projectNumber, surveyTitle, tester, test.testNumber, c.holeName, c.testDate, c.weather,
        METHOD_CSV[test.method], operationLabel(test.method, c.operation),
        formatScaled(c.sectionTopMm, 3, 2), formatScaled(c.sectionBottomMm, 3, 2), formatScaled(c.pipeTopMm, 3, 2),
        formatScaled(c.upperSeparationMm, 3, 2), formatScaled(c.lowerSeparationMm, 3, 2),
        d4(c.boreDiameterTenthMm), d4(c.pipeInnerDiameterTenthMm), d4(c.equivalentDiameterTenthMm),
        TIMING_LABEL[c.equilibriumTiming], m3(h0), c.aquitardNearby ? 1 : 0,
        t1, s1, t2, s2, vol, dur, level, s0, k,
        r.id, r.sequence,
        r.kind === 'slope' ? r.elapsedSec : '',
        r.kind === 'steady' ? r.step : '',
        r.kind === 'steady' ? formatScaled(r.volumeMl, 6) : '',
        r.kind === 'steady' ? formatScaled(r.durationCs, 2, 2) : '',
        m3(r.readingMm), m3(c.pipeTopMm - r.readingMm), s === null ? '' : s.toFixed(3),
        used.has(r.id) ? 1 : 0, formatLocalDateTime(r.recordedAt), c.notes,
      ].map(csvField).join(','));
    }
  }
  return BOM + lines.join(NEWLINE) + NEWLINE;
}

/**
 * 有効数字 6 桁を指数なしの小数で（例：4.12866e-7 → "0.000000412866"）。
 * 取込マクロは地域設定に左右されない「数字と小数点だけ」の形式で読む
 */
export function plainSig(value: number, digits = 6): string {
  if (!Number.isFinite(value) || value === 0) return '0';
  const rounded = Number(value.toPrecision(digits));
  const decimals = Math.max(0, digits - 1 - Math.floor(Math.log10(Math.abs(rounded))));
  return rounded.toFixed(Math.min(decimals, 100)).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
}

/** カンマ・引用符・改行を含む値だけ引用符で囲む */
export function csvField(value: string | number): string {
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** 端末のローカル時刻で "2026-09-30 09:10:00" */
export function formatLocalDateTime(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export interface CsvReadiness {
  /** 1 つでもあれば CSV を出力しない */
  errors: string[];
  /** 出力はできるが知っておくべきこと */
  notes: string[];
  testCount: number;
  readingCount: number;
}

/** 出力前の確認。記録のある試験が 1 つもなければ出力しない。k が計算できない試験は知らせる */
export function checkCsvReadiness(snapshot: ProjectSnapshot): CsvReadiness {
  const errors: string[] = [];
  const notes: string[] = [];
  const withData = snapshot.tests.filter(({ test, readings }) => test.conditions && test.method && readings.length > 0);
  const readingCount = withData.reduce((sum, t) => sum + t.readings.length, 0);
  if (withData.length === 0) errors.push('記録のある試験がありません。');
  for (const { test, readings } of snapshot.tests) {
    const name = `試験 ${test.testNumber}（${testLabel(test)}）`;
    if (!test.conditions || readings.length === 0) continue;
    const reason = kProblem(test, readings);
    if (reason) notes.push(`${name}：透水係数は空欄になります（${reason}）。`);
    if (test.status === 'active') notes.push(`${name} は終了していません（ここまでの記録を出力します）。`);
  }
  const empty = snapshot.tests.filter(({ test, readings }) => test.conditions && readings.length === 0);
  if (empty.length > 0) notes.push(`記録のない試験（${empty.map(({ test }) => `試験 ${test.testNumber}`).join('、')}）は出力しません。`);
  return { errors, notes, testCount: withData.length, readingCount };
}

function kProblem(test: Test, readings: Reading[]): string | null {
  const c = test.conditions!;
  const r = test.method === 'slope'
    ? slopeResult(c, readings as SlopeReading[], test.slopePointIds)
    : steadyResult(c, readings as SteadyReading[], test.steadyReadingId);
  return r.ok ? null : r.reason;
}

// 透水係数の計算（JGS 1314）。式は原位置-BASE/Win B1314 の操作説明書に合わせる。
// 入力は保存単位（mm・0.1 mm・mL・0.01 秒）の整数、出力は m・m³/s・m/s の実数。
// 計算値は保存しない（保存するのは測定値だけ。表示・出力のたびにここで計算する）。

import type { SlopeReading, SteadyReading, TestConditions } from './types';

/** 管口からの読み（mm）を GL 基準の水位（m、上が正）にする */
export function levelGlM(pipeTopMm: number, readingMm: number): number {
  return (pipeTopMm - readingMm) / 1000;
}

/** 試験区間の長さ L（m） */
export function sectionLengthM(c: Pick<TestConditions, 'sectionTopMm' | 'sectionBottomMm'>): number {
  return (c.sectionBottomMm - c.sectionTopMm) / 1000;
}

/** 平衡水位 h0（GL 基準、m）。未入力なら null */
export function equilibriumGlM(c: Pick<TestConditions, 'pipeTopMm' | 'equilibriumReadingMm'>): number | null {
  return c.equilibriumReadingMm === null ? null : levelGlM(c.pipeTopMm, c.equilibriumReadingMm);
}

/** 水位差 s = |h0 − h|（m）。mm 単位で差をとってから換算し、丸め誤差を出さない */
export function drawdownM(c: Pick<TestConditions, 'equilibriumReadingMm'>, readingMm: number): number | null {
  return c.equilibriumReadingMm === null ? null : Math.abs(readingMm - c.equilibriumReadingMm) / 1000;
}

/**
 * 形状係数 F（log の部分）。
 * L/D ≧ 4 と難透水層の有無で 4 通り（B1314 操作説明書 p.17・p.21）。
 * 定常法の L/D<4 は ln、それ以外は常用対数を使う。
 */
function shapeTerm(L: number, D: number, aquitard: boolean, natural: boolean): number {
  const r = L / D;
  const log = natural ? Math.log : Math.log10;
  if (r >= 4) return Math.log10(aquitard ? (4 * L) / D : (2 * L) / D);
  return aquitard ? log(2 * r + Math.sqrt(1 + (2 * r) ** 2)) : log(r + Math.sqrt(1 + r ** 2));
}

export interface Geometry {
  L: number;
  D: number;
  ratio: number;
  /** L/D < 4 のときは式が変わり、結果は参考値扱い */
  shortSection: boolean;
}

export function geometryOf(c: TestConditions): Geometry | null {
  const L = sectionLengthM(c);
  const D = c.boreDiameterTenthMm / 10000;
  if (!(L > 0) || !(D > 0)) return null;
  return { L, D, ratio: L / D, shortSection: L / D < 4 };
}

// ---------------------------------------------------------------------------
// 非定常法（直線勾配法）
// ---------------------------------------------------------------------------

export interface SlopeRow {
  reading: SlopeReading;
  levelGlM: number;
  /** 平衡水位が未入力なら null */
  drawdownM: number | null;
}

export function slopeRows(c: TestConditions, readings: SlopeReading[]): SlopeRow[] {
  return readings.map((r) => ({ reading: r, levelGlM: levelGlM(c.pipeTopMm, r.readingMm), drawdownM: drawdownM(c, r.readingMm) }));
}

/** 試験開始水位差 sp：経過時間 0 の記録（なければ最初の記録）の水位差 */
export function initialDrawdownM(c: TestConditions, readings: SlopeReading[]): number | null {
  if (readings.length === 0) return null;
  const first = readings.reduce((a, b) => (b.elapsedSec < a.elapsedSec ? b : a));
  return drawdownM(c, first.readingMm);
}

export interface SlopeResult {
  t1: number;
  t2: number;
  s1: number;
  s2: number;
  /** 直線勾配 a（1/s） */
  a: number;
  /** 透水係数 k（m/s） */
  k: number;
  geometry: Geometry;
}

export type CalcOutcome<T> = { ok: true; value: T } | { ok: false; reason: string };

/** a = log(s1/s2)/(t2−t1)、k = (2.3·de)²/(8L)·F·a */
export function slopeResult(c: TestConditions, readings: SlopeReading[], pointIds: [string, string] | null): CalcOutcome<SlopeResult> {
  if (c.equilibriumReadingMm === null) return { ok: false, reason: '平衡水位が未入力です' };
  const geometry = geometryOf(c);
  if (!geometry) return { ok: false, reason: '試験区間の長さと孔径を確認してください' };
  if (c.equivalentDiameterTenthMm === null) return { ok: false, reason: '等価内径 de が未入力です' };
  if (!pointIds) return { ok: false, reason: '直線上の 2 点を選んでください' };
  const picked = pointIds.map((id) => readings.find((r) => r.id === id));
  if (picked.some((r) => !r)) return { ok: false, reason: '選んだ点の記録が見つかりません。選び直してください' };
  const [p, q] = (picked as SlopeReading[]).sort((x, y) => x.elapsedSec - y.elapsedSec);
  if (p.elapsedSec === q.elapsedSec) return { ok: false, reason: '経過時間の異なる 2 点を選んでください' };
  const s1 = drawdownM(c, p.readingMm)!;
  const s2 = drawdownM(c, q.readingMm)!;
  if (!(s1 > 0) || !(s2 > 0)) return { ok: false, reason: '水位差が 0 の点は選べません' };
  const a = Math.log10(s1 / s2) / (q.elapsedSec - p.elapsedSec);
  const de = c.equivalentDiameterTenthMm / 10000;
  const k = ((2.3 * de) ** 2 / (8 * geometry.L)) * shapeTerm(geometry.L, geometry.D, c.aquitardNearby, false) * a;
  return { ok: true, value: { t1: p.elapsedSec, t2: q.elapsedSec, s1, s2, a, k, geometry } };
}

// ---------------------------------------------------------------------------
// 定常法
// ---------------------------------------------------------------------------

/** 流量 Q = V/t（m³/s） */
export function flowM3s(r: Pick<SteadyReading, 'volumeMl' | 'durationCs'>): number {
  return r.volumeMl / 1_000_000 / (r.durationCs / 100);
}

export interface SteadyRow {
  reading: SteadyReading;
  flowM3s: number;
  levelGlM: number;
  drawdownM: number | null;
}

export function steadyRows(c: TestConditions, readings: SteadyReading[]): SteadyRow[] {
  return readings.map((r) => ({
    reading: r, flowM3s: flowM3s(r), levelGlM: levelGlM(c.pipeTopMm, r.readingMm), drawdownM: drawdownM(c, r.readingMm),
  }));
}

/**
 * 定常法の透水係数。
 * L/D≧4：k = 2.3·Q0/(2π·s0·L)·log(2L/D または 4L/D)、L/D<4：k = Q0/(2π·s0·L)·ln(…)
 */
export function steadyK(Q0: number, s0: number, geometry: Geometry, aquitard: boolean): number {
  const base = Q0 / (2 * Math.PI * s0 * geometry.L);
  return geometry.shortSection
    ? base * shapeTerm(geometry.L, geometry.D, aquitard, true)
    : 2.3 * base * shapeTerm(geometry.L, geometry.D, aquitard, false);
}

export interface SteadyResult {
  Q0: number;
  levelGlM: number;
  s0: number;
  k: number;
  geometry: Geometry;
}

/** 定常状態に選んだ記録 1 件から求める（原位置-BASE の「定常時の流量等の指定」と同じ） */
export function steadyResult(c: TestConditions, readings: SteadyReading[], steadyId: string | null): CalcOutcome<SteadyResult> {
  if (c.equilibriumReadingMm === null) return { ok: false, reason: '平衡水位が未入力です' };
  const geometry = geometryOf(c);
  if (!geometry) return { ok: false, reason: '試験区間の長さと孔径を確認してください' };
  if (!steadyId) return { ok: false, reason: '定常状態の記録を選んでください' };
  const r = readings.find((x) => x.id === steadyId);
  if (!r) return { ok: false, reason: '選んだ記録が見つかりません。選び直してください' };
  const s0 = drawdownM(c, r.readingMm)!;
  if (!(s0 > 0)) return { ok: false, reason: '水位差が 0 の記録は選べません' };
  const Q0 = flowM3s(r);
  return { ok: true, value: { Q0, levelGlM: levelGlM(c.pipeTopMm, r.readingMm), s0, k: steadyK(Q0, s0, geometry, c.aquitardNearby), geometry } };
}

export interface StepSummary {
  step: number;
  count: number;
  /** 平均流量 Qav */
  flowM3s: number;
  /** 平均水位 h1av（GL 基準） */
  levelGlM: number;
  s: number | null;
  k: number | null;
}

/** 社内様式（段階ごとに平均 → 段階ごとの k → 平均 k）の参考値 */
export function steadyStepSummaries(c: TestConditions, readings: SteadyReading[]): { steps: StepSummary[]; meanK: number | null } {
  const geometry = geometryOf(c);
  const byStep = new Map<number, SteadyReading[]>();
  for (const r of readings) byStep.set(r.step, [...(byStep.get(r.step) ?? []), r]);
  const steps = [...byStep.entries()].sort(([a], [b]) => a - b).map(([step, rs]): StepSummary => {
    const flow = rs.reduce((sum, r) => sum + flowM3s(r), 0) / rs.length;
    const readingAvgMm = rs.reduce((sum, r) => sum + r.readingMm, 0) / rs.length;
    const s = c.equilibriumReadingMm === null ? null : Math.abs(readingAvgMm - c.equilibriumReadingMm) / 1000;
    const k = s && s > 0 && geometry ? steadyK(flow, s, geometry, c.aquitardNearby) : null;
    return { step, count: rs.length, flowM3s: flow, levelGlM: (c.pipeTopMm - readingAvgMm) / 1000, s, k };
  });
  const ks = steps.map((s) => s.k).filter((k): k is number => k !== null);
  return { steps, meanK: ks.length > 0 ? ks.reduce((a, b) => a + b, 0) / ks.length : null };
}

/** 4.53E-004 のような表示（有効数字 3 桁） */
export function formatSci(value: number, digits = 3): string {
  if (!Number.isFinite(value)) return '―';
  const [mant, exp] = value.toExponential(digits - 1).split('e');
  const e = Number(exp);
  return `${mant}×10${e < 0 ? '⁻' : ''}${String(Math.abs(e)).split('').map((d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(d)]).join('')}`;
}

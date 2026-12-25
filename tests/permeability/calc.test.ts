import { describe, expect, it } from 'vitest';
import {
  flowM3s, initialDrawdownM, slopeResult, slopeRows, steadyResult, steadyStepSummaries,
} from '../../src/modules/permeability/domain/calc';
import type { SlopeReading, SteadyReading, TestConditions } from '../../src/modules/permeability/domain/types';

const base: TestConditions = {
  holeName: 'BV-1', testDate: '2026-10-09', weather: '晴れ', operation: 'withdraw',
  sectionTopMm: 4000, sectionBottomMm: 5000, pipeTopMm: 1100, upperSeparationMm: null, lowerSeparationMm: null,
  boreDiameterTenthMm: 860, pipeInnerDiameterTenthMm: 960, equivalentDiameterTenthMm: 960,
  equilibriumTiming: 'before', equilibriumReadingMm: 1400, aquitardNearby: false, notes: '',
};

let seq = 0;
const slope = (elapsedSec: number, levelGlM: number): SlopeReading => ({
  kind: 'slope', id: `r${++seq}`, projectId: 'p', testId: 't', sequence: seq, elapsedSec,
  // 学習用データは GL 基準の水位なので、管口（GL+1.10）からの読みに戻す
  readingMm: Math.round((1.1 - levelGlM) * 1000), recordedAt: '', updatedAt: '',
});

describe('非定常法（直線勾配法）：学習用データ「直線勾配法1」と同じ値になる', () => {
  const readings = [slope(0, -4.69), slope(10, -4.68), slope(20, -4.68), slope(30, -4.68), slope(40, -4.67)];

  it('管口からの読みを GL の水位に直し、水位差 s を出す', () => {
    const rows = slopeRows(base, readings);
    expect(rows.map((r) => r.levelGlM)).toEqual([-4.69, -4.68, -4.68, -4.68, -4.67]);
    expect(rows.map((r) => r.drawdownM)).toEqual([4.39, 4.38, 4.38, 4.38, 4.37]);
    expect(initialDrawdownM(base, readings)).toBe(4.39);
  });

  it('t1=0, t2=40 で a = 4.96E-005, k = 4.13E-007', () => {
    const r = slopeResult(base, readings, [readings[4].id, readings[0].id]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect([r.value.t1, r.value.t2, r.value.s1, r.value.s2]).toEqual([0, 40, 4.39, 4.37]);
    expect(r.value.a.toExponential(2)).toBe('4.96e-5');
    expect(r.value.k.toExponential(2)).toBe('4.13e-7');
  });

  it('点が未選択・平衡水位なし・de なしは理由を返す', () => {
    expect(slopeResult(base, readings, null)).toEqual({ ok: false, reason: '直線上の 2 点を選んでください' });
    expect(slopeResult({ ...base, equilibriumReadingMm: null }, readings, [readings[0].id, readings[1].id]).ok).toBe(false);
    expect(slopeResult({ ...base, equivalentDiameterTenthMm: null }, readings, [readings[0].id, readings[1].id]).ok).toBe(false);
    expect(slopeResult(base, readings, [readings[1].id, readings[2].id]).ok).toBe(true);
  });

  it('難透水層あり・L/D<4 では式が変わる', () => {
    const ids: [string, string] = [readings[0].id, readings[4].id];
    const k0 = (slopeResult(base, readings, ids) as { value: { k: number } }).value.k;
    const kAq = (slopeResult({ ...base, aquitardNearby: true }, readings, ids) as { value: { k: number } }).value.k;
    // log(4L/D)/log(2L/D)
    expect(kAq / k0).toBeCloseTo(Math.log10(4 / 0.086) / Math.log10(2 / 0.086), 10);
    const short = { ...base, sectionBottomMm: 4300 }; // L=0.3, L/D=3.49
    const ks = slopeResult(short, readings, ids);
    expect(ks.ok && ks.value.geometry.shortSection).toBe(true);
    const r = 0.3 / 0.086;
    expect(ks.ok && ks.value.k).toBeCloseTo((2.3 * 0.096) ** 2 / (8 * 0.3) * Math.log10(r + Math.sqrt(1 + r * r)) * Math.log10(4.39 / 4.37) / 40, 15);
  });
});

describe('定常法：学習用データ「定常法1」と同じ値になる', () => {
  const steadyBase: TestConditions = {
    ...base, sectionTopMm: 6000, sectionBottomMm: 7000, boreDiameterTenthMm: 830,
    pipeInnerDiameterTenthMm: null, equivalentDiameterTenthMm: null, equilibriumReadingMm: 3550, // h0 = GL-2.450
  };
  const steady = (id: string, step: number, volumeMl: number, durationCs: number, levelGlM: number): SteadyReading => ({
    kind: 'steady', id, projectId: 'p', testId: 't', sequence: 1, step, volumeMl, durationCs,
    readingMm: Math.round((1.1 - levelGlM) * 1000), recordedAt: '', updatedAt: '',
  });

  it('Q = V/t（m³/s）', () => {
    expect(flowM3s({ volumeMl: 12000, durationCs: 905 })).toBeCloseTo(0.012 / 9.05, 15);
  });

  it('定常時 Q0=3.94E-4, h=-2.890, s0=0.440 で k = 4.53E-004', () => {
    // V = Q·t（学習用データは Q で入力されているので、t=15 秒で同じ Q になる V にする）
    const r = steady('a', 1, 5910, 1500, -2.89);
    const result = steadyResult(steadyBase, [r], 'a');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.Q0).toBeCloseTo(3.94e-4, 12);
    expect(result.value.levelGlM).toBeCloseTo(-2.89, 12);
    expect(result.value.s0).toBeCloseTo(0.44, 12);
    expect(result.value.k.toExponential(2)).toBe('4.53e-4');
  });

  it('社内様式：段階ごとに 3 回の平均 → k の平均（0520_現場透水試験.xlsx と同じ計算）', () => {
    // Excel の記入例（L=0.9, D=0.066, h0=GL-2.57、水位は GL からの深さ）。管口高さ 0 として読み＝深さ
    const c: TestConditions = { ...steadyBase, sectionTopMm: 3000, sectionBottomMm: 3900, pipeTopMm: 0, boreDiameterTenthMm: 660, equilibriumReadingMm: 2570 };
    // 管口高さ 0 なので、GL-2.75 の水位は「管口から 2.75 m」の読み
    const rs = [
      steady('1', 1, 12000, 905, 1.1 - 2.75), steady('2', 1, 11000, 844, 1.1 - 2.75), steady('3', 1, 12000, 908, 1.1 - 2.75),
      steady('4', 2, 11000, 1342, 1.1 - 2.67), steady('5', 2, 12000, 1431, 1.1 - 2.67), steady('6', 2, 12000, 1435, 1.1 - 2.67),
    ];
    expect(rs[0].readingMm).toBe(2750);
    const { steps, meanK } = steadyStepSummaries(c, rs);
    const excelK = (V: number[], t: number[], h: number) => {
      const Q = V.map((v, i) => v / t[i]).reduce((a, b) => a + b) / 3;
      return ((1.15 * Q) / (Math.PI * (h - 2.57) * 0.9)) * Math.log10((2 * 0.9) / 0.066);
    };
    const k1 = excelK([0.012, 0.011, 0.012], [9.05, 8.44, 9.08], 2.75);
    const k2 = excelK([0.011, 0.012, 0.012], [13.42, 14.31, 14.35], 2.67);
    expect(steps.map((s) => s.count)).toEqual([3, 3]);
    expect(steps[0].k!).toBeCloseTo(k1, 12);
    expect(steps[1].k!).toBeCloseTo(k2, 12);
    expect(meanK!).toBeCloseTo((k1 + k2) / 2, 12);
  });
});

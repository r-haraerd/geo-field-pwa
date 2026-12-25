import type { Bore, Hole, Run, Spt, Tube, WaterLevel } from './types';

/** RQD に数えるコアの長さ（cm）。10 cm 以上 */
export const RQD_MIN_CM = 10;

/** 四捨五入（.5 は切り上げ） */
const round = (v: number) => Math.floor(v + 0.5 + 1e-9);

export function sptTotals(spt: Pick<Spt, 'steps'>): { blows: number; penetrationMm: number } {
  return {
    blows: spt.steps.reduce((n, s) => n + s.blows, 0),
    penetrationMm: spt.steps.reduce((n, s) => n + s.penetrationMm, 0),
  };
}

/** 標準貫入試験の下端（mm） */
export function sptEndMm(spt: Spt): number {
  return spt.startCm * 10 + sptTotals(spt).penetrationMm;
}

/** N値の表示。300 mm 入れば "17"、入らなければ "50/250" のように貫入量（mm）を付ける */
export function nValueText(spt: Pick<Spt, 'steps'>): string {
  const { blows, penetrationMm } = sptTotals(spt);
  return penetrationMm === 300 ? String(blows) : `${blows}/${penetrationMm}`;
}

export interface RunResult {
  run: Run;
  topCm: number;
  lengthCm: number;
  /** 標準貫入試験（予備打ちを含む）で進んだ長さ（mm） */
  sptMm: number;
  /** 削孔した長さ（mm）＝ 区間長 − 標準貫入試験で進んだ長さ */
  drilledMm: number;
  /** 削孔速度（cm/h）＝ 削孔した長さ ÷ 削孔時間 */
  speed: number | null;
  /** コア採取率（%）＝ コアの長さ ÷ 区間長 */
  recovery: number | null;
  /** 最大コア長（cm）。棒状コアの記録がなければ 0 */
  maxCoreCm: number;
  /** RQD（%）＝ 10 cm 以上のコアの合計 ÷ 区間長 */
  rqd: number;
}

/** [top, bottom]（mm）のうち、標準貫入試験（予備打ちを含む）と重なる長さ */
export function sptOverlapMm(spts: Spt[], topMm: number, bottomMm: number): number {
  let total = 0;
  let covered = topMm;
  for (const s of [...spts].sort((a, b) => a.startCm - b.startCm)) {
    const from = Math.max(covered, (s.startCm - s.seatingCm) * 10);
    const to = Math.min(bottomMm, sptEndMm(s));
    if (to > from) {
      total += to - from;
      covered = to;
    }
  }
  return total;
}

export function speedOf(drilledMm: number, minutes: number | null): number | null {
  if (!minutes || minutes <= 0 || drilledMm <= 0) return null;
  return round((drilledMm * 6) / minutes); // mm/分 → cm/h
}

/** 掘削した長さ（標準貫入試験で進んだ分を除く）と削孔速度 */
export function drillResult(bottomCm: number, minutes: number | null, topCm: number, spts: Spt[]): { sptMm: number; drilledMm: number; speed: number | null } {
  const sptMm = sptOverlapMm(spts, topCm * 10, bottomCm * 10);
  const drilledMm = (bottomCm - topCm) * 10 - sptMm;
  return { sptMm, drilledMm, speed: speedOf(drilledMm, minutes) };
}

export function runResult(run: Run, topCm: number, spts: Spt[]): RunResult {
  const lengthCm = run.bottomCm - topCm;
  const sound = run.pieces.filter((p) => p >= RQD_MIN_CM).reduce((n, p) => n + p, 0);
  return {
    run, topCm, lengthCm, ...drillResult(run.bottomCm, run.minutes, topCm, spts),
    recovery: run.coreCm === null || lengthCm <= 0 ? null : round((run.coreCm * 100) / lengthCm),
    maxCoreCm: run.pieces.length ? Math.max(...run.pieces) : 0,
    rqd: lengthCm > 0 ? round((sound * 100) / lengthCm) : 0,
  };
}

/** 掘進の全区間の計算結果（深度順） */
export function runResults(hole: Pick<Hole, 'runs' | 'spts'>): RunResult[] {
  const runs = [...hole.runs].sort((a, b) => a.bottomCm - b.bottomCm);
  return runs.map((r, i) => runResult(r, i === 0 ? 0 : runs[i - 1].bottomCm, hole.spts));
}

/** 記録のある一番深い深度（mm）。総削孔長に使う */
export function deepestMm(hole: Pick<Hole, 'runs' | 'spts' | 'days'>): number {
  return Math.max(0, ...hole.runs.map((r) => r.bottomCm * 10), ...hole.spts.map(sptEndMm), ...hole.days.map((d) => d.depthCm * 10));
}

/** 孔内水位（GL からの深さ、cm）＝ 管口からの読み − 管口の高さ */
export function waterDepthCm(w: Pick<WaterLevel, 'readingCm' | 'datumCm'>): number {
  return w.readingCm - w.datumCm;
}

/** 開始・終了時刻の差（分）。日付をまたぐ場合は翌日とみなす。どちらかが空なら null */
export function minutesBetween(start: string, end: string): number | null {
  const parse = (t: string) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(t);
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  const a = parse(start);
  const b = parse(end);
  if (a === null || b === null) return null;
  return b >= a ? b - a : b + 1440 - a;
}

/** 標準地域メッシュ（1 次・2 次・3 次）。緯度経度がそろっていなければ null */
export function meshCodes(lat: { d: string; m: string; s: string }, lon: { d: string; m: string; s: string }): [string, string, string] | null {
  const toDeg = (v: { d: string; m: string; s: string }) => {
    if (!v.d || !v.m || !v.s) return null;
    const deg = Number(v.d) + Number(v.m) / 60 + Number(v.s) / 3600;
    return Number.isFinite(deg) ? deg : null;
  };
  const la = toDeg(lat);
  const lo = toDeg(lon);
  if (la === null || lo === null || la < 20 || la > 46 || lo < 120 || lo > 155) return null;
  const y = la * 1.5 + 1e-10;
  const x = lo - 100 + 1e-10;
  const y1 = Math.floor(y), x1 = Math.floor(x);
  const y2f = (y - y1) * 8, x2f = (x - x1) * 8;
  const y2 = Math.floor(y2f), x2 = Math.floor(x2f);
  return [`${y1}${x1}`, `${y2}${x2}`, `${Math.floor((y2f - y2) * 10)}${Math.floor((x2f - x2) * 10)}`];
}

/**
 * 電子納品の「孔径・孔壁保護」。手で入れた記録があればそれを使い、なければ作業日報のケーシング（径と下端深度）から作る。
 * 同じ径は一番深い日の深度にまとめる。
 */
export function boresOf(hole: Pick<Hole, 'bores' | 'days'>): Array<Omit<Bore, 'id'>> {
  if (hole.bores.length) return hole.bores;
  const byDiameter = new Map<number, number>();
  for (const c of hole.days.flatMap((d) => d.casings)) {
    if (c.diameterMm !== null) byDiameter.set(c.diameterMm, Math.max(byDiameter.get(c.diameterMm) ?? 0, c.bottomCm));
  }
  return [...byDiameter].sort((a, b) => a[1] - b[1]).map(([diameterMm, bottomCm]) => ({ bottomCm, diameterMm, protect: '2', reason: '' }));
}

/** 電子納品の「コアチューブ・ビット」。手で入れた記録がなければ、掘進の刃先種類が変わるところで区切って作る */
export function tubesOf(hole: Pick<Hole, 'tubes' | 'runs'>): Array<Omit<Tube, 'id'>> {
  if (hole.tubes.length) return hole.tubes;
  const out: Array<Omit<Tube, 'id'>> = [];
  for (const r of [...hole.runs].sort((a, b) => a.bottomCm - b.bottomCm)) {
    const bitName = r.bit.trim();
    if (!bitName) continue;
    const last = out[out.length - 1];
    if (last?.bitName === bitName) last.bottomCm = r.bottomCm;
    else out.push({ bottomCm: r.bottomCm, tubeName: '', bitName });
  }
  return out;
}

/** 日報の「掘削区間」の始まり（標準貫入試験の終わり）。区間の頭に試験がなければ区間の上端 */
export function drillStartMm(topCm: number, bottomCm: number, spts: Spt[]): number {
  let from = topCm * 10;
  for (const s of [...spts].sort((a, b) => a.startCm - b.startCm)) {
    if ((s.startCm - s.seatingCm) * 10 <= from && sptEndMm(s) > from) from = Math.min(bottomCm * 10, sptEndMm(s));
  }
  return from;
}

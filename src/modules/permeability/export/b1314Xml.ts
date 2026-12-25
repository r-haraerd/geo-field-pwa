import {
  equilibriumGlM, flowM3s, initialDrawdownM, levelGlM, sectionLengthM, slopeResult, steadyResult,
} from '../domain/calc';
import { testLabel, type ProjectSnapshot, type SlopeReading, type SteadyReading, type Test } from '../domain/types';

/**
 * 電子納品「単孔を利用した透水試験データシート交換用データ」（JGS 1314、DTD B1314_04）。
 * 試験（孔番＋試験区間）ごとに 1 ファイル。文字コードは Shift_JIS、改行は CRLF。
 *
 * 形式は、原位置-BASE/Win B1314 が出力した学習用データ（直線勾配法 2・定常法 2）を解析して合わせている。
 * tests/b1314Xml.test.ts で、同じ測定値から元ファイルとバイト単位で同じものができることを確認している。
 *
 * 決まり
 * - 深さ：標題は GL からの深さ（正、小数 2 桁）、試験区間は GL 基準（負、小数 2 桁）。水位は GL 基準で小数 3 桁
 * - 流量 Q = V/t は「3.30E-4」（仮数 2 桁・指数そのまま）、直線勾配・透水係数は「4.13E-007」（指数 3 桁）
 * - 定常法の「経過時間」には各記録の揚水時間（秒）を入れる（学習用データと同じ使い方）
 * - コード：試験方法 1 = 汲み上げ（回復）・揚水、2 = 投入・注水。平衡水位測定 1 = 試験前、2 = 試験後
 * - グラフの軸：データの最小値から始めて 5 目盛で最大値まで入る、1・2・5 × 10ⁿ の最小の目盛間隔
 *   （学習用データで手直しされていない軸と一致）。直線勾配法の log s-t 軸は 3 桁（最大値 = 10 の累乗）
 * - log s-t グラフの直線は、選んだ 2 点を通る直線を軸の範囲で切ったもの
 * - 難透水層の有無は XML には入らない（原位置-BASE では別のファイルに保存される）
 */

export interface DeliveryInfo {
  surveyTitle: string;
  clientName: string;
  contractorName: string;
  testerName: string;
}

/** 軸の目盛（文字列は XML にそのまま書く） */
export interface AxisScale {
  min: string;
  max: string;
  step: string;
  cross: string;
}

/** 原位置-BASE で手直ししたグラフを再現するための指定（通常は使わない。テスト用） */
export interface GraphOverrides {
  time?: AxisScale;
  level?: AxisScale;
  flow?: AxisScale;
  logDrawdown?: AxisScale;
  line?: [string, string];
}

const CRLF = '\r\n';

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** -0 を出さない固定小数 */
function fixed(value: number, digits: number): string {
  const s = value.toFixed(digits);
  return /^-0\.?0*$/.test(s) ? s.slice(1) : s;
}

/** mm → m（小数 digits 桁） */
const mmText = (mm: number, digits: number) => fixed(mm / 1000, digits);
/** 0.1 mm → m（小数 3 桁。0.1 mm の端数は四捨五入） */
const diameterText = (tenth: number | null) => (tenth === null ? '' : fixed(Math.round(tenth / 10) / 1000, 3));

/** 3.30E-4 */
export function flowText(q: number): string {
  const [m, e] = q.toExponential(2).split('e');
  return `${m}E${Number(e)}`;
}

/** 4.13E-007 */
export function sci3(value: number): string {
  const [m, e] = value.toExponential(2).split('e');
  const n = Number(e);
  return `${m}E${n < 0 ? '-' : '+'}${String(Math.abs(n)).padStart(3, '0')}`;
}

/** 2.0E-04（流量軸の目盛） */
function sci1(value: number): string {
  const [m, e] = value.toExponential(1).split('e');
  const n = Number(e);
  return `${m}E${n < 0 ? '-' : '+'}${String(Math.abs(n)).padStart(2, '0')}`;
}

/** 0.01 秒 → 秒（端数がなければ整数） */
function secondsText(cs: number): string {
  return String(cs / 100);
}

/**
 * 軸の目盛：最小値 = floor(データ最小 / 間隔) × 間隔、5 目盛で最大値に届く最小の間隔（1・2・5 × 10ⁿ）
 */
export function linearAxis(values: number[]): { min: number; max: number; step: number; decimals: number } {
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  if (hi === lo) {
    const pad = lo === 0 ? 1 : Math.abs(lo) * 0.1;
    lo -= pad / 2;
    hi += pad / 2;
  }
  let exp = Math.floor(Math.log10((hi - lo) / 5)) - 1;
  for (;;) {
    for (const base of [1, 2, 5]) {
      const decimals = Math.max(0, -exp);
      const step = Number((base * 10 ** exp).toFixed(decimals));
      const min = Number((Math.floor(lo / step + 1e-9) * step).toFixed(decimals));
      const max = Number((min + 5 * step).toFixed(decimals));
      if (max >= hi - 1e-12) return { min, max, step, decimals };
    }
    exp += 1;
  }
}

function decimalAxis(values: number[]): AxisScale {
  const a = linearAxis(values);
  return { min: String(a.min), max: String(a.max), step: String(a.step), cross: String(a.min) };
}

/** 縦軸は上端（最大値）で横軸と交わる */
function verticalAxis(values: number[], format: (v: number) => string): AxisScale {
  const a = linearAxis(values);
  return { min: format(a.min), max: format(a.max), step: format(a.step), cross: format(a.max) };
}

/** log s-t の縦軸：最大値は 10 の累乗、3 桁 */
export function logAxis(values: number[]): { min: number; max: number } {
  const top = Math.max(...values.filter((v) => v > 0), 1e-9);
  const max = 10 ** Math.ceil(Math.log10(top));
  return { min: max / 1000, max };
}

export interface PlannedFile {
  label: string;
  /** ZIP の中の置き場所（孔番ごとのフォルダ）。例 BV-1/TS000001.XML */
  path: string;
  fileName: string;
  index: number;
  problem: string | null;
}

/**
 * 出力する試験とファイル名。電子納品要領（地盤調査）では TSnnnmmm.XML の nnn は常に 000、
 * mmm はボーリング（孔）ごとの試験の連番（原位置-BASE B1314 操作説明書「ファイル形式」）。
 * 孔ごとに 001 から振るので、ZIP の中は孔番ごとのフォルダに分ける。mmm は上端の浅い順
 */
export function planDeliveryFiles(snapshot: ProjectSnapshot): PlannedFile[] {
  const items = snapshot.tests
    .map((t, index) => ({ ...t, index }))
    .filter(({ test, readings }) => test.conditions && test.method && readings.length > 0);
  const holes: string[] = [];
  for (const { test } of items) if (!holes.includes(test.conditions!.holeName)) holes.push(test.conditions!.holeName);
  return items.map(({ test, readings, index }) => {
    const c = test.conditions!;
    const sameHole = items.filter((x) => x.test.conditions!.holeName === c.holeName)
      .sort((a, b) => a.test.conditions!.sectionTopMm - b.test.conditions!.sectionTopMm || a.test.testNumber - b.test.testNumber);
    const fileName = b1314FileName(sameHole.findIndex((x) => x.test.id === test.id) + 1);
    const folder = c.holeName.replace(/[\\/:*?"<>|]/g, '_').trim() || `孔${holes.indexOf(c.holeName) + 1}`;
    return { label: testLabel(test), path: `${folder}/${fileName}`, fileName, index, problem: b1314Problem(test, readings) };
  });
}

export function b1314FileName(testIndex: number): string {
  return `TS000${String(testIndex).padStart(3, '0')}.XML`;
}

/** XML を作れない理由（作れるなら null） */
export function b1314Problem(test: Test, readings: (SlopeReading | SteadyReading)[]): string | null {
  const c = test.conditions;
  if (!c || !test.method) return '試験条件が未入力です';
  if (readings.length === 0) return '記録がありません';
  const r = test.method === 'slope'
    ? slopeResult(c, readings as SlopeReading[], test.slopePointIds)
    : steadyResult(c, readings as SteadyReading[], test.steadyReadingId);
  return r.ok ? null : r.reason;
}

/** 試験 1 件分の XML（文字列。保存時に Shift_JIS に変換する） */
export function buildB1314Xml(info: DeliveryInfo, test: Test, readings: (SlopeReading | SteadyReading)[], overrides: GraphOverrides = {}): string {
  const problem = b1314Problem(test, readings);
  if (problem) throw new Error(`${test.conditions?.holeName ?? ''}：${problem}`);
  const c = test.conditions!;
  const e = (tag: string, value: string | number = '') => `<${tag}>${typeof value === 'string' ? escapeXml(value) : value}</${tag}>`;
  const L = sectionLengthM(c);
  const eqMm = c.equilibriumReadingMm!;
  const levelText = (readingMm: number) => mmText(c.pipeTopMm - readingMm, 3);
  const drawdownText = (readingMm: number) => mmText(Math.abs(readingMm - eqMm), 3);
  const top = mmText(c.sectionTopMm, 2);
  const bottom = mmText(c.sectionBottomMm, 2);
  const neg = (t: string) => (Number(t) === 0 ? t : `-${t}`);
  const operationCode = c.operation === 'withdraw' ? '1' : '2';
  const timingCode = c.equilibriumTiming === 'before' ? '1' : '2';

  const lines: string[] = [
    '<?xml version="1.0" encoding="Shift_JIS"?>',
    '<!DOCTYPE 単孔を利用した透水試験データシート情報 SYSTEM "B1314_04.DTD">',
    '<単孔を利用した透水試験データシート情報  DTD_version="04">',
    '<標題情報 DTD_version="04">',
    e('試験コード', 'B1314'),
    e('試験名称', '単孔を利用した透水試験'),
    e('規格番号'),
    e('基準番号', 'JGS 1314-2012'),
    e('調査件名', info.surveyTitle),
    e('試験開始年月日', c.testDate),
    e('試験終了年月日', c.testDate),
    e('試験者', info.testerName),
    e('調査業者名', info.contractorName),
    e('発注機関名称', info.clientName),
    '<位置情報>',
    e('地点名', c.holeName),
    e('フォルダ名'),
    '<経度>', e('経度_度'), e('経度_分'), e('経度_秒'), '</経度>',
    '<緯度>', e('緯度_度'), e('緯度_分'), e('緯度_秒'), '</緯度>',
    '<経緯度取得方法>', e('経緯度取得方法_コード'), e('経緯度取得方法_説明'), '</経緯度取得方法>',
    e('経緯度読取精度'),
    e('測地系', '00'),
    e('標高'),
    e('上端深度', top),
    e('下端深度', bottom),
    '</位置情報>',
    '</標題情報>',
    '<試験情報>',
  ];

  const common = (p: string) => [
    e(`${p}_試験方法`, operationCode),
    `<${p}_試験区間>`, e(`${p}_上端深度`, neg(top)), e(`${p}_下端深度`, neg(bottom)), `</${p}_試験区間>`,
    e(`${p}_試験区間の長さ`, fixed(L, 2)),
    e(`${p}_平衡水位測定`, timingCode),
    e(`${p}_平衡水位`, fixed(equilibriumGlM(c)!, 3)),
  ];
  const sizes = (p: string) => [
    e(`${p}_管口の高さ`, mmText(c.pipeTopMm, 2)),
    e(`${p}_上部離隔長L1`, c.upperSeparationMm === null ? '' : mmText(c.upperSeparationMm, 2)),
    e(`${p}_下部離隔長L2`, c.lowerSeparationMm === null ? '' : mmText(c.lowerSeparationMm, 2)),
    e(`${p}_試験区間の孔径`, diameterText(c.boreDiameterTenthMm)),
  ];

  if (test.method === 'slope') {
    const rs = readings as SlopeReading[];
    const result = slopeResult(c, rs, test.slopePointIds);
    if (!result.ok) throw new Error(result.reason);
    const { t1, t2, s1, s2, a, k } = result.value;
    lines.push(
      '<直線勾配法>', '<直線勾配法_試験条件>',
      ...common('直線勾配法'),
      e('直線勾配法_試験開始水位差', fixed(initialDrawdownM(c, rs)!, 3)),
      e('直線勾配法_天候', c.weather),
      ...sizes('直線勾配法'),
      e('直線勾配法_測定パイプの内径', diameterText(c.pipeInnerDiameterTenthMm)),
      e('直線勾配法_等価内径', diameterText(c.equivalentDiameterTenthMm)),
      '</直線勾配法_試験条件>',
      e('直線勾配法_試験方法スケッチ'),
      ...rs.flatMap((r) => ['<直線勾配法_試験記録>', e('直線勾配法_経過時間', r.elapsedSec), e('直線勾配法_水位測定管内水位', levelText(r.readingMm)),
        e('直線勾配法_水位差', drawdownText(r.readingMm)), '</直線勾配法_試験記録>']),
      '<直線勾配法_試験結果>', e('t1', t1), e('t2', t2), e('s1', fixed(s1, 3)), e('s2', fixed(s2, 3)),
      e('直線勾配法_直線勾配', sci3(a)), e('直線勾配法_透水係数', sci3(k)), '</直線勾配法_試験結果>',
      '</直線勾配法>',
    );
    const times = rs.map((r) => r.elapsedSec);
    const timeAxis = overrides.time ?? decimalAxis(times);
    const levelAxis = overrides.level ?? verticalAxis(rs.map((r) => levelGlM(c.pipeTopMm, r.readingMm)), (v) => String(v));
    const drawdowns = rs.map((r) => Math.abs(r.readingMm - eqMm) / 1000);
    const log = logAxis(drawdowns);
    const logScale = overrides.logDrawdown ?? { min: log.min.toFixed(6), max: log.max.toFixed(6), step: '', cross: String(log.max) };
    const line = overrides.line ?? slopeLine(t1, s1, a, Number(timeAxis.min), Number(timeAxis.max), Number(logScale.min), Number(logScale.max));
    lines.push(
      ...graph({ no: 1, title: '直線勾配法 h-t 曲線', offsetY: 155, yName: '管内水位',
        xy: rs.map((r) => `${r.elapsedSec},${levelText(r.readingMm)}`),
        x: { title: '経過時間 t (s)', offsets: [6, 22], scale: timeAxis },
        y: { title: '管内水位 h (m)', offsets: [10, 12], scale: levelAxis, useLog: false } }),
      ...graph({ no: 2, title: '直線勾配法 log s-t 曲線', offsetY: 90, yName: '水位差',
        xy: rs.map((r) => `${r.elapsedSec},${drawdownText(r.readingMm)}`),
        x: { title: '経過時間 t (s)', offsets: [7, 20], scale: timeAxis },
        y: { title: '水位差 s (m)', offsets: [13, 13], scale: logScale, useLog: true },
        line }),
    );
  } else {
    const rs = readings as SteadyReading[];
    const result = steadyResult(c, rs, test.steadyReadingId);
    if (!result.ok) throw new Error(result.reason);
    const { Q0, levelGlM: steadyLevel, s0, k } = result.value;
    lines.push(
      '<定常法>', '<定常法_試験条件>',
      ...common('定常法'),
      e('定常法_定常時の流量', flowText(Q0)),
      e('定常法_天候', c.weather),
      ...sizes('定常法'),
      e('定常法_定常時の水位', fixed(steadyLevel, 3)),
      e('定常法_定常時の水位差', fixed(s0, 3)),
      '</定常法_試験条件>',
      e('定常法_試験方法スケッチ'),
      ...rs.flatMap((r) => ['<定常法_試験記録>', e('定常法_経過時間', secondsText(r.durationCs)), e('定常法_流量', flowText(flowM3s(r))),
        e('定常法_水位測定管内水位', levelText(r.readingMm)), e('定常法_水位差', drawdownText(r.readingMm)), '</定常法_試験記録>']),
      '<定常法_試験結果>', e('定常法_透水係数', sci3(k)), '</定常法_試験結果>',
      '</定常法>',
    );
    const times = rs.map((r) => r.durationCs / 100);
    const timeAxis = overrides.time ?? decimalAxis(times);
    const levelAxis = overrides.level ?? verticalAxis(rs.map((r) => levelGlM(c.pipeTopMm, r.readingMm)), (v) => String(v));
    const flowAxis = overrides.flow ?? verticalAxis(rs.map((r) => Number(flowText(flowM3s(r)))), sci1);
    lines.push(
      ...graph({ no: 5, title: '定常法 h-t 曲線', offsetY: 155, yName: '管内水位',
        xy: rs.map((r) => `${secondsText(r.durationCs)},${levelText(r.readingMm)}`),
        x: { title: '経過時間 t (s)', offsets: [6, 22], scale: timeAxis },
        y: { title: '管内水位 h (m)', offsets: [10, 12], scale: levelAxis, useLog: false } }),
      ...graph({ no: 6, title: '定常法 Q-t 曲線', offsetY: 155, yName: '流量',
        xy: rs.map((r) => `${secondsText(r.durationCs)},${flowText(flowM3s(r))}`),
        x: { title: '経過時間 t (s)', offsets: [6, 22], scale: timeAxis },
        y: { title: '流量 Q (m3/s)', offsets: [10, 12], scale: flowAxis, useLog: false } }),
    );
  }
  lines.push('</試験情報>', e('コメント', c.notes), '</単孔を利用した透水試験データシート情報>');
  return lines.join(CRLF) + CRLF;

  function graph(g: {
    no: number; title: string; offsetY: number; yName: string; xy: string[];
    x: { title: string; offsets: [number, number]; scale: AxisScale };
    y: { title: string; offsets: [number, number]; scale: AxisScale; useLog: boolean };
    line?: [string, string];
  }): string[] {
    return [
      '<グラフ DTD_version="04">',
      '<グラフ基本情報>', e('グラフ番号', g.no), e('繰返し番号', 0), e('グラフタイトル', g.title), e('グラフの向き', 0), '</グラフ基本情報>',
      '<グラフの位置>', e('横方向オフセット', 105), e('縦方向オフセット', g.offsetY), e('横方向長さ', 60), e('縦方向長さ', 40), '</グラフの位置>',
      '<外枠線の書式>', e('外枠線の書式_線種', '01'), '</外枠線の書式>',
      '<データ系列>',
      e('データ項目番号', 1), e('X項目名', '経過時間'), e('Y項目名', g.yName), e('データ番号', 1), e('データ名', g.yName),
      ...g.xy.map((v) => e('XY値', v)),
      '<データ系列_点の書式>', e('データ系列_点_スタイル', '03'), '</データ系列_点の書式>',
      '<データ系列_線の書式>', e('データ系列_線_線種', '00'), '</データ系列_線の書式>',
      e('使用するX軸番号', 1), e('使用するY軸番号', 2),
      '</データ系列>',
      ...axis(1, '03', g.x.title, g.x.offsets, g.x.scale, 2, false),
      ...axis(2, '02', g.y.title, g.y.offsets, g.y.scale, 1, g.y.useLog),
      ...(g.line ? ['<線>', e('線_XY', g.line[0]), e('線_XY', g.line[1]), '</線>'] : []),
      '</グラフ>',
    ];
  }

  function axis(no: number, position: string, title: string, offsets: [number, number], s: AxisScale, cross: number, useLog: boolean): string[] {
    return [
      '<軸>', e('軸番号', no), e('軸の位置', position), e('軸オフセット', 0),
      '<軸の書式>', e('軸_線種', '01'), '</軸の書式>',
      '<軸タイトル>', e('タイトル名', title), e('直交方向オフセット', offsets[0]), e('水平方向オフセット', offsets[1]), '</軸タイトル>',
      '<目盛>', e('最小値', s.min), e('最大値', s.max), e('目盛間隔', s.step), e('補助目盛間隔'), e('交差する軸番号', cross),
      e('軸交点', s.cross), e('軸反転', '00'), e('使用する目盛', useLog ? '01' : '00'), '</目盛>',
      '<目盛グリッド>', e('目盛グリッド_線種', '01'), '</目盛グリッド>',
      '<補助目盛グリッド>', e('補助目盛グリッド_線種', '02'), '</補助目盛グリッド>',
      '<目盛ラベル>', e('オフセット', 0), e('表示', '01'), '</目盛ラベル>',
      '</軸>',
    ];
  }
}

/** log s = log s1 − a (t − t1) の直線を、グラフの枠（t：xMin〜xMax、s：yMin〜yMax）で切った 2 点 */
export function slopeLine(t1: number, s1: number, a: number, xMin: number, xMax: number, yMin: number, yMax: number): [string, string] {
  const sAt = (t: number) => s1 * 10 ** (-a * (t - t1));
  const tAt = (s: number) => t1 + Math.log10(s1 / s) / a;
  const clip = (t: number): [number, number] => {
    const s = sAt(t);
    if (s > yMax) return [tAt(yMax), yMax];
    if (s < yMin) return [tAt(yMin), yMin];
    return [t, s];
  };
  const text = ([t, s]: [number, number]) => `${Number(t.toFixed(2))},${fixed(s, 3)}`;
  return [text(clip(xMin)), text(clip(xMax))];
}

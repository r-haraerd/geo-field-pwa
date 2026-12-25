import { encodeShiftJis, findNonShiftJis } from '../../../export/sjis';
import { boresOf, deepestMm, meshCodes, runResults, sptTotals, tubesOf, waterDepthCm } from '../domain/calc';
import type { Hole, Layer, Project, ProjectSnapshot } from '../domain/types';
import { formatDepth, formatScaled } from '../domain/validation';
import { ROCK_CLASS_ITEMS, ROCK_CLASS_ROWS } from './rockClassTable';

/**
 * 電子納品のボーリング交換用データ（BED0400.DTD、Shift_JIS・CRLF）を作る。
 * 形式は社内の過去の電子納品 XML に合わせ、同じ記録から元のファイルと同じものができることを
 * tests/boring/bedXml.test.ts で確認している。
 */

/** スマートフォンの入力で混ざりやすい、Shift_JIS にない記号を同じ意味の文字にそろえる */
export function normalizeForSjis(text: string): string {
  return text.replace(/〜/g, '～').replace(/−/g, '－').replace(/—/g, '―').replace(/‖/g, '∥').replace(/㎥/g, 'm3').replace(/\r\n?/g, '\n');
}

function escapeXml(text: string): string {
  return normalizeForSjis(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** 字下げ付きで XML を組み立てる */
class Writer {
  readonly lines: string[] = [];
  private depth = 0;
  constructor(private prefix = '') {}
  open(tag: string): void {
    this.lines.push(`${'  '.repeat(this.depth++)}<${this.prefix}${tag}>`);
  }
  close(tag: string): void {
    this.lines.push(`${'  '.repeat(--this.depth)}</${this.prefix}${tag}>`);
  }
  /** 値が空なら空要素（<名前 />） */
  value(tag: string, value: string | number): void {
    const text = escapeXml(String(value));
    const name = this.prefix + tag;
    this.lines.push(`${'  '.repeat(this.depth)}${text === '' ? `<${name} />` : `<${name}>${text}</${name}>`}`);
  }
  /** 子の要素名が「親_項目」になる要素。null の項目は出力しない */
  record(tag: string, fields: Array<[string, string | number | null]>): void {
    this.open(tag);
    for (const [key, v] of fields) if (v !== null) this.value(`${tag}_${key}`, v);
    this.close(tag);
  }
}

const orNull = (s: string): string | null => (s.trim() === '' ? null : s.trim());

/** 秒を小数 4 桁・整数部 2 桁にそろえる（"6.767" → "06.7670"） */
function formatSeconds(s: string): string {
  const m = /^(\d+)(?:\.(\d*))?$/.exec(s.trim());
  return m ? `${m[1].padStart(2, '0')}.${(m[2] ?? '').slice(0, 4).padEnd(4, '0')}` : '';
}
/** 読取精度コード＝秒の小数の桁数（末尾の 0 は数えない） */
function secondsPrecision(...values: string[]): number {
  return Math.min(4, Math.max(0, ...values.map((v) => (v.split('.')[1] ?? '').replace(/0+$/, '').length)));
}

export function bedFileName(hole: Hole): string {
  return `BED${String(hole.holeNumber).padStart(4, '0')}.XML`;
}

export function buildBedXml(project: Project, hole: Hole, holeTotal: number): string {
  const x = new Writer();
  const hd = hole.header;
  const dl = project.delivery;
  x.lines.push('<?xml version="1.0" encoding="Shift_JIS"?>', '<!DOCTYPE ボーリング情報 SYSTEM "BED0400.DTD">', '<ボーリング情報 DTD_version="4.00">');
  const body = new Writer();
  const indent = (w: Writer) => w.lines.map((l) => `  ${l}`);

  body.open('基礎情報');
  body.value('適用規格', 'JIS A 0205-2012');
  body.value('適用規格', 'JIS A 0206-2013');
  body.open('公開フラグ');
  body.value('公開フラグ_コード', '1');
  body.value('公開フラグ_備考', '');
  body.close('公開フラグ');
  body.close('基礎情報');

  body.open('標題情報');
  body.open('調査基本情報');
  body.value('調査名', dl?.surveyTitle || project.projectName);
  body.value('調査目的', hd.purpose);
  body.value('調査対象', hd.target);
  body.value('ボーリング名', hole.name);
  body.value('ボーリング総数', holeTotal);
  body.value('ボーリング連番', hole.holeNumber);
  body.close('調査基本情報');
  const hasCoord = Boolean(hd.lat.d && hd.lon.d);
  body.open('経度緯度情報');
  body.value('経度_度', hd.lon.d);
  body.value('経度_分', hasCoord ? hd.lon.m.padStart(2, '0') : '');
  body.value('経度_秒', formatSeconds(hd.lon.s));
  body.value('緯度_度', hd.lat.d);
  body.value('緯度_分', hasCoord ? hd.lat.m.padStart(2, '0') : '');
  body.value('緯度_秒', formatSeconds(hd.lat.s));
  body.value('取得方法コード', hasCoord ? hd.coordMethod : '');
  body.value('読取精度コード', hasCoord ? secondsPrecision(hd.lat.s, hd.lon.s) : '');
  body.value('測地系', '02');
  body.close('経度緯度情報');
  const mesh = meshCodes(hd.lat, hd.lon);
  body.open('調査位置');
  body.value('調査位置住所', hd.address);
  body.value('コード1次', mesh?.[0] ?? '');
  body.value('コード2次', mesh?.[1] ?? '');
  body.value('コード3次', mesh?.[2] ?? '');
  body.close('調査位置');
  body.open('発注機関');
  body.value('発注機関名称', dl?.clientName ?? '');
  body.value('テクリスコード', dl?.clientCode ?? '');
  body.close('発注機関');
  body.record('調査期間', [['開始年月日', hole.days[0]?.date ?? ''], ['終了年月日', hole.days[hole.days.length - 1]?.date ?? '']]);
  body.record('調査会社', [
    ['名称', dl?.contractorName ?? ''], ['TEL', orNull(dl?.contractorTel ?? '')],
    ['主任技師_氏名', orNull(hd.chiefName)], ['主任技師_地質調査技士登録番号', orNull(hd.chiefNo)],
    ['現場代理人_氏名', orNull(hd.agentName)], ['コア鑑定者_氏名', orNull(hd.coreJudgeName)],
    ['ボーリング責任者_氏名', orNull(hd.drillerName)], ['ボーリング責任者_地質調査技士登録番号', orNull(hd.drillerNo)],
  ]);
  body.open('ボーリング基本情報');
  body.value('孔口標高', formatScaled(hd.elevationCm, 2));
  body.value('総削孔長', formatScaled(deepestMm(hole), 3, 2));
  body.value('柱状図様式', hd.logStyle);
  body.value('角度', formatScaled(hd.angle100, 2));
  body.value('地盤勾配', formatScaled(hd.slope100, 2));
  body.close('ボーリング基本情報');
  if (hd.machine) body.record('試錐機', [['名称', hd.machine]]);
  if (hd.engine) body.record('エンジン', [['名称', hd.engine]]);
  if (hd.pump) body.record('ポンプ', [['名称', hd.pump]]);
  body.close('標題情報');

  body.open('コア情報');
  writeCore(body, hole);
  body.close('コア情報');
  return [...x.lines, ...indent(body), '</ボーリング情報>'].join('\r\n');
}

function writeCore(x: Writer, hole: Hole): void {
  const layers = hole.layers;
  const GEO = '工学的地質区分名現場土質名';
  for (const l of layers) {
    x.open(GEO);
    x.value(`${GEO}_下端深度`, formatDepth(l.bottomCm));
    x.value(`${GEO}_${GEO}`, l.name);
    x.value(`${GEO}_${GEO}記号`, l.symbol);
    x.open(`${GEO}_岩石群`);
    x.value(`${GEO}_岩石群コード`, l.rock?.group ?? '1');
    for (const c of l.rock?.codes ?? [null]) {
      x.open(`${GEO}_岩石土コード`);
      for (const slot of ['岩相', '岩石', '変成岩岩相', '変成岩岩石']) x.value(`${GEO}_${slot}`, c?.slot === slot ? c.code : '');
      x.close(`${GEO}_岩石土コード`);
    }
    x.close(`${GEO}_岩石群`);
    x.close(GEO);
  }
  for (const l of layers) {
    if (l.colorChangeCm !== null) {
      x.record('色調', [['下端深度', formatDepth(l.colorChangeCm)], ['色調名', l.color]]);
      x.record('色調', [['下端深度', formatDepth(l.bottomCm)], ['色調名', l.colorAfter]]);
    } else {
      x.record('色調', [['下端深度', formatDepth(l.bottomCm)], ['色調名', l.color]]);
    }
  }
  layers.forEach((l, i) => {
    x.record('観察記事', [
      ['上端深度', formatDepth(i === 0 ? 0 : layers[i - 1].bottomCm)], ['下端深度', formatDepth(l.bottomCm)],
      ['記事', l.note.replace(/\r\n?/g, '\n').replace(/\n/g, '\\n')],
    ]);
  });
  for (const l of layers) x.record('観察記事枠線', [['下端深度', formatDepth(l.bottomCm)]]);

  const steps = ['0_100', '100_200', '200_300'];
  /** 自沈（打撃回数 0）は「00」と書く（電子納品要領。過去の電子納品 XML も同じ） */
  const blowText = (n: number) => (n === 0 ? '00' : n);
  for (const s of hole.spts) {
    const t = sptTotals(s);
    x.record('標準貫入試験', [
      ['開始深度', formatDepth(s.startCm)],
      ...s.steps.flatMap((v, i): Array<[string, string | number]> => [[`${steps[i]}打撃回数`, blowText(v.blows)], [`${steps[i]}貫入量`, v.penetrationMm]]),
      ['合計打撃回数', blowText(t.blows)], ['合計貫入量', t.penetrationMm],
    ]);
  }

  /** 値のある最後の層までを出力する（途中の空欄は空のまま） */
  const upToLast = (has: (l: Layer) => boolean) => layers.slice(0, layers.map(has).lastIndexOf(true) + 1);
  for (const l of upToLast((v) => Boolean(v.density || v.consistency))) {
    x.open('相対密度稠度');
    x.value('相対密度稠度_下端深度', formatDepth(l.bottomCm));
    x.value('相対密度_コード', l.density);
    x.value('相対稠度_コード', l.consistency);
    x.close('相対密度稠度');
  }
  const classes: Array<[string, (l: Layer) => string]> = [
    ['硬軟区分', (l) => l.hardness], ['ボーリングコアの形状区分', (l) => l.coreShape], ['割れ目の状態区分', (l) => l.crack],
    ['風化の程度区分', (l) => l.weathering], ['熱水変質の程度区分', (l) => l.alteration],
  ];
  for (const [tag, get] of classes) {
    for (const l of upToLast((v) => Boolean(get(v)))) x.record(tag, [['下端深度', formatDepth(l.bottomCm)], [tag, orNull(get(l))]]);
  }

  for (const s of hole.samples) {
    x.record('試料採取', [
      ['上端深度', formatDepth(s.topCm)], ['下端深度', formatDepth(s.bottomCm)], ['試料番号', s.sampleNo], ['採取方法コード', s.method],
      ...s.tests.split(/[、,\n]/).map((t) => t.trim()).filter(Boolean).map((t): [string, string] => ['試験名', t]),
    ]);
  }
  for (const w of hole.waters) {
    x.record('孔内水位', [['測定年月日', w.date], ['削孔状況コード', w.status], ['孔内水位', formatDepth(waterDepthCm(w))]]);
  }
  for (const d of hole.days) {
    x.record('削孔工程', [
      ['測定年月日', d.date], ['削孔深度', formatDepth(d.depthCm)], ['ケーシング下端深度', d.casingCm === null ? null : formatDepth(d.casingCm)],
    ]);
  }
  for (const b of boresOf(hole)) {
    x.record('孔径孔壁保護', [
      ['下端深度', formatDepth(b.bottomCm)], ['孔径', b.diameterMm], ['孔壁保護コード', orNull(b.protect)], ['孔壁保護実施理由', orNull(b.reason)],
    ]);
  }

  const runs = runResults(hole);
  const depth = (r: (typeof runs)[number]): [string, string] => ['下端深度', formatDepth(r.run.bottomCm)];
  for (const r of runs) if (r.speed !== null) x.record('削孔速度', [depth(r), ['削孔速度', r.speed]]);
  for (const t of tubesOf(hole)) {
    x.record('コアチューブビット', [['下端深度', formatDepth(t.bottomCm)], ['コアチューブ名', orNull(t.tubeName)], ['ビット名', orNull(t.bitName)]]);
  }
  for (const r of runs) if (r.run.feed10 !== null) x.record('給圧条件', [depth(r), ['給圧', formatScaled(r.run.feed10, 1)]]);
  for (const r of runs) if (r.run.rpm !== null) x.record('回転数', [depth(r), ['回転数', r.run.rpm]]);
  for (const r of runs) {
    const v = r.run;
    if (v.waterPressure10 === null && v.waterFlow === null && v.returnFlow === null) continue;
    x.record('送水条件', [
      depth(r), ['送水圧', formatScaled(v.waterPressure10, 1)], ['送水量', v.waterFlow ?? ''], ['排水量', v.returnFlow ?? ''], ['送水種類コード', v.waterType],
    ]);
  }
  for (const r of runs) if (r.recovery !== null) x.record('コア採取率', [depth(r), ['採取率', r.recovery]]);
  if (hole.header.logStyle === '21' || runs.some((r) => r.run.pieces.length > 0)) {
    for (const r of runs) x.record('最大コア長', [depth(r), ['コア長', r.maxCoreCm]]);
    for (const r of runs) x.record('RQD', [depth(r), ['RQD', r.rqd]]);
  }

  const classed = upToLast((v) => Boolean(v.rockClass));
  if (classed.length > 0) {
    x.open('岩級区分判定表');
    for (const item of ROCK_CLASS_ITEMS) x.value('岩級区分判定表_項目名', item);
    for (const row of ROCK_CLASS_ROWS) {
      x.open('岩級区分判定表_判定');
      x.value('岩級区分判定表_コード', row.code);
      x.value('岩級区分判定表_記号', row.symbol);
      for (const n of row.notes) x.value('岩級区分判定表_説明', n);
      x.close('岩級区分判定表_判定');
    }
    x.close('岩級区分判定表');
    for (const l of classed) x.record('岩級区分', [['下端深度', formatDepth(l.bottomCm)], ['岩級区分', orNull(l.rockClass)]]);
  }
}

export interface XmlCheck {
  /** 出力できない理由 */
  errors: string[];
  /** 出力はできるが、足りない・確かめてほしい点 */
  warnings: string[];
}

export function checkBedXml(snapshot: ProjectSnapshot, hole: Hole): XmlCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  const { project } = snapshot;
  if (hole.layers.length + hole.runs.length + hole.spts.length === 0) errors.push('掘進・標準貫入試験・地層の記録がありません');
  const bad = findNonShiftJis(normalizeForSjis(buildBedXml(project, hole, snapshot.holes.length)));
  if (bad) errors.push(`「${bad}」は電子納品（Shift_JIS）で使えない文字です。別の文字に置き換えてください`);

  const hd = hole.header;
  const missing: string[] = [];
  if (hd.elevationCm === null) missing.push('孔口標高');
  if (!meshCodes(hd.lat, hd.lon)) missing.push('緯度・経度');
  if (!hd.address) missing.push('調査位置');
  if (!hd.purpose) missing.push('調査目的');
  if (!hd.target) missing.push('調査対象');
  if (!project.delivery?.clientName) missing.push('発注機関名称');
  if (!project.delivery?.clientCode) missing.push('発注機関コード');
  if (!hd.machine) missing.push('試錐機');
  if (!hd.drillerName) missing.push('ボーリング責任者（オペレーター）');
  if (hole.days.length === 0) missing.push('作業日（調査期間）');
  if (hole.layers.length === 0) missing.push('地質');
  const noCore = hole.runs.filter((r) => r.coreCm === null).length;
  if (hd.logStyle === '21' && noCore) missing.push(`コア採取率（${noCore} 区間）`);
  if (missing.length) warnings.push(`未入力：${missing.join('、')}`);

  const noMinutes = runResults(hole).filter((r) => r.speed === null).map((r) => formatDepth(r.run.bottomCm));
  if (noMinutes.length) warnings.push(`削孔速度を計算できない区間があります（下端 ${noMinutes.join('、')} m）。削孔時間を入力してください`);
  const noCode = [...new Set(hole.layers.filter((l) => !l.rock).map((l) => l.name))];
  if (noCode.length) warnings.push(`岩石・土コードが空の地層があります（${noCode.join('、')}）。柱状図ソフトで選んでください`);
  const deepest = deepestMm(hole);
  const lastLayer = hole.layers[hole.layers.length - 1];
  if (lastLayer && lastLayer.bottomCm * 10 !== deepest) {
    warnings.push(`一番下の地層の下端（${formatDepth(lastLayer.bottomCm)} m）が総削孔長（${formatScaled(deepest, 3, 2)} m）と違います`);
  }
  if (deepest % 10 !== 0) warnings.push('総削孔長に 1 cm 未満の端数があります');
  return { errors, warnings };
}

export function encodeBedXml(xml: string): Uint8Array<ArrayBuffer> {
  return encodeShiftJis(xml);
}

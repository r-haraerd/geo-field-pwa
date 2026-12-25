// ボーリングのデータモデル。
// 深度・水位・長さは cm、標準貫入試験の貫入量は mm、圧力は 0.1 MPa の整数で保持する（浮動小数点誤差を避けるため）。
// 削孔速度・コア採取率・RQD・N値・孔内水位（GL 換算）などの計算値は保存せず、表示・出力のたびに calc.ts で計算する。

/** 2：掘進に刃先（bit）、作業日報にケーシングの段（casings）を追加 */
export const SCHEMA_VERSION = 2;
export const MAX_HOLES = 50;
export const MAX_HOLE_NAME_LENGTH = 20;

/** ISO 8601 形式（UTC）の日時文字列 */
export type IsoDateTime = string;

export interface Project {
  id: string;
  projectNumber: string;
  projectName: string;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
  lastBackupAt?: IsoDateTime | null;
  /** 電子納品の標題情報（案件で共通） */
  delivery?: DeliveryInfo;
}

export interface DeliveryInfo {
  surveyTitle: string;
  clientName: string;
  /** 発注機関のテクリスコード（8 桁） */
  clientCode: string;
  contractorName: string;
  contractorTel: string;
}

/** 掘進 1 区間（上端は 1 つ前の区間の下端） */
export interface Run {
  id: string;
  bottomCm: number;
  /** 削孔した時間（分）。標準貫入試験や段取りの時間は含めない */
  minutes: number | null;
  /** 開始・終了時刻 "HH:MM"（任意。入れると minutes を計算して入れる） */
  startTime: string;
  endTime: string;
  /** 給圧（0.1 MPa） */
  feed10: number | null;
  rpm: number | null;
  /** 送水圧（0.1 MPa）・送水量・排水量（L/min） */
  waterPressure10: number | null;
  waterFlow: number | null;
  returnFlow: number | null;
  /** 送水種類コード */
  waterType: string;
  /** 刃先種類（DB・MC など）。電子納品の「コアチューブビット」をここから作る */
  bit: string;
  /** 採取したコアの長さ（cm） */
  coreCm: number | null;
  /** 棒状コアの長さ（cm）。最大コア長と RQD の計算に使う */
  pieces: number[];
}

export interface SptStep {
  blows: number;
  penetrationMm: number;
}

/** 標準貫入試験 1 回 */
export interface Spt {
  id: string;
  /** 本打ちの開始深度 */
  startCm: number;
  /** 予備打ちの長さ。この区間も削孔長から差し引く */
  seatingCm: number;
  /** 10 cm ごとの記録（最大 3 段） */
  steps: SptStep[];
}

/** ケーシング 1 段（径と下端深度） */
export interface Casing {
  diameterMm: number | null;
  bottomCm: number;
}

/** 作業日ごとの掘進（削孔工程） */
export interface DayLog {
  id: string;
  date: string;
  depthCm: number;
  /** ケーシング下端深度。casings のうち一番深いもの（なければ null） */
  casingCm: number | null;
  casings: Casing[];
}

/** 孔内水位の測定 1 回 */
export interface WaterLevel {
  id: string;
  date: string;
  /** 削孔状況コード */
  status: string;
  /** 管口（測定の基準点）からの読み（下向き、cm） */
  readingCm: number;
  /** 測定の基準点の高さ（GL から上をプラス、cm） */
  datumCm: number;
}

export interface RockCode {
  /** 岩石群コード（1 単一、2 互層） */
  group: '1' | '2';
  codes: Array<{ slot: '岩相' | '岩石' | '変成岩岩相' | '変成岩岩石'; code: string }>;
}

/** 地層 1 層（上端は 1 つ上の層の下端） */
export interface Layer {
  id: string;
  bottomCm: number;
  name: string;
  symbol: string;
  rock: RockCode | null;
  color: string;
  /** 層の途中で色調が変わる深度と、変わった後の色調（任意） */
  colorChangeCm: number | null;
  colorAfter: string;
  note: string;
  density: string;
  consistency: string;
  hardness: string;
  coreShape: string;
  crack: string;
  weathering: string;
  alteration: string;
  rockClass: string;
}

/** 孔径・孔壁保護 */
export interface Bore {
  id: string;
  bottomCm: number;
  diameterMm: number;
  protect: string;
  reason: string;
}

/** コアチューブ・ビット */
export interface Tube {
  id: string;
  bottomCm: number;
  tubeName: string;
  bitName: string;
}

/** 試料採取 */
export interface Sample {
  id: string;
  topCm: number;
  bottomCm: number;
  sampleNo: string;
  method: string;
  tests: string;
}

/** 柱状図の種類。'12' 土質、'21' 岩盤（社内の過去の電子納品 XML で使っている様式コード） */
export type LogStyle = '12' | '21';

/** 孔の情報（標題情報のうち孔ごとのもの） */
export interface HoleHeader {
  logStyle: LogStyle;
  /** 孔口標高（cm。負もあり） */
  elevationCm: number | null;
  /** 角度・地盤勾配（0.01 度） */
  angle100: number;
  slope100: number;
  purpose: string;
  target: string;
  address: string;
  /** 緯度・経度（度・分・秒）。秒は入力した桁のまま文字列で持つ */
  lat: { d: string; m: string; s: string };
  lon: { d: string; m: string; s: string };
  coordMethod: string;
  machine: string;
  engine: string;
  pump: string;
  chiefName: string;
  chiefNo: string;
  agentName: string;
  coreJudgeName: string;
  drillerName: string;
  drillerNo: string;
}

export type HoleStatus = 'active' | 'finished';

export interface Hole {
  id: string;
  projectId: string;
  /** 1〜。案件内の並び順（ボーリング連番） */
  holeNumber: number;
  name: string;
  status: HoleStatus;
  createdAt: IsoDateTime;
  finishedAt: IsoDateTime | null;
  updatedAt: IsoDateTime;
  /** 取り込んだときのファイル側の更新日時。これと updatedAt が同じなら、この端末では変更していない */
  importedAt: IsoDateTime | null;
  header: HoleHeader;
  runs: Run[];
  spts: Spt[];
  days: DayLog[];
  waters: WaterLevel[];
  layers: Layer[];
  bores: Bore[];
  tubes: Tube[];
  samples: Sample[];
}

export const RECORD_KEYS = ['runs', 'spts', 'days', 'waters', 'layers', 'bores', 'tubes', 'samples'] as const;
export type RecordKey = (typeof RECORD_KEYS)[number];
export type RecordOf<K extends RecordKey> = Hole[K][number];

export interface ProjectSnapshot {
  project: Project;
  /** 並び順 */
  holes: Hole[];
}

export function emptyHeader(): HoleHeader {
  return {
    logStyle: '21', elevationCm: null, angle100: 0, slope100: 0, purpose: '', target: '', address: '',
    lat: { d: '', m: '', s: '' }, lon: { d: '', m: '', s: '' }, coordMethod: '01',
    machine: '', engine: '', pump: '', chiefName: '', chiefNo: '', agentName: '', coreJudgeName: '', drillerName: '', drillerNo: '',
  };
}

/** 旧い形（v1.0.0）の孔に、足りない項目を補う。DB の移行とバックアップの読み込みで使う */
export function upgradeHole(hole: { runs?: unknown; days?: unknown }): void {
  for (const r of Array.isArray(hole.runs) ? hole.runs : []) r.bit ??= '';
  for (const d of Array.isArray(hole.days) ? hole.days : []) d.casings ??= typeof d.casingCm === 'number' ? [{ diameterMm: null, bottomCm: d.casingCm }] : [];
}

export function recordCount(hole: Hole): number {
  return RECORD_KEYS.reduce((n, k) => n + hole[k].length, 0);
}

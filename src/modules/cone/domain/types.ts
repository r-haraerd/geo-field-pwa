// データモデルの型と業務上の定数。
// 深度・貫入量はすべて cm の整数で保持する（浮動小数点誤差を避けるため）。

export const SCHEMA_VERSION = 1;
export const MAX_POINTS = 25;
export const MAX_MEASUREMENTS_PER_POINT = 100;
export const DEFAULT_PENETRATION_CM = 10;
export const RECENT_MEASUREMENT_COUNT = 5;

/** active = 未終了（記録なしなら画面上は「未測定」）、finished = 終了 */
export type PointStatus = 'active' | 'finished';

/** ISO 8601 形式（UTC）の日時文字列 */
export type IsoDateTime = string;

export interface Project {
  id: string;
  projectNumber: string;
  projectName: string;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
  /** 最後に JSON バックアップを保存した日時（未実施なら undefined/null） */
  lastBackupAt?: IsoDateTime | null;
  /**
   * 地点名の頭の文字（例 "K-" → K-1, K-2 …）。未設定なら既定の "K-"。
   * 画面・電子納品 XML・柱状図の表示に使う。Excel 取込用 CSV の PointName は Excel のシート名に合わせて常に "K-n"。
   */
  pointPrefix?: string;
  /**
   * 地点名の付け方。未設定なら 'sequential'。
   * - 'sequential'：頭の文字＋番号（K-1, K-2 …）
   * - 'custom'：地点ごとに自由な名前（pointNames）
   */
  pointNaming?: PointNaming;
  /**
   * 'custom' のときの地点名。添え字 0 が 1 番目の地点（並び順＝Excel の K シートの順）。
   * 名前は「並び順」に付くので、番号の入れ替えでは記録だけが移り、名前はその場に残る。空欄の位置は頭の文字＋番号で表示する。
   */
  pointNames?: string[];
  /** 電子納品 XML の見出しに使う情報（未入力なら undefined） */
  delivery?: {
    surveyTitle: string;
    clientName: string;
    contractorName: string;
    testerName: string;
  };
}

export interface Point {
  id: string;
  projectId: string;
  /** 1～25。地点名（頭の文字＋番号）の番号。Excel 取込は 1 からの連番を要求する */
  pointNumber: number;
  status: PointStatus;
  createdAt: IsoDateTime;
  finishedAt: IsoDateTime | null;
  updatedAt: IsoDateTime;
}

export interface Measurement {
  id: string;
  projectId: string;
  pointId: string;
  /** 地点内の測定順。1 から欠番なし */
  sequence: number;
  blowCount: number;
  penetrationCm: number;
  /** 地点内の貫入量の累計。penetrationCm から常に再計算される派生値 */
  cumulativeDepthCm: number;
  recordedAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

export type PointNaming = 'sequential' | 'custom';

/** 自由な地点名の最大文字数 */
export const MAX_POINT_LABEL_LENGTH = 20;

/** 地点名の頭の文字の既定値 */
export const DEFAULT_POINT_PREFIX = 'K-';
/** 地点名の頭の文字の最大文字数 */
export const MAX_POINT_PREFIX_LENGTH = 10;

/** 案件の地点名の頭の文字（未設定なら "K-"） */
export function pointPrefixOf(project?: { pointPrefix?: string } | null): string {
  return project?.pointPrefix ?? DEFAULT_POINT_PREFIX;
}

/** 地点名は頭の文字と番号から常に導出する（例 "K-" と 3 → "K-3"） */
export function pointNameOf(pointNumber: number, prefix: string = DEFAULT_POINT_PREFIX): string {
  return `${prefix}${pointNumber}`;
}

/** 案件の地点名の付け方（未設定なら連番） */
export function pointNamingOf(project?: { pointNaming?: PointNaming } | null): PointNaming {
  return project?.pointNaming ?? 'sequential';
}

/**
 * 案件での地点の表示名。画面・電子納品 XML・柱状図・Excel 取込（PointLabel 列）で使う。
 * 連番なら頭の文字＋番号、自由な名前なら pointNames の名前（空欄なら頭の文字＋番号）。
 */
export function pointLabelOf(
  project: { pointPrefix?: string; pointNaming?: PointNaming; pointNames?: string[] } | null | undefined,
  pointNumber: number,
): string {
  if (pointNamingOf(project) === 'custom') {
    const name = project?.pointNames?.[pointNumber - 1]?.trim();
    if (name) return name;
  }
  return pointNameOf(pointNumber, pointPrefixOf(project));
}

/**
 * Excel 取込用の地点名。Excel（0540_簡易貫入試験.xlsm）のシート名が K-1〜K-25 で、
 * 取込マクロも "K-" & 番号 でシートを探して検証するため、頭の文字の設定に関係なく常に "K-n"。
 */
export function excelPointNameOf(pointNumber: number): string {
  return `K-${pointNumber}`;
}

/** 案件 1 件分の全データ（出力・バックアップ・復元の単位） */
export interface ProjectSnapshot {
  project: Project;
  /** 地点番号順。各地点の measurements は測定順 */
  points: Array<{ point: Point; measurements: Measurement[] }>;
}

// データモデルの型と業務上の定数。
// 長さ・水位は mm、孔径は 0.1 mm、揚水量は mL、揚水時間は 0.01 秒の整数で保持する（浮動小数点誤差を避けるため）。
// 画面では m・m³・秒で入力・表示し、保存時に換算する。

export const SCHEMA_VERSION = 1;
export const MAX_TESTS = 30;
export const MAX_READINGS_PER_TEST = 200;

/** ISO 8601 形式（UTC）の日時文字列 */
export type IsoDateTime = string;

/** slope = 非定常法（直線勾配法）、steady = 定常法 */
export type TestMethod = 'slope' | 'steady';

/**
 * 水位の動かし方。
 * withdraw = 汲み上げ（回復）／揚水、inject = 投入／注水（試験方法により呼び方が変わる）
 */
export type Operation = 'withdraw' | 'inject';

/** 平衡水位を測った時期 */
export type EquilibriumTiming = 'before' | 'after';

/** active = 未終了（記録なしなら画面上は「未測定」）、finished = 終了 */
export type TestStatus = 'active' | 'finished';

export const METHOD_LABEL: Record<TestMethod, string> = {
  slope: '非定常法（直線勾配法）',
  steady: '定常法',
};

export function operationLabel(method: TestMethod, op: Operation): string {
  if (method === 'steady') return op === 'withdraw' ? '揚水' : '注水';
  return op === 'withdraw' ? '汲み上げ（回復）' : '投入';
}

export const TIMING_LABEL: Record<EquilibriumTiming, string> = { before: '試験前', after: '試験後' };

export interface Project {
  id: string;
  projectNumber: string;
  projectName: string;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
  /** 最後に JSON バックアップを保存した日時（未実施なら undefined/null） */
  lastBackupAt?: IsoDateTime | null;
  /** 電子納品 XML の標題情報（未入力なら undefined） */
  delivery?: {
    surveyTitle: string;
    clientName: string;
    contractorName: string;
    testerName: string;
  };
}

/** 試験条件（試験 1 件ごと。現場で入力する） */
export interface TestConditions {
  /** 孔番（例：R6-No.2）。電子納品の「地点名」 */
  holeName: string;
  /** 試験日 YYYY-MM-DD */
  testDate: string;
  weather: string;
  operation: Operation;
  /** 試験区間の上端・下端の深さ（GL からの深さ、下向きを正、mm） */
  sectionTopMm: number;
  sectionBottomMm: number;
  /** 管口の高さ（GL から上を正、mm。例 GL+1.10 m → 1100） */
  pipeTopMm: number;
  /** 上部離隔長 L1′・下部離隔長 L2′（mm、未測定なら null） */
  upperSeparationMm: number | null;
  lowerSeparationMm: number | null;
  /** 試験区間の孔径 D（0.1 mm） */
  boreDiameterTenthMm: number;
  /** 測定パイプ内径 d・等価内径 de（0.1 mm。直線勾配法のみ） */
  pipeInnerDiameterTenthMm: number | null;
  equivalentDiameterTenthMm: number | null;
  equilibriumTiming: EquilibriumTiming;
  /** 平衡水位の読み（管口からの深さ、mm。試験後に測る場合は後から入力するので null 可） */
  equilibriumReadingMm: number | null;
  /** 近傍に難透水層がある（計算式が変わる） */
  aquitardNearby: boolean;
  notes: string;
}

export interface Test {
  id: string;
  projectId: string;
  /** 1〜n。案件内の試験の番号（試験数量の枠） */
  testNumber: number;
  /** 条件を入力するまで null */
  method: TestMethod | null;
  conditions: TestConditions | null;
  status: TestStatus;
  /** 直線勾配法：直線上の 2 点（記録 ID） */
  slopePointIds: [string, string] | null;
  /** 定常法：定常状態とみなす記録（記録 ID） */
  steadyReadingId: string | null;
  createdAt: IsoDateTime;
  finishedAt: IsoDateTime | null;
  updatedAt: IsoDateTime;
}

interface ReadingBase {
  id: string;
  projectId: string;
  testId: string;
  /** 試験内の記録順。1 から欠番なし */
  sequence: number;
  /** 水位の読み（管口からの深さ、mm） */
  readingMm: number;
  recordedAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

/** 直線勾配法の記録：経過時間と管内水位 */
export interface SlopeReading extends ReadingBase {
  kind: 'slope';
  elapsedSec: number;
}

/** 定常法の記録：一定量（V）を汲み上げる（注入する）のに要した時間（t）と、そのときの水位 */
export interface SteadyReading extends ReadingBase {
  kind: 'steady';
  /** 段階（1 回目・2 回目…）。社内様式の平均計算に使う */
  step: number;
  volumeMl: number;
  durationCs: number;
}

export type Reading = SlopeReading | SteadyReading;

/** 試験の呼び名。条件入力前は「試験 n」 */
export function testLabel(test: Pick<Test, 'testNumber' | 'conditions'>): string {
  const c = test.conditions;
  if (!c) return `試験 ${test.testNumber}`;
  return `${c.holeName}　GL-${formatM(c.sectionTopMm, 2)}〜${formatM(c.sectionBottomMm, 2)} m`;
}

/** mm を m 表示（小数 digits 桁） */
export function formatM(mm: number, digits = 3): string {
  return (mm / 1000).toFixed(digits);
}

/** 案件 1 件分の全データ（出力・バックアップ・復元の単位） */
export interface ProjectSnapshot {
  project: Project;
  /** 試験番号順。各試験の readings は記録順 */
  tests: Array<{ test: Test; readings: Reading[] }>;
}

// 試験条件の検証（画面・復元の両方で使う）。
import type { TestConditions, TestMethod } from './types';
import { isValidDate } from './validation';

/** 条件の矛盾をすべて挙げる。空配列なら保存できる */
export function conditionProblems(method: TestMethod, c: TestConditions): string[] {
  const p: string[] = [];
  if (!c.holeName.trim()) p.push('孔番を入力してください');
  if (!isValidDate(c.testDate)) p.push('試験日を正しく入力してください');
  if (!Number.isSafeInteger(c.sectionTopMm) || c.sectionTopMm < 0) p.push('試験区間の上端深さを確認してください');
  if (!Number.isSafeInteger(c.sectionBottomMm) || c.sectionBottomMm <= c.sectionTopMm) p.push('試験区間の下端は上端より深くしてください');
  if (!Number.isSafeInteger(c.pipeTopMm)) p.push('管口の高さを確認してください');
  if (!Number.isSafeInteger(c.boreDiameterTenthMm) || c.boreDiameterTenthMm <= 0) p.push('試験区間の孔径 D を入力してください');
  for (const [v, label] of [[c.upperSeparationMm, '上部離隔長 L1′'], [c.lowerSeparationMm, '下部離隔長 L2′']] as const) {
    if (v !== null && (!Number.isSafeInteger(v) || v < 0)) p.push(`${label}を確認してください`);
  }
  if (c.equilibriumReadingMm !== null && (!Number.isSafeInteger(c.equilibriumReadingMm) || c.equilibriumReadingMm < 0)) {
    p.push('平衡水位の読みを確認してください');
  }
  if (method === 'slope') {
    if (c.pipeInnerDiameterTenthMm === null || c.pipeInnerDiameterTenthMm <= 0) p.push('測定パイプ内径 d を入力してください');
    if (c.equivalentDiameterTenthMm === null || c.equivalentDiameterTenthMm <= 0) p.push('等価内径 de を入力してください');
  }
  return p;
}

/** 保存はできるが注意したい点 */
export function conditionWarnings(method: TestMethod, c: TestConditions): string[] {
  const w: string[] = [];
  const L = (c.sectionBottomMm - c.sectionTopMm) / 1000;
  const D = c.boreDiameterTenthMm / 10000;
  if (L > 0 && D > 0 && L / D < 4) w.push(`L/D = ${(L / D).toFixed(2)}（4 未満）のため、L/D<4 の式で計算します（参考値扱い）`);
  if (method === 'slope' && c.pipeInnerDiameterTenthMm && c.equivalentDiameterTenthMm && c.equivalentDiameterTenthMm > c.pipeInnerDiameterTenthMm) {
    w.push('等価内径 de が測定パイプ内径 d より大きくなっています。水位計ケーブル等を差し引く場合は d より小さくなります');
  }
  if (c.equilibriumReadingMm === null) w.push('平衡水位が未入力のため、水位差と透水係数はまだ計算できません');
  return w;
}

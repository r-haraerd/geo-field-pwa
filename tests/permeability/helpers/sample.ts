// テスト用の案件（学習用データ「直線勾配法1」「定常法1」と同じ値。見出しは匿名）
import type { ProjectSnapshot, SlopeReading, SteadyReading, TestConditions } from '../../../src/modules/permeability/domain/types';

export const slopeCond: TestConditions = {
  holeName: 'BV-1', testDate: '2026-10-09', weather: '晴れ', operation: 'withdraw',
  sectionTopMm: 4000, sectionBottomMm: 5000, pipeTopMm: 1100, upperSeparationMm: null, lowerSeparationMm: null,
  boreDiameterTenthMm: 860, pipeInnerDiameterTenthMm: 960, equivalentDiameterTenthMm: 960,
  equilibriumTiming: 'before', equilibriumReadingMm: 1400, aquitardNearby: false, notes: '砂礫, 透明',
};
export const steadyCond: TestConditions = {
  ...slopeCond, sectionTopMm: 6000, sectionBottomMm: 7000, boreDiameterTenthMm: 830,
  pipeInnerDiameterTenthMm: null, equivalentDiameterTenthMm: null, equilibriumReadingMm: 3550, notes: '',
};

const at = '2026-10-09T01:00:00.000Z';
const id = (s: string) => `00000000-0000-4000-8000-${s.padStart(12, '0')}`;

export function sampleSnapshot(): ProjectSnapshot {
  const slope: SlopeReading[] = [[0, -4.69], [10, -4.68], [20, -4.68], [30, -4.68], [40, -4.67]].map(([t, h], i) => ({
    kind: 'slope', id: id(`10${i}`), projectId: id('1'), testId: id('11'), sequence: i + 1, elapsedSec: t,
    readingMm: Math.round((1.1 - h) * 1000), recordedAt: at, updatedAt: at,
  }));
  const steady: SteadyReading[] = [[18, 5940, -2.78], [15, 5910, -2.89]].map(([t, v, h], i) => ({
    kind: 'steady', id: id(`20${i}`), projectId: id('1'), testId: id('12'), sequence: i + 1, step: 1,
    volumeMl: v, durationCs: t * 100, readingMm: Math.round((1.1 - h) * 1000), recordedAt: at, updatedAt: at,
  }));
  return {
    project: { id: id('1'), projectNumber: '99999', projectName: 'テスト調査', createdAt: at, updatedAt: at },
    tests: [
      { test: { id: id('11'), projectId: id('1'), testNumber: 1, method: 'slope', conditions: structuredClone(slopeCond), status: 'finished',
        slopePointIds: [slope[4].id, slope[0].id], steadyReadingId: null, createdAt: at, finishedAt: at, updatedAt: at }, readings: slope },
      { test: { id: id('12'), projectId: id('1'), testNumber: 2, method: 'steady', conditions: structuredClone(steadyCond), status: 'active',
        slopePointIds: null, steadyReadingId: steady[1].id, createdAt: at, finishedAt: null, updatedAt: at }, readings: steady },
      { test: { id: id('13'), projectId: id('1'), testNumber: 3, method: null, conditions: null, status: 'active',
        slopePointIds: null, steadyReadingId: null, createdAt: at, finishedAt: null, updatedAt: at }, readings: [] },
    ],
  };
}

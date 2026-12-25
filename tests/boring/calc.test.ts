import { describe, expect, it } from 'vitest';
import { boresOf, drillStartMm, meshCodes, minutesBetween, nValueText, runResults, sptOverlapMm, tubesOf, waterDepthCm } from '../../src/modules/boring/domain/calc';
import type { Run, Spt } from '../../src/modules/boring/domain/types';
import { formatScaled, parseHoleName, parseScaled, recordProblem, sptWarnings } from '../../src/modules/boring/domain/validation';
import { readBed } from './helpers/readBed';

const run = (o: Partial<Run>): Run => ({
  id: 'r', bottomCm: 100, minutes: null, startTime: '', endTime: '', feed10: null, rpm: null, waterPressure10: null, waterFlow: null, returnFlow: null, waterType: '2', bit: '', coreCm: null, pieces: [], ...o,
});
const spt = (startCm: number, seatingCm: number, ...steps: Array<[number, number]>): Spt => ({ id: `s${startCm}`, startCm, seatingCm, steps: steps.map(([blows, penetrationMm]) => ({ blows, penetrationMm })) });

describe('計算', () => {
  it('削孔速度：区間長から標準貫入試験（予備打ちを含む）を引き、時間で割る', () => {
    const [a, b] = runResults({ runs: [run({ id: 'a', bottomCm: 100, minutes: 22 }), run({ id: 'b', bottomCm: 200, minutes: 19 })], spts: [spt(115, 15, [3, 100], [3, 100], [11, 100])] });
    expect([a.drilledMm, a.speed]).toEqual([1000, 273]);
    expect([b.sptMm, b.drilledMm, b.speed]).toEqual([450, 550, 174]);
  });
  it('削孔時間が空・0、掘った長さが 0 のときは速度を出さない', () => {
    const r = (o: Partial<Run>, s: Spt[] = []) => runResults({ runs: [run(o)], spts: s })[0].speed;
    expect([r({}), r({ minutes: 0 }), r({ bottomCm: 30, minutes: 10 }, [spt(0, 0, [10, 300])])]).toEqual([null, null, null]);
  });
  it('区間の境をまたぐ試験は、それぞれの区間の分だけ引く', () => {
    const s = [spt(185, 0, [10, 100], [10, 100], [10, 100])];
    expect([sptOverlapMm(s, 1000, 2000), sptOverlapMm(s, 2000, 3000)]).toEqual([150, 150]);
  });
  it('コア採取率・最大コア長・RQD（10 cm 以上だけを合計）', () => {
    const r = runResults({ runs: [run({ coreCm: 50, pieces: [15, 9, 10, 21] })], spts: [] })[0];
    expect([r.recovery, r.maxCoreCm, r.rqd]).toEqual([50, 21, 46]);
    const short = runResults({ runs: [run({ pieces: [7] })], spts: [] })[0];
    expect([short.maxCoreCm, short.rqd]).toEqual([7, 0]);
  });
  it('N値の表示・水位・時刻・メッシュ', () => {
    expect(nValueText(spt(115, 15, [3, 100], [3, 100], [11, 100]))).toBe('17');
    expect(nValueText(spt(700, 0, [50, 50]))).toBe('50/50');
    expect(waterDepthCm({ readingCm: 455, datumCm: 50 })).toBe(405);
    expect([minutesBetween('09:10', '09:32'), minutesBetween('23:50', '00:10'), minutesBetween('', '09:00')]).toEqual([22, 20, null]);
    expect(meshCodes({ d: '35', m: '40', s: '52.345' }, { d: '139', m: '46', s: '01.234' })).toEqual(['5339', '46', '11']);
    expect(meshCodes({ d: '139', m: '46', s: '1' }, { d: '35', m: '40', s: '52' })).toBeNull();
  });
});

describe('岩盤日報からの自動作成', () => {
  const day = (id: string, date: string, ...casings: Array<[number | null, number]>) => ({ id, date, depthCm: 2000, casingCm: null, casings: casings.map(([diameterMm, bottomCm]) => ({ diameterMm, bottomCm })) });
  it('孔径・孔壁保護：ケーシングの径ごとに、一番深い深度を使う。径のない段は出さない。手で入れた記録があればそれだけを使う', () => {
    const days = [day('a', '2020-01-27', [140, 300]), day('b', '2020-01-28', [140, 300], [116, 900], [83, 1400], [null, 1500])];
    expect(boresOf({ bores: [], days }).map((b) => [b.diameterMm, b.bottomCm, b.protect])).toEqual([[140, 300, '2'], [116, 900, '2'], [83, 1400, '2']]);
    const manual = [{ id: 'x', bottomCm: 500, diameterMm: 66, protect: '', reason: '' }];
    expect(boresOf({ bores: manual, days })).toBe(manual);
  });
  it('ビット：刃先種類が変わるところで区切る。空の区間はとばす', () => {
    const runs = [run({ bottomCm: 300, bit: 'DB' }), run({ bottomCm: 100, bit: 'MC' }), run({ bottomCm: 200, bit: 'MC' }), run({ bottomCm: 400, bit: '' }), run({ bottomCm: 500, bit: 'DB' })];
    expect(tubesOf({ tubes: [], runs }).map((t) => [t.bitName, t.bottomCm])).toEqual([['MC', 200], ['DB', 500]]);
  });
  it('掘削区間は標準貫入試験の終わりから始まる', () => {
    expect(drillStartMm(100, 200, [spt(115, 15, [3, 100], [3, 100], [11, 100])])).toBe(1450);
    expect(drillStartMm(100, 200, [spt(100, 0, [50, 50])])).toBe(1050);
    expect(drillStartMm(100, 200, [])).toBe(1000);
    // 区間の途中の試験は始まりに使わない
    expect(drillStartMm(100, 300, [spt(200, 0, [10, 100], [10, 100], [10, 100])])).toBe(1000);
  });
});

describe('入力の検証', () => {
  it('小数を整数単位に換算し、桁あふれと負の値を断る', () => {
    expect(parseScaled('１.15', 2, '深度')).toEqual({ ok: true, value: 115 });
    expect(parseScaled('7', 2, '深度')).toEqual({ ok: true, value: 700 });
    expect(parseScaled('', 2, '深度')).toEqual({ ok: true, value: null });
    expect(parseScaled('-1.5', 2, '標高', { negative: true })).toEqual({ ok: true, value: -150 });
    for (const bad of ['1.155', '-1', 'abc', '1..2', '.']) expect(parseScaled(bad, 2, '深度').ok).toBe(false);
    expect([formatScaled(-5, 2), formatScaled(1101, 2), formatScaled(100, 1, 0), formatScaled(null, 2)]).toEqual(['-0.05', '11.01', '10', '']);
  });
  it('孔名', () => {
    expect(parseHoleName(' BV-1 ')).toEqual({ ok: true, value: 'BV-1' });
    for (const bad of ['', 'a/b', '😀', 'x'.repeat(21)]) expect(parseHoleName(bad).ok).toBe(false);
  });
  it('重なり・重複・範囲外を断る', () => {
    const { hole } = readBed('rock');
    expect(recordProblem(hole, 'spts', { ...spt(230, 0, [1, 100]), id: 'new' })).toContain('重なっています');
    expect(recordProblem(hole, 'spts', hole.spts[1])).toBeNull();
    expect(recordProblem(hole, 'runs', run({ id: 'new', bottomCm: 300 }))).toContain('既にあります');
    expect(recordProblem(hole, 'runs', run({ id: 'new', bottomCm: 1150, coreCm: 60 }))).toContain('超えています');
    expect(recordProblem(hole, 'days', { id: 'new', date: '2020-01-27', depthCm: 100, casingCm: null, casings: [] })).toContain('既にあります');
    expect(recordProblem(hole, 'days', { id: 'new', date: '2020-02-03', depthCm: 100, casingCm: 200, casings: [{ diameterMm: 83, bottomCm: 200 }] })).toContain('ケーシング');
    expect(recordProblem(hole, 'layers', { ...hole.layers[0], id: 'new', bottomCm: 600, colorChangeCm: 400, colorAfter: '灰' })).toContain('4.80〜6.00');
    expect(sptWarnings(spt(100, 0, [10, 100], [10, 100]))[0]).toContain('50 回に達していません');
    expect(sptWarnings(spt(100, 0, [50, 30]))).toEqual([]);
  });
});

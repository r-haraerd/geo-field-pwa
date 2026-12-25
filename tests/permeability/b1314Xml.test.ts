import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SlopeReading, SteadyReading, Test, TestConditions } from '../../src/modules/permeability/domain/types';
import { b1314FileName, buildB1314Xml, planDeliveryFiles, flowText, linearAxis, sci3, slopeLine, type GraphOverrides } from '../../src/modules/permeability/export/b1314Xml';
import { encodeShiftJis } from '../../src/export/sjis';
import { sampleSnapshot } from './helpers/sample';

/** 学習用データ（原位置-BASE/Win B1314 が出力した電子納品 XML。見出しは匿名化済み） */
const dir = join(import.meta.dirname, 'fixtures', 'b1314');
const original = (name: string) => readFileSync(join(dir, `${name}.XML`));
const text = (name: string) => new TextDecoder('shift_jis').decode(original(name));

/** 元ファイルから条件と測定値を読み取り、アプリのデータ形式にする */
function load(name: string) {
  const t = text(name);
  const get = (tag: string) => t.match(new RegExp(`<${tag}>(.*?)</${tag}>`))![1];
  const mm = (s: string) => Math.round(Number(s) * 1000);
  const tenth = (s: string) => (s === '' ? null : Math.round(Number(s) * 10000));
  const slope = t.includes('<直線勾配法>');
  const p = slope ? '直線勾配法' : '定常法';
  const pipeTopMm = mm(get(`${p}_管口の高さ`));
  const conditions: TestConditions = {
    holeName: get('地点名'), testDate: get('試験開始年月日'), weather: get(`${p}_天候`),
    operation: get(`${p}_試験方法`) === '2' ? 'inject' : 'withdraw',
    sectionTopMm: mm(get('上端深度')), sectionBottomMm: mm(get('下端深度')), pipeTopMm,
    upperSeparationMm: null, lowerSeparationMm: null,
    boreDiameterTenthMm: tenth(get(`${p}_試験区間の孔径`))!,
    pipeInnerDiameterTenthMm: slope ? tenth(get('直線勾配法_測定パイプの内径')) : null,
    equivalentDiameterTenthMm: slope ? tenth(get('直線勾配法_等価内径')) : null,
    equilibriumTiming: get(`${p}_平衡水位測定`) === '2' ? 'after' : 'before',
    equilibriumReadingMm: pipeTopMm - mm(get(`${p}_平衡水位`)),
    aquitardNearby: false, notes: get('コメント'),
  };
  const test: Test = {
    id: 't', projectId: 'x', testNumber: 1, method: slope ? 'slope' : 'steady', conditions, status: 'finished',
    slopePointIds: null, steadyReadingId: null, createdAt: '', finishedAt: null, updatedAt: '',
  };
  const base = { projectId: 'x', testId: 't', recordedAt: '', updatedAt: '' };
  let readings: (SlopeReading | SteadyReading)[];
  if (slope) {
    const rows = [...t.matchAll(/<直線勾配法_経過時間>(\d+)<\/直線勾配法_経過時間>\r\n<直線勾配法_水位測定管内水位>([-\d.]+)</g)];
    readings = rows.map((r, i) => ({ ...base, kind: 'slope', id: `r${i}`, sequence: i + 1, elapsedSec: Number(r[1]), readingMm: pipeTopMm - mm(r[2]) }));
    const at = (s: string) => readings.find((r) => (r as SlopeReading).elapsedSec === Number(s))!.id;
    test.slopePointIds = [at(get('t1')), at(get('t2'))];
  } else {
    const rows = [...t.matchAll(/<定常法_経過時間>([\d.]+)<\/定常法_経過時間>\r\n<定常法_流量>([-\d.E]+)<\/定常法_流量>\r\n<定常法_水位測定管内水位>([-\d.]+)</g)];
    readings = rows.map((r, i) => {
      const sec = Number(r[1]);
      return { ...base, kind: 'steady', id: `r${i}`, sequence: i + 1, step: 1, durationCs: Math.round(sec * 100),
        volumeMl: Math.round(Number(r[2]) * sec * 1_000_000), readingMm: pipeTopMm - mm(r[3]) };
    });
    const q0 = get('定常法_定常時の流量');
    const level = get('定常法_定常時の水位');
    test.steadyReadingId = rows.findIndex((r) => r[2] === q0 && r[3] === level) >= 0 ? `r${rows.findIndex((r) => r[2] === q0 && r[3] === level)}` : null;
  }
  const info = { surveyTitle: get('調査件名'), clientName: get('発注機関名称'), contractorName: get('調査業者名'), testerName: get('試験者') };
  return { t, test, readings, info };
}

const differingLines = (a: string, b: string) => {
  const al = a.split('\r\n');
  const bl = b.split('\r\n');
  return al.map((l, i) => (l === bl[i] ? null : `${l} ≠ ${bl[i]}`)).filter(Boolean);
};

describe('電子納品 XML（JGS 1314）', () => {
  it('定常法 2 は元ファイルとバイト単位で一致する（軸も自動の規則で一致）', () => {
    const { test, readings, info } = load('steady2');
    const bytes = encodeShiftJis(buildB1314Xml(info, test, readings));
    expect(Buffer.from(bytes).equals(original('steady2'))).toBe(true);
  });

  it('定常法 1：元ファイルで未選択だった「試験方法」「平衡水位測定」だけが違う（アプリでは必ず入る）', () => {
    const { t, test, readings, info } = load('steady1');
    expect(differingLines(t, buildB1314Xml(info, test, readings))).toEqual([
      '<定常法_試験方法></定常法_試験方法> ≠ <定常法_試験方法>1</定常法_試験方法>',
      '<定常法_平衡水位測定></定常法_平衡水位測定> ≠ <定常法_平衡水位測定>1</定常法_平衡水位測定>',
    ]);
  });

  it('直線勾配法 2：手で引き直した log s-t の直線と、入力したままの桁（-4.41 など）以外は一致する', () => {
    const { t, test, readings, info } = load('slope2');
    // 元ファイルは水位を入力したままの桁で持つ（-4.41、-4.1）。アプリは管口からの読みから計算するので常に 3 桁
    const fix = (s: string) => s.replace(/(<直線勾配法_水位測定管内水位>|<XY値>\d+,)(-?\d+\.\d{1,2})(<)/g, (_m, a: string, v: string, c: string) => `${a}${Number(v).toFixed(3)}${c}`);
    const auto = buildB1314Xml(info, test, readings);
    expect(differingLines(fix(t), auto)).toEqual([
      '<線_XY>0,4.403</線_XY> ≠ <線_XY>0,4.420</線_XY>',
      '<線_XY>27512.69,0.010</線_XY> ≠ <線_XY>24355.49,0.010</線_XY>',
    ]);
    const exact = buildB1314Xml(info, test, readings, { line: ['0,4.403', '27512.69,0.010'] });
    expect(Buffer.from(encodeShiftJis(exact)).equals(Buffer.from(encodeShiftJis(fix(t))))).toBe(true);
  });

  it('直線勾配法 1：手で直した軸と直線を指定すれば、元ファイルとバイト単位で一致する', () => {
    const { test, readings, info } = load('slope1');
    const overrides: GraphOverrides = {
      time: { min: '0', max: '500', step: '100', cross: '0' },
      level: { min: '-4.8', max: '-4.55', step: '0.05', cross: '-4.55' },
      logDrawdown: { min: '0.1', max: '10.000000', step: '', cross: '10' },
      line: ['0,4.390', '500,4.097'],
    };
    const bytes = encodeShiftJis(buildB1314Xml(info, test, readings, overrides));
    expect(Buffer.from(bytes).equals(original('slope1'))).toBe(true);
  });

  it('計算結果は元ファイルと同じ（直線勾配・透水係数・定常法の透水係数）', () => {
    for (const name of ['slope1', 'slope2', 'steady1', 'steady2']) {
      const { t, test, readings, info } = load(name);
      const out = buildB1314Xml(info, test, readings);
      for (const tag of ['直線勾配法_直線勾配', '直線勾配法_透水係数', '定常法_透水係数', '定常法_定常時の流量', 't1', 't2', 's1', 's2']) {
        const re = new RegExp(`<${tag}>(.*?)</${tag}>`);
        expect(out.match(re)?.[1], `${name} ${tag}`).toBe(t.match(re)?.[1]);
      }
    }
  });

  it('数値の書き方・軸の規則・ファイル名', () => {
    expect([flowText(3.3e-4), flowText(0.0013), flowText(8.38e-4)]).toEqual(['3.30E-4', '1.30E-3', '8.38E-4']);
    expect([sci3(4.128e-7), sci3(4.53e-4), sci3(4.96e-5)]).toEqual(['4.13E-007', '4.53E-004', '4.96E-005']);
    expect(linearAxis([15, 28])).toMatchObject({ min: 15, max: 40, step: 5 });
    expect(linearAxis([8, 14])).toMatchObject({ min: 8, max: 18, step: 2 });
    expect(linearAxis([-2.89, -2.62])).toMatchObject({ min: -2.9, max: -2.4, step: 0.1 });
    expect(linearAxis([-2.75, -2.67])).toMatchObject({ min: -2.76, max: -2.66, step: 0.02 });
    expect(linearAxis([0, 64800])).toMatchObject({ min: 0, max: 100000, step: 20000 });
    expect(slopeLine(0, 4.39, 4.96e-5, 0, 500, 0.1, 10)).toEqual(['0,4.390', '500,4.146']);
    expect(b1314FileName(2)).toBe('TS000002.XML');
  });

  it('透水係数が出ない試験は作らない', () => {
    const { test, readings, info } = load('steady2');
    expect(() => buildB1314Xml(info, { ...test, steadyReadingId: null }, readings)).toThrow('定常状態の記録を選んでください');
  });

  it('出力するファイル：孔番ごとのフォルダに TS000mmm（mmm は孔ごとの連番）、k が出ない試験は出さない', () => {
    const snap = sampleSnapshot();
    expect(planDeliveryFiles(snap).map((p) => [p.path, p.problem])).toEqual([['BV-1/TS000001.XML', null], ['BV-1/TS000002.XML', null]]);
    snap.tests[1].test.steadyReadingId = null;
    snap.tests[1].test.conditions = { ...snap.tests[1].test.conditions!, holeName: 'BV-2' };
    expect(planDeliveryFiles(snap).map((p) => [p.path, p.problem])).toEqual([['BV-1/TS000001.XML', null], ['BV-2/TS000001.XML', '定常状態の記録を選んでください']]);
  });
});

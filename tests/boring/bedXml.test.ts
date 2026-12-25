import { describe, expect, it } from 'vitest';
import { runResults } from '../../src/modules/boring/domain/calc';
import { buildBedXml, checkBedXml, encodeBedXml } from '../../src/modules/boring/export/bedXml';
import { fixture, readBed } from './helpers/readBed';

const lines = (name: string) => new TextDecoder('shift_jis').decode(fixture(name)).split('\r\n');
/** フリー情報（柱状図ソフトが付ける印刷範囲・縮尺）はアプリでは出力しない */
const withoutFree = (l: string[]) => l.filter((x) => !x.includes('<フリー情報>'));

describe('電子納品 XML（BED0400）を、柱状図 XML（値は架空。形式は実物と同じ）と照合する', () => {
  it('岩盤：フリー情報以外は 1 バイトも違わない', () => {
    const { snapshot, hole, unmatchedSpeeds } = readBed('rock');
    expect(unmatchedSpeeds).toEqual([]);
    const xml = buildBedXml(snapshot.project, hole, 1);
    expect(xml.split('\r\n')).toEqual(withoutFree(lines('rock')));
    const expected = encodeBedXml(withoutFree(lines('rock')).join('\r\n'));
    expect(Buffer.from(encodeBedXml(xml)).equals(Buffer.from(expected))).toBe(true);
  });

  it('岩盤：削孔速度は、削孔時間が整数の分になる（予備打ち 15 cm と試験の貫入量を差し引く規則）', () => {
    const { hole } = readBed('rock');
    expect(runResults(hole).map((r) => [r.drilledMm / 10, r.run.minutes, r.speed])).toEqual([
      [100, 20, 300], [55, 15, 220], [55, 16, 206], [55, 17, 194], [55, 18, 183], [55, 25, 132],
      [61, 28, 131], [87, 45, 116], [94, 48, 118], [96, 50, 115], [98, 60, 98],
    ]);
  });

  it('不足している項目を知らせる', () => {
    const { snapshot, hole } = readBed('rock');
    expect(checkBedXml(snapshot, hole)).toEqual({ errors: [], warnings: [] });
    const broken = { ...hole, header: { ...hole.header, elevationCm: null }, layers: hole.layers.map((l) => ({ ...l, rock: null })) };
    expect(checkBedXml(snapshot, broken).warnings.join('\n')).toMatch(/孔口標高[\s\S]*岩石・土コードが空/);
    const bad = { ...hole, layers: [{ ...hole.layers[0], note: '😀' }] };
    expect(checkBedXml(snapshot, bad).errors[0]).toContain('Shift_JIS');
    expect(checkBedXml(snapshot, { ...hole, layers: [{ ...hole.layers[0], note: 'φ2〜30mm' }] }).errors).toEqual([]);
  });
});

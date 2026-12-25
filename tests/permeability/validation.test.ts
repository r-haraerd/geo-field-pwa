import { describe, expect, it } from 'vitest';
import { formatScaled, parseDurationSec, parseReadingM, parseScaled, parseVolumeM3 } from '../../src/modules/permeability/domain/validation';

describe('小数の入力を整数に換算する', () => {
  it('m → mm、m³ → mL、秒 → 0.01 秒', () => {
    expect(parseReadingM('8.925')).toEqual({ ok: true, value: 8925 });
    expect(parseReadingM('８．９２５')).toEqual({ ok: true, value: 8925 });
    expect(parseVolumeM3('0.012')).toEqual({ ok: true, value: 12000 });
    expect(parseDurationSec('9.05')).toEqual({ ok: true, value: 905 });
    expect(parseDurationSec('9.050')).toEqual({ ok: true, value: 905 });
  });

  it('細かすぎる桁・負の値・空欄を拒否する', () => {
    expect(parseReadingM('8.9255').ok).toBe(false);
    expect(parseReadingM('-1').ok).toBe(false);
    expect(parseReadingM('').ok).toBe(false);
    expect(parseVolumeM3('0').ok).toBe(false);
    expect(parseScaled('-1.10', { label: '管口', scale: 3, unit: 'm', allowNegative: true, allowZero: true })).toEqual({ ok: true, value: -1100 });
    expect(parseScaled('', { label: 'L1', scale: 3, unit: 'm', optional: true })).toEqual({ ok: true, value: null });
  });

  it('保存値を入力欄の文字に戻す', () => {
    expect(formatScaled(8925, 3)).toBe('8.925');
    expect(formatScaled(1100, 3, 2)).toBe('1.10');
    expect(formatScaled(-300, 3)).toBe('-0.3');
    expect(formatScaled(860, 4)).toBe('0.086');
    expect(formatScaled(null, 3)).toBe('');
  });
});

// 入力値の検証と単位換算。戻り値は { ok: true, value } または { ok: false, message }。
// 小数は文字列のまま桁を数えて整数にする（0.1 + 0.2 のような浮動小数点誤差を出さないため）。

export type Result<T> = { ok: true; value: T } | { ok: false; message: string };

/** 全角の数字・小数点・符号を半角にして前後の空白を除く（日本語入力のままでも受け付けるため） */
export function normalizeDigits(text: string): string {
  return text
    .trim()
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[．。]/g, '.')
    .replace(/[－−ー‐]/g, '-')
    .replace(/[＋]/g, '+');
}

interface DecimalOptions {
  /** 項目名（エラー文に使う） */
  label: string;
  /** 入力単位から保存単位への小数桁（例：m → mm なら 3） */
  scale: number;
  allowNegative?: boolean;
  allowZero?: boolean;
  /** 空欄を null として受け付ける */
  optional?: boolean;
  /** 入力単位（エラー文に使う） */
  unit: string;
}

/** "1.25" → 1250（scale=3）。scale より細かい桁は受け付けない */
export function parseScaled(text: string, opts: DecimalOptions & { optional: true }): Result<number | null>;
export function parseScaled(text: string, opts: DecimalOptions): Result<number>;
export function parseScaled(text: string, opts: DecimalOptions): Result<number | null> {
  const s = normalizeDigits(text);
  if (s === '') {
    return opts.optional ? { ok: true, value: null } : { ok: false, message: `${opts.label}を入力してください` };
  }
  const m = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m || (m[2] === '' && (m[3] ?? '') === '')) {
    return { ok: false, message: `${opts.label}は数値（${opts.unit}）で入力してください` };
  }
  const negative = m[1] === '-';
  const intPart = m[2] || '0';
  const frac = (m[3] ?? '').replace(/0+$/, '');
  if (frac.length > opts.scale) {
    return { ok: false, message: `${opts.label}は小数第 ${opts.scale} 位まで（${opts.unit}）で入力してください` };
  }
  const value = Number(intPart + frac.padEnd(opts.scale, '0')) * (negative ? -1 : 1);
  if (!Number.isSafeInteger(value)) return { ok: false, message: `${opts.label}が大きすぎます` };
  if (value < 0 && !opts.allowNegative) return { ok: false, message: `${opts.label}は 0 以上で入力してください` };
  if (value === 0 && !opts.allowZero) return { ok: false, message: `${opts.label}は 0 より大きい値にしてください` };
  return { ok: true, value: value === 0 ? 0 : value };
}

/** 整数を入力単位の文字列に戻す（12500, scale=3 → "12.5"）。画面の初期値用 */
export function formatScaled(value: number | null, scale: number, minDigits = 0): string {
  if (value === null) return '';
  const negative = value < 0;
  const digits = String(Math.abs(value)).padStart(scale + 1, '0');
  const intPart = digits.slice(0, digits.length - scale);
  let frac = digits.slice(digits.length - scale).replace(/0+$/, '');
  if (frac.length < minDigits) frac = frac.padEnd(minDigits, '0');
  return `${negative ? '-' : ''}${intPart}${frac ? `.${frac}` : ''}`;
}

/** 経過時間（秒、0 以上の整数） */
export function parseElapsedSec(text: string): Result<number> {
  return parseScaled(text, { label: '経過時間', scale: 0, unit: '秒', allowZero: true });
}

/** 水位の読み（管口からの深さ。m で入力、mm で保存） */
export function parseReadingM(text: string, label = '水位（管口から）'): Result<number> {
  return parseScaled(text, { label, scale: 3, unit: 'm', allowZero: true });
}

/** 揚水量（m³ で入力、mL で保存） */
export function parseVolumeM3(text: string): Result<number> {
  return parseScaled(text, { label: '揚水量 V', scale: 6, unit: 'm³' });
}

/** 揚水時間（秒で入力、0.01 秒で保存） */
export function parseDurationSec(text: string): Result<number> {
  return parseScaled(text, { label: '揚水時間 t', scale: 2, unit: '秒' });
}

/** 段階（1 以上の整数） */
export function parseStep(text: string): Result<number> {
  const r = parseScaled(text, { label: '段階', scale: 0, unit: '回目' });
  if (r.ok && r.value > 99) return { ok: false, message: '段階は 1〜99 で入力してください' };
  return r;
}

/** YYYY-MM-DD として正しい日付か */
export function isValidDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const d = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === text;
}

export function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

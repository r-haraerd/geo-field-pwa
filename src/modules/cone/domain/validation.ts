// 入力値の検証。戻り値は { ok: true, value } または { ok: false, message }。

import { findNonShiftJis } from '../../../export/sjis';
import { MAX_POINT_LABEL_LENGTH, MAX_POINT_PREFIX_LENGTH } from './types';

export type Result<T> = { ok: true; value: T } | { ok: false; message: string };

const DIGITS_ONLY = /^[0-9]+$/;

/** 全角数字を半角にして前後の空白を除く（日本語入力のままでも受け付けるため） */
export function normalizeDigits(text: string): string {
  return text.trim().replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
}

/** 打撃回数：0 以上の整数。上限は業務ルールが未定のため設けない */
export function parseBlowCount(text: string): Result<number> {
  const s = normalizeDigits(text);
  if (s === '') return { ok: false, message: '打撃回数を入力してください' };
  if (!DIGITS_ONLY.test(s)) return { ok: false, message: '打撃回数は 0 以上の整数で入力してください' };
  const value = Number(s);
  if (!Number.isSafeInteger(value)) return { ok: false, message: '打撃回数が大きすぎます' };
  return { ok: true, value };
}

/** 貫入量：1 以上の整数 cm */
export function parsePenetrationCm(text: string): Result<number> {
  const s = normalizeDigits(text);
  if (s === '') return { ok: false, message: '貫入量（cm）を入力してください' };
  if (!DIGITS_ONLY.test(s)) return { ok: false, message: '貫入量は 1 以上の整数（cm）で入力してください' };
  const value = Number(s);
  if (value <= 0) return { ok: false, message: '貫入量は 1 cm 以上にしてください' };
  if (!Number.isSafeInteger(value)) return { ok: false, message: '貫入量が大きすぎます' };
  return { ok: true, value };
}

export function isValidBlowCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function isValidPenetrationCm(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

/**
 * 地点名の頭の文字（例 "K-"、"No."、"B-"）。前後の空白は除く。空欄も可（地点名が番号だけになる）。
 * ファイル名に使えない文字と、電子納品（Shift_JIS）で使えない文字は不可。
 */
export function parsePointPrefix(text: string): Result<string> {
  const s = text.trim();
  if ([...s].length > MAX_POINT_PREFIX_LENGTH) return { ok: false, message: `地点名の頭の文字は ${MAX_POINT_PREFIX_LENGTH} 文字以内にしてください` };
  const bad = s.match(/[\\/:*?"<>|,\s]/);
  if (bad) return { ok: false, message: `地点名の頭の文字に「${bad[0].trim() || '空白'}」は使えません（ファイル名・CSV に使えない文字）` };
  const nonSjis = findNonShiftJis(s);
  if (nonSjis) return { ok: false, message: `地点名の頭の文字の「${nonSjis}」は電子納品（Shift_JIS）で使えない文字です` };
  if (/[0-9０-９]$/.test(s)) return { ok: false, message: '地点名の頭の文字は数字で終わらないようにしてください（番号と区別できなくなるため）' };
  return { ok: true, value: s };
}

/**
 * 自由に付ける地点名（例 "K-3"、"No.12"、"A地点"）。前後の空白は除く。
 * ファイル名・CSV に使えない文字、Excel で数式と誤解される先頭文字、Shift_JIS で表せない文字は不可。
 */
export function parsePointLabel(text: string): Result<string> {
  const s = text.trim();
  if (!s) return { ok: false, message: '地点名を入力してください' };
  if ([...s].length > MAX_POINT_LABEL_LENGTH) return { ok: false, message: `地点名は ${MAX_POINT_LABEL_LENGTH} 文字以内にしてください` };
  const bad = s.match(/[\\/:*?"<>|,\t\r\n]/);
  if (bad) return { ok: false, message: `地点名に「${bad[0]}」は使えません（ファイル名・CSV に使えない文字）` };
  if (/^[=+\-@']/.test(s)) return { ok: false, message: `地点名の先頭に「${s[0]}」は使えません（Excel で数式と見なされるため）` };
  const nonSjis = findNonShiftJis(s);
  if (nonSjis) return { ok: false, message: `地点名の「${nonSjis}」は電子納品（Shift_JIS）で使えない文字です` };
  return { ok: true, value: s };
}

/** 地点名の一覧（1 番目から順）を検証する。重複も不可 */
export function parsePointLabels(texts: string[]): Result<string[]> {
  const values: string[] = [];
  for (const [i, text] of texts.entries()) {
    const r = parsePointLabel(text);
    if (!r.ok) return { ok: false, message: `${i + 1} 番目：${r.message}` };
    const dup = values.indexOf(r.value);
    if (dup >= 0) return { ok: false, message: `地点名「${r.value}」が ${dup + 1} 番目と ${i + 1} 番目で重複しています` };
    values.push(r.value);
  }
  return { ok: true, value: values };
}

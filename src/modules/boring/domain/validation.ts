import { normalizeDigits } from '../../../domain/digits';
import { findNonShiftJis } from '../../../export/sjis';
import { sptEndMm, sptTotals } from './calc';
import { MAX_HOLE_NAME_LENGTH, type Hole, type RecordKey, type RecordOf, type Spt } from './types';

export type Result<T> = { ok: true; value: T } | { ok: false; message: string };

/** "1.15" を小数 digits 桁の整数（115）にする。空欄は null */
export function parseScaled(text: string, digits: number, label: string, opts: { negative?: boolean } = {}): Result<number | null> {
  const s = normalizeDigits(text).replace(/[．]/g, '.').replace(/[－−ー]/g, '-');
  if (s === '') return { ok: true, value: null };
  const m = /^(-?)(\d+)(?:\.(\d*))?$/.exec(s);
  if (!m || (m[1] && !opts.negative)) return { ok: false, message: `${label}は${opts.negative ? '' : ' 0 以上の'}数値で入力してください` };
  const frac = (m[3] ?? '').replace(/0+$/, '');
  if (frac.length > digits) {
    return { ok: false, message: digits === 0 ? `${label}は整数で入力してください` : `${label}は小数 ${digits} 桁までで入力してください` };
  }
  const value = Number(m[2] + frac.padEnd(digits, '0'));
  if (!Number.isSafeInteger(value)) return { ok: false, message: `${label}が大きすぎます` };
  return { ok: true, value: m[1] && value !== 0 ? -value : value };
}

/** 整数を小数 digits 桁の文字列にする。null は空文字 */
export function formatScaled(value: number | null, digits: number, minDigits = digits): string {
  if (value === null) return '';
  const abs = String(Math.abs(value)).padStart(digits + 1, '0');
  let frac = digits ? abs.slice(-digits) : '';
  while (frac.length > minDigits && frac.endsWith('0')) frac = frac.slice(0, -1);
  const int = digits ? abs.slice(0, -digits) : abs;
  return `${value < 0 ? '-' : ''}${int}${frac ? `.${frac}` : ''}`;
}

/** 深度 cm を m 表示（小数 2 桁） */
export const formatDepth = (cm: number): string => formatScaled(cm, 2);

export function parseHoleName(text: string): Result<string> {
  const s = text.trim();
  if (!s) return { ok: false, message: '孔名を入力してください' };
  if ([...s].length > MAX_HOLE_NAME_LENGTH) return { ok: false, message: `孔名は ${MAX_HOLE_NAME_LENGTH} 文字以内にしてください` };
  const bad = s.match(/[\\/:*?"<>|,\t\r\n]/);
  if (bad) return { ok: false, message: `孔名に「${bad[0]}」は使えません（ファイル名に使えない文字）` };
  const nonSjis = findNonShiftJis(s);
  if (nonSjis) return { ok: false, message: `孔名の「${nonSjis}」は電子納品（Shift_JIS）で使えない文字です` };
  return { ok: true, value: s };
}

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

/** 記録 1 件を保存する前の検査。問題があれば利用者に見せる文を返す。hole は保存前の状態（自分自身は id で除く） */
export function recordProblem<K extends RecordKey>(hole: Hole, key: K, record: RecordOf<K>): string | null {
  const others = (hole[key] as Array<{ id: string }>).filter((r) => r.id !== record.id);
  const sameBottom = (cm: number, what: string) =>
    (others as unknown as Array<{ bottomCm: number }>).some((r) => r.bottomCm === cm) ? `下端深度 ${formatDepth(cm)} m の${what}は既にあります` : null;
  switch (key) {
    case 'runs': {
      const r = record as RecordOf<'runs'>;
      if (!(r.bottomCm > 0)) return '下端深度は 0 より大きい値で入力してください';
      const dup = sameBottom(r.bottomCm, '掘進記録');
      if (dup) return dup;
      if (r.minutes !== null && r.minutes <= 0) return '削孔時間は 1 分以上で入力してください';
      const top = Math.max(0, ...(others as RecordOf<'runs'>[]).map((o) => o.bottomCm).filter((b) => b < r.bottomCm));
      const length = r.bottomCm - top;
      if (r.coreCm !== null && r.coreCm > length) return `コアの長さ（${r.coreCm} cm）が区間の長さ（${length} cm）を超えています`;
      if (r.pieces.reduce((n, p) => n + p, 0) > length) return `棒状コアの合計が区間の長さ（${length} cm）を超えています`;
      return null;
    }
    case 'spts': {
      const s = record as Spt;
      if (s.startCm < s.seatingCm) return '予備打ちの長さが開始深度を超えています';
      if (s.steps.length === 0) return '打撃回数と貫入量を入力してください';
      if (s.steps.some((x) => x.penetrationMm <= 0)) return '貫入量は 0 より大きい値で入力してください';
      const top = (s.startCm - s.seatingCm) * 10;
      const end = sptEndMm(s);
      const clash = (others as Spt[]).find((o) => (o.startCm - o.seatingCm) * 10 < end && sptEndMm(o) > top);
      return clash ? `開始深度 ${formatDepth(clash.startCm)} m の試験と区間が重なっています` : null;
    }
    case 'days': {
      const d = record as RecordOf<'days'>;
      if (!isDate(d.date)) return '日付を入力してください';
      if ((others as RecordOf<'days'>[]).some((o) => o.date === d.date)) return `${d.date} の記録は既にあります`;
      if (d.casings.some((c) => !(c.bottomCm > 0))) return 'ケーシングの下端深度を入力してください';
      if (d.casingCm !== null && d.casingCm > d.depthCm) return 'ケーシング下端深度が掘進深度を超えています';
      return null;
    }
    case 'waters':
      return isDate((record as RecordOf<'waters'>).date) ? null : '日付を入力してください';
    case 'layers': {
      const l = record as RecordOf<'layers'>;
      if (!(l.bottomCm > 0)) return '下端深度は 0 より大きい値で入力してください';
      if (!l.name.trim()) return '土質・地質名を入力してください';
      const dup = sameBottom(l.bottomCm, '地層');
      if (dup) return dup;
      if (l.colorChangeCm !== null) {
        const top = Math.max(0, ...(others as RecordOf<'layers'>[]).map((o) => o.bottomCm).filter((b) => b < l.bottomCm));
        if (l.colorChangeCm <= top || l.colorChangeCm >= l.bottomCm) return `色調が変わる深度は ${formatDepth(top)}〜${formatDepth(l.bottomCm)} m の間で入力してください`;
        if (!l.colorAfter.trim()) return '変わった後の色調を入力してください';
      }
      return null;
    }
    case 'bores': {
      const b = record as RecordOf<'bores'>;
      if (!(b.bottomCm > 0)) return '下端深度は 0 より大きい値で入力してください';
      if (!(b.diameterMm > 0)) return '孔径を入力してください';
      return sameBottom(b.bottomCm, '孔径');
    }
    case 'tubes': {
      const t = record as RecordOf<'tubes'>;
      if (!(t.bottomCm > 0)) return '下端深度は 0 より大きい値で入力してください';
      if (!t.tubeName.trim() && !t.bitName.trim()) return 'コアチューブかビットの名称を入力してください';
      return sameBottom(t.bottomCm, 'コアチューブ・ビット');
    }
    case 'samples': {
      const s = record as RecordOf<'samples'>;
      if (s.bottomCm <= s.topCm) return '下端深度は上端深度より深くしてください';
      if (!s.sampleNo.trim()) return '試料番号を入力してください';
      return null;
    }
  }
  return null;
}

/** 保存はできるが確かめてほしい点（標準貫入試験） */
export function sptWarnings(s: Pick<Spt, 'steps'>): string[] {
  const { blows, penetrationMm } = sptTotals(s);
  const out: string[] = [];
  if (s.steps.length === 0) return out;
  if (penetrationMm < 300 && blows < 50) out.push(`貫入量が ${penetrationMm} mm で、打撃回数が 50 回に達していません`);
  if (blows > 50) out.push(`打撃回数の合計が 50 回を超えています（${blows} 回）`);
  if (s.steps.some((x) => x.blows === 0)) out.push('打撃回数 0（自沈）の段があります');
  return out;
}

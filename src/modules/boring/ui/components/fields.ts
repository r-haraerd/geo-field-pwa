import { h, type Child } from '../../../../ui/dom';
import type { Option } from '../../domain/codes';
import { formatScaled, parseScaled } from '../../domain/validation';

/** 入力欄 1 つ。read() は入力が正しくないとき、画面にそのまま出せる文を持つ InputError を投げる */
export interface Field<T> {
  node: HTMLElement;
  input: HTMLElement;
  read(): T;
  set(value: T): void;
  /** 入力途中の値（正しくなければ undefined）。計算結果の表示に使う */
  peek(): T | undefined;
}

export class InputError extends Error {}

let serial = 0;
const nextId = (key: string) => `f-${key}-${++serial}`;

function wrap(id: string, key: string, label: string, ...inner: Child[]): HTMLElement {
  return h('div', { class: 'field', 'data-field': key }, h('label', { class: 'field-label', for: id }, label), ...inner);
}
function make<T>(node: HTMLElement, input: HTMLElement, read: () => T, set: (v: T) => void): Field<T> {
  return { node, input, read, set, peek: () => { try { return read(); } catch { return undefined; } } };
}

export interface NumberOptions {
  /** 保存する整数に対する小数の桁数（m を cm で持つなら 2） */
  digits?: number;
  /** 表示するときの最小の小数桁数 */
  minDigits?: number;
  unit?: string;
  hint?: string;
  negative?: boolean;
  autofocus?: boolean;
}

/** 数値（空欄は null） */
export function numberField(key: string, label: string, value: number | null, o: NumberOptions = {}): Field<number | null> {
  const id = nextId(key);
  const digits = o.digits ?? 0;
  const show = (v: number | null) => formatScaled(v, digits, o.minDigits ?? digits);
  const input = h('input', {
    id, class: 'number-input small', type: 'text', inputmode: o.negative ? 'text' : digits ? 'decimal' : 'numeric', autocomplete: 'off', value: show(value),
    'data-autofocus': o.autofocus,
  });
  return make(
    wrap(id, key, label, h('div', { class: 'num-row' }, input, o.unit ? h('span', { class: 'unit' }, o.unit) : null), o.hint ? h('p', { class: 'hint' }, o.hint) : null),
    input,
    () => {
      const r = parseScaled(input.value, digits, label, { negative: o.negative });
      if (!r.ok) throw new InputError(r.message);
      return r.value;
    },
    (v) => { input.value = show(v); },
  );
}

/** 空欄を許さない数値 */
export function required(field: Field<number | null>, label: string): number {
  const v = field.read();
  if (v === null) throw new InputError(`${label}を入力してください`);
  return v;
}

export interface TextOptions {
  hint?: string;
  /** 候補（自由入力もできる） */
  suggestions?: string[];
  area?: boolean;
  placeholder?: string;
  type?: 'text' | 'date' | 'time';
}

export function textField(key: string, label: string, value: string, o: TextOptions = {}): Field<string> {
  const id = nextId(key);
  const listId = o.suggestions?.length ? `${id}-list` : undefined;
  const input = o.area
    ? h('textarea', { id, class: 'text-input note-input', rows: 5, placeholder: o.placeholder })
    : h('input', { id, class: 'text-input', type: o.type ?? 'text', autocomplete: 'off', placeholder: o.placeholder, list: listId });
  input.value = value;
  return make(
    wrap(id, key, label, input, listId ? h('datalist', { id: listId }, ...o.suggestions!.map((s) => h('option', { value: s }))) : null, o.hint ? h('p', { class: 'hint' }, o.hint) : null),
    input, () => input.value.trim(), (v) => { input.value = v; },
  );
}

/** プルダウン（空＝未選択） */
export function selectField(key: string, label: string, value: string, options: Option[], o: { blank?: string | false; hint?: string } = {}): Field<string> {
  const id = nextId(key);
  const input = h('select', { id, class: 'text-input select-input' },
    o.blank === false ? null : h('option', { value: '' }, o.blank ?? '―'),
    // 一覧にないコード（取り込んだデータなど）も失わないようにする
    ...(value && !options.some(([c]) => c === value) ? [h('option', { value }, `コード ${value}`)] : []),
    ...options.map(([c, l]) => h('option', { value: c }, l)));
  input.value = value;
  return make(wrap(id, key, label, input, o.hint ? h('p', { class: 'hint' }, o.hint) : null), input, () => input.value, (v) => { input.value = v; });
}

/** 横に並べる */
export function row(...fields: Array<Field<never> | Field<string> | Field<number | null>>): HTMLElement {
  return h('div', { class: `field-row cols-${fields.length}` }, ...fields.map((f) => f.node));
}

/** 折りたたみの見出しつきのまとまり */
export function group(title: string, open: boolean, ...children: Child[]): HTMLElement {
  return h('details', { class: 'card field-group', open }, h('summary', { class: 'card-heading' }, title), ...children);
}

export const today = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const nowTime = (): string => {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

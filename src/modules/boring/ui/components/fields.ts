import { findPerson, machinesFor, peopleFor, type MachineKind, type Role } from '../../../../master';
import { comboBox, type ComboItem } from '../../../../ui/components/comboBox';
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
  /** 細かい桁を断らずに四捨五入する（圧力など、電子納品が小数 1 桁の値） */
  round?: boolean;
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
  const read = (): number | null => {
    const extra = o.round ? 3 : 0;
    const r = parseScaled(input.value, digits + extra, label, { negative: o.negative });
    if (!r.ok) throw new InputError(r.message);
    return r.value === null || !extra ? r.value : Math.round(r.value / 10 ** extra);
  };
  if (o.round) input.addEventListener('change', () => { try { input.value = show(read()); } catch { /* 保存のときに知らせる */ } });
  return make(
    wrap(id, key, label, h('div', { class: 'num-row' }, input, o.unit ? h('span', { class: 'unit' }, o.unit) : null), o.hint ? h('p', { class: 'hint' }, o.hint) : null),
    input,
    read,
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
  /** 候補（▼ から選べる。自由入力もできる） */
  suggestions?: string[];
  /** 候補を開くたびに作る場合 */
  items?: () => ComboItem[];
  onPick?: (item: ComboItem) => void;
  area?: boolean;
  placeholder?: string;
  type?: 'text' | 'date' | 'time';
}

export function textField(key: string, label: string, value: string, o: TextOptions = {}): Field<string> {
  const id = nextId(key);
  const input = o.area
    ? h('textarea', { id, class: 'text-input note-input', rows: 5, placeholder: o.placeholder })
    : h('input', { id, class: 'text-input', type: o.type ?? 'text', autocomplete: 'off', placeholder: o.placeholder });
  input.value = value;
  const items = o.items ?? (o.suggestions?.length ? () => o.suggestions!.map((s) => ({ value: s })) : null);
  const control = items && input instanceof HTMLInputElement ? comboBox(input, items, o.onPick) : input;
  return make(
    wrap(id, key, label, control, o.hint ? h('p', { class: 'hint' }, o.hint) : null),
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

/** 機械の欄（一覧から選ぶ・直接書く） */
export const machineField = (key: string, kind: MachineKind, value: string): Field<string> =>
  textField(key, kind, value, { items: () => machinesFor(kind).map((v) => ({ value: v })) });

/** 名前と登録番号の欄。名前を選ぶ（または一覧にある名前を書く）と、番号も入る */
export function personFields(key: string, role: Role, label: string, name: string, no: string | null): { name: Field<string>; no: Field<string> | null; nodes: HTMLElement[] } {
  const noField = no === null ? null : textField(`${key}No`, '地質調査技士の登録番号', no);
  noField?.input.setAttribute('inputmode', 'numeric');
  let auto = '';
  const fill = (n: string) => {
    if (!noField) return;
    const found = findPerson(n)?.no ?? '';
    // 手で書いた番号は消さない。名前を変えたら、前の人の番号は残さない
    if (found || noField.read() === auto || noField.read() === findPerson(name)?.no) noField.set(found);
    auto = noField.read();
  };
  const nameField = textField(key, label, name, { items: () => peopleFor(role).map((p) => ({ value: p.name, note: p.no })) });
  let last = name;
  nameField.input.addEventListener('change', () => { const n = nameField.read(); if (n !== last) { last = n; fill(n); } });
  return { name: nameField, no: noField, nodes: [nameField.node, ...(noField ? [noField.node] : [])] };
}

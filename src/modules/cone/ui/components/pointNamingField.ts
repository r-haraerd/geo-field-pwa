import { DEFAULT_POINT_PREFIX, pointNameOf, type PointNaming } from '../../domain/types';
import { parsePointLabels, parsePointPrefix } from '../../domain/validation';
import { h } from '../../../../ui/dom';
import { pointPrefixField } from './pointPrefixField';

export interface PointNamingValue {
  mode: PointNaming;
  prefix: string;
  /** 自由な名前（1 番目から順）。連番のときも入力欄の内容を返す */
  names: string[];
}

/**
 * 「地点名の付け方」の入力欄（新しい案件・案件の設定で使う）。
 * - 連番：頭の文字（K- など）＋番号。見本を出す
 * - 自由な名前：地点ごとに名前を入れる（1 番目＝Excel の K-1 シート）。重複や使えない文字はその場で知らせる
 */
export function pointNamingField(initial: {
  mode: PointNaming;
  prefix?: string;
  names?: string[];
  count: number;
}): {
  elements: HTMLElement[];
  /** 試験数量が変わったとき、名前の欄の数を合わせる（入力済みの名前は残す） */
  setCount: (count: number) => void;
  value: () => PointNamingValue;
  /** 入力に問題があればその説明（なければ null） */
  problem: () => string | null;
} {
  let mode: PointNaming = initial.mode;
  const prefixField = pointPrefixField(initial.prefix ?? DEFAULT_POINT_PREFIX);
  const currentPrefix = () => {
    const parsed = parsePointPrefix(prefixField.input.value);
    return parsed.ok ? parsed.value : DEFAULT_POINT_PREFIX;
  };

  // 自由な名前の欄
  const nameInputs: HTMLInputElement[] = [];
  const nameList = h('div', { class: 'name-list', id: 'point-names' });
  const nameProblem = h('p', { class: 'error-text', id: 'point-names-problem', 'aria-live': 'polite' });
  const checkNames = () => {
    const parsed = parsePointLabels(nameInputs.map((i) => i.value));
    nameProblem.textContent = parsed.ok ? '' : parsed.message;
    return parsed.ok ? null : parsed.message;
  };
  const setCount = (count: number) => {
    const n = Math.max(0, Math.min(25, Math.floor(count) || 0));
    while (nameInputs.length < n) {
      const i = nameInputs.length;
      const input = h('input', {
        id: `point-name-${i + 1}`, class: 'text-input name-input', type: 'text', autocomplete: 'off',
        autocapitalize: 'off', spellcheck: false, enterkeyhint: 'next',
        // 未入力の位置には連番の名前を入れておく（そのまま使っても、書き換えてもよい）
        value: initial.names?.[i]?.trim() || pointNameOf(i + 1, currentPrefix()),
        'aria-label': `${i + 1} 番目の地点名`,
      });
      input.addEventListener('input', checkNames);
      nameInputs.push(input);
      nameList.append(h('label', { class: 'name-row', for: input.id }, h('span', { class: 'name-order' }, `${i + 1} 番目`), input));
    }
    while (nameInputs.length > n) {
      nameInputs.pop();
      nameList.lastElementChild?.remove();
    }
    checkNames();
  };
  setCount(initial.count);

  const seqSection = h('div', { class: 'naming-section', id: 'naming-sequential' }, ...prefixField.elements);
  const customSection = h('div', { class: 'naming-section', id: 'naming-custom' },
    h('p', { class: 'hint' }, `地点ごとに名前を付けます（例：K-3、No.12、A地点）。上から 1 番目、2 番目 … の順で、Excel では K-1、K-2 … のシートに入ります。`),
    nameList,
    nameProblem,
  );
  const seqBtn = h('button', { type: 'button', class: 'seg-btn', 'data-naming': 'sequential', onclick: () => select('sequential') }, '連番');
  const customBtn = h('button', { type: 'button', class: 'seg-btn', 'data-naming': 'custom', onclick: () => select('custom') }, '自由な名前');
  const select = (next: PointNaming) => {
    mode = next;
    seqBtn.classList.toggle('selected', mode === 'sequential');
    customBtn.classList.toggle('selected', mode === 'custom');
    seqBtn.setAttribute('aria-pressed', String(mode === 'sequential'));
    customBtn.setAttribute('aria-pressed', String(mode === 'custom'));
    seqSection.hidden = mode !== 'sequential';
    customSection.hidden = mode !== 'custom';
  };
  select(mode);

  return {
    elements: [
      h('div', { class: 'field-label' }, '地点名の付け方'),
      h('div', { class: 'seg-group seg-2', role: 'group', 'aria-label': '地点名の付け方' }, seqBtn, customBtn),
      seqSection,
      customSection,
    ],
    setCount,
    value: () => ({ mode, prefix: prefixField.input.value, names: nameInputs.map((i) => i.value) }),
    problem: () => {
      if (mode === 'sequential') {
        const parsed = parsePointPrefix(prefixField.input.value);
        return parsed.ok ? null : parsed.message;
      }
      return checkNames();
    },
  };
}

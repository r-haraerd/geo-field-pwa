import { DEFAULT_POINT_PREFIX, pointNameOf } from '../../domain/types';
import { parsePointPrefix } from '../../domain/validation';
import { h } from '../../../../ui/dom';

/**
 * 「地点名の頭の文字」の入力欄（新しい案件・案件の設定で使う）。
 * 入力に合わせて「地点名：K-1、K-2、K-3 …」の見本を出し、使えない文字はその場で知らせる。
 */
export function pointPrefixField(initial: string = DEFAULT_POINT_PREFIX): { elements: HTMLElement[]; input: HTMLInputElement } {
  const input = h('input', {
    id: 'point-prefix', class: 'text-input prefix-input', type: 'text', autocomplete: 'off', autocapitalize: 'off',
    spellcheck: false, value: initial, placeholder: DEFAULT_POINT_PREFIX, enterkeyhint: 'next',
  });
  const preview = h('p', { class: 'hint', id: 'point-prefix-preview', 'aria-live': 'polite' });
  const update = () => {
    const parsed = parsePointPrefix(input.value);
    preview.classList.toggle('error-text', !parsed.ok);
    preview.textContent = parsed.ok
      ? `地点名：${[1, 2, 3].map((n) => pointNameOf(n, parsed.value)).join('、')} …`
      : parsed.message;
  };
  input.addEventListener('input', update);
  update();
  return {
    input,
    elements: [
      h('label', { class: 'field-label', for: 'point-prefix' }, '地点名の頭の文字'),
      input,
      preview,
    ],
  };
}

import { h } from '../dom';

export interface ComboItem {
  value: string;
  /** 右側に小さく出す補足（登録番号など） */
  note?: string;
}

/**
 * コンボボックス：▼ で候補の一覧を開いて選ぶことも、欄に直接書くこともできる。
 * 既にある入力欄 input を包むので、保存などの処理は今までどおり input の値と change を見ればよい。
 * iPhone では ▼ を押したときにキーボードを出さない（一覧が隠れないように）。
 */
export function comboBox(input: HTMLInputElement, getItems: () => ComboItem[], onPick?: (item: ComboItem) => void): HTMLElement {
  const list = h('div', { class: 'combo-list', role: 'listbox', hidden: true });
  const button = h('button', { type: 'button', class: 'combo-button', 'aria-label': '候補を開く', 'aria-expanded': 'false', tabindex: '-1' }, '▼');
  const root = h('div', { class: 'combo' }, input, button, list);
  input.setAttribute('role', 'combobox');
  input.setAttribute('autocomplete', 'off');
  input.removeAttribute('list');
  let active = -1;

  const options = () => [...list.querySelectorAll<HTMLElement>('.combo-option')];
  const outside = (e: Event) => { if (!root.contains(e.target as Node)) close(); };
  const close = () => {
    list.hidden = true;
    active = -1;
    button.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside);
  };
  const pick = (item: ComboItem) => {
    input.value = item.value;
    close();
    onPick?.(item);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    close();
  };
  /** 下のボタンや画面の端に隠れないよう、広いほうへ開く */
  const place = () => {
    const box = input.getBoundingClientRect();
    const bottom = document.querySelector('.app-footer')?.getBoundingClientRect().top ?? window.innerHeight;
    const top = document.querySelector('.app-header')?.getBoundingClientRect().bottom ?? 0;
    const below = Math.min(bottom, window.visualViewport?.height ?? window.innerHeight) - box.bottom - 12;
    const above = box.top - top - 12;
    const up = below < 200 && above > below;
    list.classList.toggle('up', up);
    list.style.maxHeight = `${Math.max(150, Math.min(300, up ? above : below))}px`;
  };
  const key = (t: string) => t.replace(/[\s　]+/g, '').toLowerCase();
  const open = (filter: string) => {
    const items = getItems();
    const f = key(filter);
    const shown = f ? items.filter((i) => key(i.value).includes(f) || (i.note ?? '').includes(filter.trim())) : items;
    // 書いている途中で候補がなくなったとき・書き終えたときは、下の欄を隠さないよう閉じる
    if (filter && (shown.length === 0 || (shown.length === 1 && shown[0].value === filter))) { close(); return; }
    list.replaceChildren(...(shown.length
      ? shown.map((i) => {
          const o = h('div', { class: `combo-option${i.value === input.value ? ' selected' : ''}`, role: 'option' }, h('span', {}, i.value), i.note ? h('span', { class: 'combo-note' }, i.note) : null);
          o.addEventListener('click', () => pick(i));
          return o;
        })
      : [h('div', { class: 'combo-empty' }, '候補がありません。欄に直接入力してください')]));
    active = -1;
    list.hidden = false;
    place();
    button.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', outside);
  };

  button.addEventListener('mousedown', (e) => e.preventDefault());
  // 一覧をすべて見せる（既に入っている名前で絞り込まない）
  button.addEventListener('click', () => (list.hidden ? open('') : close()));
  list.addEventListener('mousedown', (e) => e.preventDefault());
  input.addEventListener('input', (e) => { if (e.isTrusted) open(input.value); });
  input.addEventListener('blur', () => setTimeout(() => { if (!root.contains(document.activeElement)) close(); }, 150));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { close(); return; }
    if (e.key === 'Enter' && !list.hidden && active >= 0) { e.preventDefault(); options()[active].click(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    if (list.hidden) open('');
    const o = options();
    if (!o.length) return;
    active = (active + (e.key === 'ArrowDown' ? 1 : -1) + o.length) % o.length;
    o.forEach((x, i) => x.classList.toggle('active', i === active));
    o[active].scrollIntoView?.({ block: 'nearest' });
  });
  return root;
}

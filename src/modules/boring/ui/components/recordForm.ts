import { navigate } from '../../../../router';
import { confirmDialog } from '../../../../ui/components/confirmDialog';
import { errorText, screen, showError } from '../../../../ui/components/layout';
import { h, type Child } from '../../../../ui/dom';
import { repository } from '../../db/repository';
import type { Hole, RecordKey, RecordOf } from '../../domain/types';

export interface RecordFormOptions<K extends RecordKey> {
  hole: Hole;
  recordKey: K;
  /** 直す記録の id。新しい記録なら null */
  editId: string | null;
  title: string;
  body: Child[];
  /** 入力を読んで記録にする（正しくなければ InputError） */
  read: () => RecordOf<K>;
  /** 保存の前に確かめたいこと（あれば確認画面を出す） */
  warnings?: (record: RecordOf<K>) => string[];
  /** 新しく保存したあとの行き先。省略すると一覧 */
  next?: { label: string; path: string };
}

export const listPath = (holeId: string, key: RecordKey) => `/boring/holes/${holeId}/${key}`;

/** 記録 1 件の入力・修正・削除の画面 */
export function recordForm<K extends RecordKey>(o: RecordFormOptions<K>): HTMLElement {
  const error = errorText();
  const back = listPath(o.hole.id, o.recordKey);
  let busy = false;

  const save = async (path: string) => {
    if (busy) return;
    busy = true;
    error.textContent = '';
    try {
      const record = o.read();
      const warnings = o.warnings?.(record) ?? [];
      if (warnings.length && !(await confirmDialog({ message: 'このまま保存しますか？', detail: warnings.join('\n'), confirmLabel: '保存する', cancelLabel: '入力に戻る' }))) return;
      await repository.saveRecord(o.hole.id, o.recordKey, record);
      navigate(path);
    } catch (e) {
      showError(error, e);
      error.scrollIntoView?.({ block: 'center' });
    } finally {
      busy = false;
    }
  };
  const remove = async () => {
    if (!(await confirmDialog({ message: 'この記録を削除しますか？', detail: '元に戻せません。', confirmLabel: '記録を削除', danger: true }))) return;
    try {
      await repository.deleteRecord(o.hole.id, o.recordKey, o.editId!);
      navigate(back);
    } catch (e) {
      showError(error, e);
    }
  };

  const form = h('form', { class: 'form record-form', novalidate: true }, ...o.body, error);
  const isNew = o.editId === null;
  const primaryPath = isNew && o.next ? o.next.path : back;
  form.addEventListener('submit', (e) => { e.preventDefault(); void save(primaryPath); });
  return screen({
    title: o.title,
    backHref: `#${back}`,
    backLabel: '一覧',
    body: [
      form,
      isNew ? null : h('section', { class: 'danger-zone' }, h('button', { type: 'button', class: 'btn btn-danger-outline', onclick: () => void remove() }, 'この記録を削除')),
    ],
    footer: [h('div', { class: isNew && o.next ? 'two-buttons' : '' },
      h('button', { type: 'button', class: 'btn btn-primary', 'data-action': 'save', onclick: () => void save(primaryPath) }, isNew && o.next ? o.next.label : isNew ? '保存' : '修正を保存'),
      ...(isNew && o.next ? [h('button', { type: 'button', class: 'btn btn-secondary', 'data-action': 'save-back', onclick: () => void save(back) }, '保存して一覧へ')] : []))],
  });
}

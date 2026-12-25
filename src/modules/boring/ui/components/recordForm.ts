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
  /** 保存したあとの行き先。省略すると一覧（nextOnEdit を付けなければ、新しい記録のときだけ使う） */
  next?: { label: string; path: string };
  nextOnEdit?: boolean;
  /** 誰が入力する画面か。見出しの下に札を出す */
  where?: 'field' | 'office';
  /** 一覧の場所（省略すると記録の種類の一覧） */
  listPath?: string;
  /** 保存・削除を独自に行うとき */
  save?: (record: RecordOf<K>) => Promise<unknown>;
  remove?: () => Promise<unknown>;
  removeDetail?: string;
  noDelete?: boolean;
}

/** 「現場で入力」「事務所で入力」の札 */
export const whereTag = (where: 'field' | 'office'): HTMLElement => h('span', { class: `where-tag ${where}` }, where === 'field' ? '現場で入力' : '事務所で入力');

export const listPath = (holeId: string, key: RecordKey) => `/boring/holes/${holeId}/${key}`;

/** 記録 1 件の入力・修正・削除の画面 */
export function recordForm<K extends RecordKey>(o: RecordFormOptions<K>): HTMLElement {
  const error = errorText();
  const back = o.listPath ?? listPath(o.hole.id, o.recordKey);
  let busy = false;

  const save = async (path: string) => {
    if (busy) return;
    busy = true;
    error.textContent = '';
    try {
      const record = o.read();
      const warnings = o.warnings?.(record) ?? [];
      if (warnings.length && !(await confirmDialog({ message: 'このまま保存しますか？', detail: warnings.join('\n'), confirmLabel: '保存する', cancelLabel: '入力に戻る' }))) return;
      await (o.save ? o.save(record) : repository.saveRecord(o.hole.id, o.recordKey, record));
      navigate(path);
    } catch (e) {
      showError(error, e);
      error.scrollIntoView?.({ block: 'center' });
    } finally {
      busy = false;
    }
  };
  const remove = async () => {
    if (!(await confirmDialog({ message: 'この記録を削除しますか？', detail: `${o.removeDetail ?? ''}元に戻せません。`, confirmLabel: '記録を削除', danger: true }))) return;
    try {
      await (o.remove ? o.remove() : repository.deleteRecord(o.hole.id, o.recordKey, o.editId!));
      navigate(back);
    } catch (e) {
      showError(error, e);
    }
  };

  const form = h('form', { class: 'form record-form', novalidate: true }, ...o.body, error);
  const isNew = o.editId === null;
  const useNext = o.next && (isNew || o.nextOnEdit) ? o.next : null;
  const primaryPath = useNext ? useNext.path : back;
  form.addEventListener('submit', (e) => { e.preventDefault(); void save(primaryPath); });
  return screen({
    title: o.title,
    backHref: `#${back}`,
    backLabel: '一覧',
    body: [
      o.where ? whereTag(o.where) : null,
      form,
      isNew || o.noDelete ? null : h('section', { class: 'danger-zone' }, h('button', { type: 'button', class: 'btn btn-danger-outline', onclick: () => void remove() }, 'この記録を削除')),
    ],
    footer: [h('div', { class: useNext ? 'two-buttons' : '' },
      h('button', { type: 'button', class: 'btn btn-primary', 'data-action': 'save', onclick: () => void save(primaryPath) }, useNext ? useNext.label : isNew ? '保存' : '修正を保存'),
      ...(useNext ? [h('button', { type: 'button', class: 'btn btn-secondary', 'data-action': 'save-back', onclick: () => void save(back) }, '保存して一覧へ')] : []))],
  });
}

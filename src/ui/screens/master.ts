import { MACHINE_KINDS, clearMaster, getAdded, getImported, readMasterFile, saveImported, type MasterList } from '../../master';
import { confirmDialog } from '../components/confirmDialog';
import { errorText, screen, showError } from '../components/layout';
import { formatDateTime, h } from '../dom';

function summary(list: MasterList): HTMLElement {
  return h('div', {},
    h('p', { class: 'hint' }, `人 ${list.people.length} 名（登録番号あり ${list.people.filter((p) => p.no).length} 名）、${MACHINE_KINDS.map((k) => `${k} ${list.machines.filter((m) => m.kind === k).length}`).join('・')}`),
    h('details', { class: 'master-detail' }, h('summary', {}, '内容を見る'),
      h('ul', {}, ...list.people.map((p) => h('li', {}, [p.name, p.no, p.roles.join('・')].filter(Boolean).join('　'))), ...list.machines.map((m) => h('li', {}, `${m.kind}：${m.name}`)))));
}

/** 名簿・機械の一覧の取り込み（端末ごと） */
export async function masterScreen(): Promise<HTMLElement> {
  const error = errorText();
  const message = h('div', { class: 'master-message', 'aria-live': 'polite' });
  const body = h('div', {});
  const input = h('input', { id: 'master-file', type: 'file', class: 'visually-hidden', accept: '.xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const clear = async (which: 'imported' | 'added', label: string) => {
    if (!(await confirmDialog({ message: `${label}を消しますか？`, detail: '入力済みの案件の名前や機械は消えません。', confirmLabel: '消す', danger: true }))) return;
    clearMaster(which);
    render();
  };
  const render = () => {
    const imported = getImported();
    const added = getAdded();
    body.replaceChildren(
      h('section', { class: 'card' },
        h('h2', { class: 'card-heading' }, '取り込んだ一覧'),
        imported ? h('p', { class: 'hint' }, `${imported.fileName}（${formatDateTime(imported.importedAt)} に取り込み）`) : h('p', { class: 'hint' }, 'まだ取り込んでいません。'),
        imported ? summary(imported) : null,
        h('label', { class: 'btn btn-primary file-button', for: 'master-file' }, imported ? '新しい一覧に入れ替える' : '一覧（Excel・CSV）を取り込む'),
        error, message,
        imported ? h('button', { type: 'button', class: 'btn btn-danger-outline btn-small', onclick: () => void clear('imported', '取り込んだ一覧') }, 'この端末から消す') : null),
      ...(added.people.length + added.machines.length
        ? [h('section', { class: 'card' },
            h('h2', { class: 'card-heading' }, 'この端末で書き足した候補'),
            h('p', { class: 'hint' }, '一覧にない名前や機械を直接入力すると、ここに残り、次から選べます。'),
            summary(added),
            h('button', { type: 'button', class: 'btn btn-danger-outline btn-small', onclick: () => void clear('added', '書き足した候補') }, '書き足した候補を消す'))]
        : []),
    );
  };
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    error.textContent = '';
    message.replaceChildren();
    try {
      const parsed = await readMasterFile(file);
      if (!parsed.ok) { error.textContent = parsed.message; return; }
      saveImported(parsed.list, file.name);
      render();
      message.replaceChildren(h('p', { class: 'result-text' }, '取り込みました'), ...parsed.notes.map((n) => h('p', { class: 'warn' }, n)));
    } catch (e) {
      showError(error, e);
    } finally {
      input.value = '';
    }
  });
  render();
  return screen({
    title: '名簿・機械の一覧', backHref: '#/', backLabel: '最初の画面',
    body: [
      h('p', { class: 'hint' }, '担当者の名前と地質調査技士の登録番号、試錐機・エンジン・ポンプを、入力欄の ▼ から選べるようにします。社内の一覧ファイルを端末ごとに取り込んでください。一覧はこの端末の中だけに保存され、案件のバックアップには含まれません。'),
      input, body,
    ],
  });
}

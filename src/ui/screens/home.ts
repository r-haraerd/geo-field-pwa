import { projectDbAvailable } from '../../api/projectDb';
import { GROUP_LABEL, MODULES, type FieldModule } from '../../modules';
import { handOver } from '../backupRouting';
import { errorText, screen } from '../components/layout';
import { formatDateTime, h } from '../dom';
import { installHint } from '../pwa';

function moduleCard(m: FieldModule): HTMLElement {
  return h('a', { class: 'card card-link module-card', href: `#/${m.id}`, 'data-module': m.id },
    h('div', { class: 'card-title' }, m.title),
    h('div', { class: 'card-meta' }, m.description),
    h('span', { class: 'card-open' }, '開く ›'),
  );
}

/** 最初の画面：ボーリング、または原位置試験の種類を選ぶ */
export async function homeScreen(): Promise<HTMLElement> {
  const error = errorText();
  const fileInput = h('input', { id: 'backup-file-any', type: 'file', accept: '.json,application/json', class: 'visually-hidden' });
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    const text = await file.text();
    fileInput.value = '';
    error.textContent = handOver(null, file.name, text) ? '' : `「${file.name}」は、このアプリのバックアップファイルではありません`;
  });
  const groups = (Object.keys(GROUP_LABEL) as Array<FieldModule['group']>).map((g) => ({ g, list: MODULES.filter((m) => m.group === g) }));
  return screen({
    title: '地盤調査 現場入力',
    body: [
      ...groups.flatMap(({ g, list }) => [h('h2', { class: 'section-title' }, GROUP_LABEL[g]), ...list.map(moduleCard)]),
      error,
      installHint(),
      h('p', { class: 'app-version' }, `バージョン ${__APP_VERSION__}（${formatDateTime(__BUILD_TIME__)} ビルド）`),
    ],
    footer: [
      h('label', { class: 'footer-link', for: 'backup-file-any' }, 'バックアップの取り込み'),
      fileInput,
      h('a', { class: 'footer-link', href: '#/master' }, '名簿・機械の一覧'),
      ...(projectDbAvailable() ? [h('a', { class: 'footer-link', href: '#/settings' }, '業務DB連携の設定')] : []),
    ],
  });
}

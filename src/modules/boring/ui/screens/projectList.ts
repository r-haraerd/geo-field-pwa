import { repository } from '../../db/repository';
import { formatDateTime, h } from '../../../../ui/dom';
import { screen } from '../../../../ui/components/layout';
import { confirmAndDeleteProject } from '../components/deleteProject';
import { navigate } from '../../../../router';
import { projectDbAvailable } from '../../../../api/projectDb';

export async function projectListScreen(): Promise<HTMLElement> {
  const projects = await repository.listProjectSummaries();
  const alertText = h('p', { class: 'error-text list-alert', role: 'alert' });
  const list = projects.length === 0
    ? [h('p', { class: 'empty' }, '案件がありません。下の「＋ 新しい案件」から作成してください。')]
    : projects.map((p) =>
        // カード全体が「開く」リンク。削除ボタンはリンクの外（兄弟要素）に置き、右下に重ねる
        h('div', { class: 'project-item' },
          h('a', { class: 'card card-link project-card', href: `#/boring/projects/${p.id}` },
            h('div', { class: 'card-title' }, h('span', { class: 'project-number' }, p.projectNumber), ' ', p.projectName),
            h('div', { class: 'card-meta' }, `${p.holeCount} 孔 ・ 終了 ${p.finishedCount}`),
            h('div', { class: 'card-meta' }, `最終更新 ${formatDateTime(p.updatedAt)}`),
            h('span', { class: 'card-open' }, '開く ›'),
          ),
          h('button', {
            type: 'button', class: 'project-delete', 'aria-label': `${p.projectNumber} ${p.projectName} を削除`,
            onclick: async () => {
              try {
                if (await confirmAndDeleteProject(p.id)) navigate('/boring');
              } catch (e) {
                alertText.textContent = e instanceof Error ? e.message : String(e);
              }
            },
          }, '削除'),
        ));

  return screen({
    title: 'ボーリング',
    backHref: '#/',
    backLabel: '最初の画面',
    body: [
      alertText,
      ...list,
    ],
    footer: [
      h('a', { class: 'btn btn-primary btn-large', href: '#/boring/projects/new' }, '＋ 新しい案件'),
      h('a', { class: 'footer-link', href: '#/boring/import' }, 'バックアップの取り込み（復元・受け取り・結合）'),
      ...(projectDbAvailable() ? [h('a', { class: 'footer-link', href: '#/settings' }, '業務DB連携の設定')] : []),
    ],
  });
}

import { navigate, type Params } from '../../../../router';
import { errorText, screen, showError } from '../../../../ui/components/layout';
import { h } from '../../../../ui/dom';
import { repository } from '../../db/repository';
import { deepestMm } from '../../domain/calc';
import { formatScaled } from '../../domain/validation';
import { backupStatus } from '../components/deleteProject';
import { holeState } from './holeDetail';

/** 案件画面：孔を選ぶ・追加する */
export async function projectDetailScreen({ projectId }: Params): Promise<HTMLElement> {
  const project = await repository.getProject(projectId);
  const holes = await repository.listHoles(projectId);
  const backup = backupStatus(project);
  const error = errorText();
  const nameInput = h('input', { id: 'hole-name', class: 'text-input', type: 'text', autocomplete: 'off', placeholder: '例：BV-1', enterkeyhint: 'done' });
  const add = async () => {
    error.textContent = '';
    try {
      const hole = await repository.addHole(projectId, nameInput.value);
      navigate(`/boring/holes/${hole.id}`);
    } catch (e) {
      showError(error, e);
    }
  };
  const form = h('form', { class: 'card', novalidate: true },
    h('label', { class: 'field-label', for: 'hole-name' }, 'ボーリング孔を追加（孔名）'), nameInput,
    h('button', { type: 'submit', class: 'btn btn-secondary', 'data-action': 'add-hole' }, '＋ 孔を追加'), error);
  form.addEventListener('submit', (e) => { e.preventDefault(); void add(); });

  return screen({
    title: `${project.projectNumber} ${project.projectName}`, backHref: '#/boring', backLabel: '案件一覧',
    body: [
      h('div', { class: 'progress-line' }, h('span', {}, `${holes.length} 孔`), h('span', {}, `終了 ${holes.filter((x) => x.status === 'finished').length}`)),
      ...holes.map((x) => {
        const state = holeState(x);
        return h('a', { class: `card card-link test-card ${state.key}`, href: `#/boring/holes/${x.id}`, 'data-hole': x.name },
          h('div', { class: 'test-card-head' }, h('span', { class: 'card-title' }, x.name), h('span', { class: `status-chip ${state.key}` }, state.label)),
          h('div', { class: 'card-meta' }, `掘進深度 ${formatScaled(deepestMm(x), 3, 2)} m`), h('span', { class: 'card-open' }, '›'));
      }),
      form,
      h('a', { class: 'card card-link data-link', href: `#/boring/projects/${projectId}/data` },
        h('div', { class: 'card-heading' }, 'データ出力・バックアップ'), h('div', { class: `backup-status ${backup.stale ? 'stale' : 'fresh'}` }, backup.text), h('span', { class: 'card-open' }, '›')),
    ],
  });
}

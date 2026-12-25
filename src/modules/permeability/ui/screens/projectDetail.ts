import { repository, type TestSummary } from '../../db/repository';
import { METHOD_LABEL, formatM } from '../../domain/types';
import type { Params } from '../../../../router';
import { h } from '../../../../ui/dom';
import { screen } from '../../../../ui/components/layout';
import { backupStatus } from '../components/deleteProject';

/** 試験の状態（画面表示用） */
export function testState(t: { status: string; readingCount: number; conditions: unknown }): { key: 'todo' | 'doing' | 'done'; label: string } {
  if (t.status === 'finished') return { key: 'done', label: '終了' };
  if (!t.conditions) return { key: 'todo', label: '条件未入力' };
  if (t.readingCount === 0) return { key: 'todo', label: '未測定' };
  return { key: 'doing', label: '測定中' };
}

function testCard(t: TestSummary): HTMLElement {
  const state = testState(t);
  const c = t.conditions;
  return h('a', { class: `card card-link test-card ${state.key}`, href: `#/permeability/tests/${t.id}`, 'data-test': String(t.testNumber) },
    h('div', { class: 'test-card-head' },
      h('span', { class: 'test-no' }, `試験 ${t.testNumber}`),
      h('span', { class: `status-chip ${state.key}` }, state.label),
    ),
    c
      ? h('div', { class: 'card-title' }, `${c.holeName}　GL-${formatM(c.sectionTopMm, 2)}〜${formatM(c.sectionBottomMm, 2)} m`)
      : h('div', { class: 'card-meta' }, '孔番・試験区間・試験方法を入力してください'),
    t.method ? h('div', { class: 'card-meta' }, `${METHOD_LABEL[t.method]} ・ 記録 ${t.readingCount} 件`) : null,
    h('span', { class: 'card-open' }, '›'),
  );
}

/** 案件画面：試験 1〜n から記録する試験を選ぶ */
export async function projectDetailScreen({ projectId }: Params): Promise<HTMLElement> {
  const project = await repository.getProject(projectId);
  const tests = await repository.listTestSummaries(projectId);
  const measured = tests.filter((t) => t.readingCount > 0).length;
  const finished = tests.filter((t) => t.status === 'finished').length;
  const backup = backupStatus(project);

  return screen({
    title: `${project.projectNumber} ${project.projectName}`,
    backHref: '#/permeability',
    backLabel: '案件一覧',
    body: [
      h('div', { class: 'progress-line' },
        h('span', {}, `試験数量 ${tests.length}`),
        h('span', {}, `記録あり ${measured} ・ 終了 ${finished}`),
      ),
      h('p', { class: 'hint' }, '記録する試験を選んでください'),
      ...tests.map(testCard),
      h('a', { class: 'card card-link data-link', href: `#/permeability/projects/${projectId}/data` },
        h('div', { class: 'card-heading' }, 'データ出力・バックアップ'),
        h('div', { class: `backup-status ${backup.stale ? 'stale' : 'fresh'}` }, backup.text),
        h('span', { class: 'card-open' }, '›'),
      ),
      h('a', { class: 'link-row subtle', href: `#/permeability/projects/${projectId}/settings` }, '試験数量の変更 ›'),
    ],
  });
}

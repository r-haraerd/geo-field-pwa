import { repository } from '../../db/repository';
import { MAX_TESTS } from '../../domain/types';
import { normalizeDigits } from '../../domain/validation';
import { navigate, type Params } from '../../../../router';
import { h } from '../../../../ui/dom';
import { errorText, screen, showError } from '../../../../ui/components/layout';

export async function projectSettingsScreen({ projectId }: Params): Promise<HTMLElement> {
  const project = await repository.getProject(projectId);
  const tests = await repository.listTestSummaries(projectId);
  const input = h('input', {
    id: 'test-count', class: 'text-input count-input', type: 'text', inputmode: 'numeric', pattern: '[0-9]*',
    autocomplete: 'off', value: String(tests.length), 'data-autofocus': true,
  });
  const error = errorText();
  const save = async () => {
    const text = normalizeDigits(input.value);
    try {
      await repository.setTestCount(projectId, /^[0-9]+$/.test(text) ? Number(text) : NaN);
      navigate(`/permeability/projects/${projectId}`);
    } catch (e) {
      showError(error, e);
    }
  };
  return screen({
    title: `${project.projectNumber} ${project.projectName}`,
    backHref: `#/permeability/projects/${projectId}`,
    backLabel: '試験一覧',
    body: [
      h('label', { class: 'field-label', for: 'test-count' }, '試験数量'),
      h('div', { class: 'count-row' }, input, h('span', { class: 'unit' }, '試験')),
      h('p', { class: 'hint' }, `1〜${MAX_TESTS}。減らすと末尾の試験枠を削除します（条件や記録がある枠は削除できません）。`),
      error,
    ],
    footer: [h('button', { type: 'button', class: 'btn btn-primary btn-large', onclick: () => void save() }, '保存')],
  });
}

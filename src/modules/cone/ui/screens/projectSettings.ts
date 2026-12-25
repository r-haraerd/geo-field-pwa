import { repository } from '../../db/repository';
import { MAX_POINTS, pointLabelOf, pointNameOf, pointNamingOf, pointPrefixOf } from '../../domain/types';
import { normalizeDigits } from '../../domain/validation';
import { navigate, type Params } from '../../../../router';
import { h } from '../../../../ui/dom';
import { confirmDialog } from '../../../../ui/components/confirmDialog';
import { errorText, screen, showError } from '../../../../ui/components/layout';
import { pointNamingField } from '../components/pointNamingField';

/**
 * 案件の設定
 * - 試験数量の変更。増やすと末尾に地点を追加、減らすと末尾の未測定地点を削除する
 * - 地点名の付け方（連番の頭の文字／地点ごとの自由な名前）の変更。記録はそのままで、地点名だけが変わる
 */
export async function projectSettingsScreen({ projectId }: Params): Promise<HTMLElement> {
  const project = await repository.getProject(projectId);
  const points = await repository.listPointSummaries(projectId);
  const current = points.length;
  const prefix = pointPrefixOf(project);
  const label = (n: number) => pointLabelOf(project, n);
  // 追加される地点の名前（自由な名前のときは、あとで名前を付けるまで頭の文字＋番号）
  const pn = (n: number) => (n <= current ? label(n) : pointNameOf(n, prefix));
  const error = errorText();
  const countInput = h('input', {
    id: 'point-count', class: 'text-input count-input', type: 'text', inputmode: 'numeric', pattern: '[0-9]*',
    autocomplete: 'off', value: String(current), 'aria-label': '試験数量',
  });

  const apply = async () => {
    error.textContent = '';
    const text = normalizeDigits(countInput.value);
    const next = /^[0-9]+$/.test(text) ? Number(text) : NaN;
    if (!Number.isInteger(next) || next < 1 || next > MAX_POINTS) {
      error.textContent = `試験数量は 1～${MAX_POINTS} の整数で入力してください`;
      return;
    }
    if (next === current) return;
    const detail = next > current
      ? `${pn(current + 1)}${next > current + 1 ? `〜${pn(next)}` : ''} を追加します。`
      : `${pn(next + 1)}${current > next + 1 ? `〜${pn(current)}` : ''} を削除します（記録がある地点は削除できません）。`;
    const ok = await confirmDialog({ message: `試験数量を ${current} → ${next} に変更しますか？`, detail, confirmLabel: '変更する' });
    if (!ok) return;
    try {
      await repository.setPointCount(projectId, next);
      navigate(`/cone/projects/${projectId}`);
    } catch (e) {
      showError(error, e);
    }
  };

  // 地点名の付け方
  const namingField = pointNamingField({
    mode: pointNamingOf(project), prefix, count: current,
    // 自由な名前の欄の初期値：保存済みの名前、なければ今の地点名
    names: Array.from({ length: current }, (_, i) => project.pointNames?.[i]?.trim() || label(i + 1)),
  });
  const namingError = errorText();
  const applyNaming = async () => {
    namingError.textContent = '';
    const problem = namingField.problem();
    if (problem) {
      namingError.textContent = problem;
      return;
    }
    const value = namingField.value();
    try {
      await repository.setPointNaming(projectId, value.mode, { prefix: value.prefix, names: value.names });
      navigate(`/cone/projects/${projectId}`);
    } catch (e) {
      showError(namingError, e);
    }
  };

  return screen({
    title: `${project.projectNumber} ${project.projectName}`,
    backHref: `#/cone/projects/${projectId}`,
    backLabel: '地点一覧',
    body: [
      h('section', { class: 'card' },
        h('h2', { class: 'card-heading' }, '試験数量の変更'),
        h('p', { class: 'hint' }, `現在 ${current} 地点（${pn(1)}〜${pn(current)}）。増やすと後ろに地点を追加し、減らすと後ろの未測定の地点を削除します。`),
        h('div', { class: 'count-row' },
          countInput,
          h('span', { class: 'unit' }, '地点'),
          h('button', { type: 'button', class: 'btn btn-secondary renumber-btn', onclick: () => void apply() }, '変更'),
        ),
        error,
      ),
      h('section', { class: 'card', id: 'prefix-card' },
        h('h2', { class: 'card-heading' }, '地点名'),
        h('p', { class: 'hint' }, '連番（K-1、K-2 … の頭の文字を変えられます）か、地点ごとの自由な名前を選べます。変えても記録はそのままで、画面・電子納品データ（XML・柱状図）・Excel の地点名が変わります。'),
        ...namingField.elements,
        h('button', { type: 'button', class: 'btn btn-secondary', 'data-action': 'save-prefix', onclick: () => void applyNaming() }, '地点名を保存'),
        namingError,
      ),
    ],
  });
}

import { repository } from '../../db/repository';
import { nowIso } from '../../../../domain/ids';
import { conflictsOf, planMerge, resolveMerge, type MatchBy, type Side, type TestData } from '../../domain/merge';
import { METHOD_LABEL, testLabel, type ProjectSnapshot } from '../../domain/types';
import { navigate } from '../../../../router';
import { formatDateTime, h } from '../../../../ui/dom';
import { errorText, showError } from '../../../../ui/components/layout';

function describe(t: TestData): string {
  const parts = [t.test.conditions ? `${testLabel(t.test)}・${METHOD_LABEL[t.test.method!]}` : '条件なし'];
  parts.push(t.readings.length === 0 ? '記録なし' : `記録 ${t.readings.length} 件・最終 ${formatDateTime(t.readings[t.readings.length - 1].recordedAt)}`);
  parts.push(`更新 ${formatDateTime(t.test.updatedAt)}`);
  return parts.join(' ／ ');
}

const nameOf = (n: number) => `試験 ${n}`;

/**
 * 結合内容の確認（取り込み画面の中に表示する）。
 * 自動で決まる試験は一覧で示し、両方で別々に入力された試験（競合）だけ利用者に選んでもらう。
 */
export async function mergeReview(localProjectId: string, incoming: ProjectSnapshot, matchBy: MatchBy): Promise<HTMLElement> {
  const local = await repository.getProjectSnapshot(localProjectId);
  const plan = planMerge(local, incoming, matchBy);
  const conflicts = conflictsOf(plan);
  const choices: Record<number, Side> = {};
  const error = errorText();
  let busy = false;

  const takes = plan.items.filter((i) => i.kind === 'take' || i.kind === 'add').map((i) => nameOf(i.testNumber));
  const keeps = plan.items.filter((i) => i.kind === 'keep' && (i.reason === 'localExtends' || i.reason === 'localNewer')).map((i) => nameOf(i.testNumber));

  const mergeButton = h('button', { type: 'button', class: 'btn btn-primary btn-large', 'data-merge': true }, '結合する');
  const updateButton = () => {
    const remaining = conflicts.filter((c) => !choices[c.testNumber]).length;
    mergeButton.disabled = remaining > 0;
    mergeButton.textContent = remaining > 0 ? `残り ${remaining} 試験を選んでください` : '結合する';
  };

  const conflictCards = conflicts.map((c) => {
    const option = (side: Side, label: string, data: TestData) => {
      const button = h('button', { type: 'button', class: 'choice-btn', 'data-side': side, 'aria-pressed': 'false' },
        h('span', { class: 'choice-label' }, label),
        h('span', { class: 'choice-detail' }, describe(data)),
      );
      button.addEventListener('click', () => {
        choices[c.testNumber] = side;
        card.querySelectorAll('.choice-btn').forEach((b) => {
          b.classList.toggle('selected', b === button);
          b.setAttribute('aria-pressed', String(b === button));
        });
        updateButton();
      });
      return button;
    };
    const card = h('section', { class: 'card conflict-card', 'data-test': String(c.testNumber) },
      h('h3', { class: 'card-heading' }, `${nameOf(c.testNumber)}：両方で別々に入力されています`),
      h('p', { class: 'hint' }, 'どちらを残すか選んでください。選ばなかった方の条件と記録は、この試験から消えます。'),
      option('local', 'この端末の内容を残す', c.local),
      option('incoming', 'ファイルの内容を採用', c.incoming),
    );
    return card;
  });

  mergeButton.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    try {
      await repository.applyMerge(resolveMerge(plan, choices, nowIso()));
      navigate(`/permeability/projects/${localProjectId}`);
    } catch (e) {
      showError(error, e);
    } finally {
      busy = false;
    }
  });
  updateButton();

  return h('div', { class: 'merge-review' },
    h('h2', { class: 'section-title' }, `「${local.project.projectNumber} ${local.project.projectName}」に結合します`),
    h('p', { class: 'hint' }, matchBy === 'id'
      ? '同じ案件（配布されたもの）として、試験どうしを照合しました。'
      : '業務番号が同じ別の案件として、試験番号で照合しました。'),
    h('ul', { class: 'merge-summary' },
      h('li', {}, h('strong', {}, 'ファイルから取り込む：'), takes.length ? takes.join('、') : 'なし'),
      keeps.length ? h('li', {}, h('strong', {}, 'この端末の方が新しい（そのまま）：'), keeps.join('、')) : null,
      h('li', {}, h('strong', {}, '選択が必要：'), conflicts.length ? conflicts.map((c) => nameOf(c.testNumber)).join('、') : 'なし'),
    ),
    plan.skipped.length
      ? h('p', { class: 'notice' }, `${plan.skipped.map(nameOf).join('、')}（ファイル側）は照合できる試験がないため取り込みません。内容を確認してください。`)
      : null,
    ...conflictCards,
    error,
    mergeButton,
  );
}

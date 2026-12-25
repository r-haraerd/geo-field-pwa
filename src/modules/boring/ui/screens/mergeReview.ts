import { navigate } from '../../../../router';
import { errorText, showError } from '../../../../ui/components/layout';
import { formatDateTime, h } from '../../../../ui/dom';
import { repository } from '../../db/repository';
import { deepestMm } from '../../domain/calc';
import { planMerge, resolveMerge, type HoleMergeItem, type Side } from '../../domain/merge';
import { recordCount, type Hole, type ProjectSnapshot } from '../../domain/types';
import { formatScaled } from '../../domain/validation';

const describe = (x: Hole) => `${x.name} ／ 深度 ${formatScaled(deepestMm(x), 3, 2)} m ・ 記録 ${recordCount(x)} 件 ／ 更新 ${formatDateTime(x.updatedAt)}`;

/** 結合内容の確認。自動で決まる孔は一覧で示し、両方で変わっている孔だけ利用者に選んでもらう */
export async function mergeReview(localProjectId: string, incoming: ProjectSnapshot): Promise<HTMLElement> {
  const local = await repository.getProjectSnapshot(localProjectId);
  const plan = planMerge(local, incoming);
  const conflicts = plan.items.filter((i): i is Extract<HoleMergeItem, { kind: 'conflict' }> => i.kind === 'conflict');
  const choices: Record<string, Side> = {};
  const error = errorText();
  let busy = false;
  const names = (f: (i: HoleMergeItem) => boolean) => plan.items.filter(f).map((i) => (i.kind === 'add' ? i.incoming.name : i.local.name));
  const takes = names((i) => i.kind === 'add' || i.kind === 'take');
  const keeps = names((i) => i.kind === 'keep' && i.reason === 'newer');

  const mergeButton = h('button', { type: 'button', class: 'btn btn-primary btn-large', 'data-merge': true }, '結合する');
  const updateButton = () => {
    const rest = conflicts.filter((c) => !choices[c.local.id]).length;
    mergeButton.disabled = rest > 0;
    mergeButton.textContent = rest > 0 ? `残り ${rest} 孔を選んでください` : '結合する';
  };
  const cards = conflicts.map((c) => {
    const option = (side: Side, label: string, hole: Hole) => {
      const button = h('button', { type: 'button', class: 'choice-btn', 'data-side': side, 'aria-pressed': 'false' },
        h('span', { class: 'choice-label' }, label), h('span', { class: 'choice-detail' }, describe(hole)));
      button.addEventListener('click', () => {
        choices[c.local.id] = side;
        card.querySelectorAll('.choice-btn').forEach((b) => { b.classList.toggle('selected', b === button); b.setAttribute('aria-pressed', String(b === button)); });
        updateButton();
      });
      return button;
    };
    const card = h('section', { class: 'card conflict-card', 'data-hole': c.local.name },
      h('h3', { class: 'card-heading' }, `${c.local.name}：両方で別々に変更されています`),
      h('p', { class: 'hint' }, 'どちらを残すか選んでください。選ばなかった方の変更は消えます。'),
      option('local', 'この端末の記録を残す', c.local), option('incoming', 'ファイルの記録を採用', c.incoming));
    return card;
  });
  mergeButton.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    try {
      await repository.applyMerge(localProjectId, resolveMerge(plan, choices));
      navigate(`/boring/projects/${localProjectId}`);
    } catch (e) {
      showError(error, e);
    } finally {
      busy = false;
    }
  });
  updateButton();
  return h('div', { class: 'merge-review' },
    h('h2', { class: 'section-title' }, `「${local.project.projectNumber} ${local.project.projectName}」に結合します`),
    h('ul', { class: 'merge-summary' },
      h('li', {}, h('strong', {}, 'ファイルから取り込む：'), takes.join('、') || 'なし'),
      keeps.length ? h('li', {}, h('strong', {}, 'この端末の方が新しい（そのまま）：'), keeps.join('、')) : null,
      h('li', {}, h('strong', {}, '選択が必要：'), conflicts.map((c) => c.local.name).join('、') || 'なし')),
    ...cards, error, mergeButton);
}

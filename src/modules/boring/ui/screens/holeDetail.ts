import { navigate, type Params } from '../../../../router';
import { confirmDialog } from '../../../../ui/components/confirmDialog';
import { errorText, screen, showError } from '../../../../ui/components/layout';
import { h } from '../../../../ui/dom';
import { repository } from '../../db/repository';
import { boresOf, deepestMm, tubesOf } from '../../domain/calc';
import { recordCount, type Hole } from '../../domain/types';
import { formatDepth, formatScaled } from '../../domain/validation';
import { RECORD_KINDS, type RecordKind, type Where } from './recordList';

export function holeState(hole: Hole): { key: 'todo' | 'doing' | 'done'; label: string } {
  if (hole.status === 'finished') return { key: 'done', label: '終了' };
  return recordCount(hole) === 0 ? { key: 'todo', label: '未着手' } : { key: 'doing', label: '掘進中' };
}

/** 入力の状況（一番新しい内容と件数） */
interface Progress { text: string; done: boolean; none?: boolean }
function progress(hole: Hole, kind: RecordKind): Progress {
  const rows = kind.rows(hole);
  if (kind.where === 'office') {
    const done = rows.filter((r) => r.done).length;
    return rows.length === 0 ? { text: '現場の記録がまだありません', done: false } : { text: `${done} / ${rows.length} ${kind.path === 'core' ? '区間' : '層'} 入力済み`, done: done === rows.length };
  }
  if (rows.length === 0 && kind.where === 'extra') {
    const auto = kind.path === 'bores' ? boresOf(hole).map((b) => `φ${b.diameterMm} 〜${formatDepth(b.bottomCm)} m`) : kind.path === 'tubes' ? tubesOf(hole).map((t) => `${t.bitName} 〜${formatDepth(t.bottomCm)} m`) : [];
    return { text: auto.length ? `自動：${auto.join('、')}` : 'なし', done: false, none: true };
  }
  if (rows.length === 0) return { text: '未入力', done: false };
  const c = rows[rows.length - 1].cells;
  const latest: Partial<Record<RecordKind['path'], string>> = {
    days: `${c[0]}　${c[1]} m`, spts: `${c[0]} m　N = ${c[1]}`, runs: `${c[0]} m　${c[2] === '―' ? '掘削時間 未入力' : `${c[2]} cm/h`}`, layers: `${c[0]} m　${c[1]}`,
    samples: `${c[1]}（${c[0]} m）`, waters: `${c[0]}　GL-${c[3]} m`, bores: `〜${c[0]} m　φ${c[1]} mm`, tubes: `〜${c[0]} m　${[c[1], c[2]].filter(Boolean).join('・')}`,
  };
  return { text: `${latest[kind.path]}（${rows.length} 件）`, done: true };
}

/** 孔の画面：何を記録するかを選ぶ */
export async function holeDetailScreen({ holeId }: Params): Promise<HTMLElement> {
  const { hole, project } = await repository.getHoleView(holeId);
  const error = errorText();
  const state = holeState(hole);
  const base = `#/boring/holes/${holeId}`;
  const hd = hole.header;
  const extra = RECORD_KINDS.filter((k) => k.where === 'extra');
  const card = (path: string, title: string, items: string, state: Progress) =>
    h('a', { class: 'card card-link record-kind', href: `${base}/${path}`, 'data-kind': path },
      h('div', { class: 'card-title' }, title), h('div', { class: 'kind-items' }, items), h('div', { class: `kind-state${state.done ? ' done' : state.none ? ' none' : ''}` }, state.text), h('span', { class: 'card-open' }, '›'));
  const kinds = (where: Where) => RECORD_KINDS.filter((k) => k.where === where).map((k) => card(k.path, k.title, k.description, progress(hole, k)));
  const crewText = [hd.machine, hd.drillerName].filter(Boolean).join('　');
  const crew = { text: crewText || '未入力', done: Boolean(hd.machine && hd.drillerName) };
  const run = async (fn: () => Promise<void>) => { try { await fn(); } catch (e) { showError(error, e); } };

  const finish = () => run(async () => {
    if (!(await confirmDialog({ message: `${hole.name} を終了しますか？`, detail: `掘進深度 ${formatScaled(deepestMm(hole), 3, 2)} m。終了後も記録は直せます。`, confirmLabel: '孔を終了' }))) return;
    await repository.setStatus(holeId, 'finished');
    navigate(`/boring/holes/${holeId}`);
  });
  const reopen = () => run(async () => { await repository.setStatus(holeId, 'active'); navigate(`/boring/holes/${holeId}`); });
  const remove = () => run(async () => {
    if (!(await confirmDialog({ message: `${hole.name} を削除しますか？`, detail: `この孔の記録 ${recordCount(hole)} 件がすべて消え、元に戻せません。`, confirmLabel: '孔を削除', danger: true }))) return;
    await repository.deleteHole(holeId);
    navigate(`/boring/projects/${project.id}`);
  });

  return screen({
    title: `${project.projectNumber} ${hole.name}`, backHref: `#/boring/projects/${project.id}`, backLabel: '孔一覧',
    body: [
      h('div', { class: 'test-hero' },
        h('div', { class: 'test-hero-name' }, hole.name, h('span', { class: `status-chip ${state.key}` }, state.label)),
        h('div', { class: 'hole-depth' }, `掘進深度 ${formatScaled(deepestMm(hole), 3, 2)} m`),
      ),
      h('section', { class: 'where-section field' },
        h('h2', {}, '現場で入力'), h('p', { class: 'hint' }, '岩盤日報と同じ項目です。'),
        card('crew', '機械・オペレーター', '試錐機・エンジン・ポンプ・オペレーター・登録番号', crew),
        ...kinds('field')),
      h('section', { class: 'where-section office' },
        h('h2', {}, '事務所で入力'), h('p', { class: 'hint' }, '電子納品に必要な、日報にない項目です。'),
        ...kinds('office'),
        card('header', '孔の情報', '孔口標高・座標・角度・住所・主任技師などの担当者', { text: hd.elevationCm !== null && hd.lat.d && hd.chiefName ? '入力済み' : '未入力の項目があります', done: Boolean(hd.elevationCm !== null && hd.lat.d && hd.chiefName) })),
      h('details', { class: 'where-section extra', open: extra.some((k) => k.path !== 'waters' && k.rows(hole).length > 0) },
        h('summary', {}, '必要なときだけ入力'), ...kinds('extra')),
      error,
      hole.status === 'finished'
        ? h('button', { type: 'button', class: 'btn btn-secondary', onclick: () => void reopen() }, '掘進を再開')
        : h('button', { type: 'button', class: 'btn btn-secondary', onclick: () => void finish() }, '孔を終了'),
      h('section', { class: 'danger-zone' }, h('button', { type: 'button', class: 'btn btn-danger-outline', onclick: () => void remove() }, 'この孔を削除')),
    ],
    footer: hole.status === 'finished' ? [] : [h('div', { class: 'two-buttons' },
      h('a', { class: 'btn btn-primary', href: `${base}/runs/new` }, '掘進を記録'),
      h('a', { class: 'btn btn-primary', href: `${base}/spts/new` }, '標準貫入を記録'))],
  });
}

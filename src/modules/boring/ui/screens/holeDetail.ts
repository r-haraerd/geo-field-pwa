import { navigate, type Params } from '../../../../router';
import { confirmDialog } from '../../../../ui/components/confirmDialog';
import { errorText, screen, showError } from '../../../../ui/components/layout';
import { h } from '../../../../ui/dom';
import { repository } from '../../db/repository';
import { deepestMm, nValueText, runResults, waterDepthCm } from '../../domain/calc';
import { recordCount, type Hole, type RecordKey } from '../../domain/types';
import { formatDepth, formatScaled } from '../../domain/validation';
import { RECORD_KINDS } from './recordList';

export function holeState(hole: Hole): { key: 'todo' | 'doing' | 'done'; label: string } {
  if (hole.status === 'finished') return { key: 'done', label: '終了' };
  return recordCount(hole) === 0 ? { key: 'todo', label: '未着手' } : { key: 'doing', label: '掘進中' };
}

/** 各記録の最新の内容（1 行） */
function latest(hole: Hole, key: RecordKey): string {
  const n = hole[key].length;
  if (n === 0) return '記録なし';
  const text = (): string => {
    switch (key) {
      case 'runs': { const r = runResults(hole).at(-1)!; return `${formatDepth(r.topCm)}〜${formatDepth(r.run.bottomCm)} m　${r.speed === null ? '削孔時間 未入力' : `${r.speed} cm/h`}`; }
      case 'spts': { const s = hole.spts.at(-1)!; return `${formatDepth(s.startCm)} m　N = ${nValueText(s)}`; }
      case 'days': { const d = hole.days.at(-1)!; return `${d.date}　${formatDepth(d.depthCm)} m`; }
      case 'waters': { const w = hole.waters.at(-1)!; return `${w.date}　GL-${formatDepth(waterDepthCm(w))} m`; }
      case 'layers': { const l = hole.layers.at(-1)!; return `〜${formatDepth(l.bottomCm)} m　${l.name}`; }
      case 'bores': { const b = hole.bores.at(-1)!; return `〜${formatDepth(b.bottomCm)} m　φ${b.diameterMm} mm`; }
      case 'tubes': { const t = hole.tubes.at(-1)!; return `〜${formatDepth(t.bottomCm)} m　${[t.tubeName, t.bitName].filter(Boolean).join('・')}`; }
      case 'samples': { const s = hole.samples.at(-1)!; return `${s.sampleNo}（${formatDepth(s.topCm)}〜${formatDepth(s.bottomCm)} m）`; }
    }
  };
  return `${text()}（${n} 件）`;
}

/** 孔の画面：何を記録するかを選ぶ */
export async function holeDetailScreen({ holeId }: Params): Promise<HTMLElement> {
  const { hole, project } = await repository.getHoleView(holeId);
  const error = errorText();
  const state = holeState(hole);
  const base = `#/boring/holes/${holeId}`;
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
      ...RECORD_KINDS.map((k) => h('a', { class: 'card card-link record-kind', href: `${base}/${k.key}`, 'data-kind': k.key },
        h('div', { class: 'card-title' }, k.title), h('div', { class: 'card-meta' }, hole[k.key].length ? latest(hole, k.key) : k.description), h('span', { class: 'card-open' }, '›'))),
      h('a', { class: 'card card-link record-kind', href: `${base}/header`, 'data-kind': 'header' },
        h('div', { class: 'card-title' }, '孔の情報'), h('div', { class: 'card-meta' }, '孔口標高・座標・角度・機械・担当者'), h('span', { class: 'card-open' }, '›')),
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

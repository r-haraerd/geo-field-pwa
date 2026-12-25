import type { Params } from '../../../../router';
import { screen } from '../../../../ui/components/layout';
import { h } from '../../../../ui/dom';
import { repository } from '../../db/repository';
import { nValueText, runResults, waterDepthCm } from '../../domain/calc';
import { PROTECTS, ROCK_CLASSES, SAMPLE_METHODS, WATER_STATUSES, labelOf } from '../../domain/codes';
import type { Hole, RecordKey } from '../../domain/types';
import { formatDepth, formatScaled } from '../../domain/validation';
import { whereTag } from '../components/recordForm';

export type Where = 'field' | 'office' | 'extra';

export interface RecordKind {
  /** 一覧の場所（/boring/holes/:holeId/ の後ろ） */
  path: RecordKey | 'core' | 'class';
  where: Where;
  title: string;
  /** 入力する項目 */
  description: string;
  /** 追加ボタン。空なら追加しない（現場の記録に書き足すもの） */
  addLabel?: string;
  /** 一覧の見出し */
  heads: string[];
  /** 一覧の 1 行（id と、見出しに対応する値）。done は書き足しが済んだか */
  rows: (hole: Hole) => Array<{ id: string; cells: string[]; done?: boolean }>;
  /** 一覧の下に出す説明 */
  note?: string;
}

const num = (v: number | null, digits = 0) => (v === null ? '―' : formatScaled(v, digits));

/** 並び順は岩盤日報に合わせる */
export const RECORD_KINDS: RecordKind[] = [
  {
    path: 'days', where: 'field', title: '作業日', description: '日付・作業前水位・作業後水位・掘進深度・ケーシング', addLabel: '＋ 作業日を記録', heads: ['日付', '掘進深度 (m)', '作業前水位', '作業後水位', 'ケーシング (m)'],
    rows: (hole) => hole.days.map((d) => {
      const water = (status: string) => { const w = hole.waters.find((x) => x.date === d.date && x.status === status); return w ? `GL-${formatDepth(waterDepthCm(w))}` : '―'; };
      return { id: d.id, cells: [d.date, formatDepth(d.depthCm), water('1'), water('3'), d.casings.map((c) => `${c.diameterMm === null ? '' : `φ${c.diameterMm} `}${formatDepth(c.bottomCm)}`).join('、') || '―'] };
    }),
  },
  {
    path: 'spts', where: 'field', title: '標準貫入試験', description: '試験深度・10 cm ごとの打撃回数・貫入量', addLabel: '＋ 試験を記録', heads: ['開始深度 (m)', 'N値（回/mm）', '1 段目', '2 段目', '3 段目'],
    rows: (hole) => hole.spts.map((s) => ({
      id: s.id,
      cells: [
        formatDepth(s.startCm), nValueText(s),
        ...[0, 1, 2].map((i) => { const v = s.steps[i]; return v ? (v.penetrationMm === 100 ? String(v.blows) : `${v.blows}/${v.penetrationMm}`) : ''; }),
      ],
    })),
  },
  {
    path: 'runs', where: 'field', title: '掘進', description: '開始・休止・刃先種類・回転数・給圧・送水量・排水量・送水圧', addLabel: '＋ 次の区間を記録',
    heads: ['深度 (m)', '時間 (分)', '削孔速度 (cm/h)', '刃先', '回転', '給圧', '送水', '排水', '送水圧'],
    rows: (hole) => runResults(hole).map((r) => ({
      id: r.run.id,
      cells: [
        `${formatDepth(r.topCm)}〜${formatDepth(r.run.bottomCm)}`, num(r.run.minutes), num(r.speed), r.run.bit || '―', num(r.run.rpm), num(r.run.feed10, 1),
        num(r.run.waterFlow), num(r.run.returnFlow), num(r.run.waterPressure10, 1),
      ],
    })),
  },
  {
    path: 'layers', where: 'field', title: '地質', description: '下端深度・地質名・色調・記事', addLabel: '＋ 地質を記録', heads: ['深度 (m)', '地質名', '色調'],
    rows: (hole) => layerRows(hole).map(({ l, range }) => ({ id: l.id, cells: [range, l.name, l.colorAfter ? `${l.color}→${l.colorAfter}` : l.color] })),
  },
  {
    path: 'core', where: 'office', title: 'コア', description: 'コア採取率・最大コア長・RQD', heads: ['深度 (m)', 'コア長 (cm)', '採取率', '最大 (cm)', 'RQD'],
    rows: (hole) => runResults(hole).map((r) => ({
      id: r.run.id, done: r.run.coreCm !== null,
      cells: [`${formatDepth(r.topCm)}〜${formatDepth(r.run.bottomCm)}`, num(r.run.coreCm), ...(r.run.coreCm === null ? ['―', '―', '―'] : [`${r.recovery}%`, String(r.maxCoreCm), `${r.rqd}%`])],
    })),
    note: '区間は、現場の「掘進」の記録から作られます。',
  },
  {
    path: 'class', where: 'office', title: 'コアの区分', description: '記号・相対密度・相対稠度・硬軟・形状・割れ目・風化・変質・岩級', heads: ['深度 (m)', '地質名', '記号', '岩級'],
    rows: (hole) => layerRows(hole).map(({ l, range }) => ({
      id: l.id, done: [l.density, l.consistency, l.hardness, l.coreShape, l.crack, l.weathering, l.alteration, l.rockClass].some(Boolean),
      cells: [range, l.name, l.symbol, l.rockClass ? labelOf(ROCK_CLASSES, l.rockClass) : '―'],
    })),
    note: '層は、現場の「地質」の記録から作られます。',
  },
  {
    path: 'samples', where: 'extra', title: '試料採取', description: '試料番号・採取方法', addLabel: '＋ 試料を記録', heads: ['深度 (m)', '試料番号', '採取方法', '試験'],
    rows: (hole) => hole.samples.map((s) => ({ id: s.id, cells: [`${formatDepth(s.topCm)}〜${formatDepth(s.bottomCm)}`, s.sampleNo, labelOf(SAMPLE_METHODS, s.method), s.tests] })),
  },
  {
    path: 'waters', where: 'extra', title: '孔内水位（追加の測定）', description: '作業前・作業後以外の水位、管口からの読み', addLabel: '＋ 水位を記録', heads: ['測定日', '測定したとき', '読み (m)', '水位 GL- (m)'],
    rows: (hole) => hole.waters.map((w) => ({ id: w.id, cells: [w.date, labelOf(WATER_STATUSES, w.status), formatDepth(w.readingCm), formatDepth(waterDepthCm(w))] })),
    note: '「作業日」で入力した作業前水位・作業後水位も、ここに並びます。',
  },
  {
    path: 'bores', where: 'extra', title: '孔径・孔壁保護', description: '作業日のケーシングから自動で作ります。違うときだけ入力', addLabel: '＋ 孔径を記録', heads: ['下端 (m)', '孔径 (mm)', '孔壁保護', '理由'],
    rows: (hole) => hole.bores.map((b) => ({ id: b.id, cells: [formatDepth(b.bottomCm), String(b.diameterMm), b.protect ? labelOf(PROTECTS, b.protect) : 'なし', b.reason] })),
    note: 'ここに 1 件でも記録があると、作業日のケーシングは使わず、ここの記録だけを電子納品に出します。',
  },
  {
    path: 'tubes', where: 'extra', title: 'コアチューブ・ビット', description: '掘進の刃先種類から自動で作ります。違うときだけ入力', addLabel: '＋ コアチューブ・ビットを記録', heads: ['下端 (m)', 'コアチューブ', 'ビット'],
    rows: (hole) => hole.tubes.map((t) => ({ id: t.id, cells: [formatDepth(t.bottomCm), t.tubeName, t.bitName] })),
    note: 'ここに 1 件でも記録があると、掘進の刃先種類は使わず、ここの記録だけを電子納品に出します。',
  },
];

function layerRows(hole: Hole) {
  return hole.layers.map((l, i) => ({ l, range: `${formatDepth(i ? hole.layers[i - 1].bottomCm : 0)}〜${formatDepth(l.bottomCm)}` }));
}

/** 記録の一覧。深度・日付の順に並べる */
export function recordListScreen(path: RecordKind['path']) {
  const kind = RECORD_KINDS.find((k) => k.path === path)!;
  return async ({ holeId }: Params): Promise<HTMLElement> => {
    const { hole } = await repository.getHoleView(holeId);
    const base = `#/boring/holes/${holeId}`;
    const rows = kind.rows(hole);
    const editHref = (id: string) => (path === 'core' ? `${base}/runs/${id}/core` : path === 'class' ? `${base}/layers/${id}/class` : `${base}/${path}/${id}`);
    const todo = rows.find((r) => r.done === false);
    return screen({
      title: `${hole.name} ${kind.title}`, backHref: base, backLabel: hole.name,
      body: [
        kind.where === 'extra' ? null : whereTag(kind.where),
        rows.length === 0
          ? h('p', { class: 'empty' }, kind.addLabel ? 'まだ記録がありません' : '現場の記録がまだありません')
          : h('div', { class: 'table-wrap' }, h('table', { class: 'record-table boring-table' },
              h('thead', {}, h('tr', {}, h('th', {}, ''), ...kind.heads.map((t) => h('th', {}, t)))),
              h('tbody', {}, ...rows.map((r) => h('tr', {},
                h('td', { class: 'edit-cell' }, h('a', { class: `edit-link${r.done === false ? ' todo' : ''}`, href: editHref(r.id) }, r.done === false ? '入力' : '修正')),
                ...r.cells.map((c) => h('td', {}, c))))))),
        rows.length ? h('p', { class: 'hint' }, `${rows.length} 件。表は横に動かせます。`) : null,
        kind.note ? h('p', { class: 'hint' }, kind.note) : null,
      ],
      footer: kind.addLabel
        ? [h('a', { class: 'btn btn-primary btn-large', href: `${base}/${path}/new` }, kind.addLabel)]
        : todo ? [h('a', { class: 'btn btn-primary btn-large', href: editHref(todo.id) }, `${todo.cells[0]} m から入力`)] : [],
    });
  };
}

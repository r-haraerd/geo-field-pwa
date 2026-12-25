import type { Params } from '../../../../router';
import { screen } from '../../../../ui/components/layout';
import { h } from '../../../../ui/dom';
import { repository } from '../../db/repository';
import { nValueText, runResults, waterDepthCm } from '../../domain/calc';
import { PROTECTS, SAMPLE_METHODS, WATER_STATUSES, labelOf } from '../../domain/codes';
import type { Hole, RecordKey } from '../../domain/types';
import { formatDepth, formatScaled } from '../../domain/validation';

export interface RecordKind {
  key: RecordKey;
  title: string;
  description: string;
  addLabel: string;
  /** 一覧の見出し */
  heads: string[];
  /** 一覧の 1 行（id と、見出しに対応する値） */
  rows: (hole: Hole) => Array<{ id: string; cells: string[] }>;
}

const num = (v: number | null, digits = 0) => (v === null ? '―' : formatScaled(v, digits));

export const RECORD_KINDS: RecordKind[] = [
  {
    key: 'runs', title: '掘進記録', description: '削孔時間・掘進条件・コア', addLabel: '＋ 次の区間を記録',
    heads: ['深度 (m)', '時間 (分)', '削孔速度 (cm/h)', '給圧', '回転', '送水圧', '送水', '排水', '採取率', '最大', 'RQD'],
    rows: (hole) => runResults(hole).map((r) => ({
      id: r.run.id,
      cells: [
        `${formatDepth(r.topCm)}〜${formatDepth(r.run.bottomCm)}`, num(r.run.minutes), num(r.speed), num(r.run.feed10, 1), num(r.run.rpm), num(r.run.waterPressure10, 1),
        num(r.run.waterFlow), num(r.run.returnFlow), r.recovery === null ? '―' : `${r.recovery}%`, String(r.maxCoreCm), `${r.rqd}%`,
      ],
    })),
  },
  {
    key: 'spts', title: '標準貫入試験', description: '10 cm ごとの打撃回数', addLabel: '＋ 試験を記録', heads: ['開始深度 (m)', 'N値（回/mm）', '1 段目', '2 段目', '3 段目'],
    rows: (hole) => hole.spts.map((s) => ({
      id: s.id,
      cells: [
        formatDepth(s.startCm), nValueText(s),
        ...[0, 1, 2].map((i) => { const v = s.steps[i]; return v ? (v.penetrationMm === 100 ? String(v.blows) : `${v.blows}/${v.penetrationMm}`) : ''; }),
      ],
    })),
  },
  {
    key: 'days', title: '作業日報', description: '日ごとの掘進深度・ケーシング', addLabel: '＋ 日報を記録', heads: ['日付', '掘進深度 (m)', 'ケーシング (m)', 'その日の掘進 (m)'],
    rows: (hole) => hole.days.map((d, i) => ({ id: d.id, cells: [d.date, formatDepth(d.depthCm), num(d.casingCm, 2), formatDepth(d.depthCm - (i ? hole.days[i - 1].depthCm : 0))] })),
  },
  {
    key: 'waters', title: '孔内水位', description: '管口からの読み', addLabel: '＋ 水位を記録', heads: ['測定日', '測定したとき', '読み (m)', '水位 GL- (m)'],
    rows: (hole) => hole.waters.map((w) => ({ id: w.id, cells: [w.date, labelOf(WATER_STATUSES, w.status), formatDepth(w.readingCm), formatDepth(waterDepthCm(w))] })),
  },
  {
    key: 'layers', title: 'コア観察（地層）', description: '土質・地質名、色調、記事、区分', addLabel: '＋ 地層を記録', heads: ['深度 (m)', '土質・地質名', '記号', '色調'],
    rows: (hole) => hole.layers.map((l, i) => ({
      id: l.id, cells: [`${formatDepth(i ? hole.layers[i - 1].bottomCm : 0)}〜${formatDepth(l.bottomCm)}`, l.name, l.symbol, l.colorAfter ? `${l.color}→${l.colorAfter}` : l.color],
    })),
  },
  {
    key: 'bores', title: '孔径・孔壁保護', description: '孔径、ケーシングなど', addLabel: '＋ 孔径を記録', heads: ['下端 (m)', '孔径 (mm)', '孔壁保護', '理由'],
    rows: (hole) => hole.bores.map((b) => ({ id: b.id, cells: [formatDepth(b.bottomCm), String(b.diameterMm), b.protect ? labelOf(PROTECTS, b.protect) : 'なし', b.reason] })),
  },
  {
    key: 'tubes', title: 'コアチューブ・ビット', description: '使った深度の範囲', addLabel: '＋ コアチューブ・ビットを記録', heads: ['下端 (m)', 'コアチューブ', 'ビット'],
    rows: (hole) => hole.tubes.map((t) => ({ id: t.id, cells: [formatDepth(t.bottomCm), t.tubeName, t.bitName] })),
  },
  {
    key: 'samples', title: '試料採取', description: '試料番号・採取方法', addLabel: '＋ 試料を記録', heads: ['深度 (m)', '試料番号', '採取方法', '試験'],
    rows: (hole) => hole.samples.map((s) => ({ id: s.id, cells: [`${formatDepth(s.topCm)}〜${formatDepth(s.bottomCm)}`, s.sampleNo, labelOf(SAMPLE_METHODS, s.method), s.tests] })),
  },
];

export const kindOf = (key: RecordKey): RecordKind => RECORD_KINDS.find((k) => k.key === key)!;

/** 記録の一覧。新しい区間を探しやすいよう、深度・日付の順に並べる */
export function recordListScreen(key: RecordKey) {
  const kind = kindOf(key);
  return async ({ holeId }: Params): Promise<HTMLElement> => {
    const { hole } = await repository.getHoleView(holeId);
    const base = `#/boring/holes/${holeId}`;
    const rows = kind.rows(hole);
    return screen({
      title: `${hole.name} ${kind.title}`, backHref: base, backLabel: hole.name,
      body: [
        rows.length === 0
          ? h('p', { class: 'empty' }, 'まだ記録がありません')
          : h('div', { class: 'table-wrap' }, h('table', { class: 'record-table boring-table' },
              h('thead', {}, h('tr', {}, h('th', {}, ''), ...kind.heads.map((t) => h('th', {}, t)))),
              h('tbody', {}, ...rows.map((r) => h('tr', {},
                h('td', { class: 'edit-cell' }, h('a', { class: 'edit-link', href: `${base}/${key}/${r.id}` }, '修正')),
                ...r.cells.map((c) => h('td', {}, c))))))),
        rows.length ? h('p', { class: 'hint' }, `${rows.length} 件。表は横に動かせます。`) : null,
      ],
      footer: [h('a', { class: 'btn btn-primary btn-large', href: `${base}/${key}/new` }, kind.addLabel)],
    });
  };
}

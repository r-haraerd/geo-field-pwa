// 電子納品 XML（BED0400）を読み、「現場で入力したはずの値」に戻してアプリのデータにする（照合テスト用）。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sptOverlapMm, speedOf } from '../../../src/modules/boring/domain/calc';
import { emptyHeader, type Hole, type Layer, type Project, type ProjectSnapshot, type RockCode } from '../../../src/modules/boring/domain/types';

type Node = { tag: string; text: string; children: Node[] };

function parse(xml: string): Node {
  const root: Node = { tag: '', text: '', children: [] };
  const stack = [root];
  const re = /<\?[^>]*\?>|<!DOCTYPE[^>]*>|<\/([^>]+)>|<([^\s/>]+)[^>]*?(\/?)>|([^<]+)/g;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    if (m[1]) stack.pop();
    else if (m[2]) {
      const n: Node = { tag: m[2], text: '', children: [] };
      stack[stack.length - 1].children.push(n);
      if (!m[3]) stack.push(n);
    } else if (m[4]) stack[stack.length - 1].text += m[4];
  }
  return root.children[0];
}
const all = (n: Node, tag: string) => n.children.filter((c) => c.tag === tag);
const find = (n: Node, tag: string): Node | undefined => n.children.reduce<Node | undefined>((r, c) => r ?? (c.tag === tag ? c : find(c, tag)), undefined);
const text = (n: Node, tag: string) => (find(n, tag)?.text ?? '').trim();
const cm = (v: string) => Math.round(Number(v) * 100);

/** 'private/xxx' は、公開しない実案件の照合用データ（tests/private/fixtures） */
export const fixture = (name: string) => readFileSync(name.startsWith('private/')
  ? join(import.meta.dirname, '../../private/fixtures', `${name.slice(8)}.XML`)
  : join(import.meta.dirname, '../fixtures', `${name}.XML`));

export function readBed(name: string): { snapshot: ProjectSnapshot; hole: Hole; unmatchedSpeeds: number[] } {
  const doc = parse(new TextDecoder('shift_jis').decode(fixture(name)).replace(/\r/g, ''));
  const title = all(doc, '標題情報')[0];
  const core = all(doc, 'コア情報')[0];
  let seq = 0;
  const id = () => `id-${String(++seq).padStart(6, '0')}`;
  const t = (tag: string) => text(title, tag);
  const now = '2020-02-10T00:00:00.000Z';

  const spts = all(core, '標準貫入試験').map((n) => {
    const startCm = cm(text(n, '標準貫入試験_開始深度'));
    const steps = ['0_100', '100_200', '200_300'].filter((k) => text(n, `標準貫入試験_${k}貫入量`) !== '')
      .map((k) => ({ blows: Number(text(n, `標準貫入試験_${k}打撃回数`)), penetrationMm: Number(text(n, `標準貫入試験_${k}貫入量`)) }));
    return { id: id(), startCm, seatingCm: startCm % 100 === 15 ? 15 : 0, steps };
  });
  const by = (tag: string) => new Map(all(core, tag).map((n) => [cm(text(n, `${tag}_下端深度`)), n]));
  const speeds = by('削孔速度'), feeds = by('給圧条件'), rpms = by('回転数'), waters = by('送水条件'), cores = by('コア採取率'), maxs = by('最大コア長'), rqds = by('RQD');
  const unmatchedSpeeds: number[] = [];
  let top = 0;
  const runs = [...speeds].map(([bottomCm, n]) => {
    const speed = Number(text(n, '削孔速度_削孔速度'));
    const length = bottomCm - top;
    const drilled = length * 10 - sptOverlapMm(spts, top * 10, bottomCm * 10);
    // 記録に残っていない削孔時間を、計算式に合う整数の分として求める
    const minutes = Array.from({ length: 600 }, (_, i) => i + 1).find((m) => speedOf(drilled, m) === speed) ?? null;
    if (minutes === null) unmatchedSpeeds.push(bottomCm);
    const max = maxs.has(bottomCm) ? Number(text(maxs.get(bottomCm)!, '最大コア長_コア長')) : 0;
    const rqd = rqds.has(bottomCm) ? Number(text(rqds.get(bottomCm)!, 'RQD_RQD')) : 0;
    const rest = Math.round((rqd * length) / 100) - (max >= 10 ? max : 0);
    top = bottomCm;
    const w = waters.get(bottomCm)!;
    return {
      id: id(), bottomCm, minutes, startTime: '', endTime: '',
      feed10: Math.round(Number(text(feeds.get(bottomCm)!, '給圧条件_給圧')) * 10), rpm: Number(text(rpms.get(bottomCm)!, '回転数_回転数')),
      waterPressure10: Math.round(Number(text(w, '送水条件_送水圧')) * 10), waterFlow: Number(text(w, '送水条件_送水量')), returnFlow: Number(text(w, '送水条件_排水量')),
      bit: '', waterType: text(w, '送水条件_送水種類コード'), coreCm: Math.round((Number(text(cores.get(bottomCm)!, 'コア採取率_採取率')) * length) / 100),
      pieces: [max, rest].filter((v) => v > 0),
    };
  });

  const GEO = '工学的地質区分名現場土質名';
  const colors = all(core, '色調').map((n) => ({ bottom: cm(text(n, '色調_下端深度')), name: text(n, '色調_色調名') }));
  const at = (tag: string, bottom: number, value: string) => { const n = by(tag).get(bottom); return n ? text(n, value) : ''; };
  let above = 0;
  const layers: Layer[] = all(core, GEO).map((n) => {
    const bottomCm = cm(text(n, `${GEO}_下端深度`));
    const inside = colors.filter((c) => c.bottom > above && c.bottom <= bottomCm);
    const note = all(core, '観察記事').find((o) => cm(text(o, '観察記事_下端深度')) === bottomCm)!;
    const codes = all(find(n, `${GEO}_岩石群`)!, `${GEO}_岩石土コード`).flatMap((c) =>
      (['岩相', '岩石', '変成岩岩相', '変成岩岩石'] as const).flatMap((slot) => (text(c, `${GEO}_${slot}`) ? [{ slot, code: text(c, `${GEO}_${slot}`) }] : [])));
    above = bottomCm;
    return {
      id: id(), bottomCm, name: text(n, `${GEO}_${GEO}`), symbol: text(n, `${GEO}_${GEO}記号`), rock: { group: text(n, `${GEO}_岩石群コード`), codes } as RockCode,
      color: inside[0].name, colorChangeCm: inside.length > 1 ? inside[0].bottom : null, colorAfter: inside[1]?.name ?? '',
      note: find(note, '観察記事_記事')!.text.replace(/\\n/g, '\n'),
      density: at('相対密度稠度', bottomCm, '相対密度_コード'), consistency: at('相対密度稠度', bottomCm, '相対稠度_コード'),
      hardness: at('硬軟区分', bottomCm, '硬軟区分_硬軟区分'), coreShape: at('ボーリングコアの形状区分', bottomCm, 'ボーリングコアの形状区分_ボーリングコアの形状区分'),
      crack: at('割れ目の状態区分', bottomCm, '割れ目の状態区分_割れ目の状態区分'), weathering: at('風化の程度区分', bottomCm, '風化の程度区分_風化の程度区分'),
      alteration: at('熱水変質の程度区分', bottomCm, '熱水変質の程度区分_熱水変質の程度区分'), rockClass: at('岩級区分', bottomCm, '岩級区分_岩級区分'),
    };
  });

  const hole: Hole = {
    id: 'hole-000001', projectId: 'project-0001', holeNumber: 1, name: t('ボーリング名'), status: 'finished', createdAt: now, finishedAt: now, updatedAt: now, importedAt: null,
    header: {
      ...emptyHeader(), logStyle: t('柱状図様式') as '12' | '21', elevationCm: cm(t('孔口標高')), angle100: cm(t('角度')), slope100: cm(t('地盤勾配')),
      purpose: t('調査目的'), target: t('調査対象'), address: t('調査位置住所'), coordMethod: t('取得方法コード'),
      lat: { d: t('緯度_度'), m: t('緯度_分'), s: t('緯度_秒') }, lon: { d: t('経度_度'), m: t('経度_分'), s: t('経度_秒') },
      machine: t('試錐機_名称'), engine: t('エンジン_名称'), pump: t('ポンプ_名称'),
      chiefName: t('調査会社_主任技師_氏名'), chiefNo: t('調査会社_主任技師_地質調査技士登録番号'), agentName: t('調査会社_現場代理人_氏名'),
      coreJudgeName: t('調査会社_コア鑑定者_氏名'), drillerName: t('調査会社_ボーリング責任者_氏名'), drillerNo: t('調査会社_ボーリング責任者_地質調査技士登録番号'),
    },
    runs, spts, layers, samples: [],
    days: all(core, '削孔工程').map((n) => ({ id: id(), date: text(n, '削孔工程_測定年月日'), depthCm: cm(text(n, '削孔工程_削孔深度')), casingCm: text(n, '削孔工程_ケーシング下端深度') ? cm(text(n, '削孔工程_ケーシング下端深度')) : null, casings: [] })),
    waters: all(core, '孔内水位').map((n) => ({ id: id(), date: text(n, '孔内水位_測定年月日'), status: text(n, '孔内水位_削孔状況コード'), readingCm: cm(text(n, '孔内水位_孔内水位')) + 50, datumCm: 50 })),
    bores: all(core, '孔径孔壁保護').map((n) => ({ id: id(), bottomCm: cm(text(n, '孔径孔壁保護_下端深度')), diameterMm: Number(text(n, '孔径孔壁保護_孔径')), protect: text(n, '孔径孔壁保護_孔壁保護コード'), reason: '' })),
    tubes: all(core, 'コアチューブビット').map((n) => ({ id: id(), bottomCm: cm(text(n, 'コアチューブビット_下端深度')), tubeName: text(n, 'コアチューブビット_コアチューブ名'), bitName: text(n, 'コアチューブビット_ビット名') })),
  };
  for (const d of hole.days) d.casings = d.casingCm === null ? [] : [{ diameterMm: null, bottomCm: d.casingCm }];
  const project: Project = {
    id: 'project-0001', projectNumber: '00000', projectName: t('調査名'), createdAt: now, updatedAt: now,
    delivery: { surveyTitle: t('調査名'), clientName: t('発注機関名称'), clientCode: t('テクリスコード'), contractorName: t('調査会社_名称'), contractorTel: t('調査会社_TEL') },
  };
  return { hole, unmatchedSpeeds, snapshot: { project, holes: [hole] } };
}

import type { RockCode } from './types';

/**
 * 土質・地質名の候補。過去の電子納品 XML で使った「名称・記号・岩石土コード」の組み合わせ。
 * 名称を選ぶと記号とコードが入る。候補にない名称は自由に入力でき、その場合コードは空のまま出力する
 * （柱状図ソフトで選ぶ）。
 */
export interface SoilName {
  name: string;
  symbol: string;
  rock: RockCode;
}
const one = (slot: RockCode['codes'][number]['slot'], code: string): RockCode => ({ group: '1', codes: [{ slot, code }] });
const sandMud: RockCode = { group: '2', codes: [{ slot: '岩石', code: '111200002' }, { slot: '岩石', code: '111300002' }] };

export const SOIL_NAMES: SoilName[] = [
  { name: '表土', symbol: 'SF', rock: one('岩相', '599200003') },
  { name: '崩積土', symbol: 'Dt', rock: one('岩相', '599200004') },
  { name: '崩積土砂', symbol: 'Lm', rock: one('岩石', '540121000') },
  { name: '崖錐堆積物', symbol: 'Tl', rock: one('岩相', '111000000') },
  { name: '段丘堆積物', symbol: 'Tr', rock: one('岩相', '100000400') },
  { name: '扇状地堆積物', symbol: 'Afd', rock: one('岩相', '121000000') },
  { name: '砂礫', symbol: 'GS', rock: one('岩石', '531120000') },
  { name: 'シルト質砂礫', symbol: 'GSM', rock: one('岩石', '531120005') },
  { name: '固結砂礫', symbol: 'GS', rock: one('岩石', '531120000') },
  { name: '礫混じり粘土', symbol: 'C-G', rock: one('岩石', '532100000') },
  { name: '砂混じり粘土', symbol: 'CH-S', rock: one('岩石', '532120002') },
  { name: '砂岩', symbol: 'Ss', rock: one('岩石', '111200002') },
  { name: '泥岩', symbol: 'Ms', rock: one('岩石', '111300002') },
  { name: '風化泥岩', symbol: 'Ms', rock: one('岩石', '111300002') },
  { name: '極風化頁岩', symbol: 'Sh', rock: one('岩石', '111300012') },
  { name: '強風化頁岩', symbol: 'Sh', rock: one('岩石', '111300012') },
  { name: '中風化頁岩', symbol: 'Sh', rock: one('岩石', '111300012') },
  { name: '極風化砂岩泥岩互層', symbol: 'Ss_Ms', rock: sandMud },
  { name: '強風化砂岩頁岩互層', symbol: 'Ss_Ms', rock: sandMud },
  { name: '風化砂岩頁岩互層', symbol: 'Ss_Ms', rock: sandMud },
  { name: '風化凝灰角礫岩', symbol: 'Tb', rock: one('岩相', '222020600') },
  { name: '弱変質火山礫凝灰岩', symbol: 'Lt', rock: one('岩相', '222020400') },
  { name: '中変質火山礫凝灰岩', symbol: 'Lt', rock: one('岩相', '222020400') },
  { name: '強変質火山礫凝灰岩', symbol: 'Lt', rock: one('岩相', '222020400') },
  { name: '極変質火山礫凝灰岩', symbol: 'Lt', rock: one('岩相', '222020400') },
  { name: '強風化黒色片岩', symbol: 'Bsct', rock: one('変成岩岩石', '312160000') },
  { name: '中風化黒色片岩', symbol: 'Bsct', rock: one('変成岩岩石', '312160000') },
  { name: '未風化黒色片岩', symbol: 'Bsct', rock: one('変成岩岩石', '312160000') },
];

export const COLOR_NAMES = ['暗灰', '灰', '褐', '暗褐', '褐灰', '灰褐', '淡褐', '黄褐', '暗赤灰', '白灰', '青灰', '褐～灰褐', '褐～暗褐', '灰褐～暗灰'];
/** 作業日報の「刃先種類」と、過去の電子納品 XML のビット名 */
export const BIT_NAMES = ['DB', 'MC', 'DPN', 'ドライブ', 'ダイヤモンドビット', 'メタルクラウン'];
export const CASING_DIAMETERS = [83, 97, 112, 116, 127, 140];
export const TUBE_NAMES = ['シングルコアチューブ', 'ダブルコアチューブ', '66mm DWG', 'SMC'];

export function findSoilName(name: string): SoilName | undefined {
  return SOIL_NAMES.find((s) => s.name === name.trim());
}

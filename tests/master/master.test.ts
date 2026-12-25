// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { findPerson, getAdded, machinesFor, parseMaster, peopleFor, rememberMachine, rememberPerson, saveImported } from '../../src/master';
import { readCsv, readXlsx } from '../../src/export/xlsxRead';
import { createZip } from '../../src/export/zip';
import { encodeShiftJis } from '../../src/export/sjis';

// 名前はすべて架空
beforeEach(() => localStorage.clear());
const people = [['名簿', '', ''], ['氏名', '地質調査技士 登録番号', '役割（空欄可）'], ['試錐　四郎', '０12345', 'ボーリング責任者'], ['主任一郎', '99999', '主任技師、コア鑑定者'], ['助手花子', '', ''], ['', '', '']];
const machines = [['種類', '名称'], ['試錐機', 'テスト-1'], ['エンジン', 'E-1'], ['ポンプ', 'P-1'], ['ポンプ', 'P-1']];

describe('一覧ファイルの読み取り', () => {
  it('見出しを探して読み、登録番号は先頭の 0 を残して半角にする', () => {
    const r = parseMaster([{ name: '人', rows: people }, { name: '機械', rows: machines }]);
    if (!r.ok) throw new Error(r.message);
    expect(r.list.people).toEqual([
      { name: '試錐　四郎', no: '012345', roles: ['ボーリング責任者'] }, { name: '主任一郎', no: '99999', roles: ['主任技師', 'コア鑑定者'] }, { name: '助手花子', no: '', roles: [] },
    ]);
    expect(r.list.machines).toHaveLength(3);
    expect(r.notes).toEqual([]);
  });
  it('知らない役割・種類、番号の食い違いは知らせる。表がなければ断る', () => {
    const r = parseMaster([{ name: 'a', rows: [['氏名', '登録番号', '役割'], ['A', '1', '部長'], ['Ａ', '1', ''], ['A', '2', '']] }, { name: 'b', rows: [['種類', '名称'], ['車', 'X']] }]);
    expect(r.ok && r.notes).toHaveLength(3);
    expect(parseMaster([{ name: 'a', rows: [['日付', '件名']] }]).ok).toBe(false);
  });
  it('CSV は UTF-8 でも Shift_JIS でも読める', () => {
    const text = '氏名,登録番号\r\n"試錐,四郎",00012\r\n';
    for (const bytes of [new TextEncoder().encode(`\ufeff${text}`), encodeShiftJis(text)]) {
      const r = parseMaster(readCsv(new Uint8Array(bytes).buffer as ArrayBuffer));
      expect(r.ok && r.list.people[0]).toEqual({ name: '試錐,四郎', no: '00012', roles: [] });
    }
  });
  it('Excel：共有文字列・ふりがな・数値・とばした列を読む', async () => {
    const data = (t: string) => new TextEncoder().encode(t);
    const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    const zip = createZip([
      { name: 'xl/workbook.xml', data: data(`<workbook ${ns}><sheets><sheet name="人" sheetId="1" r:id="rId1"/></sheets></workbook>`) },
      { name: 'xl/_rels/workbook.xml.rels', data: data('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>') },
      { name: 'xl/sharedStrings.xml', data: data(`<sst ${ns}><si><t>氏名</t><rPh sb="0" eb="2"><t>シメイ</t></rPh></si><si><r><t>試錐</t></r><r><t>四郎</t></r></si></sst>`) },
      { name: 'xl/worksheets/sheet1.xml', data: data(`<worksheet ${ns}><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>登録番号</t></is></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="C2"><v>12345</v></c></row></sheetData></worksheet>`) },
    ]);
    const sheets = await readXlsx(zip.buffer);
    expect(sheets).toEqual([{ name: '人', rows: [['氏名', '', '登録番号'], ['試錐四郎', '', '12345']] }]);
  });
  it('Excel でないものは理由を示して断る', async () => {
    await expect(readXlsx(new Uint8Array(100).buffer)).rejects.toThrow('読めません');
  });
});

describe('候補', () => {
  it('役割の合う人を先に出し、端末で書き足した人・機械も出す', () => {
    const r = parseMaster([{ name: '人', rows: people }, { name: '機械', rows: machines }]);
    if (r.ok) saveImported(r.list, 'x.xlsx');
    expect(peopleFor('主任技師').map((p) => p.name)).toEqual(['主任一郎', '助手花子', '試錐　四郎']);
    expect(findPerson('試錐 四郎')?.no).toBe('012345');
    rememberPerson('試錐四郎', '', 'ボーリング責任者'); // 一覧にある人は足さない
    rememberPerson('新人五郎', '', 'ボーリング責任者');
    rememberPerson('新人五郎', '55555', 'ボーリング責任者'); // 番号が分かったら補う
    expect(getAdded().people).toEqual([{ name: '新人五郎', no: '55555', roles: ['ボーリング責任者'] }]);
    rememberMachine('試錐機', 'テスト-1');
    rememberMachine('試錐機', 'テスト-2');
    expect(machinesFor('試錐機')).toEqual(['テスト-1', 'テスト-2']);
  });
});

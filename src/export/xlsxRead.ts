/**
 * Excel（.xlsx）の表を文字の配列として読む（ライブラリ不要）。名簿の取り込み用なので、値だけを読む。
 * .xlsx は XML を ZIP にまとめたもの。展開はブラウザの DecompressionStream を使う（iOS 16.4 以降・Chrome 103 以降）。
 */
export interface SheetText {
  name: string;
  rows: string[][];
}

async function inflate(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const stream = new Response(data).body!.pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function unzip(buffer: ArrayBuffer): Promise<(name: string) => Promise<string | null>> {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('Excel（.xlsx）ファイルとして読めません');
  const entries = new Map<string, { method: number; size: number; offset: number }>();
  let p = view.getUint32(end + 16, true);
  for (let i = 0; i < view.getUint16(end + 10, true); i++) {
    const nameLen = view.getUint16(p + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
    entries.set(name, { method: view.getUint16(p + 10, true), size: view.getUint32(p + 20, true), offset: view.getUint32(p + 42, true) });
    p += 46 + nameLen + view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
  }
  return async (name) => {
    const e = entries.get(name);
    if (!e) return null;
    const start = e.offset + 30 + view.getUint16(e.offset + 26, true) + view.getUint16(e.offset + 28, true);
    const data = bytes.slice(start, start + e.size);
    return new TextDecoder().decode(e.method === 0 ? data : await inflate(data));
  };
}

const parseXml = (text: string) => new DOMParser().parseFromString(text, 'application/xml');
const tags = (node: Document | Element, name: string) => [...node.getElementsByTagNameNS('*', name)];
/** ふりがな（rPh）を除いた文字列 */
const textOf = (node: Element) => tags(node, 't').filter((t) => (t.parentNode as Element).localName !== 'rPh').map((t) => t.textContent ?? '').join('');

export async function readXlsx(buffer: ArrayBuffer): Promise<SheetText[]> {
  const read = await unzip(buffer);
  const workbook = await read('xl/workbook.xml');
  const rels = await read('xl/_rels/workbook.xml.rels');
  if (!workbook || !rels) throw new Error('Excel（.xlsx）ファイルとして読めません');
  const targets = new Map(tags(parseXml(rels), 'Relationship').map((r) => [r.getAttribute('Id'), r.getAttribute('Target') ?? '']));
  const sharedXml = await read('xl/sharedStrings.xml');
  const shared = sharedXml ? tags(parseXml(sharedXml), 'si').map(textOf) : [];
  const out: SheetText[] = [];
  for (const s of tags(parseXml(workbook), 'sheet')) {
    const id = [...s.attributes].find((a) => a.localName === 'id')?.value ?? '';
    const target = targets.get(id) ?? '';
    const xml = await read(target.startsWith('/') ? target.slice(1) : `xl/${target}`);
    if (!xml) continue;
    const rows: string[][] = [];
    for (const row of tags(parseXml(xml), 'row')) {
      const cells: string[] = [];
      for (const c of tags(row, 'c')) {
        const letters = (c.getAttribute('r') ?? '').replace(/\d+/g, '');
        const col = [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
        const type = c.getAttribute('t');
        const v = tags(c, 'v')[0]?.textContent ?? '';
        cells[col >= 0 ? col : cells.length] = type === 's' ? shared[Number(v)] ?? '' : type === 'inlineStr' ? textOf(c) : v;
      }
      rows.push(Array.from(cells, (x) => x ?? ''));
    }
    out.push({ name: s.getAttribute('name') ?? '', rows });
  }
  return out;
}

/** CSV。文字コードは UTF-8 か Shift_JIS（Excel の「CSV（カンマ区切り）」）を自動で見分ける */
export function readCsv(buffer: ArrayBuffer): SheetText[] {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    text = new TextDecoder('shift_jis').decode(buffer);
  }
  const rows: string[][] = [[]];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',' || ch === '\n') {
      rows[rows.length - 1].push(cell.replace(/\r$/, ''));
      cell = '';
      if (ch === '\n') rows.push([]);
    } else cell += ch;
  }
  rows[rows.length - 1].push(cell.replace(/\r$/, ''));
  return [{ name: 'CSV', rows }];
}

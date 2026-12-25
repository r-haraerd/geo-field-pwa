import { normalizeDigits } from './domain/digits';
import { readCsv, readXlsx, type SheetText } from './export/xlsxRead';

/**
 * 名簿（氏名・地質調査技士の登録番号）と機械（試錐機・エンジン・ポンプ）の候補。
 *
 * - 元になる一覧（Excel か CSV）は社内で用意し、各端末で取り込む。個人名を含むので、ソースや公開リポジトリには置かない。
 * - 一覧にない名前・機械は、入力欄に直接書ける。書いたものはこの端末の候補に足し、次から選べるようにする。
 * - 保存先はこの端末の中だけ。案件のバックアップには含めない。
 */
export const ROLES = ['主任技師', '現場代理人', 'コア鑑定者', 'ボーリング責任者', '試験者'] as const;
export type Role = (typeof ROLES)[number];
export const MACHINE_KINDS = ['試錐機', 'エンジン', 'ポンプ'] as const;
export type MachineKind = (typeof MACHINE_KINDS)[number];

export interface Person {
  name: string;
  /** 地質調査技士の登録番号（なければ空） */
  no: string;
  /** 担当する役割。空ならどの欄にも出す */
  roles: string[];
}
export interface Machine {
  kind: MachineKind;
  name: string;
}
export interface MasterList {
  people: Person[];
  machines: Machine[];
}
export interface ImportedMaster extends MasterList {
  fileName: string;
  importedAt: string;
}

const IMPORTED = 'field-app.master';
const ADDED = 'field-app.masterAdded';

function load<T extends MasterList>(key: string): T | null {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null') as T | null;
    return v && Array.isArray(v.people) && Array.isArray(v.machines) ? v : null;
  } catch {
    return null;
  }
}
function store(key: string, value: MasterList): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    throw new Error('この端末に保存できませんでした（プライベートブラウズ等では保存できません）');
  }
}

/** 空白の違い（「試錐　四郎」と「試錐 四郎」と「試錐四郎」）を無視して比べる */
export const nameKey = (name: string): string => name.replace(/[\s　]+/g, '');

export const getImported = (): ImportedMaster | null => load<ImportedMaster>(IMPORTED);
export const getAdded = (): MasterList => load<MasterList>(ADDED) ?? { people: [], machines: [] };
export function saveImported(list: MasterList, fileName: string, at = new Date().toISOString()): void {
  store(IMPORTED, { ...list, fileName, importedAt: at } as ImportedMaster);
}
export function clearMaster(which: 'imported' | 'added'): void {
  localStorage.removeItem(which === 'imported' ? IMPORTED : ADDED);
}

/** 役割に合う人を先に並べた候補（取り込んだ名簿 → この端末で書いた名前） */
export function peopleFor(role: Role): Person[] {
  const seen = new Set<string>();
  const all = [...(getImported()?.people ?? []), ...getAdded().people].filter((p) => {
    const k = nameKey(p.name);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const fits = (p: Person) => p.roles.length === 0 || p.roles.includes(role);
  return [...all.filter(fits), ...all.filter((p) => !fits(p))];
}
export function findPerson(name: string): Person | undefined {
  const k = nameKey(name);
  return [...(getImported()?.people ?? []), ...getAdded().people].find((p) => nameKey(p.name) === k);
}
export function machinesFor(kind: MachineKind): string[] {
  return [...new Set([...(getImported()?.machines ?? []), ...getAdded().machines].filter((m) => m.kind === kind).map((m) => m.name))];
}

/** 一覧にない名前・番号を、この端末の候補に足す。保存できなくても入力は続けられるよう、失敗は無視する */
export function rememberPerson(name: string, no: string, role: Role): void {
  const n = name.trim();
  if (!n) return;
  const known = getImported()?.people.find((p) => nameKey(p.name) === nameKey(n));
  if (known && (known.no || !no.trim())) return;
  const added = getAdded();
  const mine = added.people.find((p) => nameKey(p.name) === nameKey(n));
  if (mine) {
    if (no.trim()) mine.no = no.trim();
    if (!mine.roles.includes(role)) mine.roles.push(role);
  } else {
    added.people.push({ name: n, no: no.trim(), roles: [role] });
  }
  try { store(ADDED, added); } catch { /* 候補に残らないだけ */ }
}
export function rememberMachine(kind: MachineKind, name: string): void {
  const n = name.trim();
  if (!n || machinesFor(kind).includes(n)) return;
  const added = getAdded();
  added.machines.push({ kind, name: n });
  try { store(ADDED, added); } catch { /* 候補に残らないだけ */ }
}

// ---------- 一覧ファイルの読み取り ----------

export type ParsedMaster = { ok: true; list: MasterList; notes: string[] } | { ok: false; message: string };

const clean = (s: string | undefined) => (s ?? '').replace(/[\r\n]+/g, ' ').trim();

/** 見出し行（「氏名」、または「種類」と「名称」）を探して表を読む。シート名・列の順番・余分な列は問わない */
export function parseMaster(sheets: SheetText[]): ParsedMaster {
  const people: Person[] = [];
  const machines: Machine[] = [];
  const notes: string[] = [];
  for (const sheet of sheets) {
    let person: { name: number; no: number; role: number } | null = null;
    let machine: { kind: number; name: number } | null = null;
    for (const raw of sheet.rows) {
      const row = raw.map(clean);
      const at = (test: (t: string) => boolean) => row.findIndex((t) => test(t.replace(/\s/g, '')));
      const nameCol = at((t) => t === '氏名' || t === '名前');
      const kindCol = at((t) => t === '種類');
      const machineCol = at((t) => t === '名称' || t === '機械名');
      if (nameCol >= 0) { person = { name: nameCol, no: at((t) => t.includes('番号')), role: at((t) => t.startsWith('役割')) }; machine = null; continue; }
      if (kindCol >= 0 && machineCol >= 0) { machine = { kind: kindCol, name: machineCol }; person = null; continue; }
      if (person && row[person.name]) {
        const name = row[person.name];
        const no = person.no >= 0 ? normalizeDigits(row[person.no] ?? '') : '';
        const roles = person.role >= 0 ? (row[person.role] ?? '').split(/[、,・\/ ]+/).map((r) => r.trim()).filter(Boolean) : [];
        const unknown = roles.filter((r) => !(ROLES as readonly string[]).includes(r));
        if (unknown.length) notes.push(`${name} の役割「${unknown.join('、')}」は使っていない名前です（${ROLES.join('・')}）`);
        const same = people.find((p) => nameKey(p.name) === nameKey(name));
        if (same) {
          if (no && same.no && same.no !== no) notes.push(`${name} の登録番号が 2 つあります（${same.no} と ${no}）。先の行を使います`);
          same.no ||= no;
          for (const r of roles) if (!same.roles.includes(r)) same.roles.push(r);
        } else {
          people.push({ name, no, roles: roles.filter((r) => !unknown.includes(r)) });
        }
      } else if (machine && row[machine.name]) {
        const kind = MACHINE_KINDS.find((k) => row[machine!.kind].includes(k) || (k === '試錐機' && /ボーリングマシン|マシン/.test(row[machine!.kind])));
        if (!kind) notes.push(`機械「${row[machine.name]}」の種類「${row[machine.kind]}」が分かりません（${MACHINE_KINDS.join('・')}）`);
        else if (!machines.some((m) => m.kind === kind && m.name === row[machine!.name])) machines.push({ kind, name: row[machine.name] });
      }
    }
  }
  if (people.length + machines.length === 0) {
    return { ok: false, message: '「氏名」の列、または「種類」と「名称」の列がある表が見つかりません。ひな形の見出しを変えずに使ってください' };
  }
  return { ok: true, list: { people, machines }, notes };
}

export async function readMasterFile(file: File): Promise<ParsedMaster> {
  const buffer = await file.arrayBuffer();
  const isZip = new Uint8Array(buffer.slice(0, 2)).join() === '80,75';
  if (/\.xls$/i.test(file.name) && !isZip) return { ok: false, message: '古い形式（.xls）は読めません。.xlsx で保存し直してください' };
  return parseMaster(isZip ? await readXlsx(buffer) : readCsv(buffer));
}

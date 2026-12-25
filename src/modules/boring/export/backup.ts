import { RECORD_KEYS, SCHEMA_VERSION, emptyHeader, upgradeHole, type Hole, type HoleHeader, type Project, type ProjectSnapshot, type RecordKey } from '../domain/types';
import { parseHoleName } from '../domain/validation';

/**
 * JSON バックアップ（案件 1 件を丸ごと保存・復元する形式）。値は端末内と同じ整数単位。
 * 形式を変えるときは SCHEMA_VERSION を上げ、parseBackup に旧形式からの変換を追加する。
 */
export const BACKUP_APP_ID = 'geo-field-boring';

export function buildBackup(snapshot: ProjectSnapshot, exportedAt: string): Record<string, unknown> {
  const { lastBackupAt: _unused, ...project } = snapshot.project;
  return {
    schemaVersion: SCHEMA_VERSION, app: BACKUP_APP_ID, exportedAt, project,
    holes: snapshot.holes.map(({ projectId: _p, ...hole }) => hole),
  };
}

export function serializeBackup(backup: Record<string, unknown>): string {
  return JSON.stringify(backup, null, 2) + '\n';
}

export type ParseResult = { ok: true; snapshot: ProjectSnapshot; exportedAt: string } | { ok: false; errors: string[] };

type Kind = 'int' | 'int?' | 'str' | 'ints' | 'steps' | 'rock' | 'casings';
/** 記録の種類ごとの項目と型。types.ts と合わせること */
const RECORD_FIELDS: Record<RecordKey, Record<string, Kind>> = {
  runs: {
    bottomCm: 'int', minutes: 'int?', startTime: 'str', endTime: 'str', feed10: 'int?', rpm: 'int?', waterPressure10: 'int?',
    waterFlow: 'int?', returnFlow: 'int?', waterType: 'str', bit: 'str', coreCm: 'int?', pieces: 'ints',
  },
  spts: { startCm: 'int', seatingCm: 'int', steps: 'steps' },
  days: { date: 'str', depthCm: 'int', casingCm: 'int?', casings: 'casings' },
  waters: { date: 'str', status: 'str', readingCm: 'int', datumCm: 'int' },
  layers: {
    bottomCm: 'int', name: 'str', symbol: 'str', rock: 'rock', color: 'str', colorChangeCm: 'int?', colorAfter: 'str', note: 'str', density: 'str',
    consistency: 'str', hardness: 'str', coreShape: 'str', crack: 'str', weathering: 'str', alteration: 'str', rockClass: 'str',
  },
  bores: { bottomCm: 'int', diameterMm: 'int', protect: 'str', reason: 'str' },
  tubes: { bottomCm: 'int', tubeName: 'str', bitName: 'str' },
  samples: { topCm: 'int', bottomCm: 'int', sampleNo: 'str', method: 'str', tests: 'str' },
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-zA-Z-]{8,64}$/.test(v);
const isTime = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v));

function validValue(kind: Kind, v: unknown): boolean {
  switch (kind) {
    case 'int': return isInt(v);
    case 'int?': return v === null || isInt(v);
    case 'str': return typeof v === 'string';
    case 'ints': return Array.isArray(v) && v.every((n) => isInt(n) && n > 0);
    case 'steps': return Array.isArray(v) && v.length >= 1 && v.length <= 3
      && v.every((s) => isObject(s) && isInt(s.blows) && s.blows >= 0 && isInt(s.penetrationMm) && s.penetrationMm > 0);
    case 'casings': return Array.isArray(v) && v.every((c) => isObject(c) && (c.diameterMm === null || isInt(c.diameterMm)) && isInt(c.bottomCm));
    case 'rock': return v === null || (isObject(v) && (v.group === '1' || v.group === '2') && Array.isArray(v.codes)
      && v.codes.every((c) => isObject(c) && typeof c.slot === 'string' && typeof c.code === 'string'));
  }
}

/** JSON テキストを検証して ProjectSnapshot にする。1 か所でも問題があれば何も書き込まない */
export function parseBackup(text: string): ParseResult {
  const errors: string[] = [];
  const fail = (m: string) => { if (errors.length < 15) errors.push(m); };
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return { ok: false, errors: ['JSON として読み込めません。ファイルが壊れているか、別の種類のファイルです'] };
  }
  if (!isObject(raw) || raw.app !== BACKUP_APP_ID) return { ok: false, errors: ['ボーリングのバックアップファイルではありません'] };
  if (!isInt(raw.schemaVersion) || raw.schemaVersion < 1) return { ok: false, errors: ['schemaVersion がありません'] };
  if (raw.schemaVersion > SCHEMA_VERSION) return { ok: false, errors: ['新しいバージョンのアプリで作られたバックアップです。アプリを更新してください'] };
  const p = raw.project;
  if (!isObject(p) || !isId(p.id) || !isTime(p.createdAt) || !isTime(p.updatedAt) || !isTime(raw.exportedAt)
    || typeof p.projectNumber !== 'string' || !p.projectNumber.trim() || typeof p.projectName !== 'string' || !p.projectName.trim()) {
    return { ok: false, errors: ['案件の情報が欠けているか、形式が違います'] };
  }
  const project: Project = {
    id: p.id, projectNumber: p.projectNumber.trim(), projectName: p.projectName.trim(), createdAt: p.createdAt, updatedAt: p.updatedAt, lastBackupAt: raw.exportedAt,
  };
  if (p.delivery !== undefined) {
    const d = isObject(p.delivery) ? p.delivery : {};
    const s = (k: string) => (typeof d[k] === 'string' ? (d[k] as string) : '');
    project.delivery = { surveyTitle: s('surveyTitle'), clientName: s('clientName'), clientCode: s('clientCode'), contractorName: s('contractorName'), contractorTel: s('contractorTel') };
  }
  if (!Array.isArray(raw.holes)) return { ok: false, errors: ['holes は配列が必要です'] };

  const ids = new Set<string>([project.id]);
  const names = new Set<string>();
  const unique = (id: string, where: string) => { if (ids.has(id)) fail(`${where} の ID が重複しています`); ids.add(id); };
  const holes: Hole[] = [];
  raw.holes.forEach((h: unknown, i: number) => {
    const where = `${i + 1} 番目の孔`;
    if (!isObject(h) || !isId(h.id) || !isTime(h.createdAt) || !isTime(h.updatedAt) || typeof h.name !== 'string') { fail(`${where}の形式が違います`); return; }
    if ((raw as { schemaVersion: number }).schemaVersion < 2) upgradeHole(h);
    unique(h.id, where);
    const name = parseHoleName(h.name);
    if (!name.ok) fail(`${where}：${name.message}`);
    if (names.has(h.name)) fail(`孔名「${h.name}」が重複しています`);
    names.add(h.name);
    const hole = {
      id: h.id, projectId: project.id, holeNumber: i + 1, name: h.name.trim(), status: h.status === 'finished' ? 'finished' : 'active',
      createdAt: h.createdAt, finishedAt: isTime(h.finishedAt) ? h.finishedAt : null, updatedAt: h.updatedAt,
      importedAt: isTime(h.importedAt) ? h.importedAt : null, header: parseHeader(h.header, h.name, fail),
    } as Hole;
    for (const key of RECORD_KEYS) {
      const list = h[key];
      if (!Array.isArray(list)) { fail(`${h.name} の ${key} は配列が必要です`); continue; }
      (hole as unknown as Record<string, unknown>)[key] = list.map((r: unknown, j: number) => {
        const at = `${h.name} の ${key}[${j}]`;
        if (!isObject(r) || !isId(r.id)) { fail(`${at} の形式が違います`); return r; }
        unique(r.id, at);
        const out: Record<string, unknown> = { id: r.id };
        for (const [k, kind] of Object.entries(RECORD_FIELDS[key])) {
          if (!validValue(kind, r[k])) fail(`${at}.${k} の値が正しくありません`);
          out[k] = r[k];
        }
        return out;
      });
    }
    holes.push(hole);
  });
  return errors.length ? { ok: false, errors } : { ok: true, exportedAt: raw.exportedAt, snapshot: { project, holes } };
}

function parseHeader(value: unknown, name: string, fail: (m: string) => void): HoleHeader {
  const out = emptyHeader();
  if (!isObject(value)) { fail(`${name} の孔の情報がありません`); return out; }
  const target = out as unknown as Record<string, unknown>;
  for (const [k, def] of Object.entries(out)) {
    const v = value[k];
    if (k === 'lat' || k === 'lon') {
      if (isObject(v) && ['d', 'm', 's'].every((x) => typeof v[x] === 'string')) target[k] = { d: v.d, m: v.m, s: v.s };
      else fail(`${name} の ${k} の値が正しくありません`);
    } else if (k === 'elevationCm' ? v === null || isInt(v) : typeof v === typeof def) {
      target[k] = v;
    } else {
      fail(`${name} の ${k} の値が正しくありません`);
    }
  }
  if (out.logStyle !== '12' && out.logStyle !== '21') { fail(`${name} の柱状図の種類が正しくありません`); }
  return out;
}

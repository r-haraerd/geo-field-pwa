import { conditionProblems } from '../domain/conditions';
import {
  MAX_READINGS_PER_TEST, MAX_TESTS, SCHEMA_VERSION,
  type Project, type ProjectSnapshot, type Reading, type Test, type TestConditions, type TestMethod,
} from '../domain/types';

/**
 * JSON バックアップ（案件 1 件を丸ごと保存・復元する形式）。
 *
 * - schemaVersion で形式を識別する。形式を変えるときは SCHEMA_VERSION を上げ、
 *   migrateToCurrent() に旧形式からの変換を追加して、旧バックアップも読めるようにする。
 * - 試験・記録は入れ子で持ち、projectId / testId は構造から復元する（ファイル内の不整合を防ぐ）。
 * - 値は端末内と同じ保存単位（mm・0.1 mm・mL・0.01 秒の整数）。
 * - 業務DB の API キーは含めない（端末ごとの設定のため）。
 */
export const BACKUP_APP_ID = 'permeability-pwa';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type BackupReading = DistributiveOmit<Reading, 'projectId' | 'testId'>;
type BackupTest = Omit<Test, 'projectId'> & { readings: BackupReading[] };

export interface BackupFileV1 {
  schemaVersion: 1;
  app: typeof BACKUP_APP_ID;
  exportedAt: string;
  project: Omit<Project, 'lastBackupAt'>;
  tests: BackupTest[];
}

export function buildBackup(snapshot: ProjectSnapshot, exportedAt: string): BackupFileV1 {
  const { lastBackupAt: _ignored, ...project } = snapshot.project;
  void _ignored;
  return {
    schemaVersion: 1,
    app: BACKUP_APP_ID,
    exportedAt,
    project,
    tests: snapshot.tests.map(({ test, readings }) => {
      const { projectId: _p, ...rest } = test;
      void _p;
      return {
        ...rest,
        readings: readings.map((r) => {
          const { projectId: _a, testId: _b, ...data } = r;
          void _a; void _b;
          return data;
        }),
      };
    }),
  };
}

export function serializeBackup(backup: BackupFileV1): string {
  return JSON.stringify(backup, null, 2) + '\n';
}

// ---------------------------------------------------------------------------
// 読み込みと検証
// ---------------------------------------------------------------------------

export type ParseResult =
  | { ok: true; snapshot: ProjectSnapshot; exportedAt: string }
  | { ok: false; errors: string[] };

const MAX_ERRORS = 15;
const ID_PATTERN = /^[0-9a-zA-Z-]{8,64}$/;

class Checker {
  errors: string[] = [];
  fail(message: string): void {
    if (this.errors.length < MAX_ERRORS) this.errors.push(message);
  }
  isObject(value: unknown, where: string): value is Record<string, unknown> {
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) return true;
    this.fail(`${where} がありません、または形式が違います`);
    return false;
  }
  text(obj: Record<string, unknown>, key: string, where: string, allowEmpty = false): string {
    const v = obj[key];
    if (typeof v === 'string' && (allowEmpty || v.trim() !== '')) return v;
    this.fail(`${where}.${key} は${allowEmpty ? '' : '空でない'}文字列が必要です`);
    return '';
  }
  id(obj: Record<string, unknown>, key: string, where: string): string {
    const v = this.text(obj, key, where);
    if (v && !ID_PATTERN.test(v)) this.fail(`${where}.${key} の ID 形式が不正です`);
    return v;
  }
  dateTime(obj: Record<string, unknown>, key: string, where: string, nullable = false): string | null {
    const v = obj[key];
    if (nullable && (v === null || v === undefined)) return null;
    if (typeof v === 'string' && !Number.isNaN(Date.parse(v))) return v;
    this.fail(`${where}.${key} は日時が必要です`);
    return '';
  }
  integer(obj: Record<string, unknown>, key: string, where: string, min: number, max = Number.MAX_SAFE_INTEGER, nullable = false): number | null {
    const v = obj[key];
    if (nullable && (v === null || v === undefined)) return null;
    if (typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max) return v;
    this.fail(`${where}.${key} は ${min} 以上${max === Number.MAX_SAFE_INTEGER ? '' : ` ${max} 以下`}の整数が必要です`);
    return 0;
  }
  oneOf<T extends string>(obj: Record<string, unknown>, key: string, where: string, values: readonly T[]): T {
    const v = obj[key];
    if (typeof v === 'string' && (values as readonly string[]).includes(v)) return v as T;
    this.fail(`${where}.${key} は ${values.join(' / ')} のいずれかが必要です`);
    return values[0];
  }
}

function parseDelivery(value: unknown, c: Checker): Pick<Project, 'delivery'> {
  if (value === undefined || value === null) return {};
  if (!c.isObject(value, 'project.delivery')) return {};
  const text = (key: string) => {
    const v = value[key];
    if (v === undefined || v === null) return '';
    if (typeof v !== 'string') { c.fail(`project.delivery.${key} は文字列が必要です`); return ''; }
    return v;
  };
  return { delivery: { surveyTitle: text('surveyTitle'), clientName: text('clientName'), contractorName: text('contractorName'), testerName: text('testerName') } };
}

function parseConditions(raw: unknown, method: TestMethod | null, where: string, c: Checker): TestConditions | null {
  if (raw === null || raw === undefined) return null;
  if (!c.isObject(raw, `${where}.conditions`)) return null;
  const w = `${where}.conditions`;
  const big = Number.MAX_SAFE_INTEGER;
  const cond: TestConditions = {
    holeName: c.text(raw, 'holeName', w),
    testDate: c.text(raw, 'testDate', w),
    weather: c.text(raw, 'weather', w, true),
    operation: c.oneOf(raw, 'operation', w, ['withdraw', 'inject'] as const),
    sectionTopMm: c.integer(raw, 'sectionTopMm', w, 0)!,
    sectionBottomMm: c.integer(raw, 'sectionBottomMm', w, 1)!,
    pipeTopMm: c.integer(raw, 'pipeTopMm', w, -big)!,
    upperSeparationMm: c.integer(raw, 'upperSeparationMm', w, 0, big, true),
    lowerSeparationMm: c.integer(raw, 'lowerSeparationMm', w, 0, big, true),
    boreDiameterTenthMm: c.integer(raw, 'boreDiameterTenthMm', w, 1)!,
    pipeInnerDiameterTenthMm: c.integer(raw, 'pipeInnerDiameterTenthMm', w, 1, big, true),
    equivalentDiameterTenthMm: c.integer(raw, 'equivalentDiameterTenthMm', w, 1, big, true),
    equilibriumTiming: c.oneOf(raw, 'equilibriumTiming', w, ['before', 'after'] as const),
    equilibriumReadingMm: c.integer(raw, 'equilibriumReadingMm', w, 0, big, true),
    aquitardNearby: raw.aquitardNearby === true,
    notes: c.text(raw, 'notes', w, true),
  };
  if (typeof raw.aquitardNearby !== 'boolean') c.fail(`${w}.aquitardNearby は true / false が必要です`);
  if (method) for (const p of conditionProblems(method, cond)) c.fail(`${where}：${p}`);
  return cond;
}

/** 旧形式のバックアップを現在の形式に変換する。今は v1 のみ */
function migrateToCurrent(raw: Record<string, unknown>, c: Checker): Record<string, unknown> | null {
  const version = raw.schemaVersion;
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    c.fail('schemaVersion がありません。このアプリのバックアップファイルではない可能性があります');
    return null;
  }
  if (version > SCHEMA_VERSION) {
    c.fail(`新しいバージョンのアプリで作られたバックアップです（schemaVersion ${version}）。アプリを更新してください`);
    return null;
  }
  if (version !== 1) {
    c.fail(`対応していない schemaVersion です：${version}`);
    return null;
  }
  return raw;
}

/**
 * JSON テキストを検証して ProjectSnapshot にする。
 * 1 か所でも問題があれば ok:false を返し、呼び出し側は何も書き込まない。
 */
export function parseBackup(text: string): ParseResult {
  const c = new Checker();
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    return { ok: false, errors: ['JSON として読み込めません。ファイルが壊れているか、別の種類のファイルです'] };
  }
  if (!c.isObject(raw, 'ファイル')) return { ok: false, errors: c.errors };
  const data = migrateToCurrent(raw, c);
  if (!data) return { ok: false, errors: c.errors };
  if (data.app !== BACKUP_APP_ID) {
    c.fail(data.app === 'cone-penetration-pwa'
      ? '簡易動的コーン貫入試験アプリのバックアップです。このアプリでは読み込めません'
      : 'このアプリのバックアップファイルではありません');
    return { ok: false, errors: c.errors };
  }

  const exportedAt = c.dateTime(data, 'exportedAt', 'ファイル') ?? '';
  if (!c.isObject(data.project, 'project')) return { ok: false, errors: c.errors };
  const p = data.project;
  const project: Project = {
    id: c.id(p, 'id', 'project'),
    projectNumber: c.text(p, 'projectNumber', 'project').trim(),
    projectName: c.text(p, 'projectName', 'project').trim(),
    createdAt: c.dateTime(p, 'createdAt', 'project') ?? '',
    updatedAt: c.dateTime(p, 'updatedAt', 'project') ?? '',
    lastBackupAt: exportedAt || null,
    ...parseDelivery(p.delivery, c),
  };

  if (!Array.isArray(data.tests)) {
    c.fail('tests は配列が必要です');
    return { ok: false, errors: c.errors };
  }
  if (data.tests.length > MAX_TESTS) c.fail(`試験は最大 ${MAX_TESTS} 件です（${data.tests.length} 件あります）`);

  const seenIds = new Set<string>([project.id]);
  const seenNumbers = new Set<number>();
  const unique = (id: string, where: string) => {
    if (!id) return;
    if (seenIds.has(id)) c.fail(`${where} の ID が重複しています`);
    seenIds.add(id);
  };
  const tests: ProjectSnapshot['tests'] = [];

  data.tests.forEach((rawTest: unknown, i: number) => {
    let where = `tests[${i}]`;
    if (!c.isObject(rawTest, where)) return;
    const testNumber = c.integer(rawTest, 'testNumber', where, 1, MAX_TESTS)!;
    where = `試験 ${testNumber || i + 1}`;
    if (testNumber && seenNumbers.has(testNumber)) c.fail(`${where} が重複しています`);
    seenNumbers.add(testNumber);
    const method = rawTest.method === null || rawTest.method === undefined ? null : c.oneOf(rawTest, 'method', where, ['slope', 'steady'] as const);
    const conditions = parseConditions(rawTest.conditions, method, where, c);
    if ((method === null) !== (conditions === null)) c.fail(`${where} の試験方法と試験条件がそろっていません`);
    const slopeIds = rawTest.slopePointIds;
    const test: Test = {
      id: c.id(rawTest, 'id', where),
      projectId: project.id,
      testNumber,
      method,
      conditions,
      status: c.oneOf(rawTest, 'status', where, ['active', 'finished'] as const),
      slopePointIds: Array.isArray(slopeIds) && slopeIds.length === 2 && slopeIds.every((x) => typeof x === 'string')
        ? [slopeIds[0] as string, slopeIds[1] as string] : null,
      steadyReadingId: typeof rawTest.steadyReadingId === 'string' ? rawTest.steadyReadingId : null,
      createdAt: c.dateTime(rawTest, 'createdAt', where) ?? '',
      finishedAt: c.dateTime(rawTest, 'finishedAt', where, true),
      updatedAt: c.dateTime(rawTest, 'updatedAt', where) ?? '',
    };
    if (slopeIds !== null && slopeIds !== undefined && !test.slopePointIds) c.fail(`${where}.slopePointIds の形式が不正です`);
    unique(test.id, where);

    if (!Array.isArray(rawTest.readings)) {
      c.fail(`${where} の readings は配列が必要です`);
      return;
    }
    if (rawTest.readings.length > MAX_READINGS_PER_TEST) c.fail(`${where} の記録が ${MAX_READINGS_PER_TEST} 件を超えています`);
    if (rawTest.readings.length > 0 && !method) c.fail(`${where} は試験条件がないのに記録があります`);
    const readings: Reading[] = [];
    rawTest.readings.forEach((rawR: unknown, j: number) => {
      const rw = `${where} の記録[${j}]`;
      if (!c.isObject(rawR, rw)) return;
      const base = {
        id: c.id(rawR, 'id', rw),
        projectId: project.id,
        testId: test.id,
        sequence: c.integer(rawR, 'sequence', rw, 1, MAX_READINGS_PER_TEST)!,
        readingMm: c.integer(rawR, 'readingMm', rw, 0)!,
        recordedAt: c.dateTime(rawR, 'recordedAt', rw) ?? '',
        updatedAt: c.dateTime(rawR, 'updatedAt', rw) ?? '',
      };
      unique(base.id, rw);
      if (rawR.kind !== method) { c.fail(`${rw} の種類が試験方法と一致しません`); return; }
      if (method === 'slope') readings.push({ ...base, kind: 'slope', elapsedSec: c.integer(rawR, 'elapsedSec', rw, 0)! });
      else readings.push({
        ...base, kind: 'steady',
        step: c.integer(rawR, 'step', rw, 1)!, volumeMl: c.integer(rawR, 'volumeMl', rw, 1)!, durationCs: c.integer(rawR, 'durationCs', rw, 1)!,
      });
    });
    // 記録順が 1 からの連番で、直線勾配法の経過時間・定常法の段階が順に並んでいること
    readings.sort((a, b) => a.sequence - b.sequence);
    readings.forEach((r, k) => {
      if (r.sequence !== k + 1) c.fail(`${where} の記録 No.${k + 1} が欠けているか重複しています`);
      const prev = readings[k - 1];
      if (prev && r.kind === 'slope' && prev.kind === 'slope' && r.elapsedSec <= prev.elapsedSec) c.fail(`${where} No.${r.sequence} の経過時間が前の記録以下です`);
      if (prev && r.kind === 'steady' && prev.kind === 'steady' && r.step < prev.step) c.fail(`${where} No.${r.sequence} の段階が前の記録より前です`);
    });
    // 計算に選んだ記録が存在すること（なければ選択を外す）
    const ids = new Set(readings.map((r) => r.id));
    if (test.slopePointIds && !test.slopePointIds.every((id) => ids.has(id))) test.slopePointIds = null;
    if (test.steadyReadingId && !ids.has(test.steadyReadingId)) test.steadyReadingId = null;
    tests.push({ test, readings });
  });

  if (c.errors.length > 0) return { ok: false, errors: c.errors };
  tests.sort((a, b) => a.test.testNumber - b.test.testNumber);
  return { ok: true, exportedAt, snapshot: { project, tests } };
}

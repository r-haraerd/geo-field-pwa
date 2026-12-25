import { newId, nowIso } from '../../../domain/ids';
import type { MergeResult } from '../domain/merge';
import {
  MAX_HOLES, emptyHeader, recordCount,
  type DeliveryInfo, type Hole, type HoleHeader, type Project, type ProjectSnapshot, type RecordKey, type RecordOf,
} from '../domain/types';
import { waterDepthCm } from '../domain/calc';
import { parseHoleName, recordProblem } from '../domain/validation';
import { db as defaultDb, type FieldDatabase } from './database';

/** 業務ルール違反。message はそのまま画面に表示できる日本語 */
export class DomainError extends Error {}

export interface ProjectSummary extends Project {
  holeCount: number;
  finishedCount: number;
}

/** 一覧の並び：深度順（日付のあるものは日付順。同じ日は入力順） */
function sortKey(key: RecordKey, r: RecordOf<RecordKey>): string {
  const x = r as unknown as Record<string, unknown>;
  const depth = (v: unknown) => String(v).padStart(8, '0');
  if (key === 'days') return String(x.date);
  if (key === 'waters') return `${String(x.date)}/${String(x.status)}`;
  if (key === 'spts') return depth(x.startCm);
  if (key === 'samples') return depth(x.topCm);
  return depth(x.bottomCm);
}

/**
 * データ操作の唯一の窓口。画面から IndexedDB を直接触らない。
 * 書き込みはすべてトランザクション内で行い、途中で失敗しても半端な状態を残さない。
 */
export class Repository {
  constructor(private readonly db: FieldDatabase = defaultDb) {}

  // ---------- 案件 ----------

  async listProjectSummaries(): Promise<ProjectSummary[]> {
    return this.db.transaction('r', this.db.projects, this.db.holes, async () => {
      const projects = await this.db.projects.orderBy('updatedAt').reverse().toArray();
      return Promise.all(projects.map(async (p) => {
        const holes = await this.db.holes.where('projectId').equals(p.id).toArray();
        return { ...p, holeCount: holes.length, finishedCount: holes.filter((x) => x.status === 'finished').length };
      }));
    });
  }

  async createProject(projectNumber: string, projectName: string, delivery?: DeliveryInfo): Promise<Project> {
    const number = projectNumber.trim();
    const name = projectName.trim();
    if (!number) throw new DomainError('業務番号を入力してください');
    if (!name) throw new DomainError('調査件名を入力してください');
    const now = nowIso();
    const project: Project = { id: newId(), projectNumber: number, projectName: name, createdAt: now, updatedAt: now, ...(delivery ? { delivery } : {}) };
    await this.db.projects.add(project);
    return project;
  }

  async getProject(projectId: string): Promise<Project> {
    const project = await this.db.projects.get(projectId);
    if (!project) throw new DomainError('案件が見つかりません');
    return project;
  }

  async updateDeliveryInfo(projectId: string, info: DeliveryInfo): Promise<void> {
    const delivery = Object.fromEntries(Object.entries(info).map(([k, v]) => [k, v.trim()])) as unknown as DeliveryInfo;
    await this.db.transaction('rw', this.db.projects, async () => {
      await this.getProject(projectId);
      await this.db.projects.update(projectId, { delivery, updatedAt: nowIso() });
    });
  }

  async deleteProject(projectId: string): Promise<void> {
    await this.db.transaction('rw', this.db.projects, this.db.holes, async () => {
      await this.db.holes.where('projectId').equals(projectId).delete();
      await this.db.projects.delete(projectId);
    });
  }

  // ---------- 孔 ----------

  async listHoles(projectId: string): Promise<Hole[]> {
    return this.db.holes.where('projectId').equals(projectId).sortBy('holeNumber');
  }

  async getHoleView(holeId: string): Promise<{ project: Project; hole: Hole }> {
    return this.db.transaction('r', this.db.projects, this.db.holes, async () => {
      const hole = await this.getHole(holeId);
      return { hole, project: await this.getProject(hole.projectId) };
    });
  }

  /** 孔を追加する。機械・担当者・住所などは直前の孔から写す（標高と座標は写さない） */
  async addHole(projectId: string, name: string): Promise<Hole> {
    return this.db.transaction('rw', this.db.projects, this.db.holes, async () => {
      await this.getProject(projectId);
      const holes = await this.listHoles(projectId);
      if (holes.length >= MAX_HOLES) throw new DomainError(`1 案件の孔は最大 ${MAX_HOLES} 本です`);
      const holeName = checkName(name, holes);
      const last = holes[holes.length - 1];
      const blank = emptyHeader();
      const now = nowIso();
      const hole: Hole = {
        id: newId(), projectId, holeNumber: (last?.holeNumber ?? 0) + 1, name: holeName, status: 'active',
        createdAt: now, finishedAt: null, updatedAt: now, importedAt: null,
        header: last ? { ...last.header, elevationCm: null, lat: blank.lat, lon: blank.lon, angle100: 0, slope100: 0 } : blank,
        runs: [], spts: [], days: [], waters: [], layers: [], bores: [], tubes: [], samples: [],
      };
      await this.db.holes.add(hole);
      await this.touchProject(projectId, now);
      return hole;
    });
  }

  async saveHeader(holeId: string, name: string, header: HoleHeader): Promise<void> {
    await this.db.transaction('rw', this.db.projects, this.db.holes, async () => {
      const hole = await this.getHole(holeId);
      const others = (await this.listHoles(hole.projectId)).filter((x) => x.id !== holeId);
      await this.putHole({ ...hole, name: checkName(name, others), header });
    });
  }

  async setStatus(holeId: string, status: Hole['status']): Promise<void> {
    await this.db.transaction('rw', this.db.projects, this.db.holes, async () => {
      const hole = await this.getHole(holeId);
      if (hole.status === status) return;
      if (status === 'finished' && recordCount(hole) === 0) throw new DomainError('記録が 1 件もない孔は終了できません');
      await this.putHole({ ...hole, status, finishedAt: status === 'finished' ? nowIso() : null });
    });
  }

  async deleteHole(holeId: string): Promise<void> {
    await this.db.transaction('rw', this.db.projects, this.db.holes, async () => {
      const hole = await this.getHole(holeId);
      await this.db.holes.delete(holeId);
      const rest = await this.listHoles(hole.projectId);
      await this.db.holes.bulkPut(rest.map((x, i) => ({ ...x, holeNumber: i + 1 })));
      await this.touchProject(hole.projectId, nowIso());
    });
  }

  // ---------- 孔の中の記録 ----------

  /** 記録を追加、または同じ id の記録を置き換える。終了済みの孔でも直せる */
  async saveRecord<K extends RecordKey>(holeId: string, key: K, record: RecordOf<K>): Promise<Hole> {
    return this.db.transaction('rw', this.db.projects, this.db.holes, async () => {
      const hole = await this.getHole(holeId);
      const problem = recordProblem(hole, key, record);
      if (problem) throw new DomainError(problem);
      const current = hole[key] as RecordOf<K>[];
      const exists = current.some((r) => r.id === record.id);
      const list = exists ? current.map((r) => (r.id === record.id ? record : r)) : [...current, record];
      list.sort((a, b) => sortKey(key, a).localeCompare(sortKey(key, b)));
      return this.putHole({ ...hole, [key]: list });
    });
  }

  async deleteRecord(holeId: string, key: RecordKey, recordId: string): Promise<void> {
    await this.db.transaction('rw', this.db.projects, this.db.holes, async () => {
      const hole = await this.getHole(holeId);
      await this.putHole({ ...hole, [key]: (hole[key] as Array<{ id: string }>).filter((r) => r.id !== recordId) });
    });
  }

  /**
   * 作業日報 1 日分をまとめて保存する。作業前水位・作業後水位は孔内水位の記録（作業開始時・作業終了時）として持つ。
   * 空（null）にすると、その日の該当する水位の記録を消す。
   */
  async saveDay(holeId: string, day: RecordOf<'days'>, water: { before: number | null; after: number | null }): Promise<Hole> {
    return this.db.transaction('rw', this.db.projects, this.db.holes, async () => {
      const hole = await this.getHole(holeId);
      const problem = recordProblem(hole, 'days', day);
      if (problem) throw new DomainError(problem);
      const previousDate = hole.days.find((d) => d.id === day.id)?.date ?? day.date;
      let waters = hole.waters;
      for (const [status, value] of [['1', water.before], ['3', water.after]] as const) {
        const current = waters.find((w) => w.date === previousDate && w.status === status);
        if (value === null) waters = waters.filter((w) => w !== current);
        else if (!current) waters = [...waters, { id: newId(), date: day.date, status, readingCm: value, datumCm: 0 }];
        else waters = waters.map((w) => (w !== current ? w : { ...w, date: day.date, ...(waterDepthCm(w) === value ? {} : { readingCm: value, datumCm: 0 }) }));
      }
      const byKey = <T extends RecordOf<RecordKey>>(key: RecordKey, list: T[]) => [...list].sort((a, b) => sortKey(key, a).localeCompare(sortKey(key, b)));
      const days = hole.days.some((d) => d.id === day.id) ? hole.days.map((d) => (d.id === day.id ? day : d)) : [...hole.days, day];
      return this.putHole({ ...hole, days: byKey('days', days), waters: byKey('waters', waters) });
    });
  }

  /** 作業日報 1 日分を、その日の作業前・作業後の水位ごと消す */
  async deleteDay(holeId: string, dayId: string): Promise<void> {
    await this.db.transaction('rw', this.db.projects, this.db.holes, async () => {
      const hole = await this.getHole(holeId);
      const date = hole.days.find((d) => d.id === dayId)?.date;
      await this.putHole({
        ...hole, days: hole.days.filter((d) => d.id !== dayId),
        waters: hole.waters.filter((w) => !(w.date === date && (w.status === '1' || w.status === '3'))),
      });
    });
  }

  // ---------- 案件全体（出力・バックアップ・復元・結合） ----------

  async getProjectSnapshot(projectId: string): Promise<ProjectSnapshot> {
    return this.db.transaction('r', this.db.projects, this.db.holes, async () => ({
      project: await this.getProject(projectId), holes: await this.listHoles(projectId),
    }));
  }

  async projectExists(projectId: string): Promise<boolean> {
    return (await this.db.projects.get(projectId)) !== undefined;
  }

  async findProjectsByNumber(projectNumber: string, excludeId: string): Promise<Project[]> {
    const key = projectNumber.trim().toLowerCase();
    return (await this.db.projects.toArray()).filter((p) => p.id !== excludeId && p.projectNumber.trim().toLowerCase() === key);
  }

  async importSnapshot(snapshot: ProjectSnapshot, replace: boolean): Promise<void> {
    await this.db.transaction('rw', this.db.projects, this.db.holes, async () => {
      const projectId = snapshot.project.id;
      const exists = await this.db.projects.get(projectId);
      if (exists && !replace) throw new DomainError('同じ案件が既にこの端末にあります');
      const clash = (await this.db.holes.bulkGet(snapshot.holes.map((x) => x.id))).find((x) => x && x.projectId !== projectId);
      if (clash) throw new DomainError('別の案件と ID が重複しているため復元できません');
      await this.db.holes.where('projectId').equals(projectId).delete();
      await this.db.projects.put(snapshot.project);
      await this.db.holes.bulkPut(snapshot.holes.map((x) => ({ ...x, importedAt: x.updatedAt })));
    });
  }

  async applyMerge(projectId: string, result: MergeResult): Promise<void> {
    await this.db.transaction('rw', this.db.projects, this.db.holes, async () => {
      await this.getProject(projectId);
      for (const hole of result.holes) {
        const existing = await this.db.holes.get(hole.id);
        if (existing && existing.projectId !== projectId) throw new DomainError('別の案件と孔の ID が重複しているため結合できません');
        await this.db.holes.put({ ...hole, projectId });
      }
      await this.touchProject(projectId, nowIso());
    });
  }

  async markBackedUp(projectId: string, at: string = nowIso()): Promise<void> {
    await this.db.projects.update(projectId, { lastBackupAt: at });
  }

  // ---------- 内部 ----------

  private async getHole(holeId: string): Promise<Hole> {
    const hole = await this.db.holes.get(holeId);
    if (!hole) throw new DomainError('孔が見つかりません');
    return hole;
  }

  private async putHole(hole: Hole): Promise<Hole> {
    const now = nowIso();
    const saved = { ...hole, updatedAt: now };
    await this.db.holes.put(saved);
    await this.touchProject(hole.projectId, now);
    return saved;
  }

  private async touchProject(projectId: string, now: string): Promise<void> {
    await this.db.projects.update(projectId, { updatedAt: now });
  }
}

function checkName(name: string, others: Hole[]): string {
  const parsed = parseHoleName(name);
  if (!parsed.ok) throw new DomainError(parsed.message);
  if (others.some((x) => x.name === parsed.value)) throw new DomainError(`孔名「${parsed.value}」は既にあります`);
  return parsed.value;
}

export const repository = new Repository();

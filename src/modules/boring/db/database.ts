import Dexie, { type EntityTable } from 'dexie';
import type { Hole, Project } from '../domain/types';

/**
 * IndexedDB のスキーマ。孔 1 本の記録は 1 件のデータにまとめて持ち、保存は必ずトランザクション内で読み直してから書く。
 * スキーマを変更するときは version(2) を追加し、既存データの移行を upgrade() に書く。
 */
export class FieldDatabase extends Dexie {
  projects!: EntityTable<Project, 'id'>;
  holes!: EntityTable<Hole, 'id'>;

  constructor(name = 'boring-field') {
    super(name);
    this.version(1).stores({ projects: 'id, updatedAt', holes: 'id, projectId' });
  }
}

export const db = new FieldDatabase();

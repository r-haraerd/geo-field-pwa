import Dexie, { type EntityTable } from 'dexie';
import type { Project, Reading, Test } from '../domain/types';

/**
 * IndexedDB のスキーマ。保存場所の名前は統合前のアプリと同じ（同じ URL の下で使っていた端末ではデータがそのまま見える）。
 * - `&[projectId+testNumber]` で同一案件内の試験番号の重複を DB レベルで防ぐ。
 * - `[testId+sequence]` は記録順での取得用。連番の保証は repository が担う。
 * スキーマを変更するときは version(2) を追加し、既存データの移行を upgrade() に書く。
 */
export class FieldDatabase extends Dexie {
  projects!: EntityTable<Project, 'id'>;
  tests!: EntityTable<Test, 'id'>;
  readings!: EntityTable<Reading, 'id'>;

  constructor(name = 'permeability-field') {
    super(name);
    this.version(1).stores({
      projects: 'id, updatedAt',
      tests: 'id, projectId, &[projectId+testNumber]',
      readings: 'id, projectId, testId, [testId+sequence]',
    });
  }
}

export const db = new FieldDatabase();

import { describe, expect, it } from 'vitest';
import { buildBackup, parseBackup, serializeBackup } from '../../src/modules/permeability/export/backup';
import { sampleSnapshot } from './helpers/sample';

const at = '2026-10-10T00:00:00.000Z';

describe('JSON バックアップ', () => {
  it('保存して読み込むと同じ内容に戻る（最終バックアップ日時だけ付く）', () => {
    const snap = sampleSnapshot();
    const parsed = parseBackup(serializeBackup(buildBackup(snap, at)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.snapshot).toEqual({ ...snap, project: { ...snap.project, lastBackupAt: at } });
    expect(parsed.exportedAt).toBe(at);
  });

  it('API キーなど端末の設定は含まない・schemaVersion を持つ', () => {
    const json = serializeBackup(buildBackup(sampleSnapshot(), at));
    expect(JSON.parse(json).schemaVersion).toBe(1);
    expect(json).not.toMatch(/apiKey|x-api-key/i);
  });

  it('壊れたファイル・別アプリ・新しい形式は理由つきで拒否する', () => {
    expect(parseBackup('{').ok).toBe(false);
    const cone = parseBackup(JSON.stringify({ schemaVersion: 1, app: 'cone-penetration-pwa' }));
    expect(!cone.ok && cone.errors[0]).toContain('簡易動的コーン貫入試験');
    const future = parseBackup(JSON.stringify({ schemaVersion: 99, app: 'permeability-pwa' }));
    expect(!future.ok && future.errors[0]).toContain('アプリを更新');
  });

  it('記録順の欠け・経過時間の逆転・ID 重複・条件の矛盾を見つける', () => {
    const b = buildBackup(sampleSnapshot(), at);
    b.tests[0].readings[1].sequence = 9;
    (b.tests[0].readings[3] as { elapsedSec: number }).elapsedSec = 5;
    b.tests[1].readings[1].id = b.tests[1].readings[0].id;
    b.tests[1].conditions!.sectionBottomMm = 1000;
    const r = parseBackup(JSON.stringify(b));
    expect(r.ok).toBe(false);
    const text = !r.ok ? r.errors.join('\n') : '';
    expect(text).toContain('No.2 が欠けている');
    expect(text).toContain('経過時間が前の記録以下');
    expect(text).toContain('ID が重複');
    expect(text).toContain('下端は上端より深く');
  });

  it('選択した点の記録が無ければ選択を外して読み込む', () => {
    const b = buildBackup(sampleSnapshot(), at);
    b.tests[0].slopePointIds = ['00000000-0000-4000-8000-999999999999', b.tests[0].readings[0].id];
    const r = parseBackup(JSON.stringify(b));
    expect(r.ok && r.snapshot.tests[0].test.slopePointIds).toBeNull();
  });
});

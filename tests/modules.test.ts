import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/router', () => ({ navigate: vi.fn(), route: vi.fn() }));
import { BACKUP_APP_ID as boring } from '../src/modules/boring/export/backup';
import { BACKUP_APP_ID as cone } from '../src/modules/cone/export/backup';
import { BACKUP_APP_ID as permeability } from '../src/modules/permeability/export/backup';
import { MODULES, moduleOfPath } from '../src/modules';
import { detectModuleId, handOver, takePending } from '../src/ui/backupRouting';

describe('試験の一覧', () => {
  it('フォルダ・バックアップの種類・色が一覧と合っている', () => {
    expect(MODULES.map((m) => [m.id, m.backupAppId])).toEqual([['boring', boring], ['cone', cone], ['permeability', permeability]]);
    expect(readdirSync(join(import.meta.dirname, '../src/modules')).sort()).toEqual(MODULES.map((m) => m.id).sort());
    const css = readFileSync(join(import.meta.dirname, '../src/ui/styles.css'), 'utf8');
    for (const m of MODULES) expect(css).toContain(`[data-module='${m.id}'] { --primary: ${m.color};`);
    expect([moduleOfPath('#/cone/points/x')?.id, moduleOfPath('#/'), moduleOfPath('')]).toEqual(['cone', null, null]);
  });
  it('統合前のアプリのバックアップを、中身から試験に振り分ける', () => {
    const file = JSON.stringify({ app: 'permeability-pwa' });
    expect([detectModuleId(file), detectModuleId('\uFEFF' + file), detectModuleId('{}'), detectModuleId('x')]).toEqual(['permeability', 'permeability', null, null]);
    expect(handOver('permeability', 'a.json', file)).toBe(false);
    expect(handOver('cone', 'a.json', file)).toBe(true);
    expect([takePending('cone'), takePending('permeability')?.name, takePending('permeability')]).toEqual([null, 'a.json', null]);
  });
});

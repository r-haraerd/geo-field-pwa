// @vitest-environment jsdom
// 画面操作の通しテスト（jsdom）。実機に近い確認は e2e/（Playwright, iPhone 13）で行う。
import 'fake-indexeddb/auto';
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('virtual:pwa-register', () => ({ registerSW: () => () => undefined }));

const app = document.createElement('div');

async function waitFor<T extends Element>(selector: string, timeout = 3000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const el = app.querySelector<T>(selector);
    if (el) return el;
    if (Date.now() - start > timeout) throw new Error(`見つかりません: ${selector}\n${app.innerHTML.slice(0, 500)}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}
async function waitText(text: string, timeout = 3000): Promise<void> {
  const start = Date.now();
  while (!app.textContent?.includes(text)) {
    if (Date.now() - start > timeout) throw new Error(`「${text}」が表示されません\n${app.textContent?.slice(0, 600)}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}
const fill = (sel: string, value: string) => {
  const el = app.querySelector<HTMLInputElement | HTMLTextAreaElement>(sel)!;
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
};
const click = (el: Element | null) => (el as HTMLElement).click();
const button = (text: string) => [...app.querySelectorAll<HTMLElement>('button, a')].find((b) => b.textContent?.trim() === text) ?? null;
const go = async (hash: string) => {
  // jsdom ではハッシュの書き換えが反映されないことがあるため、反映されるまでやり直す
  for (let i = 0; i < 50 && location.hash !== hash; i++) {
    location.hash = hash;
    await new Promise((r) => setTimeout(r, 20));
  }
  expect(location.hash).toBe(hash);
};

beforeAll(async () => {
  // jsdom にない API（インストール案内で使う）
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  window.scrollTo = () => undefined;
  // jsdom に <dialog> の showModal がないので最小限を補う
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
  document.body.append(app);
  const { route, startRouter } = await import('../../src/router');
  const s = {
    list: (await import('../../src/modules/permeability/ui/screens/projectList')).projectListScreen,
    newP: (await import('../../src/modules/permeability/ui/screens/projectNew')).projectNewScreen,
    detail: (await import('../../src/modules/permeability/ui/screens/projectDetail')).projectDetailScreen,
    test: (await import('../../src/modules/permeability/ui/screens/testDetail')).testDetailScreen,
    cond: (await import('../../src/modules/permeability/ui/screens/testConditions')).testConditionsScreen,
    measure: (await import('../../src/modules/permeability/ui/screens/measure')).measureScreen,
    edit: (await import('../../src/modules/permeability/ui/screens/readingEdit')).readingEditScreen,
    data: (await import('../../src/modules/permeability/ui/screens/projectData')).projectDataScreen,
    imp: (await import('../../src/modules/permeability/ui/screens/importBackup')).importBackupScreen,
  };
  route('/permeability', s.list);
  route('/permeability/projects/new', s.newP);
  route('/permeability/projects/:projectId', s.detail);
  route('/permeability/tests/:testId', s.test);
  route('/permeability/tests/:testId/conditions', s.cond);
  route('/permeability/tests/:testId/measure', s.measure);
  route('/permeability/readings/:readingId', s.edit);
  route('/permeability/projects/:projectId/data', s.data);
  route('/permeability/import', s.imp);
  startRouter(app);
});

describe('現場での入力の流れ', () => {
  it('案件を作り、直線勾配法の試験条件と記録を入力して k を出す', async () => {
    await go('#/permeability/projects/new');
    await waitFor('#project-number');
    fill('#project-number', '９９９９９');
    fill('#project-name', 'テスト調査');
    fill('#test-count', '2');
    click(button('案件を作成'));
    await waitFor('.test-card[data-test="1"]');
    expect(app.querySelectorAll('.test-card').length).toBe(2);
    expect(app.querySelector('.app-title')?.textContent).toContain('99999');

    click(app.querySelector('.test-card[data-test="1"]'));
    await waitFor('#hole-name'); // 条件未入力なら条件画面へ
    click(app.querySelector('[data-group="method"][data-value="slope"]'));
    fill('#hole-name', 'BV-1');
    fill('#section-top', '4');
    fill('#section-bottom', '5');
    fill('#pipe-top', '1.10');
    fill('#bore-d', '0.086');
    fill('#pipe-d', '0.096');
    click(button('d と同じ値を入れる'));
    fill('#eq-reading', '1.400');
    expect(app.querySelector('#section-length')?.textContent).toBe('試験区間の長さ L = 1.00 m');
    expect(app.querySelector('#eq-gl')?.textContent).toBe('平衡水位 h0 = GL -0.300 m');
    click(button('試験条件を保存'));
    await waitText('記録を開始');

    click(button('記録を開始'));
    await waitFor('#elapsed');
    const readings = ['5.790', '5.780', '5.780', '5.780', '5.770'];
    for (const r of readings) {
      const before = (app.querySelector('#elapsed') as HTMLInputElement).value;
      fill('#reading', r);
      click(button('保存して次へ'));
      await waitText(`t = ${before} 秒`);
    }
    // 経過時間は 0 → 10 → 20 … と自動で進む
    expect((app.querySelector('#elapsed') as HTMLInputElement).value).toBe('50');
    expect(app.querySelector('.point-count')?.textContent).toBe('記録 5 件');
    // 入力欄の下に、記録済みが古い順に積み重なる
    const rows = [...app.querySelectorAll('.entry-history .entry-row')].map((li) => li.querySelector('.c0')?.textContent);
    expect(rows).toEqual(['0 秒', '10 秒', '20 秒', '30 秒', '40 秒']);
    expect(app.querySelector('.measure-form')!.compareDocumentPosition(app.querySelector('.entry-history')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    click(app.querySelector('.back-link'));
    await waitFor('.record-table');
    expect(app.querySelectorAll('.record-table tbody tr').length).toBe(5);
    expect(app.textContent).toContain('試験開始水位差 sp = 4.390 m');
    const boxes = () => app.querySelectorAll<HTMLInputElement>('.record-table input[type="checkbox"]');
    boxes()[0].checked = true; boxes()[0].dispatchEvent(new Event('change'));
    await new Promise((r) => setTimeout(r, 50));
    boxes()[4].checked = true; boxes()[4].dispatchEvent(new Event('change'));
    await waitText('4.13×10⁻⁷ m/s');
    expect(app.textContent).toContain('4.96×10⁻⁵ 1/s');
  });

  it('定常法：V と t を別々に入れ、定常の記録を選んで k を出す', async () => {
    await go('#/permeability');
    await waitFor('.card-link');
    click(app.querySelector('.card-link'));
    await waitFor('.test-card[data-test="2"]');
    click(app.querySelector('.test-card[data-test="2"]'));
    await waitFor('#hole-name');
    click(app.querySelector('[data-group="method"][data-value="steady"]'));
    expect((app.querySelector('.slope-only') as HTMLElement).hidden).toBe(true);
    expect(app.querySelector('[data-group="operation"][data-value="withdraw"]')?.textContent).toBe('揚水');
    fill('#hole-name', 'BV-1');
    fill('#section-top', '6');
    fill('#section-bottom', '7');
    fill('#pipe-top', '1.10');
    fill('#bore-d', '0.083');
    fill('#eq-reading', '3.550');
    click(button('試験条件を保存'));
    await waitText('記録を開始');
    click(button('記録を開始'));
    await waitFor('#volume');
    fill('#volume', '0.00591');
    fill('#duration', '15');
    fill('#reading', '3.990');
    expect(app.textContent).toContain('Q = 3.94×10⁻⁴ m³/s');
    click(button('保存して次へ'));
    await waitText('保存しました：1 回目');
    // 段階と V は残り、t と水位は空になる
    expect((app.querySelector('#volume') as HTMLInputElement).value).toBe('0.00591');
    expect((app.querySelector('#duration') as HTMLInputElement).value).toBe('');
    expect([...app.querySelectorAll('.entry-history .entry-row span')].map((x) => x.textContent)).toEqual(['1 回目', 'V 0.00591', 't 15.00 秒', '3.990 m']);

    click(app.querySelector('.back-link'));
    await waitFor('.record-table input[type="radio"]');
    const radio = app.querySelector<HTMLInputElement>('.record-table input[type="radio"]')!;
    radio.checked = true; radio.dispatchEvent(new Event('change'));
    await waitText('4.53×10⁻⁴ m/s');
  });

  it('記録を修正・削除すると、計算と番号がすぐ反映される', async () => {
    await go('#/permeability');
    await waitFor('.card-link');
    click(app.querySelector('.card-link'));
    await waitFor('.test-card[data-test="1"]');
    click(app.querySelector('.test-card[data-test="1"]'));
    await waitFor('.edit-link');
    // 5 件目（t=40）の水位を 5.770 → 5.760 に直す
    click(app.querySelectorAll('.edit-link')[4]);
    await waitFor('#reading');
    expect(app.textContent).toContain('前の記録 t = 30 秒');
    fill('#reading', '5.760');
    click(button('修正を保存'));
    await waitFor('.record-table');
    await waitText('s2 = 4.360 m');
    // 2 件目を削除 → 4 件になり、番号が繰り上がる
    click(app.querySelectorAll('.edit-link')[1]);
    await waitFor('#reading');
    click(button('この記録を削除'));
    click([...document.querySelectorAll<HTMLElement>('.confirm-dialog button')].find((b) => b.textContent === '記録を削除')!);
    await waitText('試験記録（4 件）');
  });

  it('データ出力画面：CSV と JSON の出力ボタン、k が出ない試験の案内', async () => {
    await go('#/permeability');
    await waitFor('.project-card');
    click(app.querySelector('.project-card'));
    await waitFor('.data-link');
    click(app.querySelector('.data-link'));
    await waitFor('[data-export="csv"]');
    expect(app.querySelector('[data-export="csv"]')?.textContent).toBe('CSV を出力（2 試験・5 記録）');
    expect(app.querySelector('[data-export="json"]')).not.toBeNull();
    expect(app.textContent).toContain('電子納品データ（XML）');
    expect(app.textContent).toContain('バックアップ：まだ保存していません');
    await go('#/permeability/import');
    await waitFor('#backup-file');
  });

  it('リロード後もデータが残る（IndexedDB）', async () => {
    const { repository } = await import('../../src/modules/permeability/db/repository');
    const [p] = await repository.listProjectSummaries();
    expect([p.projectNumber, p.testCount, p.measuredTestCount]).toEqual(['99999', 2, 2]);
  });
});

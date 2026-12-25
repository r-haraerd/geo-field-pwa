// 圏外での起動・入力・再起動と、統合前のアプリのデータ・バックアップの引き継ぎを確認する
import { chromium, devices } from 'playwright';
const base = process.env.BASE_URL || 'http://localhost:4173/';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'ja-JP' });
const errors = [];
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? 'OK ' : 'NG '} ${label}: ${JSON.stringify(actual)}${ok ? '' : ' expected ' + JSON.stringify(expected)}`);
  if (!ok) process.exitCode = 1;
};
const open = async (url = base) => { const p = await ctx.newPage(); p.setDefaultTimeout(8000); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(url); return p; };
let page = await open();
await page.evaluate(() => navigator.serviceWorker.ready);
await page.reload();
check('Service Worker 管理下', await page.evaluate(() => !!navigator.serviceWorker.controller), true);
await page.close();
await ctx.setOffline(true);
page = await open();
await page.waitForSelector('.module-card');
check('圏外で起動', await page.textContent('.net-badge'), '● オフライン');
await page.click('.module-card[data-module="boring"]');
await page.click('.app-footer >> text=＋ 新しい案件');
await page.fill('#project-number', '0510'); await page.fill('#project-name', '圏外テスト'); await page.click('.app-footer >> text=案件を作成');
await page.fill('#hole-name', 'BV-1'); await page.click('[data-action="add-hole"]');
await page.click('.app-footer >> text=掘進を記録'); await page.fill('[data-field="minutes"] input', '22'); await page.click('[data-action="save"]');
await page.waitForFunction(() => document.querySelector('[data-field="bottom"] input')?.value === '2.00');
const url = page.url();
await page.close();
page = await open(url.replace(/\/runs\/new$/, ''));
await page.waitForSelector('.hole-depth');
check('圏外で開き直しても残る', [(await page.textContent('.hole-depth')).trim(), (await page.textContent('[data-kind="runs"] .kind-state')).trim()], ['掘進深度 1.00 m', '0.00〜1.00 m　273 cm/h（1 件）']);
check('試験ごとの色', await page.evaluate(() => [document.documentElement.dataset.module, document.querySelector('meta[name=theme-color]').content]), ['boring', '#6b4420']);
// 統合前の簡易貫入アプリのバックアップを、最初の画面から取り込む
await page.goto(base); await page.waitForSelector('.module-card');
const t = '2026-10-01T00:00:00.000Z';
const old = { schemaVersion: 1, app: 'cone-penetration-pwa', exportedAt: t, project: { id: 'aaaaaaaa-0001', projectNumber: '0540', projectName: '旧アプリの案件', createdAt: t, updatedAt: t },
  points: [{ id: 'aaaaaaaa-0002', pointNumber: 1, pointName: 'K-1', status: 'active', createdAt: t, finishedAt: null, updatedAt: t, measurements: [{ id: 'aaaaaaaa-0003', sequence: 1, blowCount: 5, penetrationCm: 10, cumulativeDepthCm: 10, recordedAt: t, updatedAt: t }] }] };
await page.setInputFiles('#backup-file-any', { name: 'old.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(old)) });
await page.click('text=この案件を復元'); await page.waitForSelector('.point-tile');
check('旧アプリのバックアップを取り込める', (await page.textContent('.point-tile[data-point="K-1"]')).trim(), 'K-10.10 m測定中');
await page.goto(base); await page.waitForSelector('#backup-file-any', { state: 'attached' });
await page.setInputFiles('#backup-file-any', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
await page.waitForFunction(() => document.querySelector('.error-text').textContent);
check('関係のないファイルは断る', (await page.textContent('.error-text')).includes('ではありません'), true);
console.log('page errors:', errors); if (errors.length) process.exitCode = 1;
await browser.close();

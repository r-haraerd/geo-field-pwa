// スマホ画面（iPhone 13）での通し操作。npm run build && npm run preview を起動した状態で npm run e2e
import { chromium, devices } from 'playwright';
import { mkdirSync } from 'node:fs';
mkdirSync('shots', { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
const base = (process.env.BASE_URL || 'http://localhost:4173/') + '#/permeability';
const shot = (n) => page.screenshot({ path: `shots/${n}.png` });

await page.goto(base); await shot('01_list');
await page.click('.app-footer >> text=＋ 新しい案件');
await page.fill('#project-number', '99999'); await page.fill('#project-name', 'テスト調査'); await page.fill('#test-count', '2');
await page.click('text=案件を作成'); await page.waitForSelector('.test-card'); await shot('02_tests');

await page.click('.test-card[data-test="1"]'); await page.waitForSelector('#hole-name');
await page.click('[data-group="method"][data-value="slope"]');
await page.fill('#hole-name', 'BV-1'); await page.fill('#section-top', '4'); await page.fill('#section-bottom', '5');
await page.fill('#pipe-top', '1.10'); await page.fill('#bore-d', '0.086'); await page.fill('#pipe-d', '0.096');
await page.click('text=d と同じ値を入れる'); await page.fill('#eq-reading', '1.400'); await shot('03_conditions');
await page.click('text=試験条件を保存'); await page.click('.app-footer >> text=記録を開始'); await page.waitForSelector('#reading');
for (const r of ['5.790', '5.780', '5.780', '5.780', '5.770']) {
  await page.fill('#reading', r);
  await page.click('.app-footer >> text=保存して次へ');
  await page.waitForFunction(() => document.querySelector('#reading').value === '');
}
console.log('focus after save:', await page.evaluate(() => document.activeElement?.id), 'next t:', await page.inputValue('#elapsed'));
await shot('04_measure');
await page.reload(); await page.waitForSelector('#reading'); console.log('after reload:', await page.textContent('.point-count'));
await page.click('.back-link'); await page.waitForSelector('.record-table');
const boxes = await page.$$('.record-table input[type="checkbox"]');
await boxes[0].check(); await page.waitForTimeout(200);
await (await page.$$('.record-table input[type="checkbox"]'))[4].check();
await page.waitForSelector('text=4.13×10⁻⁷ m/s'); await shot('05_result');

await ctx.setOffline(true); await page.evaluate(() => dispatchEvent(new Event('offline')));
console.log('offline badge:', await page.textContent('.net-badge'));
const ipad = await browser.newContext({ ...devices['iPad (gen 7)'] });
const p2 = await ipad.newPage(); await p2.goto(base); await p2.screenshot({ path: 'shots/06_ipad.png' });
console.log('errors:', errors);
await browser.close();

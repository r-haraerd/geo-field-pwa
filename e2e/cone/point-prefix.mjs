// 地点名の頭の文字：既定は K-、作成時と案件の設定で変えられる
import { chromium, devices } from 'playwright';
const base = (process.env.BASE_URL || 'http://localhost:4173/') + '#/cone';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'ja-JP' });
const page = await ctx.newPage();
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? 'OK ' : 'NG '} ${label}: ${JSON.stringify(actual)}${ok ? '' : ' expected ' + JSON.stringify(expected)}`);
  if (!ok) process.exitCode = 1;
};
const tiles = () => page.$$eval('.tile-name', (els) => els.map((e) => e.textContent.trim()));

await page.goto(base);
await page.click('.app-footer >> text=＋ 新しい案件');
check('既定値は K-', await page.inputValue('#point-prefix'), 'K-');
check('見本', (await page.textContent('#point-prefix-preview')).trim(), '地点名：K-1、K-2、K-3 …');
await page.fill('#point-prefix', 'B2');
check('数字で終わる頭の文字は注意', (await page.textContent('#point-prefix-preview')).includes('数字で終わらない'), true);
await page.fill('#point-prefix', 'No.');
check('見本が変わる', (await page.textContent('#point-prefix-preview')).trim(), '地点名：No.1、No.2、No.3 …');
await page.screenshot({ path: 'shots/90_prefix_new.png', fullPage: true });
await page.fill('#project-number', '0777'); await page.fill('#project-name', '頭文字テスト'); await page.fill('#point-count', '3');
await page.click('text=案件を作成');
await page.waitForSelector('.point-tile');
check('地点一覧', await tiles(), ['No.1', 'No.2', 'No.3']);

// 記録画面・番号の入れ替え画面も同じ地点名
await page.click('.point-tile[data-point="No.2"]');
check('地点画面の見出し', (await page.textContent('.app-main')).includes('No.2'), true);
await page.click('.app-footer a.btn-primary');
await page.fill('#blow-count', '4'); await page.click('.app-footer >> text=保存して次へ');
await page.waitForFunction(() => document.querySelector('#blow-count').value === '');
check('測定画面の地点名', (await page.textContent('.app-header')).includes('No.2'), true);
await page.click('.back-link');

// 案件の設定で変更
await page.click('.back-link');
await page.click('text=試験数量の変更・地点名の設定');
check('設定画面に現在の値', await page.inputValue('#point-prefix'), 'No.');
await page.fill('#point-prefix', 'B-');
await page.click('[data-action="save-prefix"]');
await page.waitForSelector('.point-tile');
check('変更後の地点一覧', await tiles(), ['B-1', 'B-2', 'B-3']);
check('記録はそのまま', (await page.textContent('.point-tile[data-point="B-2"]')).includes('0.10 m'), true);
await page.screenshot({ path: 'shots/91_prefix_changed.png', fullPage: true });

// CSV の案内（Excel は K-n のまま）
await page.click('.data-link');
await page.waitForSelector('.delivery-card');
const dataText = await page.textContent('.app-main');
check('CSV の案内', dataText.includes('K-1 シートの地点名を「B-1」'), true);
check('電子納品の対象表示', dataText.includes('対象：B-2'), true);
console.log('page errors:', errors);
await browser.close();

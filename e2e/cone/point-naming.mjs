// 地点名の付け方：連番／自由な名前を選ぶ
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
const nameValues = () => page.$$eval('#point-names input', (els) => els.map((e) => e.value));

// 1. 新しい案件：自由な名前を選び、試験数量に合わせて欄が増える
await page.goto(base);
await page.click('.app-footer >> text=＋ 新しい案件');
check('既定は連番', await page.getAttribute('[data-naming="sequential"]', 'aria-pressed'), 'true');
check('自由な名前の欄は隠れている', await page.isHidden('#naming-custom'), true);
await page.fill('#project-number', '0888'); await page.fill('#project-name', '自由な名前テスト');
await page.fill('#point-count', '3');
await page.click('[data-naming="custom"]');
check('欄は試験数量の数・連番の名前が入っている', await nameValues(), ['K-1', 'K-2', 'K-3']);
await page.fill('#point-name-1', 'No.5');
await page.fill('#point-name-2', 'A地点');
await page.fill('#point-name-3', 'No.5');
check('重複はその場で知らせる', (await page.textContent('#point-names-problem')).includes('1 番目と 3 番目で重複'), true);
await page.fill('#point-name-3', '西-2');
check('直すと消える', (await page.textContent('#point-names-problem')).trim(), '');
await page.screenshot({ path: 'shots/93_naming_new.png', fullPage: true });
await page.click('text=案件を作成');
await page.waitForSelector('.point-tile');
check('地点一覧は自由な名前', await tiles(), ['No.5', 'A地点', '西-2']);

// 2. 記録して、地点の入れ替え（記録だけ移り、名前は残る）
await page.click('.point-tile[data-point="No.5"]');
await page.click('.app-footer a.btn-primary');
await page.fill('#blow-count', '7'); await page.click('.app-footer >> text=保存して次へ');
await page.waitForFunction(() => document.querySelector('#blow-count').value === '');
check('測定画面の地点名', (await page.textContent('.app-header')).includes('No.5'), true);
await page.click('.back-link');
await page.click('.link-row.subtle');
await page.waitForSelector('#point-number option', { state: 'attached' });
check('入れ替えは地点を選ぶ', await page.$$eval('#point-number option', (o) => o.map((x) => x.textContent)), ['No.5（1 件）', 'A地点（0 件）', '西-2（0 件）']);
await page.selectOption('#point-number', '2');
await page.click('.renumber-btn');
await page.click('.confirm-dialog button.btn-primary');
await page.waitForURL(/#\/cone\/points\//);
await page.click('.back-link');
await page.waitForSelector('.point-tile');
check('名前は並び順のまま', await tiles(), ['No.5', 'A地点', '西-2']);
check('記録は A地点 へ移った', (await page.textContent('.point-tile[data-point="A地点"]')).includes('0.10 m'), true);
check('No.5 は未測定に', (await page.textContent('.point-tile[data-point="No.5"]')).includes('未測定'), true);

// 3. 案件の設定で名前を変える・連番に戻す
await page.click('text=試験数量の変更・地点名の設定');
check('設定は自由な名前が選ばれている', await page.getAttribute('[data-naming="custom"]', 'aria-pressed'), 'true');
check('今の名前が入っている', await nameValues(), ['No.5', 'A地点', '西-2']);
await page.fill('#point-name-1', 'B地点');
await page.click('[data-action="save-prefix"]');
await page.waitForSelector('.point-tile');
check('名前の変更', await tiles(), ['B地点', 'A地点', '西-2']);
await page.screenshot({ path: 'shots/94_naming_tiles.png', fullPage: true });

// 4. データ出力：Excel の地点名の案内と電子納品の対象
await page.click('.data-link');
await page.waitForSelector('.delivery-card');
const dataText = await page.textContent('.app-main');
check('CSV は 1 番目から必要', dataText.includes('1 番目の地点（B地点）'), true);
check('電子納品の対象', dataText.includes('対象：A地点'), true);
await page.click('.back-link');

await page.click('text=試験数量の変更・地点名の設定');
await page.click('[data-naming="sequential"]');
await page.fill('#point-prefix', 'K-');
await page.click('[data-action="save-prefix"]');
await page.waitForSelector('.point-tile');
check('連番に戻す', await tiles(), ['K-1', 'K-2', 'K-3']);
await page.click('text=試験数量の変更・地点名の設定');
await page.click('[data-naming="custom"]');
check('自由な名前は残っている', await nameValues(), ['B地点', 'A地点', '西-2']);

console.log('page errors:', errors);
await browser.close();

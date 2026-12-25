// ボーリング：孔 1 本分の記録をすべて画面から入力し、出力した XML が元の XML と同じになることを確かめる。
// 入力データ（rock-input.json）は架空の値で作ったもの。npm run preview を起動した状態で実行する。
import { chromium, devices } from 'playwright';
import { mkdirSync, readFileSync } from 'node:fs';
mkdirSync('shots', { recursive: true });
const base = process.env.BASE_URL || 'http://localhost:4173/';
const { project, hole } = JSON.parse(readFileSync(new URL('./rock-input.json', import.meta.url), 'utf8'));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'ja-JP', timezoneId: 'Asia/Tokyo', acceptDownloads: true });
const page = await ctx.newPage();
page.setDefaultTimeout(8000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? 'OK ' : 'NG '} ${label}: ${JSON.stringify(actual)}${ok ? '' : ' expected ' + JSON.stringify(expected)}`);
  if (!ok) process.exitCode = 1;
};
const shot = (n, fullPage = false) => page.screenshot({ path: `shots/boring_${n}.png`, fullPage });
const field = (key) => page.locator(`[data-field="${key}"]`).locator('input, textarea, select');
const set = async (key, v) => {
  const el = field(key);
  await page.locator(`details:has([data-field="${key}"]):not([open]) > summary`).click({ timeout: 300 }).catch(() => {});
  if ((await el.evaluate((e) => e.tagName)) === 'SELECT') await el.selectOption(v ?? '');
  else { await el.fill(v === null ? '' : String(v)); await el.dispatchEvent('change'); }
};
const m = (cm) => (cm === null ? null : (cm / 100).toFixed(2));
const act = async (a) => { const before = page.url(); await page.click(`[data-action="${a}"]`); await page.waitForFunction((u) => location.href !== u || !document.querySelector('.record-form'), before).catch(async () => { throw new Error('保存できない: ' + await page.textContent('.error-text')); }); };
const calc = async (label) => (await page.locator('.calc-row', { hasText: label }).locator('strong').textContent()).trim();

// 最初の画面 → ボーリング → 案件 → 孔
await page.goto(base);
await page.waitForSelector('.module-card');
check('最初の画面', await page.locator('.module-card .card-title').allTextContents(), ['ボーリング', '簡易動的コーン貫入試験', '現場透水試験']);
await shot('00_home', true);
await page.click('.module-card[data-module="boring"]');
await page.click('.app-footer >> text=＋ 新しい案件');
await page.fill('#project-number', '00000'); await page.fill('#project-name', project.projectName);
await page.click('.app-footer >> text=案件を作成');
await page.fill('#hole-name', hole.name); await page.click('[data-action="add-hole"]');
await page.waitForSelector('[data-kind="runs"]');
const holeUrl = page.url();

// 孔の情報
const hd = hole.header;
await page.click('[data-kind="header"]');
for (const [k, v] of Object.entries({
  style: hd.logStyle, elevation: m(hd.elevationCm), angle: m(hd.angle100), slope: m(hd.slope100), 'lat-d': hd.lat.d, 'lat-m': hd.lat.m, 'lat-s': hd.lat.s, 'lon-d': hd.lon.d, 'lon-m': hd.lon.m, 'lon-s': hd.lon.s,
  method: hd.coordMethod, address: hd.address, purpose: hd.purpose, target: hd.target, machine: hd.machine, engine: hd.engine, pump: hd.pump, chief: hd.chiefName, chiefNo: hd.chiefNo,
  agent: hd.agentName, judge: hd.coreJudgeName, driller: hd.drillerName, drillerNo: hd.drillerNo,
})) await set(k, v);
await shot('01_header', true);
await page.click('[data-action="save"]'); await page.waitForSelector('[data-kind="runs"]');

// 標準貫入試験（開始深度を変えると予備打ちが切り替わる）
for (const s of hole.spts) {
  await page.goto(`${holeUrl}/spts/new`); await page.waitForSelector('[data-field="blows1"]');
  await set('start', m(s.startCm));
  check(`予備打ち ${m(s.startCm)}`, await field('seating').inputValue(), String(s.seatingCm));
  for (let i = 0; i < s.steps.length; i++) { await set(`blows${i + 1}`, s.steps[i].blows); await set(`pen${i + 1}`, s.steps[i].penetrationMm / 10); }
  if (s.startCm === 615) await shot('02_spt', true);
  await page.click('[data-action="save"]'); await page.waitForSelector('.record-table');
}
await shot('03_spt_list');

// 掘進（「保存して次の区間へ」で続けて入力。条件は前の区間から引き継ぐ）
await page.goto(`${holeUrl}/runs/new`);
for (const [i, r] of hole.runs.entries()) {
  await page.waitForFunction((v) => document.querySelector('[data-field="bottom"] input')?.value === v, m((i + 1) * 100));
  await set('minutes', r.minutes);
  for (const [k, v] of [['feed', (r.feed10 / 10).toFixed(1)], ['rpm', r.rpm], ['wp', (r.waterPressure10 / 10).toFixed(1)], ['wf', r.waterFlow], ['rf', r.returnFlow]]) if (i === 0 || (await field(k).inputValue()) !== String(v)) await set(k, v);
  await page.click('text=全長を採取');
  for (const p of r.pieces) { await page.fill('#piece', String(p)); await page.click('.add-piece'); }
  if (i === 7) { check('8 区間目の削孔速度', await calc('削孔速度'), '116 cm/h'); check('RQD', await calc('RQD'), '12 %'); await shot('04_run', true); }
  await page.click(`[data-action="${i === hole.runs.length - 1 ? 'save-back' : 'save'}"]`);
}
await page.waitForSelector('.record-table'); await shot('05_run_list');

for (const d of hole.days) { await page.goto(`${holeUrl}/days/new`); await page.waitForSelector('[data-field="depth"]'); await set('date', d.date); await set('depth', m(d.depthCm)); await set('casing', m(d.casingCm)); await act('save'); await page.waitForSelector('.record-table'); }
for (const w of hole.waters) {
  await page.goto(`${holeUrl}/waters/new`); await page.waitForSelector('[data-field="reading"]');
  await set('date', w.date); await set('status', w.status); await set('reading', m(w.readingCm)); await set('datum', m(w.datumCm)); await act('save'); await page.waitForSelector('.record-table');
}
for (const [i, l] of hole.layers.entries()) {
  await page.goto(`${holeUrl}/layers/new`); await page.waitForSelector('[data-field="name"]');
  await set('bottom', m(l.bottomCm)); await set('name', l.name);
  check(`記号の自動入力 ${l.name}`, await field('symbol').inputValue(), l.symbol);
  if (l.colorChangeCm) { await set('change', m(l.colorChangeCm)); await set('after', l.colorAfter); }
  for (const [k, v] of Object.entries({ color: l.color, note: l.note, density: l.density, consistency: l.consistency, hardness: l.hardness, shape: l.coreShape, crack: l.crack, weathering: l.weathering, alteration: l.alteration, rockClass: l.rockClass })) if (v) await set(k, v);
  if (i === 2) await shot('06_layer', true);
  await act('save-back'); await page.waitForSelector('.record-table');
}
for (const b of hole.bores) { await page.goto(`${holeUrl}/bores/new`); await page.waitForSelector('[data-field="diameter"]'); check('孔径の下端は日報のケーシングから', await field('bottom').inputValue(), m(b.bottomCm)); await set('diameter', b.diameterMm); await set('protect', b.protect); await act('save'); await page.waitForSelector('.record-table'); }
for (const t of hole.tubes) { await page.goto(`${holeUrl}/tubes/new`); await page.waitForSelector('[data-field="bit"]'); await set('bottom', m(t.bottomCm)); await set('bit', t.bitName); await act('save'); await page.waitForSelector('.record-table'); }

// 入力の誤りは保存しない
await page.goto(`${holeUrl}/runs/new`); await page.waitForSelector('[data-field="minutes"]'); await set('bottom', '5'); await set('minutes', 10); await page.click('[data-action="save"]');
await page.waitForFunction(() => [...document.querySelectorAll('.error-text')].some((e) => e.textContent.includes('既にあります')));
check('重複した深度は保存しない', true, true);

await page.goto(holeUrl); await page.waitForSelector('[data-kind="runs"]'); await page.reload(); await page.waitForSelector('[data-kind="runs"]');
check('開き直しても深度が残る', (await page.textContent('.hole-depth')).trim(), '掘進深度 11.01 m');
await shot('07_hole', true);

// 出力 → 元の XML と比べる
await page.click('.back-link'); await page.click('.data-link'); await page.waitForSelector('.delivery-card');
const dl = project.delivery;
for (const [k, v] of Object.entries(dl)) { await page.fill(`#delivery-${k}`, v); await page.dispatchEvent(`#delivery-${k}`, 'change'); }
await page.reload(); await page.waitForSelector('.xml-check');
check('不足の表示', await page.locator('.xml-check .hint').allTextContents(), ['必要な項目がそろっています']);
await shot('08_data', true);
const save = async (sel) => { const [d] = await Promise.all([page.waitForEvent('download'), page.click(sel)]); return { name: d.suggestedFilename(), data: readFileSync(await d.path()) }; };
// 共有シートを使わずダウンロードにする
await page.evaluate(() => { navigator.canShare = undefined; });
const xml = await save('[data-export="xml"]');
const original = new TextDecoder('shift_jis').decode(readFileSync(new URL('../../tests/boring/fixtures/rock.XML', import.meta.url))).split('\r\n').filter((l) => !l.includes('<フリー情報>')).join('\r\n');
check('出力ファイル名', xml.name, 'BED0001.XML');
check('画面から入力した記録の XML が元の XML と同じ', new TextDecoder('shift_jis').decode(xml.data) === original, true);

// バックアップ → 削除 → 最初の画面から取り込み（種類は自動判別）
const json = await save('[data-export="json"]');
await page.click('text=この案件を削除'); await page.click('dialog >> text=案件を削除'); await page.waitForSelector('text=案件がありません');
await page.click('.back-link'); await page.waitForSelector('.module-card');
await page.setInputFiles('#backup-file-any', { name: json.name, mimeType: 'application/json', buffer: json.data });
await page.click('text=この案件を復元'); await page.waitForSelector(`[data-hole="${hole.name}"]`);
check('復元後の深度', (await page.textContent('[data-hole] .card-meta')).trim(), '掘進深度 11.01 m');

// iPad・PC の幅
const wide = await browser.newContext({ viewport: { width: 1180, height: 820 } });
const p2 = await wide.newPage(); await p2.goto(base); await p2.waitForSelector('.module-card'); await p2.screenshot({ path: 'shots/boring_09_wide.png' });
console.log('page errors:', errors);
if (errors.length) process.exitCode = 1;
await browser.close();

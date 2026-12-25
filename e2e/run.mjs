// 画面の操作テストをすべて流す。npm run preview を起動した状態で npm run e2e
// e2e/cone/projectdb.mjs は、VITE_PROJECT_API_BASE=https://api.example.test VITE_DEFAULT_CONTRACTOR=サンプル地質株式会社 でビルドしておくこと
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
let failed = 0;
for (const dir of ['boring', 'cone', 'permeability', 'shared']) {
  for (const f of readdirSync(new URL(`./${dir}/`, import.meta.url)).filter((x) => x.endsWith('.mjs'))) {
    const r = spawnSync(process.execPath, [`e2e/${dir}/${f}`], { encoding: 'utf8', timeout: 180000 });
    const ng = r.status !== 0 || /^NG /m.test(r.stdout);
    if (ng) { failed++; console.log(r.stdout.split('\n').filter((l) => !l.startsWith('OK ')).join('\n'), r.stderr); }
    console.log(`${ng ? 'NG' : 'OK'}  ${dir}/${f}`);
  }
}
process.exitCode = failed ? 1 : 0;

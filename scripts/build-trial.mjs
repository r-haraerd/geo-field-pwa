// 公開前に PC で試すための 1 ファイル版（trial/地盤調査_現場入力_試用版.html）を作る。圏外起動・ホーム画面追加はできない。
import { mkdirSync, writeFileSync } from 'node:fs';
import { build } from 'vite';
const out = await build({
  configFile: false, base: './', logLevel: 'warn',
  define: { __APP_VERSION__: JSON.stringify(`${process.env.npm_package_version ?? ''} 試用版`), __BUILD_TIME__: JSON.stringify(new Date().toISOString()) },
  plugins: [{ name: 'no-pwa', resolveId: (id) => (id === 'virtual:pwa-register' ? '\0pwa' : null), load: (id) => (id === '\0pwa' ? 'export const registerSW = () => () => undefined;' : null) }],
  build: { write: false, assetsInlineLimit: 1e8 },
});
const files = out.output;
const js = files.find((f) => f.type === 'chunk').code.replace(/<\/script/g, '<\\/script');
const css = files.find((f) => f.fileName.endsWith('.css')).source;
let html = files.find((f) => f.fileName.endsWith('.html')).source;
html = html.replace(/\s*<link rel="(?:stylesheet|icon|apple-touch-icon|modulepreload)"[^>]*>/g, '').replace(/\s*<script[^>]*><\/script>/, '')
  .replace('</head>', () => `<style>${css}</style>\n  </head>`).replace('</body>', () => `<script type="module">${js}</script>\n  </body>`);
mkdirSync('trial', { recursive: true });
writeFileSync('trial/地盤調査_現場入力_試用版.html', html);
console.log('trial/地盤調査_現場入力_試用版.html', Math.round(html.length / 1024), 'KB');

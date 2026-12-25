import './ui/styles.css';
import { requestPersistentStorage } from './storage';
import { HOME_COLOR, moduleOfPath } from './modules';
import { registerBoringRoutes } from './modules/boring/routes';
import { registerConeRoutes } from './modules/cone/routes';
import { registerPermeabilityRoutes } from './modules/permeability/routes';
import { route, startRouter } from './router';
import { appSettingsScreen } from './ui/screens/appSettings';
import { masterScreen } from './ui/screens/master';
import { homeScreen } from './ui/screens/home';
import { captureInstallPrompt, setupServiceWorker } from './ui/pwa';
import { watchKeyboardInset } from './ui/viewport';

route('/', homeScreen);
route('/settings', appSettingsScreen);
route('/master', masterScreen);
registerBoringRoutes();
registerConeRoutes();
registerPermeabilityRoutes();

/** 開いている試験に合わせて、画面の色とタイトルを変える */
function applyModuleTheme(): void {
  const m = moduleOfPath(location.hash);
  if (m) document.documentElement.dataset.module = m.id;
  else delete document.documentElement.dataset.module;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', m?.color ?? HOME_COLOR);
}
window.addEventListener('hashchange', applyModuleTheme);
applyModuleTheme();

void requestPersistentStorage();
watchKeyboardInset();
captureInstallPrompt();
setupServiceWorker();
startRouter(document.getElementById('app')!);

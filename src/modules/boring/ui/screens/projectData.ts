import { fetchProjectRecord, projectDbAvailable } from '../../../../api/projectDb';
import { appConfig } from '../../../../config';
import { nowIso } from '../../../../domain/ids';
import { findNonShiftJis } from '../../../../export/sjis';
import { createZip } from '../../../../export/zip';
import { navigate, type Params } from '../../../../router';
import { errorText, screen, showError } from '../../../../ui/components/layout';
import { renderProjectDbResult } from '../../../../ui/components/projectDbResult';
import { h } from '../../../../ui/dom';
import { fileTimestamp, safeFileName, saveFile, saveTextFile } from '../../../../ui/fileSave';
import { repository } from '../../db/repository';
import type { DeliveryInfo, Hole, ProjectSnapshot } from '../../domain/types';
import { buildBackup, serializeBackup } from '../../export/backup';
import { bedFileName, buildBedXml, checkBedXml, encodeBedXml, normalizeForSjis } from '../../export/bedXml';
import { backupStatus, confirmAndDeleteProject } from '../components/deleteProject';

const FIELDS: Array<{ key: keyof DeliveryInfo; label: string; placeholder: string }> = [
  { key: 'surveyTitle', label: '調査件名', placeholder: '例：令和○年度 ○○地区地質調査業務委託' },
  { key: 'clientName', label: '発注機関名称', placeholder: '例：○○土木事務所' },
  { key: 'clientCode', label: '発注機関コード（テクリス、8 桁）', placeholder: '例：00000000' },
  { key: 'contractorName', label: '調査業者名', placeholder: '例：○○地質株式会社' },
  { key: 'contractorTel', label: '調査業者の電話番号', placeholder: '例：000-000-0000' },
];

/** 電子納品データ（孔ごとのボーリング交換用データ） */
function deliverySection(snapshot: ProjectSnapshot, baseName: string): HTMLElement {
  const { project } = snapshot;
  const error = errorText();
  const message = h('p', { class: 'result-text', 'aria-live': 'polite' });
  const inputs = {} as Record<keyof DeliveryInfo, HTMLInputElement>;
  const saveInfo = async (): Promise<boolean> => {
    error.textContent = '';
    const info = Object.fromEntries(FIELDS.map(({ key }) => [key, inputs[key].value.trim()])) as unknown as DeliveryInfo;
    for (const { key, label } of FIELDS) {
      const bad = findNonShiftJis(normalizeForSjis(info[key]));
      if (bad) { error.textContent = `${label}の「${bad}」は電子納品（Shift_JIS）で使えない文字です。別の文字に置き換えてください。`; return false; }
    }
    if (info.clientCode && !/^\d{8}$/.test(info.clientCode)) { error.textContent = '発注機関コードは 8 桁の半角数字で入力してください'; return false; }
    await repository.updateDeliveryInfo(project.id, info);
    return true;
  };
  const fields = FIELDS.flatMap(({ key, label, placeholder }) => {
    inputs[key] = h('input', {
      id: `delivery-${key}`, class: 'text-input', type: 'text', autocomplete: 'off', placeholder,
      value: project.delivery?.[key] || (key === 'contractorName' ? appConfig.defaultContractorName : key === 'surveyTitle' ? project.projectName : ''),
      // 欄を離れたら保存する（出力しなくても残る）
      onchange: () => void saveInfo().then((ok) => { if (ok) message.textContent = '保存しました'; }, (e) => showError(error, e)),
    });
    return [h('label', { class: 'field-label', for: `delivery-${key}` }, label), inputs[key]];
  });
  const dbResult = h('div', { class: 'db-result' });
  const fetchFromDb = async () => {
    error.textContent = '';
    message.textContent = '業務DBを確認しています…';
    try {
      const rec = await fetchProjectRecord(project.projectNumber);
      inputs.surveyTitle.value = rec.surveyTitle;
      inputs.clientName.value = rec.clientName;
      if (!inputs.contractorName.value.trim()) inputs.contractorName.value = appConfig.defaultContractorName;
      message.textContent = '';
      renderProjectDbResult(dbResult, rec, inputs.contractorName.value.trim());
      await saveInfo();
    } catch (e) {
      message.textContent = '';
      showError(error, e);
    }
  };

  const exportXml = async (targets: Hole[]) => {
    message.textContent = '';
    try {
      if (!(await saveInfo())) return;
      const fresh = await repository.getProjectSnapshot(project.id);
      const holes = fresh.holes.filter((x) => targets.some((t) => t.id === x.id));
      const files = holes.map((x) => {
        const { errors } = checkBedXml(fresh, x);
        if (errors.length) throw new Error(`${x.name}：${errors.join('\n')}`);
        return { name: bedFileName(x), data: encodeBedXml(buildBedXml(fresh.project, x, fresh.holes.length)) };
      });
      const outcome = files.length === 1
        ? await saveFile(files[0].name, new Blob([files[0].data], { type: 'application/xml' }), 'application/xml')
        : await saveFile(`${baseName}_電子納品XML_${fileTimestamp()}.zip`, new Blob([createZip(files)], { type: 'application/zip' }), 'application/zip');
      if (outcome !== 'cancelled') message.textContent = `XML を出力しました（${files.map((f) => f.name).join('、')}）`;
    } catch (e) {
      showError(error, e);
    }
  };
  const checks = snapshot.holes.map((x) => ({ hole: x, ...checkBedXml(snapshot, x) }));
  const ready = checks.filter((c) => c.errors.length === 0).map((c) => c.hole);
  return h('section', { class: 'card delivery-card' },
    h('h2', { class: 'card-heading' }, '電子納品データ（ボーリング交換用データ XML）'),
    h('p', { class: 'hint' }, '孔ごとに BED0001.XML などを作ります（BED0400 形式）。柱状図ソフトや、N値集計の Excel で読み込むためのファイルです。'),
    projectDbAvailable() ? h('button', { type: 'button', class: 'btn btn-secondary', 'data-action': 'fetch-db', onclick: () => void fetchFromDb() }, `業務DBから取得（業務番号 ${project.projectNumber}）`) : null,
    dbResult, ...fields,
    ...checks.map((c) => h('div', { class: 'xml-check', 'data-hole': c.hole.name },
      h('h3', { class: 'section-title' }, `${bedFileName(c.hole)}：${c.hole.name}`),
      ...c.errors.map((t) => h('p', { class: 'notice' }, `出力できません：${t}`)),
      ...c.warnings.map((t) => h('p', { class: 'warn' }, t)),
      c.errors.length + c.warnings.length === 0 ? h('p', { class: 'hint' }, '必要な項目がそろっています') : null,
      c.errors.length === 0 && checks.length > 1 ? h('button', { type: 'button', class: 'btn btn-secondary btn-small', onclick: () => void exportXml([c.hole]) }, `${c.hole.name} だけ出力`) : null)),
    ready.length
      ? h('button', { type: 'button', class: 'btn btn-primary', 'data-export': 'xml', onclick: () => void exportXml(ready) }, ready.length === 1 ? 'XML を出力' : `XML を出力（${ready.length} 孔・ZIP）`)
      : h('p', { class: 'notice' }, '出力できる孔がありません。'),
    error, message);
}

/** データ出力（電子納品 XML・JSON バックアップ）と案件の削除 */
export async function projectDataScreen({ projectId }: Params): Promise<HTMLElement> {
  const snapshot = await repository.getProjectSnapshot(projectId);
  const { project } = snapshot;
  const baseName = `${safeFileName(project.projectNumber)}_${safeFileName(project.projectName)}_ボーリング`;
  const backupMessage = h('p', { class: 'result-text', 'aria-live': 'polite' });
  const backupError = errorText();
  const deleteError = errorText();
  const status = backupStatus(project);
  const statusLine = h('p', { class: `backup-status ${status.stale ? 'stale' : 'fresh'}` }, status.text);

  const exportBackup = async () => {
    backupError.textContent = '';
    try {
      const fresh = await repository.getProjectSnapshot(projectId);
      const at = nowIso();
      const outcome = await saveTextFile(`${baseName}_backup_${fileTimestamp()}.json`, serializeBackup(buildBackup(fresh, at)), 'application/json');
      if (outcome === 'cancelled') return;
      await repository.markBackedUp(projectId, at);
      backupMessage.textContent = 'バックアップを保存しました';
      statusLine.textContent = backupStatus({ updatedAt: fresh.project.updatedAt, lastBackupAt: at }).text;
      statusLine.className = 'backup-status fresh';
    } catch (e) {
      showError(backupError, e);
    }
  };
  const removeProject = async () => {
    try {
      if (await confirmAndDeleteProject(projectId)) navigate('/boring');
    } catch (e) {
      showError(deleteError, e);
    }
  };
  return screen({
    title: `${project.projectNumber} ${project.projectName}`, backHref: `#/boring/projects/${projectId}`, backLabel: '孔一覧',
    body: [
      h('h2', { class: 'section-title' }, 'データ出力・バックアップ'),
      deliverySection(snapshot, baseName),
      h('section', { class: 'card' },
        h('h2', { class: 'card-heading' }, 'バックアップ（JSON）'),
        h('p', { class: 'hint' }, '案件の全データを 1 ファイルに保存します。端末の故障・紛失・機種変更のときは「バックアップの取り込み」で元に戻せます。'),
        h('p', { class: 'hint' }, '複数人で分担するとき：出発前にこのファイルを配り、帰社後はメンバーのファイルを代表者が「取り込み」→「結合」します（孔ごとに結合します）。'),
        statusLine,
        h('button', { type: 'button', class: 'btn btn-primary', 'data-export': 'json', onclick: () => void exportBackup() }, 'JSON バックアップを保存'),
        backupError, backupMessage),
      h('section', { class: 'card danger-card' },
        h('h2', { class: 'card-heading' }, '案件の削除'),
        h('button', { type: 'button', class: 'btn btn-danger-outline', onclick: () => void removeProject() }, 'この案件を削除'), deleteError),
    ],
  });
}

import { repository } from '../../db/repository';
import type { ProjectSnapshot } from '../../domain/types';
import { buildB1314Xml, planDeliveryFiles, type DeliveryInfo } from '../../export/b1314Xml';
import { encodeShiftJis, findNonShiftJis } from '../../../../export/sjis';
import { createZip } from '../../../../export/zip';
import { h } from '../../../../ui/dom';
import { errorText, showError } from '../../../../ui/components/layout';
import { fileTimestamp, safeFileName, saveFile } from '../../../../ui/fileSave';
import { renderProjectDbResult } from '../../../../ui/components/projectDbResult';
import { fetchProjectRecord, projectDbAvailable } from '../../../../api/projectDb';
import { appConfig } from '../../../../config';
import { peopleFor, rememberPerson } from '../../../../master';
import { comboBox } from '../../../../ui/components/comboBox';

const FIELDS: Array<{ key: keyof DeliveryInfo; label: string; placeholder: string }> = [
  { key: 'surveyTitle', label: '調査件名', placeholder: '例：令和○年度 ○○地区地質調査業務委託' },
  { key: 'clientName', label: '発注機関名称', placeholder: '例：○○土木事務所' },
  { key: 'contractorName', label: '調査業者名', placeholder: '例：○○地質株式会社' },
  { key: 'testerName', label: '試験者', placeholder: '例：山田太郎' },
];

/** 電子納品データ（試験ごとの XML）の出力欄。案件の「データ出力・バックアップ」画面に置く */
export function deliverySection(snapshot: ProjectSnapshot): HTMLElement {
  const { project } = snapshot;
  const projectId = project.id;
  const inputs = {} as Record<keyof DeliveryInfo, HTMLInputElement>;
  const error = errorText();
  const message = h('p', { class: 'result-text', 'aria-live': 'polite' });
  const plan = planDeliveryFiles(snapshot);
  const ready = plan.filter((p) => !p.problem);
  const baseName = `${safeFileName(project.projectNumber)}_${safeFileName(project.projectName)}_現場透水`;

  const fields = FIELDS.map(({ key, label, placeholder }) => {
    const input = h('input', {
      id: `delivery-${key}`, class: 'text-input', type: 'text', autocomplete: 'off', placeholder,
      value: project.delivery?.[key] || (key === 'contractorName' ? appConfig.defaultContractorName : key === 'surveyTitle' ? project.projectName : ''),
    });
    inputs[key] = input;
    if (key === 'testerName') input.addEventListener('change', () => rememberPerson(input.value, '', '試験者'));
    return [h('label', { class: 'field-label', for: `delivery-${key}` }, label),
      key === 'testerName' ? comboBox(input, () => peopleFor('試験者').map((x) => ({ value: x.name }))) : input];
  }).flat();

  const saveInfo = async (): Promise<DeliveryInfo | null> => {
    error.textContent = '';
    const info = Object.fromEntries(FIELDS.map(({ key }) => [key, inputs[key].value.trim()])) as unknown as DeliveryInfo;
    for (const { key, label } of FIELDS) {
      const bad = findNonShiftJis(info[key]);
      if (bad) {
        error.textContent = `${label}の「${bad}」は電子納品（Shift_JIS）で使えない文字です。別の文字に置き換えてください。`;
        inputs[key].focus();
        return null;
      }
    }
    await repository.updateDeliveryInfo(projectId, info);
    const empty = FIELDS.filter(({ key }) => !info[key]).map(({ label }) => label);
    message.textContent = empty.length ? `未入力：${empty.join('、')}（空欄のまま出力されます）` : '';
    return info;
  };

  const dbResult = h('div', { class: 'db-result', id: 'delivery-db-result' });
  const fetchFromDb = async (button: HTMLButtonElement) => {
    error.textContent = '';
    message.textContent = '業務DBを確認しています…';
    button.disabled = true;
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
    } finally {
      button.disabled = false;
    }
  };
  const dbButton: HTMLButtonElement | null = projectDbAvailable()
    ? h('button', { type: 'button', class: 'btn btn-secondary', 'data-action': 'fetch-db', onclick: () => void fetchFromDb(dbButton!) }, `業務DBから取得（業務番号 ${project.projectNumber}）`)
    : null;

  const exportXml = async () => {
    try {
      const info = await saveInfo();
      if (!info) return;
      const fresh = await repository.getProjectSnapshot(projectId);
      const files = planDeliveryFiles(fresh).filter((p) => !p.problem).map((p) => {
        const { test, readings } = fresh.tests[p.index];
        const bad = findNonShiftJis(`${test.conditions!.holeName}${test.conditions!.weather}${test.conditions!.notes}`);
        if (bad) throw new Error(`${p.label}：「${bad}」は電子納品（Shift_JIS）で使えない文字です。試験条件を直してください。`);
        return { name: p.path, data: encodeShiftJis(buildB1314Xml(info, test, readings)) };
      });
      if (files.length === 0) {
        error.textContent = '出力できる試験がありません。';
        return;
      }
      const zip = createZip(files);
      const outcome = await saveFile(`${baseName}_電子納品XML_${fileTimestamp()}.zip`, new Blob([zip], { type: 'application/zip' }), 'application/zip');
      if (outcome !== 'cancelled') message.textContent = `XML を出力しました（${files.map((f) => f.name).join('、')}）。孔番ごとのフォルダを、電子納品の各ボーリングのフォルダにそのまま使えます`;
    } catch (e) {
      showError(error, e);
    }
  };

  return h('section', { class: 'card delivery-card' },
    h('h2', { class: 'card-heading' }, '電子納品データ（XML）'),
    h('p', { class: 'hint' }, '単孔を利用した透水試験データシート交換用データ（JGS 1314、試験ごとの XML）を作ります。原位置-BASE で読み込んで確認・印刷できます。'),
    dbButton,
    dbResult,
    ...fields,
    ...plan.map((p) => h('p', { class: p.problem ? 'notice' : 'hint' }, p.problem ? `・${p.label}：出力しません（${p.problem}）` : `・${p.path}：${p.label}`)),
    ready.length
      ? h('button', { type: 'button', class: 'btn btn-primary', 'data-export': 'xml', onclick: () => void exportXml() }, `XML を出力（${ready.length} 試験・ZIP）`)
      : h('p', { class: 'notice' }, '出力できる試験がありません。'),
    h('p', { class: 'hint' }, 'グラフの目盛は自動で決めます。見た目を直したいときは原位置-BASE で開いて調整してください。'),
    error,
    message,
  );
}

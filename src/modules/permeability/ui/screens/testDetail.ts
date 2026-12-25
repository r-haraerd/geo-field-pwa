import { repository } from '../../db/repository';
import {
  equilibriumGlM, formatSci, initialDrawdownM, sectionLengthM, slopeResult, slopeRows, steadyResult, steadyRows, steadyStepSummaries,
} from '../../domain/calc';
import { conditionWarnings } from '../../domain/conditions';
import {
  MAX_READINGS_PER_TEST, METHOD_LABEL, TIMING_LABEL, operationLabel, testLabel,
  type SlopeReading, type SteadyReading, type Test, type TestConditions,
} from '../../domain/types';
import { formatScaled } from '../../domain/validation';
import { navigate, type Params } from '../../../../router';
import { h, type Child } from '../../../../ui/dom';
import { confirmDialog } from '../../../../ui/components/confirmDialog';
import { errorText, screen, showError } from '../../../../ui/components/layout';
import { testState } from './projectDetail';

const m3 = (v: number) => v.toFixed(3);

function conditionSummary(test: Test, c: TestConditions): HTMLElement {
  const h0 = equilibriumGlM(c);
  const rows: Array<[string, string]> = [
    ['試験方法', `${METHOD_LABEL[test.method!]}（${operationLabel(test.method!, c.operation)}）`],
    ['試験日・天候', `${c.testDate}　${c.weather || '―'}`],
    ['試験区間', `GL-${formatScaled(c.sectionTopMm, 3, 2)}〜${formatScaled(c.sectionBottomMm, 3, 2)} m（L = ${sectionLengthM(c).toFixed(2)} m）`],
    ['管口の高さ', `GL ${formatScaled(c.pipeTopMm, 3, 2)} m`],
    ['孔径 D', `${formatScaled(c.boreDiameterTenthMm, 4, 3)} m`],
  ];
  if (test.method === 'slope') {
    rows.push(['d ／ de', `${formatScaled(c.pipeInnerDiameterTenthMm, 4, 3)} ／ ${formatScaled(c.equivalentDiameterTenthMm, 4, 3)} m`]);
  }
  rows.push(
    ['平衡水位 h0', h0 === null ? `未入力（${TIMING_LABEL[c.equilibriumTiming]}）` : `GL ${m3(h0)} m（${TIMING_LABEL[c.equilibriumTiming]}）`],
    ['難透水層', c.aquitardNearby ? 'あり' : 'なし'],
  );
  return h('dl', { class: 'summary-list' }, ...rows.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
}

/** 試験画面：条件・記録・計算結果 */
export async function testDetailScreen({ testId }: Params): Promise<HTMLElement> {
  const view = await repository.getTestView(testId);
  const { test, project, readings } = view;
  const back = { backHref: `#/permeability/projects/${project.id}`, backLabel: '試験一覧' };
  if (!test.conditions || !test.method) {
    queueMicrotask(() => navigate(`/permeability/tests/${testId}/conditions`));
    return screen({ title: testLabel(test), ...back, body: [] });
  }
  const c = test.conditions;
  const error = errorText();
  const state = testState({ ...test, readingCount: readings.length });
  const body: Child[] = [
    h('div', { class: 'test-hero' },
      h('div', { class: 'test-hero-name' }, testLabel(test), h('span', { class: `status-chip ${state.key}` }, state.label)),
    ),
    conditionSummary(test, c),
    h('a', { class: 'link-row', href: `#/permeability/tests/${testId}/conditions` }, '試験条件を修正 ›'),
    ...conditionWarnings(test.method, c).map((w) => h('p', { class: 'warn' }, w)),
  ];

  if (test.method === 'slope') body.push(...slopeSection(test, c, readings as SlopeReading[], error));
  else body.push(...steadySection(test, c, readings as SteadyReading[], error));
  if (readings.length > 0) body.push(h('p', { class: 'hint' }, '「修正」から記録を直したり削除したりできます（終了後も可）。'));
  body.push(error, h('a', { class: 'link-row subtle', href: `#/permeability/tests/${testId}/settings` }, '記録の全削除・試験枠を空に戻す ›'));

  const finish = async () => {
    if (!(await confirmDialog({ message: `${testLabel(test)} を終了しますか？`, detail: `記録 ${readings.length} 件`, confirmLabel: '試験を終了' }))) return;
    try { await repository.finishTest(testId); navigate(`/permeability/tests/${testId}`); } catch (e) { showError(error, e); }
  };
  const reopen = async () => {
    if (!(await confirmDialog({ message: `${testLabel(test)} の記録を再開しますか？`, confirmLabel: '再開する' }))) return;
    try { await repository.reopenTest(testId); navigate(`/permeability/tests/${testId}/measure`); } catch (e) { showError(error, e); }
  };

  const footer: Node[] = [];
  if (test.status === 'active') {
    if (readings.length < MAX_READINGS_PER_TEST) {
      footer.push(h('a', { class: 'btn btn-primary btn-large', href: `#/permeability/tests/${testId}/measure` }, readings.length === 0 ? '記録を開始' : '記録を続ける'));
    }
    if (readings.length > 0) footer.push(h('button', { type: 'button', class: 'btn btn-secondary', onclick: () => void finish() }, '試験終了'));
  } else {
    footer.push(h('a', { class: 'btn btn-primary btn-large', href: `#/permeability/projects/${project.id}` }, '試験一覧へ（次の試験を選ぶ）'));
    footer.push(h('button', { type: 'button', class: 'btn btn-secondary', onclick: () => void reopen() }, '記録を再開'));
  }
  return screen({ title: `${project.projectNumber} 試験 ${test.testNumber}`, ...back, body, footer });
}

function slopeSection(test: Test, c: TestConditions, readings: SlopeReading[], error: HTMLElement): Child[] {
  const rows = slopeRows(c, readings);
  const picked = new Set(test.slopePointIds ?? []);
  const sp = initialDrawdownM(c, readings);
  const toggle = async (id: string, on: boolean) => {
    const next = [...picked].filter((x) => x !== id);
    if (on) next.push(id);
    const pair = next.slice(-2);
    try {
      await repository.setSlopePoints(test.id, pair.length === 2 ? [pair[0], pair[1]] : null);
      // 1 点目だけ選んだ状態は保存しない（2 点そろったら保存）
      if (pair.length < 2) { picked.clear(); pair.forEach((x) => picked.add(x)); rerender(); return; }
      navigate(`/permeability/tests/${test.id}`);
    } catch (e) { showError(error, e); }
  };
  const table = h('table', { class: 'record-table' });
  const rerender = () => table.replaceChildren(
    h('thead', {}, h('tr', {}, h('th', {}, '直線'), h('th', {}, 't (s)'), h('th', {}, '読み (m)'), h('th', {}, 'h (GL m)'), h('th', {}, 's (m)'), h('th', {}, ''))),
    h('tbody', {}, ...rows.map((r) => {
      const box = h('input', { type: 'checkbox', 'aria-label': `t=${r.reading.elapsedSec} を直線上の点にする`, checked: picked.has(r.reading.id) });
      box.addEventListener('change', () => void toggle(r.reading.id, box.checked));
      return h('tr', { class: picked.has(r.reading.id) ? 'picked' : '' },
        h('td', {}, box), h('td', {}, String(r.reading.elapsedSec)), h('td', {}, m3(r.reading.readingMm / 1000)),
        h('td', {}, m3(r.levelGlM)), h('td', {}, r.drawdownM === null ? '―' : m3(r.drawdownM)), editCell(r.reading.id));
    })),
  );
  rerender();
  const result = slopeResult(c, readings, test.slopePointIds);
  return [
    h('h2', { class: 'section-title' }, `試験記録（${readings.length} 件）`),
    sp !== null ? h('p', { class: 'calc-line' }, `試験開始水位差 sp = ${m3(sp)} m`) : null,
    readings.length === 0 ? h('p', { class: 'empty' }, 'まだ記録がありません') : h('div', { class: 'table-wrap' }, table),
    readings.length > 1 ? h('p', { class: 'hint' }, 'log s−t の直線部分にある 2 点にチェックを入れると、勾配 a と透水係数 k を計算します。') : null,
    resultCard(result.ok
      ? [
          ['直線上の点', `t1 = ${result.value.t1} s（s1 = ${m3(result.value.s1)} m）、t2 = ${result.value.t2} s（s2 = ${m3(result.value.s2)} m）`],
          ['直線勾配 a', `${formatSci(result.value.a)} 1/s`],
          ['透水係数 k', `${formatSci(result.value.k)} m/s`],
        ]
      : null, result.ok ? null : result.reason, result.ok && result.value.geometry.shortSection),
  ];
}

function steadySection(test: Test, c: TestConditions, readings: SteadyReading[], error: HTMLElement): Child[] {
  const rows = steadyRows(c, readings);
  const choose = async (id: string) => {
    try { await repository.setSteadyReading(test.id, id); navigate(`/permeability/tests/${test.id}`); } catch (e) { showError(error, e); }
  };
  const table = h('table', { class: 'record-table' },
    h('thead', {}, h('tr', {}, h('th', {}, '定常'), h('th', {}, '段階'), h('th', {}, 'V (m³)'), h('th', {}, 't (s)'), h('th', {}, 'Q (m³/s)'), h('th', {}, 'h (GL m)'), h('th', {}, 's (m)'), h('th', {}, ''))),
    h('tbody', {}, ...rows.map((r) => {
      const radio = h('input', { type: 'radio', name: 'steady-row', 'aria-label': `No.${r.reading.sequence} を定常状態にする`, checked: test.steadyReadingId === r.reading.id });
      radio.addEventListener('change', () => void choose(r.reading.id));
      return h('tr', { class: test.steadyReadingId === r.reading.id ? 'picked' : '' },
        h('td', {}, radio), h('td', {}, String(r.reading.step)), h('td', {}, formatScaled(r.reading.volumeMl, 6)),
        h('td', {}, formatScaled(r.reading.durationCs, 2, 2)), h('td', {}, formatSci(r.flowM3s)),
        h('td', {}, m3(r.levelGlM)), h('td', {}, r.drawdownM === null ? '―' : m3(r.drawdownM)), editCell(r.reading.id));
    })),
  );
  const result = steadyResult(c, readings, test.steadyReadingId);
  const { steps, meanK } = steadyStepSummaries(c, readings);
  return [
    h('h2', { class: 'section-title' }, `試験記録（${readings.length} 件）`),
    readings.length === 0 ? h('p', { class: 'empty' }, 'まだ記録がありません') : h('div', { class: 'table-wrap' }, table),
    readings.length > 0 ? h('p', { class: 'hint' }, '流量と水位が落ち着いた記録を「定常」に選ぶと、透水係数 k を計算します。') : null,
    resultCard(result.ok
      ? [
          ['定常時の流量 Q0', `${formatSci(result.value.Q0)} m³/s`],
          ['定常時の水位 ／ 水位差 s0', `GL ${m3(result.value.levelGlM)} m ／ ${m3(result.value.s0)} m`],
          ['透水係数 k', `${formatSci(result.value.k)} m/s`],
        ]
      : null, result.ok ? null : result.reason, result.ok && result.value.geometry.shortSection),
    steps.length > 0
      ? h('details', { class: 'card step-card' },
          h('summary', {}, '参考：段階ごとの平均（社内様式）'),
          h('table', { class: 'record-table' },
            h('thead', {}, h('tr', {}, h('th', {}, '段階'), h('th', {}, '回数'), h('th', {}, 'Qav'), h('th', {}, 'h1av'), h('th', {}, 'k'))),
            h('tbody', {}, ...steps.map((s) => h('tr', {},
              h('td', {}, String(s.step)), h('td', {}, String(s.count)), h('td', {}, formatSci(s.flowM3s)),
              h('td', {}, m3(s.levelGlM)), h('td', {}, s.k === null ? '―' : formatSci(s.k)))))),
          h('p', { class: 'calc-line' }, `平均透水係数 k = ${meanK === null ? '―' : `${formatSci(meanK)} m/s`}`),
        )
      : null,
  ];
}

/** 記録の修正・削除画面へのリンク */
function editCell(readingId: string): HTMLElement {
  return h('td', { class: 'edit-cell' }, h('a', { href: `#/permeability/readings/${readingId}`, class: 'edit-link', 'data-edit': readingId }, '修正'));
}

function resultCard(lines: Array<[string, string]> | null, reason: string | null, short: boolean): HTMLElement {
  return h('section', { class: 'card result-card' },
    h('h2', { class: 'card-heading' }, '試験結果'),
    lines
      ? h('dl', { class: 'summary-list' }, ...lines.flatMap(([k, v]) => [h('dt', {}, k), h('dd', { class: k.startsWith('透水係数') ? 'k-value' : '' }, v)]))
      : h('p', { class: 'hint' }, reason ?? ''),
    short ? h('p', { class: 'warn' }, 'L/D < 4 のため L/D<4 の式で計算しています（参考値）') : null,
  );
}

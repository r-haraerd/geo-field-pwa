import { repository } from '../../db/repository';
import { conditionWarnings } from '../../domain/conditions';
import { METHOD_LABEL, operationLabel, TIMING_LABEL, type EquilibriumTiming, type Operation, type TestConditions, type TestMethod } from '../../domain/types';
import { formatScaled, parseScaled, type Result } from '../../domain/validation';
import { navigate, type Params } from '../../../../router';
import { h } from '../../../../ui/dom';
import { errorText, screen } from '../../../../ui/components/layout';

/** 今日の日付（端末のローカル時刻）"2026-10-09" */
export function todayLocal(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 2〜3 択のボタン。選択値は current() で読む */
function segmented<T extends string>(name: string, options: Array<{ value: T; label: string }>, initial: T | null, onChange: () => void) {
  let value: T | null = initial;
  const buttons = options.map((o) => {
    const b = h('button', { type: 'button', class: 'seg-btn', 'data-value': o.value, 'data-group': name }, o.label);
    b.addEventListener('click', () => {
      if (b.disabled) return;
      value = o.value;
      sync();
      onChange();
    });
    return b;
  });
  const sync = () => buttons.forEach((b, i) => b.classList.toggle('selected', options[i].value === value));
  sync();
  const group = h('div', { class: 'seg-group', style: `grid-template-columns: repeat(${options.length}, 1fr)` }, ...buttons);
  return {
    element: group,
    current: () => value,
    setLabels: (labels: string[]) => buttons.forEach((b, i) => (b.textContent = labels[i])),
    setDisabled: (disabled: boolean) => buttons.forEach((b) => (b.disabled = disabled)),
  };
}

interface NumberField {
  element: HTMLElement;
  input: HTMLInputElement;
  read: () => Result<number | null>;
}

/** m 単位の数値欄（scale=3 で mm、4 で 0.1 mm として保存） */
function numberField(id: string, label: string, opts: { scale: number; unit: string; prefix?: string; value: number | null; optional?: boolean; negative?: boolean; hint?: string; minDigits?: number }): NumberField {
  const input = h('input', {
    id, class: 'text-input num-field', type: 'text', inputmode: opts.negative ? 'text' : 'decimal', autocomplete: 'off',
    value: formatScaled(opts.value, opts.scale, opts.minDigits ?? 0),
  });
  const element = h('div', { class: 'field' },
    h('label', { class: 'field-label', for: id }, label),
    h('div', { class: 'num-row' }, opts.prefix ? h('span', { class: 'unit' }, opts.prefix) : null, input, h('span', { class: 'unit' }, opts.unit)),
    opts.hint ? h('p', { class: 'hint' }, opts.hint) : null,
  );
  return {
    element, input,
    read: () => parseScaled(input.value, {
      label, scale: opts.scale, unit: opts.unit, optional: opts.optional === true, allowNegative: opts.negative, allowZero: true,
    } as Parameters<typeof parseScaled>[1]) as Result<number | null>,
  };
}

/** 試験条件の入力（新規・修正とも） */
export async function testConditionsScreen({ testId }: Params): Promise<HTMLElement> {
  const view = await repository.getTestView(testId);
  const { test, project } = view;
  const c = test.conditions;
  const locked = view.readings.length > 0; // 記録があれば試験方法は変えられない
  const error = errorText();
  const warnings = h('div', { class: 'warn-list', 'aria-live': 'polite' });

  const method = segmented<TestMethod>('method', [
    { value: 'slope', label: METHOD_LABEL.slope },
    { value: 'steady', label: METHOD_LABEL.steady },
  ], test.method, () => refresh());
  if (locked) method.setDisabled(true);
  const operation = segmented<Operation>('operation', [
    { value: 'withdraw', label: '' }, { value: 'inject', label: '' },
  ], c?.operation ?? 'withdraw', () => refresh());
  const timing = segmented<EquilibriumTiming>('timing', [
    { value: 'before', label: TIMING_LABEL.before }, { value: 'after', label: TIMING_LABEL.after },
  ], c?.equilibriumTiming ?? 'before', () => refresh());

  const holeName = h('input', { id: 'hole-name', class: 'text-input', type: 'text', autocomplete: 'off', placeholder: '例：R6-No.2', value: c?.holeName ?? '' });
  const testDate = h('input', { id: 'test-date', class: 'text-input', type: 'date', value: c?.testDate ?? todayLocal() });
  const weather = h('input', { id: 'weather', class: 'text-input', type: 'text', list: 'weather-list', autocomplete: 'off', value: c?.weather ?? '' });
  const weatherList = h('datalist', { id: 'weather-list' }, ...['晴れ', '曇り', '雨', '雪'].map((w) => h('option', { value: w })));

  const top = numberField('section-top', '試験区間 上端', { scale: 3, unit: 'm', prefix: 'GL−', value: c?.sectionTopMm ?? null, minDigits: 2 });
  const bottom = numberField('section-bottom', '試験区間 下端', { scale: 3, unit: 'm', prefix: 'GL−', value: c?.sectionBottomMm ?? null, minDigits: 2 });
  const lengthText = h('p', { class: 'calc-line', id: 'section-length' });
  const pipeTop = numberField('pipe-top', '管口の高さ', {
    scale: 3, unit: 'm', prefix: 'GL', value: c?.pipeTopMm ?? null, negative: true, minDigits: 2,
    hint: '地表より上はプラス（例 1.10）、下はマイナス。水位はすべて管口からの深さで入力します。',
  });
  const L1 = numberField('upper-sep', '上部離隔長 L1′（任意）', {
    scale: 3, unit: 'm', value: c?.upperSeparationMm ?? null, optional: true, minDigits: 2,
    hint: '試験区間の上端から、上にある難透水層（粘土層など）の下面までの距離。',
  });
  const L2 = numberField('lower-sep', '下部離隔長 L2′（任意）', {
    scale: 3, unit: 'm', value: c?.lowerSeparationMm ?? null, optional: true, minDigits: 2,
    hint: '試験区間の下端から、下にある難透水層の上面までの距離。近くに難透水層がなければ空欄でかまいません（計算には使いません）。',
  });
  const D = numberField('bore-d', '試験区間の孔径 D', { scale: 4, unit: 'm', value: c?.boreDiameterTenthMm ?? null, minDigits: 3 });
  const pipeD = numberField('pipe-d', '測定パイプ内径 d', { scale: 4, unit: 'm', value: c?.pipeInnerDiameterTenthMm ?? null, minDigits: 3 });
  const de = numberField('equiv-d', '等価内径 de', {
    scale: 4, unit: 'm', value: c?.equivalentDiameterTenthMm ?? null, minDigits: 3,
    hint: '水位計のケーブルなどがなければ d と同じ値です。',
  });
  const copyD = h('button', { type: 'button', class: 'btn btn-secondary btn-small', onclick: () => { de.input.value = pipeD.input.value; refresh(); } }, 'd と同じ値を入れる');
  const slopeOnly = h('div', { class: 'slope-only' }, pipeD.element, de.element, copyD);

  const eqReading = numberField('eq-reading', '平衡水位（管口からの深さ）', {
    scale: 3, unit: 'm', value: c?.equilibriumReadingMm ?? null, optional: true, minDigits: 3,
    hint: '試験後に測る場合は、空欄のまま保存して後から入力できます。',
  });
  const eqGl = h('p', { class: 'calc-line', id: 'eq-gl' });
  const aquitard = h('input', { id: 'aquitard', type: 'checkbox', checked: c?.aquitardNearby ?? false });
  const notes = h('textarea', { id: 'notes', class: 'text-input', rows: 2, placeholder: '地層の状況など（任意）' }, c?.notes ?? '');

  for (const el of [top, bottom, pipeTop, D, pipeD, de, eqReading]) el.input.addEventListener('input', () => refresh());

  /** 入力欄から条件を組み立てる。読めない欄があればメッセージを返す */
  const collect = (): { method: TestMethod; conditions: TestConditions } | string => {
    const m = method.current();
    if (!m) return '試験方法を選んでください';
    const fields = { top: top.read(), bottom: bottom.read(), pipeTop: pipeTop.read(), L1: L1.read(), L2: L2.read(), D: D.read(), d: pipeD.read(), de: de.read(), eq: eqReading.read() };
    const skip = m === 'slope' ? [] : ['d', 'de'];
    for (const [key, r] of Object.entries(fields)) if (!skip.includes(key) && !r.ok) return r.message;
    const v = (r: Result<number | null>) => (r.ok ? r.value : null);
    return {
      method: m,
      conditions: {
        holeName: holeName.value, testDate: testDate.value, weather: weather.value, operation: operation.current() ?? 'withdraw',
        sectionTopMm: v(fields.top)!, sectionBottomMm: v(fields.bottom)!, pipeTopMm: v(fields.pipeTop)!,
        upperSeparationMm: v(fields.L1), lowerSeparationMm: v(fields.L2), boreDiameterTenthMm: v(fields.D)!,
        pipeInnerDiameterTenthMm: m === 'slope' ? v(fields.d) : null, equivalentDiameterTenthMm: m === 'slope' ? v(fields.de) : null,
        equilibriumTiming: timing.current() ?? 'before', equilibriumReadingMm: v(fields.eq),
        aquitardNearby: aquitard.checked, notes: notes.value,
      },
    };
  };

  const refresh = () => {
    const m = method.current();
    slopeOnly.hidden = m !== 'slope';
    operation.setLabels(m ? [operationLabel(m, 'withdraw'), operationLabel(m, 'inject')] : ['汲み上げ・揚水', '投入・注水']);
    const t = top.read(), b = bottom.read(), p = pipeTop.read(), e = eqReading.read();
    lengthText.textContent = t.ok && b.ok && t.value !== null && b.value !== null && b.value > t.value
      ? `試験区間の長さ L = ${formatScaled(b.value - t.value, 3, 2)} m` : '';
    eqGl.textContent = p.ok && e.ok && p.value !== null && e.value !== null
      ? `平衡水位 h0 = GL ${formatScaled(p.value - e.value, 3, 3)} m` : '';
    const collected = collect();
    warnings.replaceChildren(...(typeof collected === 'string' ? [] : conditionWarnings(collected.method, collected.conditions).map((w) => h('p', { class: 'warn' }, w))));
  };

  const save = async () => {
    error.textContent = '';
    const collected = collect();
    if (typeof collected === 'string') {
      error.textContent = collected;
      return;
    }
    try {
      await repository.saveConditions(testId, collected.method, collected.conditions);
      navigate(`/permeability/tests/${testId}`);
    } catch (e) {
      error.textContent = e instanceof Error ? e.message : String(e);
    }
  };

  const form = h('form', { class: 'form', novalidate: true },
    h('div', { class: 'field-label' }, '試験方法'),
    method.element,
    locked ? h('p', { class: 'hint' }, '記録があるため試験方法は変更できません。') : null,
    h('div', { class: 'field-label' }, '水位の動かし方'),
    operation.element,
    h('label', { class: 'field-label', for: 'hole-name' }, '孔番（地点名）'), holeName,
    h('label', { class: 'field-label', for: 'test-date' }, '試験日'), testDate,
    h('label', { class: 'field-label', for: 'weather' }, '天候'), weather, weatherList,
    h('h2', { class: 'section-title' }, '試験区間'),
    top.element, bottom.element, lengthText,
    pipeTop.element, L1.element, L2.element, D.element,
    slopeOnly,
    h('h2', { class: 'section-title' }, '平衡水位'),
    timing.element,
    eqReading.element, eqGl,
    h('label', { class: 'check-label', for: 'aquitard' }, aquitard, ' 近傍に難透水層がある（計算式が変わります）'),
    h('label', { class: 'field-label', for: 'notes' }, 'メモ'), notes,
    warnings,
    error,
  );
  form.addEventListener('submit', (e) => { e.preventDefault(); void save(); });
  refresh();

  return screen({
    title: `${project.projectNumber} 試験 ${test.testNumber}`,
    backHref: test.conditions ? `#/permeability/tests/${testId}` : `#/permeability/projects/${project.id}`,
    backLabel: test.conditions ? '試験画面' : '試験一覧',
    body: [form],
    footer: [h('button', { type: 'button', class: 'btn btn-primary btn-large', onclick: () => void save() }, '試験条件を保存')],
  });
}

import { repository } from '../../db/repository';
import { drawdownM, flowM3s, formatSci, levelGlM } from '../../domain/calc';
import { nextElapsedSuggestion } from '../../domain/schedule';
import { MAX_READINGS_PER_TEST, testLabel, type SlopeReading, type SteadyReading } from '../../domain/types';
import { formatScaled, parseDurationSec, parseElapsedSec, parseReadingM, parseStep, parseVolumeM3 } from '../../domain/validation';
import { navigate, type Params } from '../../../../router';
import { h, keepFocusOnPress } from '../../../../ui/dom';
import { errorText, screen, showError } from '../../../../ui/components/layout';

const m3 = (v: number) => v.toFixed(3);

function numberInput(id: string, label: string, inputmode = 'decimal'): HTMLInputElement {
  return h('input', { id, class: 'number-input small', type: 'text', inputmode, autocomplete: 'off', enterkeyhint: 'next', 'aria-label': label });
}

/**
 * 記録入力画面（最重要画面）。保存後は画面を作り直さず、入力欄だけを空にして次へ進む。
 * 直線勾配法：経過時間（次の目安を自動で入れる）と水位の読み
 * 定常法：段階・揚水量 V・揚水時間 t・水位の読み（段階と V は前回の値を残す）
 * 入力欄（一番上・大きめ）の下に、記録済みの値を古い順に積み重ねて表示する（新しい記録は一番下に加わる）。
 */
export async function measureScreen({ testId }: Params): Promise<HTMLElement> {
  const view = await repository.getTestView(testId);
  const { test } = view;
  if (!test.conditions || !test.method || test.status !== 'active') {
    queueMicrotask(() => navigate(`/permeability/tests/${testId}`));
    return screen({ title: testLabel(test), body: [] });
  }
  const c = test.conditions;
  let count = view.readings.length;
  let saving = false;
  const error = errorText();
  const lastSaved = h('div', { class: 'last-saved', 'aria-live': 'polite' });
  const counter = h('div', { class: 'point-count' });
  const header = h('div', { class: 'measure-depth' }, h('div', { class: 'depth-label' }, testLabel(test)), counter, lastSaved);
  const flash = (text: string) => {
    lastSaved.textContent = text;
    lastSaved.classList.remove('flash');
    void lastSaved.offsetWidth;
    lastSaved.classList.add('flash');
  };
  const refreshCount = () => (counter.textContent = `記録 ${count} 件`);
  refreshCount();

  // 記録済みの一覧（古い順）。保存するたびに一番下へ 1 行加える
  const historyList = h('ol', { class: 'entry-history', 'aria-label': '記録済み' });
  const historyEmpty = h('p', { class: 'hint entry-history-empty' }, 'まだ記録がありません');
  const addHistory = (cells: string[], fresh = false) => {
    historyEmpty.remove();
    const li = h('li', { class: `entry-row${fresh ? ' fresh' : ''}` }, ...cells.map((t, i) => h('span', { class: `entry-cell c${i}` }, t)));
    historyList.append(li);
    if (fresh) li.scrollIntoView?.({ block: 'nearest' });
  };

  let fields: HTMLElement[];
  let focusFirst: () => void;
  let doSave: () => Promise<void>;

  if (test.method === 'slope') {
    const readings = view.readings as SlopeReading[];
    let lastElapsed: number | null = readings.length ? readings[readings.length - 1].elapsedSec : null;
    const zero = readings.find((r) => r.elapsedSec === 0);
    let zeroAt: number | null = zero ? Date.parse(zero.recordedAt) : null;
    const t = numberInput('elapsed', '経過時間（秒）', 'numeric');
    const r = numberInput('reading', '水位（管口からの深さ m）');
    t.value = String(nextElapsedSuggestion(lastElapsed));
    const clock = h('div', { class: 'clock', 'aria-live': 'off' });
    const tick = () => {
      if (!document.body.contains(clock)) { clearInterval(timer); return; }
      if (zeroAt === null) { clock.textContent = 't = 0 を記録すると経過時間を表示します'; return; }
      const s = Math.max(0, Math.floor((Date.now() - zeroAt) / 1000));
      clock.textContent = `開始から ${Math.floor(s / 60)} 分 ${String(s % 60).padStart(2, '0')} 秒（${s} 秒）`;
    };
    const timer = setInterval(tick, 1000);
    tick();
    const preview = h('div', { class: 'next-depth' });
    const updatePreview = () => {
      const rr = parseReadingM(r.value);
      preview.textContent = rr.ok
        ? `h = GL ${m3(levelGlM(c.pipeTopMm, rr.value))} m` + (c.equilibriumReadingMm === null ? '' : ` ／ s = ${m3(drawdownM(c, rr.value)!)} m`)
        : '';
    };
    r.addEventListener('input', () => { error.textContent = ''; updatePreview(); });
    const slopeCells = (x: SlopeReading) => [
      `${x.elapsedSec} 秒`, `${m3(x.readingMm / 1000)} m`,
      c.equilibriumReadingMm === null ? '' : `s ${m3(drawdownM(c, x.readingMm)!)}`,
    ];
    for (const x of readings) addHistory(slopeCells(x));
    fields = [
      h('label', { class: 'field-label', for: 'elapsed' }, '経過時間 t（秒）'), t, clock,
      h('label', { class: 'field-label', for: 'reading' }, '水位（管口からの深さ）m'), r, preview,
    ];
    focusFirst = () => r.focus();
    doSave = async () => {
      const tt = parseElapsedSec(t.value);
      if (!tt.ok) { error.textContent = tt.message; t.focus(); return; }
      const rr = parseReadingM(r.value);
      if (!rr.ok) { error.textContent = rr.message; r.focus(); return; }
      const saved = await repository.addSlopeReading(testId, tt.value, rr.value);
      if (saved.elapsedSec === 0) zeroAt = Date.parse(saved.recordedAt);
      addHistory(slopeCells(saved), true);
      lastElapsed = saved.elapsedSec;
      count = saved.sequence;
      flash(`保存しました：t = ${saved.elapsedSec} 秒 ・ ${m3(saved.readingMm / 1000)} m`);
      t.value = String(nextElapsedSuggestion(lastElapsed));
      r.value = '';
      updatePreview();
    };
  } else {
    const readings = view.readings as SteadyReading[];
    const last = readings[readings.length - 1];
    const step = numberInput('step', '段階', 'numeric');
    const V = numberInput('volume', '揚水量 V（m³）');
    const dur = numberInput('duration', '揚水時間 t（秒）');
    const r = numberInput('reading', '水位（管口からの深さ m）');
    step.value = String(last ? last.step : 1);
    if (last) V.value = formatScaled(last.volumeMl, 6);
    const preview = h('div', { class: 'next-depth' });
    const updatePreview = () => {
      const vv = parseVolumeM3(V.value), dd = parseDurationSec(dur.value), rr = parseReadingM(r.value);
      const parts: string[] = [];
      if (vv.ok && dd.ok) parts.push(`Q = ${formatSci(flowM3s({ volumeMl: vv.value, durationCs: dd.value }))} m³/s`);
      if (rr.ok) parts.push(`h = GL ${m3(levelGlM(c.pipeTopMm, rr.value))} m`);
      preview.textContent = parts.join(' ／ ');
    };
    for (const el of [V, dur, r]) el.addEventListener('input', () => { error.textContent = ''; updatePreview(); });
    const stepCount = h('p', { class: 'hint', id: 'step-count' });
    const updateStepCount = (all: SteadyReading[]) => {
      const n = all.filter((x) => String(x.step) === step.value.trim()).length;
      stepCount.textContent = `この段階の記録 ${n} 件`;
    };
    let all = [...readings];
    const steadyCells = (x: SteadyReading) => [
      `${x.step} 回目`, `V ${formatScaled(x.volumeMl, 6)}`, `t ${formatScaled(x.durationCs, 2, 2)} 秒`, `${m3(x.readingMm / 1000)} m`,
    ];
    for (const x of readings) addHistory(steadyCells(x));
    step.addEventListener('input', () => updateStepCount(all));
    updateStepCount(all);
    fields = [
      h('div', { class: 'two-col' },
        h('div', {}, h('label', { class: 'field-label', for: 'step' }, '段階（回目）'), step),
        h('div', {}, h('label', { class: 'field-label', for: 'volume' }, '揚水量 V（m³）'), V),
      ),
      stepCount,
      h('label', { class: 'field-label', for: 'duration' }, '揚水時間 t（秒）'), dur,
      h('label', { class: 'field-label', for: 'reading' }, '水位（管口からの深さ）m'), r, preview,
    ];
    focusFirst = () => (V.value ? dur : V).focus();
    doSave = async () => {
      const ss = parseStep(step.value);
      if (!ss.ok) { error.textContent = ss.message; step.focus(); return; }
      const vv = parseVolumeM3(V.value);
      if (!vv.ok) { error.textContent = vv.message; V.focus(); return; }
      const dd = parseDurationSec(dur.value);
      if (!dd.ok) { error.textContent = dd.message; dur.focus(); return; }
      const rr = parseReadingM(r.value);
      if (!rr.ok) { error.textContent = rr.message; r.focus(); return; }
      const saved = await repository.addSteadyReading(testId, ss.value, vv.value, dd.value, rr.value);
      all = [...all, saved];
      addHistory(steadyCells(saved), true);
      count = saved.sequence;
      flash(`保存しました：${saved.step} 回目 ・ t = ${formatScaled(saved.durationCs, 2, 2)} 秒 ・ ${m3(saved.readingMm / 1000)} m`);
      dur.value = '';
      r.value = '';
      updateStepCount(all);
      updatePreview();
    };
  }

  const save = async () => {
    if (saving) return;
    saving = true;
    saveButton.disabled = true;
    try {
      await doSave();
      error.textContent = '';
      refreshCount();
      if (count >= MAX_READINGS_PER_TEST) { navigate(`/permeability/tests/${testId}`); return; }
      focusFirst();
    } catch (e) {
      showError(error, e);
    } finally {
      saving = false;
      saveButton.disabled = false;
    }
  };
  const saveButton = h('button', { type: 'button', class: 'btn btn-primary btn-save', onclick: () => void save() }, '保存して次へ');
  keepFocusOnPress(saveButton);
  const form = h('form', { class: 'measure-form current-entry', novalidate: true },
    h('div', { class: 'current-entry-label' }, '入力中'), header, ...fields, error);
  const history = h('section', { class: 'entry-history-section' },
    h('h2', { class: 'entry-history-title' }, '記録済み（古い順）'), historyEmpty, historyList);
  if (count > 0) historyEmpty.remove();
  form.addEventListener('submit', (e) => { e.preventDefault(); void save(); });
  queueMicrotask(focusFirst);

  return screen({
    title: `試験 ${test.testNumber} 記録`,
    backHref: `#/permeability/tests/${testId}`,
    backLabel: '試験画面',
    body: [form, history],
    footer: [saveButton],
  });
}

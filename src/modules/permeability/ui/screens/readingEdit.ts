import { repository } from '../../db/repository';
import { flowM3s, formatSci, levelGlM } from '../../domain/calc';
import { testLabel, type SlopeReading, type SteadyReading } from '../../domain/types';
import { formatScaled, parseDurationSec, parseElapsedSec, parseReadingM, parseStep, parseVolumeM3 } from '../../domain/validation';
import { navigate, type Params } from '../../../../router';
import { h } from '../../../../ui/dom';
import { confirmDialog } from '../../../../ui/components/confirmDialog';
import { errorText, screen, showError } from '../../../../ui/components/layout';

function field(id: string, label: string, value: string, inputmode = 'decimal'): [HTMLElement, HTMLInputElement] {
  const input = h('input', { id, class: 'number-input small', type: 'text', inputmode, autocomplete: 'off', value, 'aria-label': label });
  return [h('label', { class: 'field-label', for: id }, label), input];
}

/** 記録 1 件の修正・削除。終了済みの試験でも使える */
export async function readingEditScreen({ readingId }: Params): Promise<HTMLElement> {
  const view = await repository.getReadingView(readingId);
  const { test, reading, previous, next } = view;
  const c = test.conditions!;
  const error = errorText();
  const preview = h('div', { class: 'edit-preview', 'aria-live': 'polite' });
  const backHref = `#/permeability/tests/${test.id}`;
  let busy = false;
  let fields: HTMLElement[];
  let doSave: () => Promise<boolean>;

  const range: string[] = [];
  if (reading.kind === 'slope') {
    const p = previous as SlopeReading | null, n = next as SlopeReading | null;
    if (p) range.push(`前の記録 t = ${p.elapsedSec} 秒`);
    if (n) range.push(`次の記録 t = ${n.elapsedSec} 秒`);
    const [tl, t] = field('elapsed', '経過時間 t（秒）', String(reading.elapsedSec), 'numeric');
    const [rl, r] = field('reading', '水位（管口からの深さ）m', formatScaled(reading.readingMm, 3, 3));
    const update = () => {
      const rr = parseReadingM(r.value);
      preview.textContent = rr.ok ? `h = GL ${levelGlM(c.pipeTopMm, rr.value).toFixed(3)} m` : '';
    };
    r.addEventListener('input', update);
    update();
    fields = [tl, t, rl, r];
    doSave = async () => {
      const tt = parseElapsedSec(t.value);
      if (!tt.ok) { error.textContent = tt.message; return false; }
      const rr = parseReadingM(r.value);
      if (!rr.ok) { error.textContent = rr.message; return false; }
      await repository.updateSlopeReading(readingId, tt.value, rr.value);
      return true;
    };
  } else {
    const p = previous as SteadyReading | null, n = next as SteadyReading | null;
    if (p) range.push(`前の記録 ${p.step} 回目`);
    if (n) range.push(`次の記録 ${n.step} 回目`);
    const [sl, s] = field('step', '段階（回目）', String(reading.step), 'numeric');
    const [vl, V] = field('volume', '揚水量 V（m³）', formatScaled(reading.volumeMl, 6));
    const [dl, d] = field('duration', '揚水時間 t（秒）', formatScaled(reading.durationCs, 2, 2));
    const [rl, r] = field('reading', '水位（管口からの深さ）m', formatScaled(reading.readingMm, 3, 3));
    const update = () => {
      const vv = parseVolumeM3(V.value), dd = parseDurationSec(d.value), rr = parseReadingM(r.value);
      const parts: string[] = [];
      if (vv.ok && dd.ok) parts.push(`Q = ${formatSci(flowM3s({ volumeMl: vv.value, durationCs: dd.value }))} m³/s`);
      if (rr.ok) parts.push(`h = GL ${levelGlM(c.pipeTopMm, rr.value).toFixed(3)} m`);
      preview.textContent = parts.join(' ／ ');
    };
    for (const el of [V, d, r]) el.addEventListener('input', update);
    update();
    fields = [sl, s, vl, V, dl, d, rl, r];
    doSave = async () => {
      const ss = parseStep(s.value);
      if (!ss.ok) { error.textContent = ss.message; return false; }
      const vv = parseVolumeM3(V.value);
      if (!vv.ok) { error.textContent = vv.message; return false; }
      const dd = parseDurationSec(d.value);
      if (!dd.ok) { error.textContent = dd.message; return false; }
      const rr = parseReadingM(r.value);
      if (!rr.ok) { error.textContent = rr.message; return false; }
      await repository.updateSteadyReading(readingId, ss.value, vv.value, dd.value, rr.value);
      return true;
    };
  }

  const save = async () => {
    if (busy) return;
    busy = true;
    error.textContent = '';
    try {
      if (await doSave()) navigate(`/permeability/tests/${test.id}`);
    } catch (e) {
      showError(error, e);
    } finally {
      busy = false;
    }
  };

  const selected = test.slopePointIds?.includes(readingId) || test.steadyReadingId === readingId;
  const remove = async () => {
    const ok = await confirmDialog({
      message: `No.${reading.sequence} の記録を削除しますか？`,
      detail: [
        next ? '以降の記録の番号が 1 つずつ繰り上がります。' : '',
        selected ? '計算に選んでいる記録のため、選択も解除されます。' : '',
        '元に戻せません。',
      ].filter(Boolean).join('\n'),
      confirmLabel: '記録を削除',
      danger: true,
    });
    if (!ok) return;
    try {
      await repository.deleteReading(readingId);
      navigate(`/permeability/tests/${test.id}`);
    } catch (e) {
      showError(error, e);
    }
  };

  const form = h('form', { class: 'form', novalidate: true },
    range.length ? h('p', { class: 'hint' }, range.join(' ／ ')) : null,
    ...fields,
    preview,
    error,
  );
  form.addEventListener('submit', (e) => { e.preventDefault(); void save(); });

  return screen({
    title: `${testLabel(test)} No.${reading.sequence}`,
    backHref,
    backLabel: '試験画面',
    body: [
      form,
      h('section', { class: 'danger-zone' },
        h('button', { type: 'button', class: 'btn btn-danger-outline', onclick: () => void remove() }, 'この記録を削除'),
      ),
    ],
    footer: [h('button', { type: 'button', class: 'btn btn-primary btn-large', onclick: () => void save() }, '修正を保存')],
  });
}

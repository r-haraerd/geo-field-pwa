import { newId } from '../../../../domain/ids';
import type { Params } from '../../../../router';
import { h, keepFocusOnPress } from '../../../../ui/dom';
import { repository } from '../../db/repository';
import { minutesBetween, runResult, sptTotals, waterDepthCm } from '../../domain/calc';
import {
  ALTERATIONS, CONSISTENCIES, CORE_SHAPES, CRACKS, DENSITIES, HARDNESSES, PROTECTS, ROCK_CLASSES, SAMPLE_METHODS, WATER_STATUSES, WATER_TYPES, WEATHERINGS,
} from '../../domain/codes';
import { BIT_NAMES, COLOR_NAMES, SOIL_NAMES, TUBE_NAMES, findSoilName } from '../../domain/soilNames';
import type { Hole, RecordKey, RecordOf, Run, Spt, SptStep } from '../../domain/types';
import { formatDepth, formatScaled, sptWarnings } from '../../domain/validation';
import { group, InputError, nowTime, numberField, required, row, selectField, textField, today } from '../components/fields';
import { recordForm } from '../components/recordForm';

/** 記録のある一番深い深度（cm、切り上げ） */
const deepestCm = (hole: Hole) => Math.max(0, ...hole.runs.map((r) => r.bottomCm), ...hole.days.map((d) => d.depthCm), ...hole.spts.map((s) => Math.ceil(s.startCm + sptTotals(s).penetrationMm / 10)));
const calcBox = () => h('div', { class: 'calc-box', 'aria-live': 'polite' });
const calcRows = (box: HTMLElement, rows: Array<[string, string]>) =>
  box.replaceChildren(...rows.map(([k, v]) => h('div', { class: 'calc-row' }, h('span', {}, k), h('strong', {}, v))));
const uniq = (values: string[]) => [...new Set(values.filter(Boolean))];

type FormBuilder<K extends RecordKey> = (hole: Hole, record: RecordOf<K> | null) => HTMLElement;

// ---------- 掘進（1 区間） ----------

const runForm: FormBuilder<'runs'> = (hole, current) => {
  const id = current?.id ?? newId();
  const others = hole.runs.filter((r) => r.id !== id);
  const last = others[others.length - 1];
  const base: Partial<Run> = current ?? last ?? {};
  const topOf = (bottom: number) => Math.max(0, ...others.map((r) => r.bottomCm).filter((b) => b < bottom));
  const defaultBottom = current?.bottomCm ?? (Math.floor((last?.bottomCm ?? 0) / 100) + 1) * 100;

  const bottom = numberField('bottom', '下端深度', defaultBottom, { digits: 2, unit: 'm' });
  const start = textField('start', '開始', current?.startTime ?? '', { type: 'time' });
  const end = textField('end', '終了', current?.endTime ?? '', { type: 'time' });
  const minutes = numberField('minutes', '削孔時間', current?.minutes ?? null, { unit: '分', autofocus: !current });
  const feed = numberField('feed', '給圧', base.feed10 ?? null, { digits: 1, unit: 'MPa' });
  const rpm = numberField('rpm', '回転数', base.rpm ?? null, { unit: 'rpm' });
  const wp = numberField('wp', '送水圧', base.waterPressure10 ?? null, { digits: 1, unit: 'MPa' });
  const wf = numberField('wf', '送水量', base.waterFlow ?? null, { unit: 'L/分' });
  const rf = numberField('rf', '排水量', base.returnFlow ?? null, { unit: 'L/分' });
  const wt = selectField('wt', '送水の種類', base.waterType ?? '2', WATER_TYPES, { blank: false });
  const core = numberField('core', '採取したコアの長さ', current?.coreCm ?? null, { unit: 'cm' });
  const range = h('p', { class: 'calc-line' });
  const speedBox = calcBox();
  const coreBox = calcBox();
  let pieces = [...(current?.pieces ?? [])];

  const pieceInput = h('input', { id: 'piece', class: 'number-input small', type: 'text', inputmode: 'numeric', autocomplete: 'off', 'aria-label': 'コア 1 本の長さ' });
  const chips = h('div', { class: 'chips' });
  const readPiece = () => {
    const text = pieceInput.value.trim();
    if (!text) return;
    const v = Number(text.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)));
    if (!Number.isInteger(v) || v <= 0) throw new InputError('コア 1 本の長さは 1 以上の整数（cm）で入力してください');
    pieces.push(v);
    pieceInput.value = '';
  };
  const pieceError = h('p', { class: 'error-text', role: 'alert' });
  const addPiece = () => {
    pieceError.textContent = '';
    try { readPiece(); refresh(); } catch (e) { pieceError.textContent = (e as Error).message; }
    pieceInput.focus();
  };
  pieceInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addPiece(); } });
  const addButton = h('button', { type: 'button', class: 'btn btn-secondary add-piece', onclick: addPiece }, '追加');
  keepFocusOnPress(addButton);

  const draft = (): Run | null => {
    const b = bottom.peek();
    if (!b) return null;
    return {
      id, bottomCm: b, minutes: minutes.peek() ?? null, startTime: '', endTime: '', feed10: null, rpm: null, waterPressure10: null, waterFlow: null, returnFlow: null,
      waterType: '', coreCm: core.peek() ?? null, pieces,
    };
  };
  const refresh = () => {
    const d = draft();
    chips.replaceChildren(...pieces.map((p, i) => h('button', {
      type: 'button', class: 'chip', 'aria-label': `${p} cm を取り消す`, onclick: () => { pieces = pieces.filter((_, j) => j !== i); refresh(); },
    }, `${p} cm ×`)));
    if (!d) { range.textContent = ''; speedBox.replaceChildren(); coreBox.replaceChildren(); return; }
    const top = topOf(d.bottomCm);
    const r = runResult(d, top, hole.spts);
    range.textContent = `区間 ${formatDepth(top)}〜${formatDepth(d.bottomCm)} m（${r.lengthCm} cm）`;
    calcRows(speedBox, [
      ['標準貫入試験で進んだ長さ（予備打ちを含む）', `${formatScaled(r.sptMm, 1, 0)} cm`],
      ['削孔した長さ', `${formatScaled(r.drilledMm, 1, 0)} cm`],
      ['削孔速度', r.speed === null ? '―' : `${r.speed} cm/h`],
    ]);
    calcRows(coreBox, [
      ['コア採取率', r.recovery === null ? '―' : `${r.recovery} %`], ['最大コア長', `${r.maxCoreCm} cm`], ['RQD（10 cm 以上の合計）', `${r.rqd} %`],
    ]);
  };
  const fromTimes = () => {
    const m = minutesBetween(start.read(), end.read());
    if (m !== null) minutes.set(m);
    refresh();
  };
  const stamp = (f: typeof start, label: string) => h('button', { type: 'button', class: 'btn btn-secondary btn-small', onclick: () => { f.set(nowTime()); fromTimes(); } }, label);
  for (const f of [start, end]) f.input.addEventListener('change', fromTimes);
  for (const f of [bottom, minutes, core]) f.input.addEventListener('input', refresh);
  refresh();

  return recordForm({
    hole, recordKey: 'runs', editId: current?.id ?? null, title: `${hole.name} 掘進記録`,
    body: [
      bottom.node, range,
      h('section', { class: 'card' },
        h('h2', { class: 'card-heading' }, '削孔時間'),
        minutes.node,
        h('p', { class: 'hint' }, '標準貫入試験・ロッド継ぎなど、掘っていない時間は含めません。時刻から計算することもできます。'),
        row(start, end),
        h('div', { class: 'two-buttons' }, stamp(start, '今を開始に'), stamp(end, '今を終了に')),
        speedBox,
      ),
      h('section', { class: 'card' },
        h('h2', { class: 'card-heading' }, '掘進条件'),
        !current && last ? h('p', { class: 'hint' }, '前の区間と同じ値を入れてあります。変わったところだけ直してください。') : null,
        row(feed, rpm), row(wp, wt), row(wf, rf),
      ),
      h('section', { class: 'card' },
        h('h2', { class: 'card-heading' }, 'コア'),
        core.node,
        h('button', { type: 'button', class: 'btn btn-secondary btn-small', onclick: () => { const b = bottom.peek(); if (b) { core.set(b - topOf(b)); refresh(); } } }, '全長を採取（100 %）'),
        h('label', { class: 'field-label', for: 'piece' }, '棒状コア 1 本ごとの長さ'),
        h('div', { class: 'num-row' }, pieceInput, h('span', { class: 'unit' }, 'cm'), addButton),
        pieceError,
        chips,
        h('p', { class: 'hint' }, '10 cm 以上のコアをすべて入れてください。すべて 10 cm 未満なら、一番長い 1 本だけ入れます（最大コア長になります）。'),
        coreBox,
      ),
    ],
    read: () => {
      readPiece();
      return {
        id, bottomCm: required(bottom, '下端深度'), minutes: minutes.read(), startTime: start.read(), endTime: end.read(), feed10: feed.read(), rpm: rpm.read(),
        waterPressure10: wp.read(), waterFlow: wf.read(), returnFlow: rf.read(), waterType: wt.read(), coreCm: core.read(), pieces,
      };
    },
    warnings: (r) => {
      const res = runResult(r, topOf(r.bottomCm), hole.spts);
      const out: string[] = [];
      if (r.minutes === null) out.push('削孔時間が空のため、削孔速度を計算できません');
      else if (res.drilledMm <= 0) out.push('標準貫入試験の区間を除くと、削孔した長さが 0 です');
      if (res.lengthCm > 100) out.push(`区間の長さが 1 m を超えています（${res.lengthCm} cm）`);
      return out;
    },
    next: { label: '保存して次の区間へ', path: `/boring/holes/${hole.id}/runs/new` },
  });
};

// ---------- 標準貫入試験 ----------

const sptForm: FormBuilder<'spts'> = (hole, current) => {
  const id = current?.id ?? newId();
  const last = hole.spts.filter((s) => s.id !== id).at(-1);
  const defaultStart = current?.startCm ?? (last ? (Math.floor(last.startCm / 100) + 1) * 100 + (last.startCm % 100 === 15 ? 15 : 0) : 115);
  const autoSeating = (s: number) => (s % 100 === 15 ? 15 : 0);
  const start = numberField('start', '開始深度', defaultStart, { digits: 2, unit: 'm' });
  const seating = numberField('seating', '予備打ち', current?.seatingCm ?? autoSeating(defaultStart), { unit: 'cm' });
  let seatingTouched = current !== null;
  seating.input.addEventListener('input', () => { seatingTouched = true; });
  start.input.addEventListener('input', () => { const s = start.peek(); if (!seatingTouched && s) seating.set(autoSeating(s)); });

  const labels = ['1 段目', '2 段目', '3 段目'];
  const rows = labels.map((label, i) => ({
    blows: numberField(`blows${i + 1}`, '打撃回数', current?.steps[i]?.blows ?? null, { unit: '回', autofocus: i === 0 }),
    pen: numberField(`pen${i + 1}`, '貫入量', current ? current.steps[i]?.penetrationMm ?? null : 100, { digits: 1, minDigits: 0, unit: 'cm' }),
    label,
  }));
  const steps = (): SptStep[] => {
    const out: SptStep[] = [];
    let ended = false;
    for (const r of rows) {
      const blows = r.blows.read();
      if (blows === null) { ended = true; continue; }
      if (ended) throw new InputError('打撃回数は 1 段目から順に入力してください');
      out.push({ blows, penetrationMm: required(r.pen, `${r.label}の貫入量`) });
    }
    return out;
  };
  const box = calcBox();
  const refresh = () => {
    let s: SptStep[];
    try { s = steps(); } catch { box.replaceChildren(); return; }
    const { blows, penetrationMm } = sptTotals({ steps: s });
    calcRows(box, s.length ? [['合計（N値）', penetrationMm === 300 ? `${blows}` : `${blows} 回 / ${formatScaled(penetrationMm, 1, 0)} cm`]] : []);
  };
  for (const r of rows) for (const f of [r.blows, r.pen]) f.input.addEventListener('input', refresh);
  refresh();

  return recordForm({
    hole, recordKey: 'spts', editId: current?.id ?? null, title: `${hole.name} 標準貫入試験`,
    body: [
      row(start, seating),
      h('p', { class: 'hint' }, '予備打ちの区間も、削孔速度を計算するときに差し引きます。'),
      ...rows.map((r) => h('section', { class: 'card spt-step' }, h('h2', { class: 'card-heading' }, r.label), row(r.blows, r.pen))),
      h('p', { class: 'hint' }, '50 回で打ち止めたときは、そこまでの貫入量を入れ、残りの段の打撃回数は空けておきます。自沈は打撃回数 0 とします。'),
      box,
    ],
    read: (): Spt => ({ id, startCm: required(start, '開始深度'), seatingCm: seating.read() ?? 0, steps: steps() }),
    warnings: sptWarnings,
  });
};

// ---------- 作業日報 ----------

const dayForm: FormBuilder<'days'> = (hole, current) => {
  const id = current?.id ?? newId();
  const last = hole.days.filter((d) => d.id !== id).at(-1);
  const date = textField('date', '日付', current?.date ?? today(), { type: 'date' });
  const depth = numberField('depth', 'その日の終わりの掘進深度', current?.depthCm ?? (deepestCm(hole) || null), { digits: 2, unit: 'm', hint: current ? undefined : '記録のある一番深い深度を入れてあります。' });
  const casing = numberField('casing', 'ケーシング下端深度', current ? current.casingCm : last?.casingCm ?? null, { digits: 2, unit: 'm', hint: '入れていない日は空欄' });
  return recordForm({
    hole, recordKey: 'days', editId: current?.id ?? null, title: `${hole.name} 作業日報`, body: [date.node, depth.node, casing.node],
    read: () => ({ id, date: date.read(), depthCm: required(depth, '掘進深度'), casingCm: casing.read() }),
  });
};

// ---------- 孔内水位 ----------

const waterForm: FormBuilder<'waters'> = (hole, current) => {
  const id = current?.id ?? newId();
  const last = hole.waters.filter((w) => w.id !== id).at(-1);
  const date = textField('date', '測定日', current?.date ?? today(), { type: 'date' });
  const status = selectField('status', '測定したとき', current?.status ?? '1', WATER_STATUSES, { blank: false });
  const reading = numberField('reading', '管口からの読み', current?.readingCm ?? null, { digits: 2, unit: 'm', autofocus: true });
  const datum = numberField('datum', '管口の高さ（GL から上）', current?.datumCm ?? last?.datumCm ?? 0, { digits: 2, unit: 'm', negative: true, hint: 'GL から直接測ったときは 0 のまま。前回の値を入れてあります。' });
  const box = calcBox();
  const refresh = () => {
    const r = reading.peek();
    const d = datum.peek();
    calcRows(box, typeof r === 'number' && d !== undefined ? [['孔内水位', `GL-${formatDepth(waterDepthCm({ readingCm: r, datumCm: d ?? 0 }))} m`.replace('--', '+')]] : []);
  };
  for (const f of [reading, datum]) f.input.addEventListener('input', refresh);
  refresh();
  return recordForm({
    hole, recordKey: 'waters', editId: current?.id ?? null, title: `${hole.name} 孔内水位`, body: [row(date, status), reading.node, datum.node, box],
    read: () => ({ id, date: date.read(), status: status.read(), readingCm: required(reading, '管口からの読み'), datumCm: datum.read() ?? 0 }),
  });
};

// ---------- 地層・コア観察 ----------

const layerForm: FormBuilder<'layers'> = (hole, current) => {
  const id = current?.id ?? newId();
  const others = hole.layers.filter((l) => l.id !== id);
  const topOf = (b: number) => Math.max(0, ...others.map((l) => l.bottomCm).filter((x) => x < b));
  const bottom = numberField('bottom', '下端深度', current?.bottomCm ?? null, { digits: 2, unit: 'm', autofocus: true });
  const range = h('p', { class: 'calc-line' });
  const known = (name: string) => others.find((l) => l.name === name) ?? findSoilName(name);
  const name = textField('name', '土質・地質名', current?.name ?? '', { suggestions: uniq([...others.map((l) => l.name), ...SOIL_NAMES.map((s) => s.name)]), hint: '候補から選ぶと記号とコードが入ります。候補にない名称も入力できます。' });
  const symbol = textField('symbol', '記号', current?.symbol ?? '');
  let rock = current?.rock ?? null;
  const rockLine = h('p', { class: 'hint' });
  const colors = uniq([...hole.layers.map((l) => l.color), ...COLOR_NAMES]);
  const color = textField('color', '色調', current?.color ?? '', { suggestions: colors });
  const change = numberField('change', '変わる深度', current?.colorChangeCm ?? null, { digits: 2, unit: 'm' });
  const after = textField('after', '変わった後の色調', current?.colorAfter ?? '', { suggestions: colors });
  const note = textField('note', '観察記事', current?.note ?? '', { area: true });
  const density = selectField('density', '相対密度（砂質土・礫質土）', current?.density ?? '', DENSITIES);
  const consistency = selectField('consistency', '相対稠度（粘性土）', current?.consistency ?? '', CONSISTENCIES);
  const hardness = selectField('hardness', '硬軟', current?.hardness ?? '', HARDNESSES);
  const shape = selectField('shape', 'コアの形状', current?.coreShape ?? '', CORE_SHAPES);
  const crack = selectField('crack', '割れ目の状態', current?.crack ?? '', CRACKS);
  const weathering = selectField('weathering', '風化の程度', current?.weathering ?? '', WEATHERINGS);
  const alteration = selectField('alteration', '熱水変質', current?.alteration ?? '', ALTERATIONS);
  const rockClass = selectField('rockClass', '岩級区分', current?.rockClass ?? '', ROCK_CLASSES);

  const showRock = () => { rockLine.textContent = rock ? `岩石・土コード：${rock.codes.map((c) => c.code).join(' / ')}` : '岩石・土コード：なし（電子納品のときに柱状図ソフトで選びます）'; };
  const onName = () => {
    const k = known(name.read());
    rock = k?.rock ?? null;
    if (k) symbol.set(k.symbol);
    showRock();
  };
  // 候補を選んだときは input、手で書いたときは change で確定する
  name.input.addEventListener('change', onName);
  name.input.addEventListener('input', () => { if (known(name.read())) onName(); });
  const refresh = () => { const b = bottom.peek(); range.textContent = b ? `区間 ${formatDepth(topOf(b))}〜${formatDepth(b)} m` : ''; };
  bottom.input.addEventListener('input', refresh);
  refresh();
  showRock();
  const isRock = Boolean(current ? current.hardness || current.coreShape || current.rockClass : hole.header.logStyle === '21' && others.some((l) => l.hardness));

  return recordForm({
    hole, recordKey: 'layers', editId: current?.id ?? null, title: `${hole.name} コア観察（地層）`,
    body: [
      bottom.node, range, name.node, symbol.node, rockLine, color.node,
      group('層の途中で色調が変わるとき', Boolean(current?.colorChangeCm), row(change, after)),
      note.node,
      group('土の区分', !isRock, density.node, consistency.node),
      group('岩の区分', isRock, row(hardness, shape), row(crack, weathering), row(alteration, rockClass)),
    ],
    read: () => ({
      id, bottomCm: required(bottom, '下端深度'), name: name.read(), symbol: symbol.read(), rock, color: color.read(), colorChangeCm: change.read(),
      colorAfter: change.read() === null ? '' : after.read(), note: note.read(), density: density.read(), consistency: consistency.read(), hardness: hardness.read(),
      coreShape: shape.read(), crack: crack.read(), weathering: weathering.read(), alteration: alteration.read(), rockClass: rockClass.read(),
    }),
    next: { label: '保存して次の層へ', path: `/boring/holes/${hole.id}/layers/new` },
  });
};

// ---------- 孔径・コアチューブ・試料 ----------

const boreForm: FormBuilder<'bores'> = (hole, current) => {
  const id = current?.id ?? newId();
  const casing = Math.max(0, ...hole.days.map((d) => d.casingCm ?? 0)) || null;
  const bottom = numberField('bottom', '下端深度', current?.bottomCm ?? casing, { digits: 2, unit: 'm', hint: !current && casing ? '作業日報のケーシング下端深度を入れてあります。' : undefined });
  const diameter = numberField('diameter', '孔径', current?.diameterMm ?? null, { unit: 'mm', hint: '例：83、66' });
  const protect = selectField('protect', '孔壁保護', current?.protect ?? '', PROTECTS, { blank: 'なし' });
  const reason = textField('reason', '孔壁保護の理由（任意）', current?.reason ?? '', { suggestions: ['崩壊', '逸水'] });
  return recordForm({
    hole, recordKey: 'bores', editId: current?.id ?? null, title: `${hole.name} 孔径・孔壁保護`, body: [bottom.node, diameter.node, protect.node, reason.node],
    read: () => ({ id, bottomCm: required(bottom, '下端深度'), diameterMm: required(diameter, '孔径'), protect: protect.read(), reason: reason.read() }),
  });
};

const tubeForm: FormBuilder<'tubes'> = (hole, current) => {
  const id = current?.id ?? newId();
  const bottom = numberField('bottom', '下端深度', current?.bottomCm ?? (deepestCm(hole) || null), { digits: 2, unit: 'm' });
  const tube = textField('tube', 'コアチューブ', current?.tubeName ?? '', { suggestions: TUBE_NAMES });
  const bit = textField('bit', 'ビット', current?.bitName ?? '', { suggestions: BIT_NAMES });
  return recordForm({
    hole, recordKey: 'tubes', editId: current?.id ?? null, title: `${hole.name} コアチューブ・ビット`, body: [bottom.node, tube.node, bit.node],
    read: () => ({ id, bottomCm: required(bottom, '下端深度'), tubeName: tube.read(), bitName: bit.read() }),
  });
};

const sampleForm: FormBuilder<'samples'> = (hole, current) => {
  const id = current?.id ?? newId();
  const top = numberField('top', '上端深度', current?.topCm ?? null, { digits: 2, unit: 'm', autofocus: true });
  const bottom = numberField('bottom', '下端深度', current?.bottomCm ?? null, { digits: 2, unit: 'm' });
  const no = textField('no', '試料番号', current?.sampleNo ?? '');
  const method = selectField('method', '採取方法', current?.method ?? '', SAMPLE_METHODS);
  const tests = textField('tests', '行う試験', current?.tests ?? '', { hint: '複数あるときは「、」で区切ります。' });
  return recordForm({
    hole, recordKey: 'samples', editId: current?.id ?? null, title: `${hole.name} 試料採取`, body: [row(top, bottom), no.node, method.node, tests.node],
    read: () => {
      if (!method.read()) throw new InputError('採取方法を選んでください');
      return { id, topCm: required(top, '上端深度'), bottomCm: required(bottom, '下端深度'), sampleNo: no.read(), method: method.read(), tests: tests.read() };
    },
  });
};

const FORMS: { [K in RecordKey]: FormBuilder<K> } = {
  runs: runForm, spts: sptForm, days: dayForm, waters: waterForm, layers: layerForm, bores: boreForm, tubes: tubeForm, samples: sampleForm,
};

/** 記録の入力・修正画面。recordId が 'new' なら新しい記録 */
export function recordFormScreen(key: RecordKey) {
  return async ({ holeId, recordId }: Params): Promise<HTMLElement> => {
    const { hole } = await repository.getHoleView(holeId);
    if (recordId === 'new') return (FORMS[key] as FormBuilder<RecordKey>)(hole, null);
    const record = (hole[key] as Array<{ id: string }>).find((r) => r.id === recordId);
    if (!record) throw new Error('記録が見つかりません（削除された可能性があります）');
    return (FORMS[key] as (h: Hole, r: unknown) => HTMLElement)(hole, record);
  };
}

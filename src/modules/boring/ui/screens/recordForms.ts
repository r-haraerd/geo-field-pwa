import { normalizeDigits } from '../../../../domain/digits';
import { newId } from '../../../../domain/ids';
import type { Params } from '../../../../router';
import { h, keepFocusOnPress } from '../../../../ui/dom';
import { repository } from '../../db/repository';
import { drillResult, drillStartMm, minutesBetween, runResult, sptTotals, waterDepthCm } from '../../domain/calc';
import {
  ALTERATIONS, CONSISTENCIES, CORE_SHAPES, CRACKS, DENSITIES, HARDNESSES, PROTECTS, ROCK_CLASSES, SAMPLE_METHODS, WATER_STATUSES, WATER_TYPES, WEATHERINGS,
} from '../../domain/codes';
import { BIT_NAMES, CASING_DIAMETERS, COLOR_NAMES, SOIL_NAMES, TUBE_NAMES, findSoilName } from '../../domain/soilNames';
import type { Casing, Hole, Layer, RecordKey, RecordOf, Run, Spt, SptStep } from '../../domain/types';
import { formatDepth, formatScaled, sptWarnings } from '../../domain/validation';
import { group, InputError, nowTime, numberField, required, row, selectField, textField, today, type Field } from '../components/fields';
import { recordForm } from '../components/recordForm';

/** 記録のある一番深い深度（cm、切り上げ） */
const deepestCm = (hole: Hole) => Math.max(0, ...hole.runs.map((r) => r.bottomCm), ...hole.days.map((d) => d.depthCm), ...hole.spts.map((s) => Math.ceil(s.startCm + sptTotals(s).penetrationMm / 10)));
const calcBox = () => h('div', { class: 'calc-box', 'aria-live': 'polite' });
const calcRows = (box: HTMLElement, rows: Array<[string, string]>) =>
  box.replaceChildren(...rows.map(([k, v]) => h('div', { class: 'calc-row' }, h('span', {}, k), h('strong', {}, v))));
const uniq = (values: string[]) => [...new Set(values.filter(Boolean))];

type FormBuilder<K extends RecordKey> = (hole: Hole, record: RecordOf<K> | null) => HTMLElement;

// ---------- 掘進（1 区間）：現場で入力する部分 ----------

const topAmong = (list: Array<{ id: string; bottomCm: number }>, id: string, bottom: number) =>
  Math.max(0, ...list.filter((r) => r.id !== id).map((r) => r.bottomCm).filter((b) => b < bottom));

const runForm: FormBuilder<'runs'> = (hole, current) => {
  const id = current?.id ?? newId();
  const last = hole.runs.filter((r) => r.id !== id).at(-1);
  const base: Partial<Run> = current ?? last ?? {};
  const defaultBottom = current?.bottomCm ?? (Math.floor((last?.bottomCm ?? 0) / 100) + 1) * 100;

  const bottom = numberField('bottom', '下端深度', defaultBottom, { digits: 2, unit: 'm' });
  const start = textField('start', '開始', current?.startTime ?? '', { type: 'time' });
  const end = textField('end', '休止', current?.endTime ?? '', { type: 'time' });
  const minutes = numberField('minutes', '掘削時間', current?.minutes ?? null, { unit: '分', hint: '開始と休止の時刻を入れると自動で入ります。直接入力もできます。' });
  const bit = textField('bit', '刃先種類', base.bit ?? '', { suggestions: uniq([...hole.runs.map((r) => r.bit), ...BIT_NAMES]) });
  const rpm = numberField('rpm', '回転数', base.rpm ?? null, { unit: 'rpm' });
  const feed = numberField('feed', '給圧', base.feed10 ?? null, { digits: 1, unit: 'MPa', round: true });
  const wp = numberField('wp', '送水圧', base.waterPressure10 ?? null, { digits: 1, unit: 'MPa', round: true });
  const wf = numberField('wf', '送水量', base.waterFlow ?? null, { unit: 'L/分' });
  const rf = numberField('rf', '排水量', base.returnFlow ?? null, { unit: 'L/分' });
  const wt = selectField('wt', '水の種類', base.waterType ?? '2', WATER_TYPES, { blank: false });
  const range = h('p', { class: 'calc-line' });
  const speedBox = calcBox();

  const refresh = () => {
    const b = bottom.peek();
    if (!b) { range.textContent = ''; speedBox.replaceChildren(); return; }
    const top = topAmong(hole.runs, id, b);
    const r = drillResult(b, minutes.peek() ?? null, top, hole.spts);
    const from = drillStartMm(top, b, hole.spts);
    range.textContent = `掘削区間 ${formatScaled(from, 3, 2)}〜${formatDepth(b)} m`;
    calcRows(speedBox, [
      ...(r.sptMm > 0 ? [['標準貫入試験で進んだ長さ', `${formatScaled(r.sptMm, 1, 0)} cm（差し引き済み）`] as [string, string]] : []),
      ['掘削した長さ', `${formatScaled(r.drilledMm, 1, 0)} cm`],
      ['削孔速度', r.speed === null ? '―' : `${r.speed} cm/h`],
    ]);
  };
  const fromTimes = () => {
    const m = minutesBetween(start.read(), end.read());
    if (m !== null) minutes.set(m);
    refresh();
  };
  const stamp = (f: typeof start, label: string) => h('button', { type: 'button', class: 'btn btn-secondary btn-small', onclick: () => { f.set(nowTime()); fromTimes(); } }, label);
  for (const f of [start, end]) f.input.addEventListener('change', fromTimes);
  for (const f of [bottom, minutes]) f.input.addEventListener('input', refresh);
  refresh();

  return recordForm({
    hole, recordKey: 'runs', editId: current?.id ?? null, title: `${hole.name} 掘進`, where: 'field',
    body: [
      bottom.node, range,
      h('section', { class: 'card' },
        h('h2', { class: 'card-heading' }, '掘削時間'),
        row(start, end),
        h('div', { class: 'two-buttons' }, stamp(start, '今を開始に'), stamp(end, '今を休止に')),
        minutes.node,
        speedBox,
      ),
      h('section', { class: 'card' },
        h('h2', { class: 'card-heading' }, '掘進条件'),
        !current && last ? h('p', { class: 'hint' }, '前の区間と同じ値を入れてあります。変わったところだけ直してください。') : null,
        bit.node, row(rpm, feed), row(wf, rf), row(wp, wt),
        h('p', { class: 'hint' }, '給圧と送水圧は、電子納品に合わせて 0.1 MPa 単位に丸めます。'),
      ),
    ],
    read: () => ({
      id, bottomCm: required(bottom, '下端深度'), minutes: minutes.read(), startTime: start.read(), endTime: end.read(), feed10: feed.read(), rpm: rpm.read(),
      waterPressure10: wp.read(), waterFlow: wf.read(), returnFlow: rf.read(), waterType: wt.read(), bit: bit.read(), coreCm: current?.coreCm ?? null, pieces: current?.pieces ?? [],
    }),
    warnings: (r) => {
      const res = runResult(r, topAmong(hole.runs, id, r.bottomCm), hole.spts);
      const out: string[] = [];
      if (r.minutes === null) out.push('掘削時間が空のため、削孔速度を計算できません');
      else if (res.drilledMm <= 0) out.push('標準貫入試験の区間を除くと、掘削した長さが 0 です');
      if (res.lengthCm > 100) out.push(`区間の長さが 1 m を超えています（${res.lengthCm} cm）`);
      return out;
    },
    next: { label: '保存して次の区間へ', path: `/boring/holes/${hole.id}/runs/new` },
  });
};

// ---------- コア（採取率・最大コア長・RQD）：事務所で入力する部分 ----------

const coreForm = (hole: Hole, current: Run): HTMLElement => {
  const top = topAmong(hole.runs, current.id, current.bottomCm);
  const length = current.bottomCm - top;
  const core = numberField('core', '採取したコアの長さ', current.coreCm, { unit: 'cm' });
  const coreBox = calcBox();
  let pieces = [...current.pieces];
  const pieceInput = h('input', { id: 'piece', class: 'number-input small', type: 'text', inputmode: 'numeric', autocomplete: 'off', 'aria-label': 'コア 1 本の長さ' });
  const chips = h('div', { class: 'chips' });
  const readPiece = () => {
    const text = normalizeDigits(pieceInput.value).trim();
    if (!text) return;
    const v = Number(text);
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
  const refresh = () => {
    chips.replaceChildren(...pieces.map((p, i) => h('button', {
      type: 'button', class: 'chip', 'aria-label': `${p} cm を取り消す`, onclick: () => { pieces = pieces.filter((_, j) => j !== i); refresh(); },
    }, `${p} cm ×`)));
    const r = runResult({ ...current, coreCm: core.peek() ?? null, pieces }, top, hole.spts);
    calcRows(coreBox, [['コア採取率', r.recovery === null ? '―' : `${r.recovery} %`], ['最大コア長', `${r.maxCoreCm} cm`], ['RQD（10 cm 以上の合計）', `${r.rqd} %`]]);
  };
  core.input.addEventListener('input', refresh);
  refresh();
  const nextRun = hole.runs.find((r) => r.bottomCm > current.bottomCm);
  return recordForm({
    hole, recordKey: 'runs', editId: current.id, title: `${hole.name} コア`, where: 'office', listPath: `/boring/holes/${hole.id}/core`, noDelete: true, nextOnEdit: true,
    body: [
      h('p', { class: 'calc-line big' }, `${formatDepth(top)}〜${formatDepth(current.bottomCm)} m（${length} cm）`),
      core.node,
      h('button', { type: 'button', class: 'btn btn-secondary btn-small', onclick: () => { core.set(length); refresh(); } }, '全長を採取（100 %）'),
      h('label', { class: 'field-label', for: 'piece' }, '棒状コア 1 本ごとの長さ'),
      h('div', { class: 'num-row' }, pieceInput, h('span', { class: 'unit' }, 'cm'), addButton),
      pieceError, chips,
      h('p', { class: 'hint' }, '10 cm 以上のコアをすべて入れてください。すべて 10 cm 未満なら、一番長い 1 本だけ入れます（最大コア長になります）。'),
      coreBox,
    ],
    read: () => { readPiece(); return { ...current, coreCm: core.read(), pieces }; },
    next: nextRun ? { label: '保存して次の区間へ', path: `/boring/holes/${hole.id}/runs/${nextRun.id}/core` } : undefined,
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
    hole, recordKey: 'spts', editId: current?.id ?? null, title: `${hole.name} 標準貫入試験`, where: 'field',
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

// ---------- 作業日 ----------

const dayForm: FormBuilder<'days'> = (hole, current) => {
  const id = current?.id ?? newId();
  const last = hole.days.filter((d) => d.id !== id).at(-1);
  const waterOf = (status: string) => {
    const w = current && hole.waters.find((x) => x.date === current.date && x.status === status);
    return w ? waterDepthCm(w) : null;
  };
  const before = waterOf('1');
  const after = waterOf('3');
  const date = textField('date', '日付', current?.date ?? today(), { type: 'date' });
  const waterBefore = numberField('waterBefore', '作業前水位', before, { digits: 2, unit: 'm', negative: (before ?? 0) < 0 });
  const waterAfter = numberField('waterAfter', '作業後水位', after, { digits: 2, unit: 'm', negative: (after ?? 0) < 0 });
  const depth = numberField('depth', 'その日の終わりの掘進深度', current?.depthCm ?? (deepestCm(hole) || null), { digits: 2, unit: 'm', hint: !current && deepestCm(hole) ? '記録のある一番深い深度を入れてあります。' : undefined });

  const casings = h('div', { class: 'casing-rows' });
  let rows: Array<{ node: HTMLElement; diameter: Field<string>; bottom: Field<number | null> }> = [];
  const addCasing = (diameterMm: number | null, bottomCm: number | null) => {
    const diameter = textField('casingDiameter', '径（mm）', diameterMm === null ? '' : String(diameterMm), { suggestions: CASING_DIAMETERS.map(String) });
    diameter.input.setAttribute('inputmode', 'numeric');
    const bottom = numberField('casingBottom', '下端深度', bottomCm, { digits: 2, unit: 'm' });
    const item = {
      diameter, bottom,
      node: h('div', { class: 'casing-row' }, diameter.node, bottom.node,
        h('button', { type: 'button', class: 'btn btn-secondary casing-remove', 'aria-label': 'この段を消す', onclick: () => { rows = rows.filter((r) => r !== item); item.node.remove(); } }, '×')),
    };
    rows.push(item);
    casings.append(item.node);
  };
  const initial = current ? current.casings : last?.casings ?? [];
  for (const c of initial) addCasing(c.diameterMm, c.bottomCm);
  if (initial.length === 0) addCasing(null, null);
  const readCasings = (): Casing[] => rows.flatMap((r) => {
    const text = normalizeDigits(r.diameter.read());
    const bottomCm = r.bottom.read();
    if (!text && bottomCm === null) return [];
    if (text && !/^[1-9]\d{0,3}$/.test(text)) throw new InputError('ケーシングの径は整数（mm）で入力してください');
    if (bottomCm === null) throw new InputError('ケーシングの下端深度を入力してください');
    return [{ diameterMm: text ? Number(text) : null, bottomCm }];
  });
  return recordForm({
    hole, recordKey: 'days', editId: current?.id ?? null, title: `${hole.name} 作業日`, where: 'field',
    body: [
      date.node, row(waterBefore, waterAfter),
      h('p', { class: 'hint' }, '地表面（GL）からの深さです。水位が認められないときは空けておきます。'),
      depth.node,
      h('section', { class: 'card' },
        h('h2', { class: 'card-heading' }, 'ケーシング'),
        !current && initial.length ? h('p', { class: 'hint' }, '前の作業日と同じ値を入れてあります。') : null,
        casings,
        h('button', { type: 'button', class: 'btn btn-secondary btn-small', 'data-action': 'add-casing', onclick: () => addCasing(null, null) }, '＋ 別の径を追加')),
    ],
    read: () => {
      const list = readCasings();
      return { id, date: date.read(), depthCm: required(depth, '掘進深度'), casingCm: list.length ? Math.max(...list.map((c) => c.bottomCm)) : null, casings: list };
    },
    save: (day) => repository.saveDay(hole.id, day, { before: waterBefore.read(), after: waterAfter.read() }),
    remove: () => repository.deleteDay(hole.id, id),
    removeDetail: 'この日の作業前水位・作業後水位も消えます。',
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

// ---------- 地質：現場で入力する部分 ----------

const rockText = (rock: Layer['rock']) => (rock ? `岩石・土コード：${rock.codes.map((c) => c.code).join(' / ')}` : '岩石・土コード：なし（電子納品のときに柱状図ソフトで選びます）');

const layerForm: FormBuilder<'layers'> = (hole, current) => {
  const id = current?.id ?? newId();
  const others = hole.layers.filter((l) => l.id !== id);
  const bottom = numberField('bottom', '下端深度', current?.bottomCm ?? null, { digits: 2, unit: 'm', autofocus: true });
  const range = h('p', { class: 'calc-line' });
  const name = textField('name', '地質名', current?.name ?? '', { suggestions: uniq([...others.map((l) => l.name), ...SOIL_NAMES.map((s) => s.name)]) });
  const colors = uniq([...hole.layers.map((l) => l.color), ...COLOR_NAMES]);
  const color = textField('color', '色調', current?.color ?? '', { suggestions: colors });
  const change = numberField('change', '変わる深度', current?.colorChangeCm ?? null, { digits: 2, unit: 'm' });
  const after = textField('after', '変わった後の色調', current?.colorAfter ?? '', { suggestions: colors });
  const note = textField('note', '記事', current?.note ?? '', { area: true });
  const refresh = () => { const b = bottom.peek(); range.textContent = b ? `区間 ${formatDepth(topAmong(hole.layers, id, b))}〜${formatDepth(b)} m` : ''; };
  bottom.input.addEventListener('input', refresh);
  refresh();
  return recordForm({
    hole, recordKey: 'layers', editId: current?.id ?? null, title: `${hole.name} 地質`, where: 'field',
    body: [
      bottom.node, range, name.node, color.node,
      group('層の途中で色調が変わるとき', Boolean(current?.colorChangeCm), row(change, after)),
      note.node,
    ],
    read: (): Layer => {
      const n = name.read();
      // 記号と岩石・土コードは地質名から決める。名称を変えていなければ、事務所で直した記号を残す
      const known = others.find((l) => l.name === n) ?? findSoilName(n);
      const code = current && current.name === n ? current : { symbol: known?.symbol ?? '', rock: known?.rock ?? null };
      return {
        density: '', consistency: '', hardness: '', coreShape: '', crack: '', weathering: '', alteration: '', rockClass: '', ...current,
        id, bottomCm: required(bottom, '下端深度'), name: n, symbol: code.symbol, rock: code.rock, color: color.read(), colorChangeCm: change.read(),
        colorAfter: change.read() === null ? '' : after.read(), note: note.read(),
      };
    },
    next: { label: '保存して次の層へ', path: `/boring/holes/${hole.id}/layers/new` },
  });
};

// ---------- コアの区分：事務所で入力する部分 ----------

const classForm = (hole: Hole, current: Layer): HTMLElement => {
  const symbol = textField('symbol', '記号', current.symbol);
  const density = selectField('density', '相対密度（砂質土・礫質土）', current.density, DENSITIES);
  const consistency = selectField('consistency', '相対稠度（粘性土）', current.consistency, CONSISTENCIES);
  const hardness = selectField('hardness', '硬軟', current.hardness, HARDNESSES);
  const shape = selectField('shape', 'コアの形状', current.coreShape, CORE_SHAPES);
  const crack = selectField('crack', '割れ目の状態', current.crack, CRACKS);
  const weathering = selectField('weathering', '風化の程度', current.weathering, WEATHERINGS);
  const alteration = selectField('alteration', '熱水変質', current.alteration, ALTERATIONS);
  const rockClass = selectField('rockClass', '岩級区分', current.rockClass, ROCK_CLASSES);
  const rock = Boolean(current.hardness || current.coreShape || current.rockClass);
  const soil = Boolean(current.density || current.consistency);
  const nextLayer = hole.layers.find((l) => l.bottomCm > current.bottomCm);
  return recordForm({
    hole, recordKey: 'layers', editId: current.id, title: `${hole.name} コアの区分`, where: 'office', listPath: `/boring/holes/${hole.id}/class`, noDelete: true, nextOnEdit: true,
    body: [
      h('p', { class: 'calc-line big' }, `${formatDepth(topAmong(hole.layers, current.id, current.bottomCm))}〜${formatDepth(current.bottomCm)} m　${current.name}`),
      current.note ? h('p', { class: 'hint note-quote' }, current.note) : null,
      symbol.node, h('p', { class: 'hint' }, rockText(current.rock)),
      group('土の区分', soil || !rock, density.node, consistency.node),
      group('岩の区分', rock || !soil, row(hardness, shape), row(crack, weathering), row(alteration, rockClass)),
    ],
    read: () => ({
      ...current, symbol: symbol.read(), density: density.read(), consistency: consistency.read(), hardness: hardness.read(),
      coreShape: shape.read(), crack: crack.read(), weathering: weathering.read(), alteration: alteration.read(), rockClass: rockClass.read(),
    }),
    next: nextLayer ? { label: '保存して次の層へ', path: `/boring/holes/${hole.id}/layers/${nextLayer.id}/class` } : undefined,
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

/** 掘進・地質の記録に、事務所で入力する部分を足す画面 */
export function officeFormScreen(part: 'core' | 'class') {
  return async ({ holeId, recordId }: Params): Promise<HTMLElement> => {
    const { hole } = await repository.getHoleView(holeId);
    const run = part === 'core' ? hole.runs.find((r) => r.id === recordId) : undefined;
    if (run) return coreForm(hole, run);
    const layer = part === 'class' ? hole.layers.find((l) => l.id === recordId) : undefined;
    if (layer) return classForm(hole, layer);
    throw new Error('記録が見つかりません（削除された可能性があります）');
  };
}

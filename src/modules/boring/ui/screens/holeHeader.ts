import { navigate, type Params } from '../../../../router';
import { errorText, screen, showError } from '../../../../ui/components/layout';
import { h } from '../../../../ui/dom';
import { repository } from '../../db/repository';
import { meshCodes } from '../../domain/calc';
import { COORD_METHODS, PURPOSES, TARGETS } from '../../domain/codes';
import type { LogStyle } from '../../domain/types';
import { rememberMachine, rememberPerson } from '../../../../master';
import { InputError, group, machineField, numberField, personFields, row, selectField, textField } from '../components/fields';
import { whereTag } from '../components/recordForm';

/** 孔の情報（電子納品の標題情報のうち、孔ごとのもの） */
export async function holeHeaderScreen({ holeId }: Params): Promise<HTMLElement> {
  const { hole } = await repository.getHoleView(holeId);
  const v = hole.header;
  const error = errorText();
  const name = textField('name', '孔名', hole.name);
  const style = selectField('style', '柱状図の種類', v.logStyle, [['21', '岩盤（最大コア長・RQD あり）'], ['12', '土質']], { blank: false });
  const elevation = numberField('elevation', '孔口標高', v.elevationCm, { digits: 2, unit: 'm', negative: true });
  const angle = numberField('angle', '角度（鉛直下方を 0）', v.angle100, { digits: 2, unit: '度' });
  const slope = numberField('slope', '地盤勾配', v.slope100, { digits: 2, unit: '度' });
  const dms = (key: string, label: string, value: { d: string; m: string; s: string }) => {
    const parts = (['d', 'm', 's'] as const).map((k, i) => ({ k, f: textField(`${key}-${k}`, `${label}（${['度', '分', '秒'][i]}）`, value[k]) }));
    for (const { f } of parts) f.input.setAttribute('inputmode', 'decimal');
    return {
      node: h('div', { class: 'field-row cols-3' }, ...parts.map((p) => p.f.node)),
      read: () => {
        const out = Object.fromEntries(parts.map(({ k, f }) => [k, f.read().replace(/[０-９．]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))])) as { d: string; m: string; s: string };
        const filled = Object.values(out).filter(Boolean).length;
        if (filled === 0) return out;
        if (filled < 3 || !/^\d{1,3}$/.test(out.d) || !/^\d{1,2}$/.test(out.m) || !/^\d{1,2}(\.\d{1,4})?$/.test(out.s) || Number(out.m) >= 60 || Number(out.s) >= 60) {
          throw new InputError(`${label}は 度・分・秒（秒は小数 4 桁まで）をすべて入力してください`);
        }
        return out;
      },
    };
  };
  const lat = dms('lat', '緯度', v.lat);
  const lon = dms('lon', '経度', v.lon);
  const method = selectField('method', '座標の求め方', v.coordMethod, COORD_METHODS, { blank: false });
  const address = textField('address', '調査位置（住所）', v.address, { placeholder: '例：○○県○○市○○地内' });
  const purpose = selectField('purpose', '調査目的', v.purpose, PURPOSES);
  const target = selectField('target', '調査対象', v.target, TARGETS);
  const chief = personFields('chief', '主任技師', '主任技師', v.chiefName, v.chiefNo);
  const agent = personFields('agent', '現場代理人', '現場代理人', v.agentName, null);
  const judge = personFields('judge', 'コア鑑定者', 'コア鑑定者', v.coreJudgeName, null);

  const save = async () => {
    error.textContent = '';
    try {
      const la = lat.read();
      const lo = lon.read();
      if ((la.d || lo.d) && !meshCodes(la, lo)) throw new InputError('緯度・経度が日本の範囲にありません。緯度と経度が逆になっていないか確認してください');
      await repository.saveHeader(holeId, name.read(), {
        ...v,
        logStyle: style.read() as LogStyle, elevationCm: elevation.read(), angle100: angle.read() ?? 0, slope100: slope.read() ?? 0, purpose: purpose.read(), target: target.read(),
        address: address.read(), lat: la, lon: lo, coordMethod: method.read(), chiefName: chief.name.read(), chiefNo: chief.no!.read(),
        agentName: agent.name.read(), coreJudgeName: judge.name.read(),
      });
      rememberPerson(chief.name.read(), chief.no!.read(), '主任技師');
      rememberPerson(agent.name.read(), '', '現場代理人');
      rememberPerson(judge.name.read(), '', 'コア鑑定者');
      navigate(`/boring/holes/${holeId}`);
    } catch (e) {
      showError(error, e);
    }
  };
  const form = h('form', { class: 'form', novalidate: true },
    name.node, style.node, elevation.node,
    group('位置', true, lat.node, lon.node, method.node, address.node),
    group('角度・勾配', true, row(angle, slope)),
    group('担当者', true, ...chief.nodes, ...agent.nodes, ...judge.nodes),
    group('調査の区分', true, purpose.node, target.node),
    h('p', { class: 'hint' }, '孔を追加すると、機械・担当者・住所などは前の孔から写します。試錐機とオペレーターは「機械・オペレーター」で入力します。'),
    error,
  );
  form.addEventListener('submit', (e) => { e.preventDefault(); void save(); });
  return screen({
    title: `${hole.name} 孔の情報`, backHref: `#/boring/holes/${holeId}`, backLabel: hole.name, body: [whereTag('office'), form],
    footer: [h('button', { type: 'button', class: 'btn btn-primary btn-large', 'data-action': 'save', onclick: () => void save() }, '保存')],
  });
}

/** 機械・オペレーター（孔の情報のうち、現場で入力する部分） */
export async function holeCrewScreen({ holeId }: Params): Promise<HTMLElement> {
  const { hole } = await repository.getHoleView(holeId);
  const v = hole.header;
  const error = errorText();
  const machine = machineField('machine', '試錐機', v.machine);
  const engine = machineField('engine', 'エンジン', v.engine);
  const pump = machineField('pump', 'ポンプ', v.pump);
  const driller = personFields('driller', 'ボーリング責任者', 'オペレーター（ボーリング責任者）', v.drillerName, v.drillerNo);
  const save = async () => {
    error.textContent = '';
    try {
      await repository.saveHeader(holeId, hole.name, { ...v, machine: machine.read(), engine: engine.read(), pump: pump.read(), drillerName: driller.name.read(), drillerNo: driller.no!.read() });
      rememberMachine('試錐機', machine.read());
      rememberMachine('エンジン', engine.read());
      rememberMachine('ポンプ', pump.read());
      rememberPerson(driller.name.read(), driller.no!.read(), 'ボーリング責任者');
      navigate(`/boring/holes/${holeId}`);
    } catch (e) {
      showError(error, e);
    }
  };
  const form = h('form', { class: 'form', novalidate: true },
    machine.node, engine.node, pump.node, ...driller.nodes,
    h('p', { class: 'hint' }, '▼ で一覧から選べます。一覧にないときは欄に直接入力してください。'),
    error,
  );
  form.addEventListener('submit', (e) => { e.preventDefault(); void save(); });
  return screen({
    title: `${hole.name} 機械・オペレーター`, backHref: `#/boring/holes/${holeId}`, backLabel: hole.name, body: [whereTag('field'), form],
    footer: [h('button', { type: 'button', class: 'btn btn-primary btn-large', 'data-action': 'save', onclick: () => void save() }, '保存')],
  });
}

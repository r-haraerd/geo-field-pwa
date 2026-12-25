import { navigate, type Params } from '../../../../router';
import { errorText, screen, showError } from '../../../../ui/components/layout';
import { h } from '../../../../ui/dom';
import { repository } from '../../db/repository';
import { meshCodes } from '../../domain/calc';
import { COORD_METHODS, PURPOSES, TARGETS } from '../../domain/codes';
import type { LogStyle } from '../../domain/types';
import { InputError, group, numberField, row, selectField, textField, type Field } from '../components/fields';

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
  const t = (key: string, label: string, value: string): Field<string> => textField(key, label, value);
  const machine = t('machine', '試錐機', v.machine), engine = t('engine', 'エンジン', v.engine), pump = t('pump', 'ポンプ', v.pump);
  const chief = t('chief', '主任技師', v.chiefName), chiefNo = t('chiefNo', '登録番号', v.chiefNo);
  const agent = t('agent', '現場代理人', v.agentName), judge = t('judge', 'コア鑑定者', v.coreJudgeName);
  const driller = t('driller', 'ボーリング責任者', v.drillerName), drillerNo = t('drillerNo', '登録番号', v.drillerNo);

  const save = async () => {
    error.textContent = '';
    try {
      const la = lat.read();
      const lo = lon.read();
      if ((la.d || lo.d) && !meshCodes(la, lo)) throw new InputError('緯度・経度が日本の範囲にありません。緯度と経度が逆になっていないか確認してください');
      await repository.saveHeader(holeId, name.read(), {
        logStyle: style.read() as LogStyle, elevationCm: elevation.read(), angle100: angle.read() ?? 0, slope100: slope.read() ?? 0, purpose: purpose.read(), target: target.read(),
        address: address.read(), lat: la, lon: lo, coordMethod: method.read(), machine: machine.read(), engine: engine.read(), pump: pump.read(), chiefName: chief.read(), chiefNo: chiefNo.read(),
        agentName: agent.read(), coreJudgeName: judge.read(), drillerName: driller.read(), drillerNo: drillerNo.read(),
      });
      navigate(`/boring/holes/${holeId}`);
    } catch (e) {
      showError(error, e);
    }
  };
  const form = h('form', { class: 'form', novalidate: true },
    name.node, style.node, elevation.node,
    group('位置', true, lat.node, lon.node, method.node, address.node),
    group('角度・勾配', true, row(angle, slope)),
    group('機械', true, machine.node, engine.node, pump.node),
    group('担当者', true, row(chief, chiefNo), agent.node, judge.node, row(driller, drillerNo)),
    group('調査の区分', true, purpose.node, target.node),
    h('p', { class: 'hint' }, '孔を追加すると、機械・担当者・住所などは前の孔から写します。'),
    error,
  );
  form.addEventListener('submit', (e) => { e.preventDefault(); void save(); });
  return screen({
    title: `${hole.name} 孔の情報`, backHref: `#/boring/holes/${holeId}`, backLabel: hole.name, body: [form],
    footer: [h('button', { type: 'button', class: 'btn btn-primary btn-large', 'data-action': 'save', onclick: () => void save() }, '保存')],
  });
}

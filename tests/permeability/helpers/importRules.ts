/**
 * 取込マクロ（社内用の PermeabilityImport.bas の ParseCsv・ValidateRows）の検証規則を移植したもの。
 * アプリが出力する CSV が取込マクロに受け付けられることを自動テストで確かめるために使う。
 * 取込マクロを変更したら、このファイルも合わせて直すこと。
 */
const REQUIRED = ('TestID,ProjectNumber,ProjectName,Tester,TestNumber,HoleName,TestDate,Weather,Method,Operation,' +
  'SectionTopM,SectionBottomM,PipeTopM,UpperSeparationM,LowerSeparationM,BoreDiameterM,PipeInnerDiameterM,EquivalentDiameterM,' +
  'EquilibriumTiming,EquilibriumGLM,Aquitard,T1Sec,S1M,T2Sec,S2M,SteadyVolumeM3,SteadyDurationSec,SteadyLevelGLM,S0M,KMs,' +
  'ReadingID,Sequence,ElapsedSec,Step,VolumeM3,DurationSec,ReadingFromPipeM,LevelGLM,DrawdownM,UsedForK,RecordedAt,Notes').split(',');
const NUMERIC = ('TestNumber,SectionTopM,SectionBottomM,PipeTopM,UpperSeparationM,LowerSeparationM,BoreDiameterM,PipeInnerDiameterM,' +
  'EquivalentDiameterM,EquilibriumGLM,Aquitard,T1Sec,S1M,T2Sec,S2M,SteadyVolumeM3,SteadyDurationSec,SteadyLevelGLM,S0M,KMs,' +
  'Sequence,ElapsedSec,Step,VolumeM3,DurationSec,ReadingFromPipeM,LevelGLM,DrawdownM,UsedForK').split(',');

/** ParseCsv と同じ規則（引用符・カンマ・CR/LF。空行は捨てる） */
export function parseCsvLikeMacro(text: string): string[][] {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows: string[][] = [];
  let fields: string[] = [], field = '', quoted = false;
  const pushRow = () => { if (fields.length > 1 || fields[0]?.length) rows.push(fields); fields = []; };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false; } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { fields.push(field); field = ''; }
    else if (ch === '\r' || ch === '\n') { fields.push(field); field = ''; pushRow(); if (ch === '\r' && text[i + 1] === '\n') i++; }
    else field += ch;
  }
  if (fields.length > 0 || field.length > 0) { fields.push(field); pushRow(); }
  return rows;
}

const isPlainNumber = (s: string) => /^-?[0-9.]+$/.test(s) && /[0-9]/.test(s) && (s.match(/\./g) ?? []).length <= 1;

/** ValidateRows と同じ規則。空配列なら取り込める */
export function validateLikeMacro(text: string): string[] {
  const rows = parseCsvLikeMacro(text);
  if (rows.length < 2) return ['CSV に記録がありません'];
  const header = new Map<string, number>();
  rows[0].forEach((name, j) => { if (!header.has(name.trim())) header.set(name.trim(), j); });
  const missing = REQUIRED.filter((n) => !header.has(n));
  if (missing.length) return [`足りない列：${missing.join('、')}`];
  const errors: string[] = [];
  const seen = new Set<string>();
  const get = (r: string[], n: string) => r[header.get(n)!];
  rows.slice(1).forEach((r, k) => {
    const line = k + 2;
    if (r.length !== header.size) { errors.push(`${line} 行目：列の数が見出しと違います`); return; }
    if (!get(r, 'TestID')) errors.push(`${line} 行目：TestID が空です`);
    if (!get(r, 'ReadingID')) errors.push(`${line} 行目：ReadingID が空です`);
    if (!['直線勾配法', '定常法'].includes(get(r, 'Method'))) errors.push(`${line} 行目：Method`);
    for (const n of NUMERIC) { const v = get(r, n); if (v && !isPlainNumber(v)) errors.push(`${line} 行目：${n} が数値ではありません`); }
    if (!get(r, 'Sequence')) errors.push(`${line} 行目：Sequence が空です`);
    if (get(r, 'TestDate').length !== 10) errors.push(`${line} 行目：TestDate`);
    const key = `${get(r, 'TestID')}|${get(r, 'Sequence')}`;
    if (seen.has(key)) errors.push(`${line} 行目：記録 No. が重複しています`);
    seen.add(key);
  });
  return errors;
}

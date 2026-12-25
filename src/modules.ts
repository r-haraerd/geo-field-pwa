/**
 * アプリに入っている項目（ボーリング・各試験）の一覧。最初の画面・色・バックアップの振り分けはここを見る。
 *
 * 試験を追加するとき（孔内水平載荷試験・平板載荷試験・スクリューウエイト貫入試験など）：
 *  1. src/modules/<id>/ に db・domain・export・ui を作る（既存の試験のフォルダにならう）
 *  2. src/modules/<id>/routes.ts で '/<id>' から始まる画面を登録し、src/main.ts で呼ぶ
 *  3. この一覧に 1 件足す
 * 試験ごとに保存場所（IndexedDB）が分かれているので、追加しても既存の試験のデータには影響しない。
 */
export interface FieldModule {
  /** URL・フォルダ名・色の指定（styles.css の [data-module]）に使う */
  id: string;
  group: 'boring' | 'insitu';
  title: string;
  description: string;
  /** JSON バックアップの app 欄 */
  backupAppId: string;
  /** ブラウザの上端の色（styles.css の --primary と同じ） */
  color: string;
}

export const GROUP_LABEL: Record<FieldModule['group'], string> = { boring: 'ボーリング', insitu: '原位置試験' };

export const MODULES: readonly FieldModule[] = [
  { id: 'boring', group: 'boring', title: 'ボーリング', description: '掘進・標準貫入試験・孔内水位・コア観察', backupAppId: 'geo-field-boring', color: '#6b4420' },
  { id: 'cone', group: 'insitu', title: '簡易動的コーン貫入試験', description: '打撃回数・貫入量', backupAppId: 'cone-penetration-pwa', color: '#0b3d91' },
  { id: 'permeability', group: 'insitu', title: '現場透水試験', description: '非定常法（直線勾配法）・定常法', backupAppId: 'permeability-pwa', color: '#0b5d7a' },
];

export const HOME_COLOR = '#26323f';

export function moduleOfPath(path: string): FieldModule | null {
  const id = path.replace(/^#?\//, '').split('/')[0];
  return MODULES.find((m) => m.id === id) ?? null;
}

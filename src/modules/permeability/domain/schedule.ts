// 直線勾配法の測定時刻の目安（学習用データ・社内の記入例で使われている間隔）。
// 次に入力する経過時間の初期値に使う。現場の都合で自由に変えてよい。
const BASE = [0, 10, 20, 30, 40, 50, 60, 90, 120, 150, 180, 210, 240, 270, 300, 360, 420, 480, 540, 600, 750, 900, 1200, 1500, 1800, 2400, 3000, 3600];

/** 直前の経過時間の次の目安（3600 秒以降は 600 秒ごと） */
export function nextElapsedSuggestion(lastElapsedSec: number | null): number {
  if (lastElapsedSec === null) return 0;
  const next = BASE.find((t) => t > lastElapsedSec);
  if (next !== undefined) return next;
  return (Math.floor(lastElapsedSec / 600) + 1) * 600;
}

// JSON バックアップが「どの試験のものか」をファイルの中身から判定し、その試験の取り込み画面へ渡す。
import { MODULES } from '../modules';
import { navigate } from '../router';

let pending: { moduleId: string; name: string; text: string } | null = null;

/** ファイルの app 欄から試験を判定する。分からなければ null */
export function detectModuleId(text: string): string | null {
  try {
    const raw = JSON.parse(text.replace(/^\uFEFF/, '')) as { app?: unknown };
    return MODULES.find((m) => m.backupAppId === raw.app)?.id ?? null;
  } catch {
    return null;
  }
}

/** currentId 以外の試験のファイルなら、その試験の取り込み画面へ移って true を返す */
export function handOver(currentId: string | null, name: string, text: string): boolean {
  const id = detectModuleId(text);
  if (!id || id === currentId) return false;
  pending = { moduleId: id, name, text };
  navigate(`/${id}/import`);
  return true;
}

/** 渡されたファイルを 1 回だけ受け取る */
export function takePending(moduleId: string): { name: string; text: string } | null {
  if (pending?.moduleId !== moduleId) return null;
  const p = pending;
  pending = null;
  return p;
}

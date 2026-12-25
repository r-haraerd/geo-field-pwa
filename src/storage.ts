/** 端末の空き容量不足などでブラウザがデータを消さないよう永続化を要求する */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (navigator.storage?.persist) {
      if (await navigator.storage.persisted()) return true;
      return await navigator.storage.persist();
    }
  } catch {
    // 対応していないブラウザでは何もしない
  }
  return false;
}

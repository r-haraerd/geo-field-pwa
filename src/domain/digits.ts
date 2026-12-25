/** 全角数字を半角にして前後の空白を除く（日本語入力のままでも受け付けるため） */
export function normalizeDigits(text: string): string {
  return text.trim().replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
}

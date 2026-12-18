// Matn fayllarini yuklamaydigan qism: Mini App shuni ishlatadi.
export type LangCode = 'uz' | 'cy' | 'ru';
export type Params = Record<string, string | number>;

/** Boshqaruv matnlari ilovaga faqat xodimlar uchun yuboriladi. */
export const isStaffKey = (key: string) => /^(adm|admin|mod|perm|role|section\.admin)\b/.test(key);

export const fill = (template: string, params: Params = {}): string =>
  template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));

export const placeholders = (text: string): string[] =>
  [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[0]))].sort();

/** Telegram qabul qiladigan oddiy teglar to'g'ri ochilib-yopilganini tekshiradi. */
export function isValidHtml(text: string): boolean {
  const stack: string[] = [];
  let ok = true;
  const rest = text.replace(/<(\/?)(b|i|u|code)>/g, (_m, close: string, tag: string) => {
    if (!close) stack.push(tag);
    else if (stack.pop() !== tag) ok = false;
    return '';
  });
  return ok && stack.length === 0 && !/[<>]/.test(rest);
}

export const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Telegram ilovasining tiliga eng mos til birinchi turadi. */
export function langOrder(telegramCode?: string): LangCode[] {
  return telegramCode?.startsWith('ru') ? ['ru', 'uz', 'cy'] : ['uz', 'cy', 'ru'];
}

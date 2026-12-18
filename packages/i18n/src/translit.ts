const digraphs: [RegExp, string][] = [
  [/o[‘']/g, 'ў'], [/O[‘']/g, 'Ў'], [/g[‘']/g, 'ғ'], [/G[‘']/g, 'Ғ'],
  [/ts(?=iya)/g, 'ц'], [/sh/g, 'ш'], [/S[hH]/g, 'Ш'], [/ch/g, 'ч'], [/C[hH]/g, 'Ч'],
  [/ya/g, 'я'], [/Y[aA]/g, 'Я'], [/yo/g, 'ё'], [/Y[oO]/g, 'Ё'],
  [/yu/g, 'ю'], [/Y[uU]/g, 'Ю'], [/ye/g, 'е'], [/Y[eE]/g, 'Е'],
  [/(?<![\p{L}’'])e/gu, 'э'], [/(?<![\p{L}’'])E/gu, 'Э'], [/[’']/g, 'ъ'],
];
const letters: Record<string, string> = {
  a: 'а', b: 'б', d: 'д', e: 'е', f: 'ф', g: 'г', h: 'ҳ', i: 'и', j: 'ж', k: 'к', l: 'л', m: 'м', n: 'н',
  o: 'о', p: 'п', q: 'қ', r: 'р', s: 'с', t: 'т', u: 'у', v: 'в', x: 'х', y: 'й', z: 'з', c: 'с', w: 'в',
};

/** Bu bo'laklar lotinda qoladi: teg, o'zgaruvchi, buyruq va xalqaro nomlar. */
const keep = /<[^>]+>|\{\w+\}|\/start|https|Google Authenticator|Telegram|JPG|PNG|WebP|PDF|MB|QR|Excel|CSV|ISBN|Yandex Delivery|BTS|EMU|Click|Payme|Business|Merchant ID|Service ID|TEST_KEY|order_id|Prepare URL|Complete URL|UzPost|soliq\.uz|\.xlsx|\.csv|b, i, u, code/g;

export function latinToCyrillic(text: string): string {
  const convert = (part: string) => {
    let s = part;
    for (const [from, to] of digraphs) s = s.replace(from, to);
    return s.replace(/[a-z]/gi, (c) => {
      const mapped = letters[c.toLowerCase()] ?? c;
      return c === c.toLowerCase() ? mapped : mapped.toUpperCase();
    });
  };
  let out = '';
  let last = 0;
  for (const match of text.matchAll(keep)) {
    out += convert(text.slice(last, match.index)) + match[0];
    last = match.index + match[0].length;
  }
  return out + convert(text.slice(last));
}

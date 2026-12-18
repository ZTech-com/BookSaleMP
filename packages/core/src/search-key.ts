const CYRILLIC: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p',
  р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya',
  ў: 'o', қ: 'q', ғ: 'g', ҳ: 'h', ә: 'a', ө: 'o', ү: 'u', ұ: 'u', ң: 'n', і: 'i', ї: 'i', є: 'e',
};

/**
 * Yozuvdan qat'i nazar bir xil chiqadigan qidiruv ko'rinishi: "O‘tkan kunlar", "Otkan kunlar" va "Ўткан кунлар" → "otkan kunlar".
 * Ko'p adashtiriladigan juftliklar (x/h, ye/e, ts/s) ham birlashtiriladi. O'zgartirilsa, bazadagi kalitlar qayta hisoblanishi shart.
 */
export const searchKey = (text: string): string =>
  text.normalize('NFC').toLowerCase()
    .replace(/[а-яёўқғҳәөүұңіїє]/g, (c) => CYRILLIC[c] ?? c)
    .normalize('NFKD').replace(/\p{M}/gu, '')
    .replace(/['‘’ʻʼ`´′ʹ“”]/g, '').replace(/ı/g, 'i')
    .replace(/dj/g, 'j').replace(/ye/g, 'e').replace(/ts/g, 's').replace(/x/g, 'h').replace(/w/g, 'v')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Ruscha klaviaturada ў va қ yo'q, ular у va к bilan yoziladi. Bu xato emas, shuning uchun yarim hisoblanadi. */
const KEYBOARD = new Set(['ou', 'uo', 'qk', 'kq']);

/** Harf qo'shilishi, tushib qolishi, almashishi va yonma-yon ikki harf o'rni almashishi bittadan xato. */
export function distance(a: string, b: string): number {
  let before: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : KEYBOARD.has(`${a[i - 1]}${b[j - 1]}`) ? 0.5 : 1;
      let best = Math.min(row[j - 1]! + 1, prev[j]! + 1, prev[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, before[j - 2]! + 1);
      row.push(best);
    }
    before = prev;
    prev = row;
  }
  return prev[b.length]!;
}

/** Qisqa so'z yolg'iz kelsa, undagi xato istalgan so'zga o'xshab ketadi, shuning uchun faqat boshqa so'z yonida kechiriladi. */
const allowed = (length: number, alone: boolean) => (length < 3 ? 0 : length === 3 ? (alone ? 0.5 : 1) : length < 6 ? 1.5 : 2);

/** So'rovdagi har so'z matndagi biror so'zga (yoki uning boshiga) 1-2 xato bilan mos kelsa, xatolar yig'indisi, aks holda null. */
export function typoScore(query: string, text: string): number | null {
  const words = text.split(' ');
  let total = 0;
  const tokens = query.split(' ');
  for (const token of tokens) {
    const limit = allowed(token.length, tokens.length === 1);
    let best = Infinity;
    for (const word of words) {
      if (Math.abs(word.length - token.length) <= limit) best = Math.min(best, distance(token, word));
      if (word.length > token.length) best = Math.min(best, distance(token, word.slice(0, token.length)));
      if (best === 0) break;
    }
    if (best > limit) return null;
    total += best;
  }
  return total;
}

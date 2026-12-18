import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';

const checkDigit = (first12: string) => (10 - ([...first12].reduce((sum, d, i) => sum + Number(d) * (i % 2 ? 3 : 1), 0) % 10)) % 10;

/** ISBN-10, ISBN-13 yoki boshqa EAN-13 ni 13 raqamli ko'rinishga keltiradi. Tekshiruv raqami mos kelmasa, null. */
export function normalizeBarcode(text: string): string | null {
  const code = text.replace(/^\s*ISBN(?:-1[03])?:?/i, '').replace(/[\s‐-―-]/g, '').toUpperCase();
  if (/^\d{13}$/.test(code)) return checkDigit(code.slice(0, 12)) === Number(code[12]) ? code : null;
  if (!/^\d{9}[\dX]$/.test(code)) return null;
  const sum = [...code].reduce((total, d, i) => total + (d === 'X' ? 10 : Number(d)) * (10 - i), 0);
  return sum % 11 === 0 ? `978${code.slice(0, 9)}${checkDigit(`978${code.slice(0, 9)}`)}` : null;
}

export const isIsbn = (barcode: string) => /^97[89]/.test(barcode);

let ready: Promise<unknown> | undefined;
const loadReader = () =>
  (ready ??= fs.readFile(fileURLToPath(import.meta.resolve('zxing-wasm/reader/zxing_reader.wasm'))).then((file) =>
    prepareZXingModule({ overrides: { wasmBinary: new Uint8Array(file).buffer }, fireImmediately: true })));

/** Rasmdagi EAN-13 ni o'qiydi: muqova orqasi yoki shtrix-kodning yaqindan olingan surati. */
export async function readBarcodeImage(input: Buffer): Promise<string | null> {
  await loadReader();
  for (const width of [1600, 800]) {
    const { data, info } = await sharp(input, { limitInputPixels: 60_000_000 }).rotate()
      .resize({ width, height: width, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#fff' }).ensureAlpha().raw()
      .toBuffer({ resolveWithObject: true });
    const image = { data: new Uint8ClampedArray(data), width: info.width, height: info.height, colorSpace: 'srgb' as const };
    const found = await readBarcodes(image as never, { formats: ['EAN13'], tryHarder: true, maxNumberOfSymbols: 4 });
    const codes = found.map((r) => normalizeBarcode(r.text)).filter((c) => c !== null);
    // Kitobda narx yoki do'kon stikeri ham bo'lishi mumkin: ISBN birinchi olinadi.
    const code = codes.find(isIsbn) ?? codes[0];
    if (code) return code;
  }
  return null;
}

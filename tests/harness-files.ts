import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { prepareZXingModule, writeBarcode } from 'zxing-wasm/writer';

/** Telefon bilan olingandek: shtrix-kod atrofida bo'sh joy bor, biroz qiyshaygan va xiralashgan. */
export async function barcodePhoto(code: string): Promise<Buffer> {
  prepareZXingModule({ overrides: { wasmBinary: new Uint8Array(fs.readFileSync(fileURLToPath(import.meta.resolve('zxing-wasm/writer/zxing_writer.wasm')))).buffer } });
  const { image } = await writeBarcode(code, { format: 'EAN13', scale: 4 });
  const bars = await sharp(Buffer.from(await image!.arrayBuffer())).resize({ width: 500 }).rotate(4, { background: '#f4f1ea' }).toBuffer();
  return sharp({ create: { width: 1200, height: 900, channels: 3, background: '#f4f1ea' } }).composite([{ input: bars, gravity: 'center' }]).blur(0.8).jpeg({ quality: 75 }).toBuffer();
}

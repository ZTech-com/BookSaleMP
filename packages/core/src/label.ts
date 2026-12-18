import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import type { LangCode } from '@kb/i18n';
import type { FullOrder } from './orders.ts';
import type { Texts } from './texts.ts';

const require = createRequire(import.meta.url);
/** Kirill va o'zbekcha harflar bor shrift loyiha bilan birga keladi: serverda shrift o'rnatish kerak emas. */
const font = (name: string) => require.resolve(`dejavu-fonts-ttf/ttf/${name}.ttf`);
const MM = 72 / 25.4;

/** 100×150 mm qadoq yorlig'i. Sovg'ada narx yozilmaydi. */
export async function orderLabel(texts: Texts, lang: LangCode, order: FullOrder, botUsername: string): Promise<Buffer> {
  const doc = new PDFDocument({ size: [100 * MM, 150 * MM], margin: 6 * MM, info: { Title: order.code } });
  const parts: Buffer[] = [];
  doc.on('data', (part: Buffer) => parts.push(part));
  const done = new Promise<void>((resolve, reject) => doc.on('end', resolve).on('error', reject));
  doc.registerFont('plain', font('DejaVuSans')).registerFont('bold', font('DejaVuSans-Bold'));
  const width = 88 * MM;
  const label = (text: string) => doc.font('plain').fontSize(8).fillColor('#555').text(text, { width }).fillColor('#000');
  const value = (text: string, size = 12) => doc.font('bold').fontSize(size).text(text, { width }).moveDown(0.5);

  const qr = await QRCode.toBuffer(`https://t.me/${botUsername}?start=order_${order.id}`, { margin: 0, width: 400 });
  doc.image(qr, 66 * MM, 6 * MM, { width: 28 * MM });
  doc.font('bold').fontSize(20).text(`№ ${order.code}`, { width: 56 * MM });
  doc.font('plain').fontSize(10).text(texts.t(lang, `delivery.${order.method}`), { width: 56 * MM });
  if (order.trackNumber) doc.text(order.trackNumber, { width: 56 * MM });
  doc.y = Math.max(doc.y, 38 * MM);
  label(texts.t(lang, 'order.recipient'));
  value(`${order.name}\n${order.phone}`, 14);
  if (order.region) {
    label(texts.t(lang, 'field.address'));
    value([texts.t(lang, `region.${order.region}` as 'region.TAS'), order.district, order.address].filter(Boolean).join(', '));
  }
  label(texts.t(lang, 'order.sender'));
  value(`${order.shop.name}, ${order.shop.phone}`, 10);
  label(texts.t(lang, 'order.items'));
  doc.font('plain').fontSize(10);
  for (const item of order.items.slice(0, 8)) doc.text(`${item.title.slice(0, 60)} × ${item.quantity}`, { width });
  if (order.items.length > 8) doc.text(`+ ${order.items.length - 8}`, { width });
  if (order.gift) doc.moveDown(0.5).font('bold').text(`${texts.t(lang, 'order.giftMark')}${order.giftText ? `: ${order.giftText}` : ''}`, { width, height: 24 * MM, ellipsis: true });
  doc.end();
  await done;
  return Buffer.concat(parts);
}

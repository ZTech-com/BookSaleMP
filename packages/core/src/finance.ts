import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';
import type { PayProvider, Prisma, PrismaClient, Shop, Tx } from '@kb/db';
import type { LangCode } from '@kb/i18n';
import { type Access, requirePermission, staffWith } from './access.ts';
import { audit } from './audit.ts';
import { encrypt } from './crypto.ts';
import { AppError, notFound } from './errors.ts';
import { formatDate, formatDateTime } from './format.ts';
import { enabledProviders, shopOwners } from './money.ts';
import { formatSom } from './offers.ts';
import { enqueue } from './outbox.ts';
import { getSettings } from './settings.ts';
import { consumeTotp } from './staff.ts';
import type { Texts } from './texts.ts';
import { type Cell, xlsx } from './xlsx.ts';

const DAY = 86_400_000;
const SHIFT = 5 * 3_600_000;
/** Toshkent vaqti bilan oyning boshi. back: nechta oy orqaga. */
export function monthStart(now: Date, back = 0): Date {
  const local = new Date(now.getTime() + SHIFT);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - back, 1) - SHIFT);
}
/** "2026-12" ko'rinishi. */
export const monthName = (month: Date) => `${String(month.getUTCMonth() + 1).padStart(2, '0')}.${month.getUTCFullYear()}`;

/** Pul va to'lov kalitlari faqat do'kon egasiga ochiq: menejer va sotuvchi bu bo'lim borligini ham ko'rmaydi. */
export async function ownedShop(db: Tx, userId: string): Promise<Shop> {
  const member = await db.shopMember.findFirst({ where: { userId, role: 'OWNER' }, include: { shop: true } });
  if (!member) throw notFound();
  return member.shop;
}

// ---------- Do'konning to'lov hisoblari ----------

export interface AccountInput {
  provider: PayProvider;
  merchantId: string;
  serviceId: string;
  secret: string;
  testSecret: string;
}

/** Kalit o'zgarsa, hisob yana yopiladi: noto'g'ri kalit bilan xaridor pulini yo'qotib qo'ymasin. */
export async function saveAccount(db: PrismaClient, userId: string, key: Buffer, input: AccountInput): Promise<void> {
  const shop = await ownedShop(db, userId);
  if (shop.status !== 'APPROVED') throw new AppError('err.payShop');
  if (shop.plan !== 'PRO') throw new AppError('err.planPro');
  const merchantId = input.merchantId.trim();
  const serviceId = input.serviceId.trim();
  const [secret, testSecret] = [input.secret.trim(), input.testSecret.trim()];
  const click = input.provider === 'CLICK';
  if (click ? !/^\d{1,12}$/.test(merchantId) || !/^\d{1,12}$/.test(serviceId) : !/^[0-9a-f]{24}$/i.test(merchantId)) throw new AppError(click ? 'err.clickIds' : 'err.paymeId');
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM shops WHERE id = ${shop.id}::uuid FOR UPDATE`;
    const old = await tx.payAccount.findUnique({ where: { shopId_provider: { shopId: shop.id, provider: input.provider } } });
    if ((!old && !secret) || (!click && !old?.testEnc && !testSecret)) throw new AppError('err.paySecret');
    if ([secret, testSecret].some((s) => s && (s.length < 6 || s.length > 200)) || (!click && secret && secret === testSecret)) throw new AppError('err.paySecret');
    if (old && (await tx.payment.count({ where: { accountId: old.id, state: 'CREATED', orderId: { not: null } } }))) throw new AppError('err.payInProgress', {}, 409);
    const data = {
      merchantId, serviceId: click ? serviceId : null, enabled: false, checkedAt: null, ...(secret ? { secretEnc: encrypt(secret, key) } : {}), ...(!click && testSecret ? { testEnc: encrypt(testSecret, key) } : {}),
    };
    const account = old ? await tx.payAccount.update({ where: { id: old.id }, data }) : await tx.payAccount.create({ data: { ...data, secretEnc: encrypt(secret, key), shopId: shop.id, provider: input.provider } });
    // Jurnalda kalit yozilmaydi, faqat u almashgani ko'rinadi.
    await audit(tx, { actorId: userId, action: 'payAccount.save', entity: 'shop', entityId: shop.id, after: { provider: input.provider, merchantId, serviceId: account.serviceId, newKey: Boolean(secret || testSecret) } });
    await enqueue(tx, await shopOwners(tx, shop.id), { key: 'notify.payAccount', params: { provider: { t: `pay.${input.provider}` } } });
  });
}

/** Xaridorga ochish uchun to'lov tizimidan imzosi to'g'ri kamida bitta so'rov kelgan bo'lishi kerak. */
export async function switchAccount(db: PrismaClient, userId: string, provider: PayProvider, enabled: boolean): Promise<void> {
  const shop = await ownedShop(db, userId);
  await db.$transaction(async (tx) => {
    const account = await tx.payAccount.findUnique({ where: { shopId_provider: { shopId: shop.id, provider } } });
    if (!account) throw notFound();
    if (enabled && !account.checkedAt) throw new AppError('err.payNotChecked');
    if (account.enabled === enabled) return;
    await tx.payAccount.update({ where: { id: account.id }, data: { enabled } });
    await audit(tx, { actorId: userId, action: 'payAccount.switch', entity: 'shop', entityId: shop.id, before: { provider, enabled: !enabled }, after: { provider, enabled } });
  });
}

/** Komissiya foizi: do'kon uchun alohida belgilangan bo'lsa o'sha, aks holda dastlabki bepul muddat va umumiy foiz. */
export function commissionRate(shop: Pick<Shop, 'commissionBps' | 'approvedAt' | 'createdAt'>, settings: { commissionBps: number; commissionFreeDays: number }, now = Date.now()) {
  const freeUntil = new Date((shop.approvedAt ?? shop.createdAt).getTime() + settings.commissionFreeDays * DAY);
  const free = shop.commissionBps === null && now < freeUntil.getTime();
  return { bps: shop.commissionBps ?? (free ? 0 : settings.commissionBps), next: settings.commissionBps, freeUntil: free ? freeUntil : null };
}

const sumOf = (v: { _sum: { amount: bigint | null } }) => v._sum.amount ?? 0n;
export async function shopMoney(db: Tx, userId: string) {
  const shop = await ownedShop(db, userId);
  const settings = await getSettings(db);
  const where = { shopId: shop.id };
  const [accounts, providers, open, current, invoices, refunds] = await Promise.all([
    db.payAccount.findMany({ where, orderBy: { provider: 'asc' } }),
    enabledProviders(db),
    db.invoice.aggregate({ where: { ...where, status: 'ISSUED' }, _sum: { amount: true } }),
    db.commissionEntry.aggregate({ where: { ...where, invoiceId: null }, _sum: { amount: true } }),
    db.invoice.findMany({ where, orderBy: { month: 'desc' }, take: 24 }),
    db.refund.findMany({ where: { status: 'REQUIRED', order: where }, include: { order: { select: { code: true } }, payment: { select: { provider: true, docId: true } } }, orderBy: { createdAt: 'asc' } }),
  ]);
  return { shop, accounts, providers, debt: sumOf(open), current: sumOf(current), invoices, refunds, rate: commissionRate(shop, settings) };
}

// ---------- Oylik komissiya hisobi ----------

/** O'tgan oylarning hisobga tushmagan komissiyasidan hisob tuzadi. Qaytarishlar ko'p bo'lsa, qoldiq keyingi oyga o'tadi. */
export async function issueInvoices(db: PrismaClient, now = new Date()): Promise<number> {
  const settings = await getSettings(db);
  // To'lov rekvizitisiz hisobni do'kon to'lay olmaydi: rekvizit yozilguncha kutadi, boshqaruvda ogohlantirish turadi.
  if (!settings.legalName || !settings.legalTaxId || !settings.legalBank) return 0;
  const before = monthStart(now);
  const month = new Date(monthStart(now, 1).getTime() + SHIFT);
  const ready = await db.commissionEntry.groupBy({ by: ['shopId'], where: { invoiceId: null, createdAt: { lt: before } }, _sum: { amount: true } });
  let count = 0;
  for (const { shopId, _sum } of ready) {
    if ((_sum.amount ?? 0n) <= 0n) continue;
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM shops WHERE id = ${shopId}::uuid FOR UPDATE`;
      if (await tx.invoice.count({ where: { shopId, month } })) return;
      const entries = await tx.commissionEntry.findMany({ where: { shopId, invoiceId: null, createdAt: { lt: before } }, select: { id: true, amount: true } });
      const amount = entries.reduce((sum, e) => sum + e.amount, 0n);
      if (amount <= 0n) return;
      const invoice = await tx.invoice.create({ data: { shopId, month, amount, dueAt: new Date(now.getTime() + settings.invoiceDueDays * DAY) } });
      await tx.commissionEntry.updateMany({ where: { id: { in: entries.map((e) => e.id) } }, data: { invoiceId: invoice.id } });
      await enqueue(tx, await shopOwners(tx, shopId), {
        key: 'notify.invoice', params: { number: invoice.number, month: monthName(month), amount: formatSom(amount), due: { date: invoice.dueAt.toISOString() } }, buttons: [{ key: 'money.pdf', data: `o:inv:${invoice.id}` }],
      });
      count += 1;
    });
  }
  // Muddati o'tgan hisob: 3 kunda bir marta eslatma. Do'kon avtomatik to'xtatilmaydi, qarorni odam qabul qiladi.
  const late = await db.invoice.findMany({ where: { status: 'ISSUED', dueAt: { lt: now }, OR: [{ remindedAt: null }, { remindedAt: { lt: new Date(now.getTime() - 3 * DAY) } }] }, take: 500 });
  for (const i of late) {
    const { count: mine } = await db.invoice.updateMany({ where: { id: i.id, status: 'ISSUED', remindedAt: i.remindedAt }, data: { remindedAt: now } });
    if (mine) await enqueue(db, await shopOwners(db, i.shopId), { key: 'notify.invoiceLate', params: { number: i.number, amount: formatSom(i.amount) }, buttons: [{ key: 'money.pdf', data: `o:inv:${i.id}` }] });
  }
  return count;
}

const invoiceInclude = { shop: true, entries: { include: { order: { select: { code: true, itemsTotal: true, completedAt: true } } }, orderBy: { id: 'asc' } } } satisfies Prisma.InvoiceInclude;
export type FullInvoice = Prisma.InvoiceGetPayload<{ include: typeof invoiceInclude }>;

/** Hisobni do'kon egasi yoki moliyachi ochadi. */
export async function getInvoice(db: Tx, access: Access, id: string): Promise<FullInvoice> {
  const mine = access.permissions.has('finance.edit') ? {} : { shop: { members: { some: { userId: access.user.id, role: 'OWNER' as const } } } };
  const invoice = await db.invoice.findFirst({ where: { ...mine, id }, include: invoiceInclude });
  if (!invoice) throw notFound();
  return invoice;
}

const require = createRequire(import.meta.url);
const font = (name: string) => require.resolve(`dejavu-fonts-ttf/ttf/${name}.ttf`);
export async function invoicePdf(db: Tx, texts: Texts, lang: LangCode, invoice: FullInvoice): Promise<Buffer> {
  const settings = await getSettings(db);
  const t = (key: Parameters<Texts['t']>[1], params = {}) => texts.t(lang, key, params);
  const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: `${invoice.number}` } });
  const parts: Buffer[] = [];
  doc.on('data', (part: Buffer) => parts.push(part));
  const done = new Promise<void>((resolve, reject) => doc.on('end', resolve).on('error', reject));
  doc.registerFont('plain', font('DejaVuSans')).registerFont('bold', font('DejaVuSans-Bold'));
  const som = (v: bigint) => `${v < 0n ? '−' : ''}${formatSom(v < 0n ? -v : v)}`;
  doc.font('bold').fontSize(16).text(t('money.pdfTitle', { number: invoice.number })).moveDown(0.3);
  doc.font('plain').fontSize(10).text(`${formatDate(invoice.createdAt)} · ${t('money.period')}: ${monthName(invoice.month)}`).moveDown();
  const party = (title: string, lines: string[]) => {
    doc.font('bold').text(title).font('plain');
    for (const line of lines) doc.text(line);
    doc.moveDown();
  };
  party(t('money.payTo'), [settings.legalName, `${t('field.taxId')}: ${settings.legalTaxId}`, settings.legalBank]);
  party(t('money.payer'), [invoice.shop.name, `${t('field.taxId')}: ${invoice.shop.taxId}`]);
  const cols = [50, 170, 290, 380];
  const row = (cells: string[], bold = false) => {
    if (doc.y > 760) doc.addPage();
    const y = doc.y;
    doc.font(bold ? 'bold' : 'plain').fontSize(9);
    cells.forEach((cell, i) => doc.text(cell, cols[i]!, y, { width: (cols[i + 1] ?? 545) - cols[i]! - 6, align: i > 1 ? 'right' : 'left', lineBreak: false }));
    doc.x = 50;
    doc.y = y + 15;
  };
  row([t('money.order'), t('money.date'), t('cart.itemsTotal'), t('money.commission')], true);
  for (const e of invoice.entries) row([`№ ${e.order.code}${e.kind === 'CHARGE' ? '' : ` (${t(`money.${e.kind}`)})`}`, formatDate(e.createdAt), som(e.order.itemsTotal), `${som(e.amount)}${e.bps ? ` (${e.bps / 100}%)` : ''}`]);
  doc.moveDown().font('bold').fontSize(12).text(`${t('order.total')}: ${t('price.som', { price: formatSom(invoice.amount) })}`, 50);
  doc.font('plain').fontSize(10).text(`${t('money.due')}: ${formatDate(invoice.dueAt)}`);
  if (invoice.status === 'PAID') doc.font('bold').text(`${t('money.paid')}: ${formatDate(invoice.paidAt!)}`);
  doc.moveDown().font('plain').fontSize(8).fillColor('#555').text(t('money.pdfNote'), { width: 495 });
  doc.end();
  await done;
  return Buffer.concat(parts);
}

// ---------- Boshqaruv: moliya ----------

export const INVOICE_FILTERS = ['open', 'late', 'paid', 'all'] as const;
export type InvoiceFilter = (typeof INVOICE_FILTERS)[number];
const invoiceWhere = (filter: InvoiceFilter): Prisma.InvoiceWhereInput =>
  filter === 'open' ? { status: 'ISSUED' } : filter === 'late' ? { status: 'ISSUED', dueAt: { lt: new Date() } } : filter === 'paid' ? { status: 'PAID' } : {};

export async function financeOverview(db: Tx, access: Access) {
  requirePermission(access, 'finance.edit');
  const from = monthStart(new Date());
  const [open, late, current, turnover, online, refunds, diffs] = await Promise.all([
    db.invoice.aggregate({ where: { status: 'ISSUED' }, _sum: { amount: true }, _count: true }),
    db.invoice.aggregate({ where: { status: 'ISSUED', dueAt: { lt: new Date() } }, _sum: { amount: true }, _count: true }),
    db.commissionEntry.aggregate({ where: { invoiceId: null }, _sum: { amount: true } }),
    db.order.aggregate({ where: { status: 'COMPLETED', completedAt: { gte: from } }, _sum: { total: true }, _count: true }),
    db.payment.aggregate({ where: { state: 'PAID', sandbox: false, paidAt: { gte: from } }, _sum: { amount: true }, _count: true }),
    db.refund.findMany({ where: { status: 'REQUIRED' }, include: { order: { select: { code: true, shop: { select: { name: true } } } }, payment: { select: { provider: true } } }, orderBy: { createdAt: 'asc' }, take: 50 }),
    db.reconciliation.findMany({ where: { day: { gte: new Date(Date.now() - 8 * DAY) } }, include: { account: { include: { shop: { select: { name: true } } } } }, orderBy: [{ day: 'desc' }, { status: 'desc' }], take: 60 }),
  ]);
  return {
    debt: sumOf(open), openCount: open._count, late: sumOf(late), lateCount: late._count, current: sumOf(current),
    turnover: turnover._sum.total ?? 0n, completed: turnover._count, online: sumOf(online), onlineCount: online._count, refunds, reconciliations: diffs,
  };
}

export async function listInvoices(db: Tx, access: Access, filter: InvoiceFilter, q: string, page: number, size: number) {
  requirePermission(access, 'finance.edit');
  const text = q.trim();
  const where: Prisma.InvoiceWhereInput = {
    ...invoiceWhere(filter), ...(text ? { OR: [{ shop: { name: { contains: text, mode: 'insensitive' } } }, { shop: { taxId: text } }, ...(/^\d{1,9}$/.test(text) ? [{ number: Number(text) }] : [])] } : {}),
  };
  const [items, total] = await Promise.all([db.invoice.findMany({ where, include: { shop: true }, orderBy: [{ month: 'desc' }, { number: 'desc' }], skip: page * size, take: size }), db.invoice.count({ where })]);
  return { items, total };
}

/** Bankka tushgan to'lovni moliyachi belgilaydi. Xato belgilangan bo'lsa, sababi bilan qaytariladi. */
export async function setInvoicePaid(db: PrismaClient, access: Access, id: string, paid: boolean, note: string): Promise<void> {
  requirePermission(access, 'finance.edit');
  const text = note.trim().slice(0, 300);
  if (text.length < 3) throw new AppError('err.payNote');
  await db.$transaction(async (tx) => {
    const { count } = await tx.invoice.updateMany({
      where: { id, status: paid ? 'ISSUED' : 'PAID' }, data: paid ? { status: 'PAID', paidAt: new Date(), paidById: access.user.id, payNote: text } : { status: 'ISSUED', paidAt: null, paidById: null, payNote: null },
    });
    if (!count) throw new AppError('err.orderState', {}, 409);
    const invoice = await tx.invoice.findUniqueOrThrow({ where: { id } });
    await audit(tx, { actorId: access.user.id, action: paid ? 'invoice.pay' : 'invoice.reopen', entity: 'invoice', entityId: id, after: { number: invoice.number, amount: Number(invoice.amount) }, reason: text });
    if (paid) await enqueue(tx, await shopOwners(tx, invoice.shopId), { key: 'notify.invoicePaid', params: { number: invoice.number, amount: formatSom(invoice.amount) } });
  });
}

/** Do'kon uchun alohida foiz. null: umumiy sozlamaga qaytadi. Yangi foiz faqat keyingi buyurtmalarga ta'sir qiladi. */
export async function setShopCommission(db: PrismaClient, access: Access, key: Buffer, shopId: string, bps: number | null, code: string): Promise<void> {
  requirePermission(access, 'settings.edit');
  const shop = await db.shop.findUnique({ where: { id: shopId } });
  if (!shop) throw notFound();
  await consumeTotp(db, access.user.id, key, code);
  await db.$transaction(async (tx) => {
    await tx.shop.update({ where: { id: shopId }, data: { commissionBps: bps } });
    await audit(tx, { actorId: access.user.id, action: 'shop.commission', entity: 'shop', entityId: shopId, before: { bps: shop.commissionBps }, after: { bps } });
    await enqueue(tx, await shopOwners(tx, shopId), { key: bps === null ? 'notify.commissionDefault' : 'notify.commission', params: { percent: (bps ?? 0) / 100 } });
  });
}

/** Barcha hisoblar va ular ichidagi buyurtmalar ikki varaqda. */
export async function financeExcel(db: Tx, access: Access, texts: Texts, lang: LangCode): Promise<Buffer> {
  requirePermission(access, 'finance.edit');
  const since = monthStart(new Date(), 12);
  const [invoices, entries] = await Promise.all([
    db.invoice.findMany({ where: { createdAt: { gte: since } }, include: { shop: true }, orderBy: { number: 'asc' } }),
    db.commissionEntry.findMany({ where: { createdAt: { gte: since } }, include: { shop: true, invoice: true, order: true }, orderBy: { id: 'asc' }, take: 50_000 }),
  ]);
  const t = (key: Parameters<Texts['t']>[1]) => texts.t(lang, key);
  const file = xlsx([
    {
      name: t('money.invoices'), widths: [8, 10, 32, 12, 16, 14, 14, 40],
      rows: [
        ['№', t('money.period'), t('app.seller'), t('field.taxId'), t('money.amount'), t('money.due'), t('money.paid'), t('money.note')],
        ...invoices.map((i): Cell[] => [String(i.number), monthName(i.month), i.shop.name, i.shop.taxId, { som: i.amount }, formatDate(i.dueAt), i.paidAt ? formatDate(i.paidAt) : '', i.payNote ?? '']),
      ],
    },
    {
      name: t('money.commission'), widths: [12, 18, 32, 16, 8, 16, 8, 24],
      rows: [
        [t('money.order'), t('money.date'), t('app.seller'), t('cart.itemsTotal'), '%', t('money.commission'), '№', t('money.kind')],
        ...entries.map((e): Cell[] => [e.order.code, formatDateTime(e.createdAt), e.shop.name, { som: e.order.itemsTotal }, { number: e.bps / 100 }, { som: e.amount }, e.invoice ? String(e.invoice.number) : '', t(`money.${e.kind}`)]),
      ],
    },
  ]);
  await audit(db, { actorId: access.user.id, action: 'finance.export', entity: 'finance', entityId: '-' });
  return file;
}

export const financeStaff = (db: Tx) => staffWith(db, 'finance.edit');

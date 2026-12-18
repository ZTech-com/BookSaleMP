import { InputFile } from 'grammy';
import {
  type AppError, approveBooks, approveShop, authorNames, BLOCK_CODES, blockBook, blockKey, blockReason, bookDetails, categoryName, closeComplaints, complainedBooks,
  dashboard, formatSom, isBlockCode, listBooks, unblockBook, daysKey, documentForChat, formatDate, formatDateTime, formatHours, isRejectCode, listAudit, listShops,
notFound, reasonKey, reasonOf, regionKey, REJECT_CODES, rejectShop, requirePermission, resumeShop, shopCertificate,
  shopDetails, suspendShop, AppError as Failure,
} from '@kb/core';
import type { Prisma } from '@kb/db';
import { escapeHtml, type TextKey } from '@kb/i18n';
import { bookFacts, conditionText } from './catalog.ts';
import { type Ctx, html, t } from './context.ts';
import { freshAccess, loginRequired } from './login.ts';
import { appButton, backHome, btn, cut, link, mapUrl, pager, render, renderPhoto, type Row } from './ui.ts';

const PAGE = 6;
const NOTE = 'admin_note';
interface NoteData {
  id: string;
  action: 'reject' | 'suspend' | 'block';
}

export async function adminHome(ctx: Ctx) {
  const d = await dashboard(ctx.deps.db, ctx.access);
  const can = ctx.access.permissions;
  const alerts = d.alerts.map((a) => html(ctx, a.key, a.params)).join('\n');
  const { alerts: _alerts, ...counts } = d;
  await render(ctx, html(ctx, 'admin.home', counts, { alerts: alerts && `\n\n${alerts}` }), [
    [can.has('shops.view') && btn(t(ctx, 'admin.pending', { count: d.pending }), 'a:pending:0')],
    [can.has('shops.view') && btn(t(ctx, 'admin.shops'), 'a:shops:0'), can.has('audit.view') && btn(t(ctx, 'admin.audit'), 'a:audit:0')],
    [can.has('books.review') && btn(t(ctx, 'mod.books', { count: d.pendingBooks }), 'a:bks:0'), can.has('books.review') && btn(t(ctx, 'mod.complaints', { count: d.complaints }), 'a:cpl:0')],
    [appButton(ctx, 'admin')],
    [btn(t(ctx, 'btn.switch'), 'sw'), btn(t(ctx, 'btn.lang'), 'lang')],
    [loginRequired(ctx) && btn(t(ctx, 'login.logout'), 'a:logout')],
  ]);
}

async function shopList(ctx: Ctx, kind: 'pending' | 'shops', page: number) {
  const { items, total } = await listShops(ctx.deps.db, ctx.access, kind === 'pending' ? { status: 'PENDING' } : {}, page, PAGE);
  const title = total ? html(ctx, `admin.${kind}Title`, { count: total }) : html(ctx, `admin.${kind}Empty`);
  const icon = { PENDING: '⏳', APPROVED: '✅', REJECTED: '❌', SUSPENDED: '⏸' };
  await render(ctx, title, [
    ...items.map((s) => [btn(`${icon[s.status]} ${s.name} · ${t(ctx, regionKey(s.region))}`, `a:shop:${s.id}`)]),
    pager(`a:${kind}`, page, PAGE, total),
    [btn(t(ctx, 'btn.home'), 'sec:admin')],
  ]);
}

async function shopCard(ctx: Ctx, id: string) {
  const { shop, sameTaxId } = await shopDetails(ctx.deps.db, ctx.access, id);
  const can = ctx.access.permissions;
  const { owner } = shop;
  const doc = shop.documents[0];
  const lines: [TextKey, string][] = [
    ['field.status', t(ctx, `status.${shop.status}`)],
    ['field.owner', [owner.firstName, owner.lastName, owner.username && `@${owner.username}`].filter(Boolean).join(' ')],
    ['field.phone', shop.phone],
    ['field.region', t(ctx, regionKey(shop.region))],
    ['field.address', shop.address],
    ['field.hours', `${formatHours(shop.opensAt, shop.closesAt)}, ${t(ctx, daysKey(shop.workDays))}`],
    ['field.taxId', shop.taxId],
    ['field.submitted', formatDateTime(shop.submittedAt)],
  ];
  if (doc?.expiresOn) lines.push(['field.docExpires', formatDate(doc.expiresOn)]);
  if (shop.status === 'REJECTED' || shop.status === 'SUSPENDED') {
    const reason = reasonOf(shop);
    lines.push(['adm.reasonLabel', typeof reason === 'string' ? reason : t(ctx, reason.t)]);
  }
  const text = [
    `<b>🏪 ${escapeHtml(shop.name)}</b>\n`,
    ...lines.map(([key, value]) => `${html(ctx, key)}: ${escapeHtml(value)}`),
    ...(sameTaxId ? [`\n${html(ctx, 'admin.duplicateTax', { count: sameTaxId })}`] : []),
  ].join('\n');
  const pending = shop.status === 'PENDING' && can.has('shops.review');
  await render(ctx, text, [
    [can.has('shops.review') && btn(t(ctx, 'admin.document'), `a:doc:${id}`), link(t(ctx, 'admin.location'), mapUrl(shop))],
    [pending && btn(t(ctx, 'admin.approve'), `a:ok:${id}`), pending && btn(t(ctx, 'admin.reject'), `a:rej:${id}`)],
    [
      shop.status === 'APPROVED' && can.has('shops.suspend') && btn(t(ctx, 'admin.suspend'), `a:sus:${id}`),
      shop.status === 'SUSPENDED' && can.has('shops.suspend') && btn(t(ctx, 'admin.resume'), `a:res:${id}`),
    ],
    backHome(ctx, shop.status === 'PENDING' ? 'a:pending:0' : 'a:shops:0', 'sec:admin'),
  ]);
}

async function bookList(ctx: Ctx, page: number) {
  const { items, total } = await listBooks(ctx.deps.db, ctx.access, { status: 'PENDING' }, page, PAGE);
  await render(ctx, html(ctx, total ? 'mod.title' : 'mod.empty', { count: total }), [
    ...items.map((b) => [btn(cut([b.title, b.authors[0]?.author.name].filter(Boolean).join(' · '), 60), `a:bk:${b.id}`)]),
    pager('a:bks', page, PAGE, total), [btn(t(ctx, 'btn.home'), 'sec:admin')],
  ]);
}

async function complaintList(ctx: Ctx, page: number) {
  const { items, total } = await complainedBooks(ctx.deps.db, ctx.access, page, PAGE);
  await render(ctx, html(ctx, total ? 'mod.complaintsTitle' : 'mod.complaintsEmpty', { count: total }), [
    ...items.map((b) => [btn(`${cut(b.title, 50)} (${b.count})`, `a:bk:${b.id}`)]), pager('a:cpl', page, PAGE, total), [btn(t(ctx, 'btn.home'), 'sec:admin')],
  ]);
}

async function bookCard(ctx: Ctx, id: string) {
  const { book, offers, complaints, shop, twins } = await bookDetails(ctx.deps.db, ctx.access, id);
  const reason = blockReason(book);
  const text = [
    `<b>${escapeHtml(cut(book.title, 150))}</b>\n${escapeHtml(cut(authorNames(book), 150))}`,
    [`${html(ctx, 'field.status')}: ${t(ctx, `bstatus.${book.status}`)}`, escapeHtml(categoryName(book.category, ctx.lang)), bookFacts(ctx, book),
      shop && `${html(ctx, 'mod.addedBy')}: ${escapeHtml(shop.name)}`].filter(Boolean).join('\n'),
    book.status === 'BLOCKED' && `${html(ctx, 'adm.reasonLabel')}: ${escapeHtml(typeof reason === 'string' ? reason : t(ctx, reason.t))}`,
    offers.length > 0 && offers.slice(0, 5).map((o) => `🏪 ${escapeHtml(cut(o.shop.name, 40))}: ${formatSom(o.salePrice ?? o.price)}, ${conditionText(ctx, o)}`).join('\n'),
    complaints.length > 0 && complaints.slice(0, 5).map((c) => `⚠️ ${t(ctx, `complaint.${c.reason}`)}${c.note ? `: ${escapeHtml(cut(c.note, 80))}` : ''}`).join('\n'),
    twins.length > 0 && html(ctx, 'mod.twins', { count: twins.length }),
  ].filter(Boolean).join('\n\n');
  await renderPhoto(ctx, book.coverImageId, text, [
    [book.status === 'PENDING' && btn(t(ctx, 'admin.approve'), `a:bok:${book.id}`), (book.status === 'PENDING' || book.status === 'ACTIVE') && btn(t(ctx, 'mod.block'), `a:bbl:${book.id}`)],
    [book.status === 'BLOCKED' && btn(t(ctx, 'mod.unblock'), `a:bun:${book.id}`)], [complaints.length > 0 && btn(t(ctx, 'mod.closeComplaints'), `a:bcl:${book.id}`)],
    backHome(ctx, 'a:bks:0', 'sec:admin'),
  ]);
}

async function auditPage(ctx: Ctx, page: number) {
  requirePermission(ctx.access, 'audit.view');
  const { items, total } = await listAudit(ctx.deps.db, page, 10);
  const rows = items.map((r) => {
    const who = r.actor ? [r.actor.firstName, r.actor.lastName].filter(Boolean).join(' ') : t(ctx, 'adm.system');
    return `${formatDateTime(r.createdAt)} · <code>${r.action}</code>\n${escapeHtml(who)}${r.reason ? `: ${escapeHtml(r.reason.slice(0, 120))}` : ''}`;
  });
  await render(ctx, total ? `${html(ctx, 'admin.auditTitle')}\n\n${rows.join('\n\n')}` : html(ctx, 'admin.auditEmpty'), [
    pager('a:audit', page, 10, total),
    [btn(t(ctx, 'btn.home'), 'sec:admin')],
  ]);
}

async function askNote(ctx: Ctx, data: NoteData, error?: AppError) {
  const { db } = ctx.deps;
  const userId = ctx.access.user.id;
  const value = { step: 'note', data: data as unknown as Prisma.InputJsonValue, active: true };
  await db.formDraft.upsert({ where: { userId_form: { userId, form: NOTE } }, create: { userId, form: NOTE, ...value }, update: value });
  const isBook = data.action === 'block';
  const question = isBook ? html(ctx, 'mod.blockWrite') : data.action === 'reject' ? html(ctx, 'admin.rejectWrite')
    : html(ctx, 'admin.suspendAsk', { name: (await shopDetails(db, ctx.access, data.id)).shop.name });
  await render(ctx, `${error ? `⚠️ ${html(ctx, error.key, error.params)}\n\n` : ''}${question}`, [[btn(t(ctx, 'btn.cancel'), `a:${isBook ? 'bk' : 'shop'}:${data.id}`)]]);
}

export const dropNote = (ctx: Ctx) => ctx.deps.db.formDraft.deleteMany({ where: { userId: ctx.access.user.id, form: NOTE } });

/** Sabab kutilayotgan bo'lsa, yozilgan matnni shu amalga ishlatadi. */
export async function adminInput(ctx: Ctx): Promise<boolean> {
  const { db } = ctx.deps;
  const row = await db.formDraft.findUnique({ where: { userId_form: { userId: ctx.access.user.id, form: NOTE } } });
  if (!row) return false;
  const data = row.data as unknown as NoteData;
  const note = ctx.message?.text ?? '';
  try {
    if (data.action === 'block') await blockBook(db, ctx.access, data.id, 'other', note);
    else if (data.action === 'reject') await rejectShop(db, ctx.access, data.id, 'other', note);
    else await suspendShop(db, ctx.access, data.id, note);
  } catch (error) {
    if (!(error instanceof Failure)) throw error;
    if (error.key === 'err.reason') {
      await askNote(ctx, data, error);
      return true;
    }
    if (error.key !== 'err.stateChanged' && error.key !== 'err.bookChanged') {
      await dropNote(ctx);
      throw error;
    }
  }
  await dropNote(ctx);
  await (data.action === 'block' ? bookCard : shopCard)(ctx, data.id);
  return true;
}

export async function adminCallback(ctx: Ctx, action: string, id: string, extra: string) {
  const { db, config } = ctx.deps;
  if (!ctx.access.isStaff) throw notFound();
  const page = Number(id);
  const confirm = async (key: TextKey, rows: (name: string) => Row[]) => {
    const { shop } = await shopDetails(db, ctx.access, id);
    await render(ctx, html(ctx, key, { name: shop.name }), [...rows(shop.name), [btn(t(ctx, 'btn.cancel'), `a:shop:${id}`)]]);
  };
  /** Boshqa xodim ulgurgan bo'lsa, ogohlantirib yangi holatni ko'rsatadi. */
  const act = async (run: () => Promise<unknown>, done: TextKey, show: (c: Ctx, id: string) => Promise<void> = shopCard) => {
    try {
      await run();
      ctx.toast = { text: t(ctx, done), alert: false };
    } catch (error) {
      if (!(error instanceof Failure) || (error.key !== 'err.stateChanged' && error.key !== 'err.bookChanged')) throw error;
      ctx.toast = { text: t(ctx, error.key), alert: true };
    }
    ctx.access = await freshAccess(ctx);
    await show(ctx, id);
  };
  switch (action) {
    case 'pending':
    case 'shops':
      return shopList(ctx, action, page);
    case 'audit':
      return auditPage(ctx, page);
    case 'shop':
      return shopCard(ctx, id);
    case 'doc': {
      const file = await shopCertificate(db, ctx.access, id);
      const { body, isPhoto } = await documentForChat(config.UPLOAD_DIR, file);
      const options = { protect_content: true, reply_markup: { inline_keyboard: [[btn(t(ctx, 'btn.close'), 'close')]] } };
      if (isPhoto) await ctx.replyWithPhoto(new InputFile(body, 'guvohnoma.jpg'), options);
      else await ctx.replyWithDocument(new InputFile(body, 'guvohnoma.pdf'), options);
      return;
    }
    case 'ok':
      return confirm('admin.approveAsk', () => [[btn(t(ctx, 'admin.approveYes'), `a:okc:${id}`)]]);
    case 'okc':
      return act(() => approveShop(db, ctx.access, id), 'done.approved');
    case 'rej':
      return confirm('admin.rejectAsk', () => REJECT_CODES.map((c) => [btn(t(ctx, reasonKey(c)), `a:rr:${id}:${c}`)]));
    case 'rr':
      if (!isRejectCode(extra)) break;
      if (extra === 'other') {
        requirePermission(ctx.access, 'shops.review');
        return askNote(ctx, { id, action: 'reject' });
      }
      return act(() => rejectShop(db, ctx.access, id, extra), 'done.rejected');
    case 'sus':
      requirePermission(ctx.access, 'shops.suspend');
      return askNote(ctx, { id, action: 'suspend' });
    case 'res':
      return confirm('admin.resumeAsk', () => [[btn(t(ctx, 'admin.resumeYes'), `a:resc:${id}`)]]);
    case 'resc':
      return act(() => resumeShop(db, ctx.access, id), 'done.resumed');
    case 'bks':
      return bookList(ctx, page);
    case 'cpl':
      return complaintList(ctx, page);
    case 'bk':
      return bookCard(ctx, id);
    case 'bok':
      return act(async () => {
        if (!(await approveBooks(db, ctx.access, [id]))) throw new Failure('err.bookChanged');
      }, 'done.bookApproved', bookCard);
    case 'bbl': {
      const { book } = await bookDetails(db, ctx.access, id);
      return render(ctx, html(ctx, 'mod.blockAsk', { title: book.title }), [
        ...BLOCK_CODES.map((c) => [btn(t(ctx, blockKey(c)), `a:bbr:${id}:${c}`)]), [btn(t(ctx, 'btn.cancel'), `a:bk:${id}`)],
      ]);
    }
    case 'bbr':
      if (!isBlockCode(extra)) break;
      if (extra === 'other') {
        requirePermission(ctx.access, 'books.review');
        return askNote(ctx, { id, action: 'block' });
      }
      return act(() => blockBook(db, ctx.access, id, extra), 'done.bookBlocked', bookCard);
    case 'bun':
      return act(() => unblockBook(db, ctx.access, id), 'done.bookApproved', bookCard);
    case 'bcl':
      return act(() => closeComplaints(db, ctx.access, id), 'done.complaintsClosed', bookCard);
  }
  throw new Failure('err.expiredButton');
}

import { Bot, type BotConfig } from 'grammy';
import {
  acceptInvite, acceptReferral, acceptShopInvite, formatDate, isBlocked, isForever, myShop, connectChannel, enqueue, activeForm, APPLICATION_FORM, AppError, gateStaff, getDraft, getSettings, loadAccess, loseChannel, openPost, openSource, pauseForms, readTarget, rememberSource, roleKey, setForm, setLanguage, setSection, upsertUser,
} from '@kb/core';
import { langOrder, LANGS, type LangCode, type TextKey } from '@kb/i18n';
import { adminCallback, adminInput, dropNote } from './admin.ts';
import { ADD_FORM, addInput, keepsForm, OFFER_FORM, offerInput } from './books.ts';
import { buyerCallback, buyerInput, complaintForm, complaintInput, inlineResults, showBook, showCollection } from './catalog.ts';
import { type Ctx, type Deps, html, t } from './context.ts';
import { adsCallback, LIST_FORM, listInput } from './growth.ts';
import { buyerShop, buyerShops, chooseLanguage, chooseSection, home, openSection, showOffer } from './menus.ts';
import { replyWithApp } from './commands.ts';
import { openOrderLink, TRADE_FORMS, tradeCallback, tradeInput } from './orders.ts';
import { prompt, sellerCallback, sellerInput } from './seller.ts';
import { removeReplyKeyboard } from './ui.ts';
import { freshAccess, loginInput, logout } from './login.ts';
import { shopKeyInput } from './shop-key.ts';
import { publicCallback } from './public.ts';
import { searchMyBooks, storeCallback, storeInput } from './store.ts';
import { superCallback, superInput } from './super.ts';

/** Ariza savollariga javob beradigan tugmalar: ular bosilganda ariza to'xtamaydi. */
const APPLICATION_ACTIONS = new Set(['apply', 'edit', 'reg', 'hrs', 'days', 'submit']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Bir foydalanuvchidan 10 soniyada 25 tadan ko'p yangilanish kelsa, ortig'i tashlanadi. */
function createLimiter(limit = 25, windowMs = 10_000) {
  const seen = new Map<number, { count: number; until: number }>();
  return (id: number): number => {
    const now = Date.now();
    if (seen.size > 10_000) for (const [key, value] of seen) if (value.until < now) seen.delete(key);
    const entry = seen.get(id);
    if (!entry || entry.until < now) {
      seen.set(id, { count: 1, until: now + windowMs });
      return 0;
    }
    entry.count += 1;
    return Math.max(0, entry.count - limit);
  };
}

export function createBot(deps: Deps, botInfo?: BotConfig<Ctx>['botInfo']) {
  const { db, config, texts, log } = deps;
  const bot = new Bot<Ctx>(config.BOT_TOKEN, botInfo ? { botInfo } : undefined);
  const overLimit = createLimiter();

  bot.catch(({ error, ctx }) => {
    log.error({ err: error, updateId: ctx.update.update_id }, 'Bot yangilanishi bajarilmadi');
  });

  const inChat = bot.filter((ctx) => ctx.chat?.type === 'private' && Boolean(ctx.from) && !ctx.from!.is_bot);

  inChat.use(async (ctx, next) => {
    if (!ctx.message && !ctx.callbackQuery) return;
    const excess = overLimit(ctx.from!.id);
    if (excess > 1) return;
    const { count } = await db.processedUpdate.createMany({ data: { updateId: BigInt(ctx.update.update_id) }, skipDuplicates: true });
    if (!count) return;
    ctx.deps = deps;
    ctx.lang = langOrder(ctx.from!.language_code)[0]!;
    try {
      await texts.load();
      const user = await upsertUser(db, ctx.from!, config.SUPERADMIN_TELEGRAM_ID);
      const raw = await loadAccess(db, user.id);
      ctx.access = gateStaff(raw, Boolean(config.ADMIN_LOGIN_HASH));
      ctx.lang = user.language ?? ctx.lang;
      const settings = await getSettings(db);
      ctx.brand = settings.brandName;
      if (excess) ctx.toast = { text: t(ctx, 'err.tooMany'), alert: true };
      else if (isBlocked(user) && !raw.isStaff) {
        // Bloklangan odam sababini va muddatini ko'radi, boshqa hech narsa ishlamaydi.
        const reason = user.blockReason ?? '—';
        const text = isForever(user.blockedUntil!) ? html(ctx, 'err.blockedForever', { reason }) : html(ctx, 'err.blocked', { reason, date: formatDate(user.blockedUntil!) });
        if (ctx.callbackQuery) ctx.toast = { text: text.replace(/<[^>]+>/g, ''), alert: true };
        else await ctx.reply(text, { parse_mode: 'HTML' });
      } else if (settings.maintenance && !raw.isStaff) {
        if (ctx.callbackQuery) ctx.toast = { text: t(ctx, 'maintenance'), alert: true };
        else await ctx.reply(html(ctx, 'maintenance'), { parse_mode: 'HTML' });
      } else await next();
    } catch (error) {
      await explain(ctx, error);
    } finally {
      // Har bosilgan tugma javob oladi, yuklanish belgisi osilib qolmaydi.
      if (ctx.callbackQuery) {
        await ctx.answerCallbackQuery(ctx.toast ? { text: ctx.toast.text.slice(0, 200), show_alert: ctx.toast.alert } : undefined).catch(() => {});
      }
    }
  });

  async function explain(ctx: Ctx, error: unknown) {
    const known = error instanceof AppError;
    if (!known) log.error({ err: error, updateId: ctx.update.update_id }, 'Bot yangilanishi bajarilmadi');
    const key = known ? error.key : 'err.server';
    const params = known ? { ...error.params } : {};
    if (key === 'err.incomplete') params['field'] = t(ctx, `field.${params['field']}` as TextKey);
    if (ctx.callbackQuery) ctx.toast = { text: t(ctx, key, params), alert: true };
    else await ctx.reply(html(ctx, key, params), { parse_mode: 'HTML' });
    if (known && ctx.access) await home(ctx);
  }

  inChat.command('start', async (ctx) => {
    await dropNote(ctx);
    const draft = await getDraft(db, ctx.access.user.id);
    if (draft?.active && (draft.step === 'phone' || draft.step === 'location')) await removeReplyKeyboard(ctx);
    await pauseForms(db, ctx.access.user.id);
    if (await openDeepLink(ctx, ctx.match.trim())) return;
    if (!ctx.access.user.language) return chooseLanguage(ctx);
    if (ctx.access.user.lastSection) return home(ctx);
    return chooseSection(ctx);
  });

  bot.on('inline_query', async (ctx) => {
    const { from, query, offset } = ctx.inlineQuery;
    if (overLimit(from.id)) return;
    await texts.load();
    const user = await db.user.findUnique({ where: { telegramId: BigInt(from.id) } });
    const lang = user?.language ?? langOrder(from.language_code)[0]!;
    const closed = (await getSettings(db)).maintenance;
    const { results, next } = closed ? { results: [], next: '' } : await inlineResults(deps, lang, ctx.me.username ?? '', query.trim(), Number(offset) || 0);
    await ctx.answerInlineQuery(results, { cache_time: 30, is_personal: true, next_offset: next });
  });

  inChat.command('lang', (ctx) => chooseLanguage(ctx));
  // Doimiy menyu buyruqlari: bir bosishda kerakli joy.
  inChat.command('buy', async (ctx) => { await pauseForms(db, ctx.access.user.id); await openSection(ctx, 'buyer'); });
  inChat.command('sell', async (ctx) => { await pauseForms(db, ctx.access.user.id); await openSection(ctx, 'seller'); });
  inChat.command('orders', (ctx) => replyWithApp(ctx, 'cmd.ordersText', 'buyer/orders'));
  inChat.command('cart', (ctx) => replyWithApp(ctx, 'cmd.cartText', 'buyer/cart'));
  inChat.command('help', (ctx) => replyWithApp(ctx, 'cmd.helpText', 'buyer'));

  // Do'kon botni kanaliga admin qilganda kanal o'zi ulanadi, huquq olinganda postlar to'xtaydi.
  bot.on('my_chat_member', async (ctx) => {
    const { chat, from, new_chat_member: member } = ctx.myChatMember;
    if (chat.type === 'private') {
      await db.user.updateMany({ where: { telegramId: BigInt(from.id) }, data: { botBlockedAt: member.status === 'kicked' ? new Date() : null } });
      return;
    }
    if (chat.type !== 'channel') return;
    if (member.status !== 'administrator' || !member.can_post_messages) return loseChannel(db, chat.id);
    const user = await db.user.findUnique({ where: { telegramId: BigInt(from.id) } });
    if (user && (await connectChannel(db, user.id, { id: chat.id, title: chat.title, username: chat.username })) === 'stranger') await enqueue(db, [user.id], { key: 'notify.channelStranger', params: {} });
  });

  const OPEN: Record<string, (ctx: Ctx, id: string) => Promise<void>> = { shop: buyerShop, book: showBook, collection: showCollection };
  async function openPage(ctx: Ctx, kind: string, id: string) {
    const { user } = ctx.access;
    if (!user.language) await setLanguage(db, user.id, ctx.lang);
    await setSection(db, user.id, 'buyer');
    user.lastSection = 'buyer';
    await OPEN[kind]!(ctx, id);
    return true;
  }

  /** Havola bo'lim tanlash ekranini chetlab, kerakli sahifani ochadi. */
  async function openDeepLink(ctx: Ctx, payload: string): Promise<boolean> {
    const [, kind = '', value = ''] = /^([a-z]+)(?:_(.+))?$/.exec(payload) ?? [];
    const { user } = ctx.access;
    if (kind === 'src' && value) {
      // Bot bilan oldin tanishgan odam reklama keltirgan yangi odam hisoblanmaydi.
      if (!user.language) await rememberSource(db, user.id, value.toLowerCase());
      const page = readTarget(await openSource(db, value.toLowerCase()));
      return page ? openPage(ctx, page.kind, page.id) : false;
    }
    if (kind === 'ref' && UUID.test(value)) {
      await acceptReferral(db, user, value);
      return false;
    }
    if (kind === 'post' && UUID.test(value)) {
      const post = await openPost(db, user.id, value);
      return post ? openPage(ctx, 'book', post.bookId) : false;
    }
    if (kind === 'col' && UUID.test(value)) return openPage(ctx, 'collection', value);
    const known = kind === 'seller' || kind === 'buyer' || ((kind === 'shop' || kind === 'book' || kind === 'order') && UUID.test(value)) || ((kind === 'inv' || kind === 'team') && value);
    if (!known) return false;
    if (!user.language) await setLanguage(db, user.id, ctx.lang);
    if (kind === 'team') {
      const joined = await acceptShopInvite(db, user, value);
      await ctx.reply(html(ctx, 'team.joined', { shop: joined.shop, role: t(ctx, `team.${joined.role}`) }), { parse_mode: 'HTML' });
      await openSection(ctx, 'seller');
    } else if (kind === 'inv') {
      const role = await acceptInvite(db, ctx.access, value);
      ctx.access = await freshAccess(ctx);
      await ctx.reply(html(ctx, 'staff.joined', { role: t(ctx, roleKey(role)) }), { parse_mode: 'HTML' });
      await openSection(ctx, 'admin');
    } else if (kind === 'order') {
      user.lastSection = await openOrderLink(ctx, value);
      await setSection(db, user.id, user.lastSection);
    } else if (kind === 'shop' || kind === 'book') await openPage(ctx, kind, value);
    else await openSection(ctx, kind);
    return true;
  }

  inChat.on('callback_query:data', async (ctx) => {
    const [scope = '', a = '', b = '', c = ''] = ctx.callbackQuery.data.split(':');
    const userId = ctx.access.user.id;
    if (scope === 'close') {
      await ctx.deleteMessage().catch(() => {});
      return;
    }
    if (scope === 'offer') return showOffer(ctx, Number(a));
    if (scope === 'ads') return adsCallback(ctx, a, b);
    await dropNote(ctx);
    if (scope !== 's' || !(keepsForm(a) || APPLICATION_ACTIONS.has(a))) await pauseForms(db, userId);

    if (scope === 'lang' && a) {
      if (!(LANGS as readonly string[]).includes(a)) throw new AppError('err.expiredButton');
      ctx.lang = a as LangCode;
      await setLanguage(db, userId, ctx.lang);
      ctx.toast = { text: t(ctx, 'done.lang'), alert: false };
      return home(ctx);
    }
    if (scope === 'lang') return chooseLanguage(ctx);
    if (scope === 'sw') return chooseSection(ctx);
    if (scope === 'home') return home(ctx);
    if (scope === 'sec') return openSection(ctx, a);
    if (scope === 'b' && a === 'shops') return buyerShops(ctx, Number(b));
    if (scope === 'b' && a === 'shop') return buyerShop(ctx, b);
    if (scope === 'p') return publicCallback(ctx, a, b);
    if (scope === 'm') return storeCallback(ctx, a, b, c);
    if (scope === 'z') {
      if (!ctx.access.isSuperadmin) throw new AppError('err.expiredButton');
      return superCallback(ctx, a, b, c, ctx.callbackQuery.data.split(':')[4] ?? '');
    }
    if (scope === 'b') return buyerCallback(ctx, a, b, c);
    if (scope === 'o') return tradeCallback(ctx, a, b, c);
    if (scope === 's') return sellerCallback(ctx, a, ctx.callbackQuery.data.slice(`s:${a}:`.length));
    if (scope === 'a' && a === 'logout') return logout(ctx);
    if (scope === 'a') return adminCallback(ctx, a, b, c);
    throw new AppError('err.expiredButton');
  });

  inChat.on('message', async (ctx) => {
    if (!ctx.access.user.language) return chooseLanguage(ctx);
    if (await loginInput(ctx)) return;
    if (await shopKeyInput(ctx)) return;
    if (await storeInput(ctx)) return;
    if (ctx.access.isSuperadmin && (await superInput(ctx))) return;
    if (ctx.access.isStaff && (await adminInput(ctx))) return;
    const userId = ctx.access.user.id;
    const form = await activeForm(db, userId);
    if (form?.form === APPLICATION_FORM) {
      const draft = (await getDraft(db, userId))!;
      return draft.step === 'review' ? prompt(ctx, draft) : sellerInput(ctx, draft);
    }
    if (form?.form === ADD_FORM) return addInput(ctx, form);
    if (form?.form === OFFER_FORM) return offerInput(ctx, form);
    if (form?.form === LIST_FORM) return listInput(ctx);
    if (form && TRADE_FORMS.has(form.form)) return tradeInput(ctx, form);
    if (form?.form === complaintForm) return complaintInput(ctx, (form.data as { bookId: string }).bookId);
    // Formadan tashqarida yozilgan matn: do'kon egasida o'z kitoblaridan qidiruv, eski sotuvchi menyusida kitob qo'shish, qolganlarda qidiruv.
    const mine = ctx.access.user.lastSection === 'seller' ? await myShop(db, userId) : null;
    if (mine?.role === 'OWNER' && ctx.message.text && !ctx.message.text.startsWith('/') && (await db.storeAccount.count({ where: { shopId: mine.shop.id } }))) {
      return searchMyBooks(ctx, ctx.message.text);
    }
    const shop = mine && mine.role !== 'CLERK' ? mine.shop : null;
    if (shop && (shop.status === 'PENDING' || shop.status === 'APPROVED') && !ctx.message.text?.startsWith('/')) {
      await setForm(db, userId, ADD_FORM, 'find', {});
      return addInput(ctx, { step: 'find', data: {}, active: true });
    }
    if (!(await buyerInput(ctx))) await home(ctx);
  });

  return bot;
}

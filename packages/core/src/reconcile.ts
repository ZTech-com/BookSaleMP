import { z } from 'zod';
import type { PayAccount, Prisma, PrismaClient, ReconcileStatus } from '@kb/db';
import { decrypt } from './crypto.ts';
import { financeStaff } from './finance.ts';
import { startOfToday, tashkentNow } from './format.ts';
import { formatSom } from './offers.ts';
import { enqueue } from './outbox.ts';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const PAGE = 50;

// Payme Subscribe API, receipts.get_all: https://developer.help.paycom.uz/metody-subscribe-api/receipts.get_all
const receipt = z.object({
  _id: z.string(), create_time: z.number(), state: z.number(), amount: z.number().int(), account: z.array(z.object({ name: z.string(), value: z.union([z.string(), z.number()]) })).nullish(),
});
const reply = z.object({ result: z.array(receipt).optional(), error: z.object({ code: z.number() }).optional() });
type Receipt = z.infer<typeof receipt>;
/** Hujjatdagi chek holati: 4 = to'langan. */
const PAID = 4;

async function receipts(account: PayAccount, key: Buffer, from: number, to: number, post: typeof fetch): Promise<Receipt[]> {
  const all: Receipt[] = [];
  for (let offset = 0; offset < 20_000; offset += PAGE) {
    const res = await post('https://checkout.paycom.uz/api', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Auth': `${account.merchantId}:${decrypt(account.secretEnc, key)}` },
      body: JSON.stringify({ id: offset + 1, method: 'receipts.get_all', params: { count: PAGE, from, to, offset } }), signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { result, error } = reply.parse(await res.json());
    if (!result) throw new Error(`Payme ${error?.code ?? 'javobsiz'}`);
    all.push(...result);
    if (result.length < PAGE) return all;
  }
  throw new Error('Juda ko‘p chek');
}

interface Diff {
  code: string;
  ours: string | null;
  theirs: string | null;
}
const orderIdOf = (r: Receipt) => String(r.account?.find((a) => a.name === 'order_id')?.value ?? '');

/** Bir do'konning bir kunlik to'lovlarini Payme dagi cheklar bilan buyurtma raqami va summa bo'yicha solishtiradi. */
async function comparePayme(db: PrismaClient, account: PayAccount, key: Buffer, from: Date, to: Date, post: typeof fetch) {
  // Yarim tundagi to'lov ikki tomonda boshqa kunga tushishi mumkin, shuning uchun qidiruv oralig'i bir soat kengroq.
  const theirsAll = (await receipts(account, key, from.getTime() - HOUR, to.getTime() + HOUR, post)).filter((r) => r.state === PAID);
  const mine = await db.payment.findMany({ where: { accountId: account.id, sandbox: false, state: 'PAID', externalTime: { gte: new Date(from.getTime() - DAY), lt: new Date(to.getTime() + DAY) } }, include: { order: { select: { code: true } } } });
  const ours = mine.filter((p) => p.externalTime >= from && p.externalTime < to);
  const theirs = theirsAll.filter((r) => r.create_time >= from.getTime() && r.create_time < to.getTime());
  const same = (code: string, amount: bigint) => (r: Receipt) => orderIdOf(r) === code && BigInt(r.amount) === amount;
  const diffs: Diff[] = [
    ...ours.filter((p) => !theirsAll.some(same(p.order!.code, p.amount))).map((p) => ({ code: p.order!.code, ours: String(p.amount), theirs: null })),
    ...theirs.filter((r) => !mine.some((p) => same(p.order!.code, p.amount)(r))).map((r) => ({ code: orderIdOf(r) || r._id, ours: null, theirs: String(r.amount) })),
  ];
  return { ours: ours.reduce((sum, p) => sum + p.amount, 0n), theirs: theirs.reduce((sum, r) => sum + BigInt(r.amount), 0n), diffs };
}

/**
 * Har kuni soat 6:00 dan keyin kechagi kunni solishtiradi. Payme javob bermasa, kun "solishtirilmadi" bo'lib qoladi va keyingi soatda yana uriniladi.
 * Click uchun bunday so'rov yo'q: uning holat so'rovi hujjatini tasdiqlab bo'lmadi, taxmin bilan yozilmagan.
 */
export async function reconcile(db: PrismaClient, key: Buffer, now = new Date(), post: typeof fetch = fetch): Promise<void> {
  if (tashkentNow(now).minute < 360) return;
  const to = startOfToday(now);
  const from = new Date(to.getTime() - DAY);
  const day = new Date(from.getTime() + 5 * HOUR);
  const accounts = await db.payAccount.findMany({
    where: { provider: 'PAYME', OR: [{ enabled: true }, { payments: { some: { sandbox: false, externalTime: { gte: from, lt: to } } } }], reconciliations: { none: { day, status: { not: 'FAILED' } } } }, include: { shop: true },
  });
  for (const account of accounts) {
    let status: ReconcileStatus = 'FAILED';
    let found: Awaited<ReturnType<typeof comparePayme>> | null = null;
    let details: Prisma.InputJsonValue = [];
    try {
      found = await comparePayme(db, account, key, from, to, post);
      status = found.diffs.length ? 'DIFF' : 'OK';
      details = found.diffs.slice(0, 100) as unknown as Prisma.InputJsonValue;
    } catch (error) {
      // Xato matnida kalit bo'lmaydi: u faqat so'rov sarlavhasida ketadi.
      details = [{ error: String((error as Error).message).slice(0, 200) }];
    }
    const earlier = await db.reconciliation.findUnique({ where: { accountId_day: { accountId: account.id, day } } });
    const data = { status, ours: found?.ours ?? 0n, theirs: found?.theirs ?? null, details };
    await db.reconciliation.upsert({ where: { accountId_day: { accountId: account.id, day } }, create: { accountId: account.id, day, ...data }, update: data });
    if (status === 'DIFF') {
      await enqueue(db, await financeStaff(db), {
        key: 'notify.reconcileDiff', params: { shop: account.shop.name, day: { date: day.toISOString() }, ours: formatSom(found!.ours), theirs: formatSom(found!.theirs), count: found!.diffs.length },
      });
    } else if (status === 'FAILED' && !earlier) await enqueue(db, await financeStaff(db), { key: 'notify.reconcileFailed', params: { shop: account.shop.name, day: { date: day.toISOString() } } });
  }
}

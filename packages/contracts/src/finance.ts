import { z } from 'zod';
import { INVOICE_FILTER_LIST } from './limits.ts';
import { provider } from './trade.ts';

const id = z.uuid();
const when = z.iso.datetime();
const page = z.coerce.number().int().min(0).max(500).default(0);

export const invoice = z.object({
  id, number: z.number(), month: z.string(), amount: z.number(), paid: z.boolean(), late: z.boolean(), dueAt: when, paidAt: when.nullable(), payNote: z.string().nullable(), shop: z.string(),
});
const refund = z.object({ orderId: id, code: z.string(), amount: z.number(), provider, at: when });

/** Kalitlar hech qachon qaytarilmaydi: ilova faqat ular borligini biladi. */
export const payAccount = z.object({
  provider, merchantId: z.string(), serviceId: z.string().nullable(), enabled: z.boolean(), checkedAt: when.nullable(),
  /** To'lov tizimi kabinetiga yoziladigan manzillar. */
  urls: z.array(z.string()), testCode: z.string(), testLink: z.string(),
});
export const shopMoney = z.object({
  debt: z.number(), current: z.number(), bps: z.number(), nextBps: z.number(), freeUntil: when.nullable(),
  /** Superadmin yoqqan to'lov tizimlari. */
  providers: z.array(provider), accounts: z.array(payAccount), invoices: z.array(invoice), refunds: z.array(refund.extend({ docId: z.string().nullable() })),
});
export const accountBody = z.object({ provider, merchantId: z.string().max(60), serviceId: z.string().max(20).default(''), secret: z.string().max(200).default(''), testSecret: z.string().max(200).default('') });
export const accountSwitch = z.object({ provider, enabled: z.boolean() });

export const financeOverview = z.object({
  debt: z.number(), openCount: z.number(), late: z.number(), lateCount: z.number(), current: z.number(), turnover: z.number(), completed: z.number(), online: z.number(), onlineCount: z.number(),
  refunds: z.array(refund.extend({ shop: z.string() })),
  reconciliations: z.array(z.object({
    id, day: z.iso.date(), shop: z.string(), status: z.enum(['OK', 'DIFF', 'FAILED']), ours: z.number(), theirs: z.number().nullable(),
    diffs: z.array(z.object({ code: z.string(), ours: z.number().nullable(), theirs: z.number().nullable() })),
  })),
});
export const invoiceQuery = z.object({ page, filter: z.enum(INVOICE_FILTER_LIST).default('open'), q: z.string().max(60).default('') });
export const invoicePage = z.object({ items: z.array(invoice), total: z.number() });
export const invoicePaidBody = z.object({ paid: z.boolean(), note: z.string().max(300) });
export const commissionBody = z.object({ bps: z.number().int().min(0).max(3000).nullable(), code: z.string().regex(/^\d{6}$/) });

export type InvoiceRow = z.infer<typeof invoice>;
export type ShopMoney = z.infer<typeof shopMoney>;
export type PayAccount = z.infer<typeof payAccount>;
export type Provider = z.infer<typeof provider>;
export type FinanceOverview = z.infer<typeof financeOverview>;

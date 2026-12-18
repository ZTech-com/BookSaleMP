import type { FormDraft, Prisma, PrismaClient, Shop, Tx } from '@kb/db';
import type { TextKey } from '@kb/i18n';
import { AppError } from './errors.ts';
import { DAY_SETS, type DaySet } from './format.ts';

export const REGIONS = ['TAS', 'TO', 'AN', 'BU', 'FA', 'JI', 'QA', 'NW', 'NG', 'SA', 'SI', 'SU', 'XO', 'QR'] as const;
export type Region = (typeof REGIONS)[number];
export const isRegion = (v: string): v is Region => (REGIONS as readonly string[]).includes(v);
export const regionKey = (code: string) => `region.${code}` as TextKey;

export interface ApplicationData {
  name?: string;
  phone?: string;
  region?: Region;
  address?: string;
  location?: { latitude: number; longitude: number };
  hours?: { opensAt: number; closesAt: number };
  days?: number[];
  taxId?: string;
  certificate?: string;
}
export const FIELDS = ['name', 'phone', 'region', 'address', 'location', 'hours', 'days', 'taxId', 'certificate'] as const;
export type Field = (typeof FIELDS)[number];
export type Step = Field | 'review';
export const isField = (v: string): v is Field => (FIELDS as readonly string[]).includes(v);

const STEP_NUMBER: Record<Step, number> = {
  name: 1, phone: 2, region: 3, address: 3, location: 3, hours: 4, days: 4, taxId: 5, certificate: 5, review: 5,
};
export const stepNumber = (step: Step) => STEP_NUMBER[step];

export const firstMissing = (data: ApplicationData): Field | undefined => FIELDS.find((f) => data[f] === undefined);

export interface Draft {
  step: Step;
  data: ApplicationData;
  active: boolean;
}

export const APPLICATION_FORM = 'shop_application';
const FORM = APPLICATION_FORM;
const toDraft = (row: FormDraft): Draft => ({ step: row.step as Step, data: row.data as ApplicationData, active: row.active });

export async function getDraft(db: Tx, userId: string): Promise<Draft | null> {
  const row = await db.formDraft.findUnique({ where: { userId_form: { userId, form: FORM } } });
  return row && toDraft(row);
}

async function writeDraft(db: Tx, userId: string, draft: Draft): Promise<Draft> {
  const value = { step: draft.step, data: draft.data as Prisma.InputJsonValue, active: draft.active };
  const row = await db.formDraft.upsert({
    where: { userId_form: { userId, form: FORM } }, create: { userId, form: FORM, ...value }, update: value,
  });
  return toDraft(row);
}

/** Yangi ariza yoki qaytarilgan arizani tuzatish. Boshlangan ariza bo'lsa, o'shani davom ettiradi. */
export async function startApplication(db: PrismaClient, userId: string): Promise<Draft> {
  const shop = await db.shop.findUnique({ where: { ownerId: userId }, include: { documents: { where: { isCurrent: true } } } });
  if (shop && shop.status !== 'REJECTED') throw new AppError('err.shopExists');
  const existing = await getDraft(db, userId);
  if (existing) return writeDraft(db, userId, { ...existing, active: true });
  if (shop) return writeDraft(db, userId, { step: 'review', data: fromShop(shop, shop.documents[0]?.fileId), active: true });
  return writeDraft(db, userId, { step: 'name', data: {}, active: true });
}

function fromShop(s: Shop, certificate?: string): ApplicationData {
  return {
    name: s.name, phone: s.phone, region: s.region as Region, address: s.address,
    location: { latitude: s.latitude, longitude: s.longitude }, hours: { opensAt: s.opensAt, closesAt: s.closesAt },
    days: s.workDays, taxId: s.taxId, ...(certificate ? { certificate } : {}),
  };
}

export const dropDraft = (db: Tx, userId: string) => db.formDraft.deleteMany({ where: { userId, form: FORM } });

export async function openField(db: PrismaClient, userId: string, step: Step): Promise<Draft> {
  const draft = await getDraft(db, userId);
  if (!draft) throw new AppError('err.expiredButton');
  return writeDraft(db, userId, { ...draft, step: step === 'review' ? (firstMissing(draft.data) ?? 'review') : step, active: true });
}

export async function saveField<F extends Field>(db: PrismaClient, userId: string, field: F, value: NonNullable<ApplicationData[F]>): Promise<Draft> {
  const draft = await getDraft(db, userId);
  if (!draft || draft.step !== field) throw new AppError('err.expiredButton');
  const data = { ...draft.data, [field]: value };
  return writeDraft(db, userId, { data, step: firstMissing(data) ?? 'review', active: true });
}

const clean = (text: string) => text.replace(/\s+/g, ' ').trim();

export function parseName(text: string): string {
  const name = clean(text);
  if (name.length < 2 || name.length > 80) throw new AppError('err.name');
  return name;
}

export function parsePhone(text: string): string {
  const digits = text.replace(/\D/g, '');
  const full = digits.length === 9 ? `998${digits}` : digits;
  if (!/^[+\d\s()-]+$/.test(text.trim()) || !/^998\d{9}$/.test(full)) throw new AppError('err.phone');
  return `+${full}`;
}

export function parseAddress(text: string): string {
  const address = clean(text);
  if (address.length < 10 || address.length > 300) throw new AppError('err.address');
  return address;
}

export function parseLocation(latitude: number, longitude: number) {
  if (latitude < 37.1 || latitude > 45.7 || longitude < 55.9 || longitude > 73.2) throw new AppError('err.locationOutside');
  return { latitude, longitude };
}

export function parseHours(text: string) {
  const m = /^\s*(\d{1,2})(?:[:.](\d{2}))?\s*[-–—]\s*(\d{1,2})(?:[:.](\d{2}))?\s*$/.exec(text);
  const [h1, m1, h2, m2] = [m?.[1], m?.[2] ?? 0, m?.[3], m?.[4] ?? 0].map(Number) as [number, number, number, number];
  const opensAt = h1 * 60 + m1;
  const closesAt = h2 * 60 + m2;
  if (!m || m1 > 59 || m2 > 59 || closesAt > 1440 || opensAt >= closesAt) throw new AppError('err.hours');
  return { opensAt, closesAt };
}

export function parseDays(code: string): number[] {
  if (!Object.hasOwn(DAY_SETS, code)) throw new AppError('err.expiredButton');
  return [...DAY_SETS[code as DaySet]];
}

export function parseTaxId(text: string): string {
  const digits = text.replace(/[\s-]/g, '');
  if (!/^(\d{9}|\d{14})$/.test(digits)) throw new AppError('err.taxId');
  return digits;
}

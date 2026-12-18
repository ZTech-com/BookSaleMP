import type { BookCover, DeliveryMethod, DeliveryTariff, PrismaClient, Tx } from '@kb/db';
import { type Access, requirePermission } from './access.ts';
import { audit } from './audit.ts';
import { AppError } from './errors.ts';

export const METHODS = ['PICKUP', 'COURIER', 'YANDEX', 'BTS', 'EMU', 'UZPOST'] as const satisfies readonly DeliveryMethod[];
export type Carrier = Exclude<DeliveryMethod, 'PICKUP'>;

/** Vazn kiritilmagan kitob bet soni va muqovasidan taxmin qilinadi (gramm). Kartada bet soni bo'lmasa, o'rtacha 300 bet. */
export const estimateWeight = (book: { pages: number | null; cover: BookCover | null }) =>
  Math.round((book.pages ?? 300) * 1.3) + (book.cover === 'SOFT' ? 40 : 200);

/** Birinchi kilogramm bazaviy narxda, keyingi har boshlangan kilogramm qo'shimcha. */
export const tariffPrice = (tariff: Pick<DeliveryTariff, 'basePrice' | 'perKg'>, grams: number) =>
  Number(tariff.basePrice) + Number(tariff.perKg) * Math.max(0, Math.ceil(grams / 1000) - 1);

export interface DeliveryOption {
  method: DeliveryMethod;
  fee: number;
  daysMin: number;
  daysMax: number;
}

/** Do'konning o'z kuryeri faqat o'z viloyatida yuradi. Olib ketish doim bepul. */
export function deliveryOptions(tariffs: DeliveryTariff[], shopRegion: string, region: string | null, grams: number): DeliveryOption[] {
  const carriers = tariffs.filter((x) => x.enabled && x.region === region && (x.method !== 'COURIER' || shopRegion === region));
  return [
    { method: 'PICKUP', fee: 0, daysMin: 0, daysMax: 0 },
    ...carriers.map((x) => ({ method: x.method, fee: tariffPrice(x, grams), daysMin: x.daysMin, daysMax: x.daysMax })).sort((a, b) => a.fee - b.fee),
  ];
}

export async function listTariffs(db: Tx, access: Access) {
  requirePermission(access, 'delivery.edit');
  return db.deliveryTariff.findMany({ orderBy: [{ method: 'asc' }, { region: 'asc' }] });
}

export interface TariffInput {
  method: Carrier;
  /** Bir xil narx bir necha viloyatga birdan yoziladi. */
  regions: string[];
  basePrice: number;
  perKg: number;
  daysMin: number;
  daysMax: number;
  enabled: boolean;
}

export async function saveTariffs(db: PrismaClient, access: Access, { method, regions, ...input }: TariffInput): Promise<void> {
  requirePermission(access, 'delivery.edit');
  if (input.daysMax < input.daysMin) throw new AppError('err.days');
  const data = { ...input, basePrice: BigInt(input.basePrice), perKg: BigInt(input.perKg) };
  await db.$transaction(async (tx) => {
    for (const region of new Set(regions))
      await tx.deliveryTariff.upsert({ where: { method_region: { method, region } }, create: { method, region, ...data }, update: data });
    await audit(tx, { actorId: access.user.id, action: 'tariff.save', entity: 'tariff', entityId: method, after: { regions, ...input } });
  });
}

import type { TextKey } from '@kb/i18n';

const dateTime = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Asia/Tashkent', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
});
const dateOnly = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Asia/Tashkent', day: '2-digit', month: '2-digit', year: 'numeric',
});

export const formatDateTime = (d: Date) => dateTime.format(d).replace(',', '');
export const formatDate = (d: Date) => dateOnly.format(d);

const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const formatHours = (opensAt: number, closesAt: number) => `${clock(opensAt)}-${clock(closesAt)}`;

export const DAY_SETS = {
  all: [1, 2, 3, 4, 5, 6, 7],
  monSat: [1, 2, 3, 4, 5, 6],
  monFri: [1, 2, 3, 4, 5],
} as const;
export type DaySet = keyof typeof DAY_SETS;

export const daysKey = (days: readonly number[]): TextKey =>
  days.length >= 7 ? 'days.all' : days.length === 6 ? 'days.monSat' : 'days.monFri';

/** +998901234567 → +998 90 *** ** 67 */
export const maskPhone = (phone: string) => `${phone.slice(0, 4)} ${phone.slice(4, 6)} *** ** ${phone.slice(-2)}`;

/** Toshkent vaqti bilan bugungi kun boshi (UTC+5, yozgi vaqt yo'q). */
export function startOfToday(now = new Date()): Date {
  const shift = 5 * 3_600_000;
  return new Date(Math.floor((now.getTime() + shift) / 86_400_000) * 86_400_000 - shift);
}

/** Do'kon bugun ishlaydi va hali yopilmagan: kitobni bugun olib ketish mumkin. */
export function opensToday(shop: { workDays: readonly number[]; closesAt: number }, now = new Date()): boolean {
  const { day, minute } = tashkentNow(now);
  return shop.workDays.includes(day) && shop.closesAt > minute;
}
/** day: 1 = dushanba ... 7 = yakshanba, minute: yarim tundan boshlab. */
export function tashkentNow(now = new Date()): { day: number; minute: number } {
  const local = new Date(now.getTime() + 5 * 3_600_000);
  return { day: local.getUTCDay() || 7, minute: local.getUTCHours() * 60 + local.getUTCMinutes() };
}

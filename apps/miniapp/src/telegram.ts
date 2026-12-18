interface WebApp {
  initData: string;
  /** t.me/bot?startapp=seller_orders havolasidan keladi. */
  initDataUnsafe?: { start_param?: string };
  colorScheme: 'light' | 'dark';
  onEvent(event: 'themeChanged', cb: () => void): void;
  ready(): void;
  expand(): void;
  close(): void;
  isVersionAtLeast(version: string): boolean;
  BackButton: { show(): void; hide(): void; onClick(cb: () => void): void; offClick(cb: () => void): void };
  openLink(url: string): void;
  openTelegramLink(url: string): void;
  HapticFeedback: { notificationOccurred(type: 'success' | 'error'): void };
}
declare global {
  interface Window {
    Telegram?: { WebApp?: WebApp };
  }
}
export const tg = window.Telegram?.WebApp;
/** Ilova qaysi bo'limda ochilsin: ?s=... yoki havoladagi startapp (seller_orders -> seller/orders). */
export function startPath(): string {
  const raw = new URLSearchParams(location.search).get('s') ?? tg?.initDataUnsafe?.start_param?.replaceAll('_', '/') ?? '';
  return /^(buyer|seller|admin)(\/[a-z0-9-]{1,40}){0,2}$/.test(raw) ? raw : 'buyer';
}
export const hasBackButton = Boolean(tg?.isVersionAtLeast('6.1'));
export const openLink = (url: string) => (tg?.initData ? tg.openLink(url) : window.open(url, '_blank', 'noopener'));

export const shareLink = (url: string, text: string) => {
  const share = `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`;
  return tg?.initData && hasBackButton ? tg.openTelegramLink(share) : openLink(share);
};
/** t.me havolasi Telegramning o'zida ochiladi. */
export const openTelegram = (url: string) => (tg?.initData && hasBackButton ? tg.openTelegramLink(url) : openLink(url));
/** Skaner kodni o'qiganda yoki kitob saqlanganda ekranga qaramasdan bilinsin. */
export const buzz = () => tg?.isVersionAtLeast('6.1') && tg.HapticFeedback.notificationOccurred('success');

/** Katakcha, sana va ro'yxat kabi tizim elementlari ham Telegram mavzusiga mos bo'lsin. */
const syncScheme = () => document.documentElement.style.setProperty('color-scheme', tg?.colorScheme ?? 'light');
syncScheme();
tg?.onEvent('themeChanged', syncScheme);

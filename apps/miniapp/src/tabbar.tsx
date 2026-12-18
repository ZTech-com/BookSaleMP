// Xaridorning pastki paneli: asosiy 5 joy doim bir bosishda. Savatdagi son belgida ko'rinadi.
import { t, useLoad } from './api.ts';
import { type IconName, icons } from './icons.tsx';

const TABS: { path: string; icon: IconName; label: string; trade?: boolean }[] = [
  { path: 'buyer', icon: 'home', label: 'tab.home' },
  { path: 'buyer/favorites', icon: 'heart', label: 'tab.saved' },
  { path: 'buyer/cart', icon: 'cart', label: 'tab.cart', trade: true },
  { path: 'buyer/orders', icon: 'box', label: 'tab.orders', trade: true },
  { path: 'buyer/profile', icon: 'user', label: 'tab.profile' },
];

export function TabBar({ path, trade, open }: { path: string; trade: boolean; open(path: string): void }) {
  const { data } = useLoad<{ count: number }>('/cart/count', true);
  const current = TABS.filter((x) => x.path !== 'buyer').find((x) => path.startsWith(x.path))?.path ?? (path === 'buyer' ? 'buyer' : '');
  return (
    <nav className="tabbar" aria-label={t('tab.nav')}>
      {TABS.filter((x) => trade || !x.trade).map((x) => (
        <button key={x.path} aria-current={current === x.path ? 'page' : undefined} onClick={() => open(x.path)}>
          {icons[x.icon]}
          {x.icon === 'cart' && Boolean(data?.count) && <b className="badge">{data!.count}</b>}
          <span>{t(x.label)}</span>
        </button>
      ))}
    </nav>
  );
}

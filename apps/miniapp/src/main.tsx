import { Component, lazy, type ReactNode, StrictMode, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Me, MemberRole, Offer, OwnShop } from '@kb/contracts';
import { api, features, login, setTexts, t, useLoad } from './api.ts';
import { Buyer } from './catalog.tsx';
import { hasBackButton, fillScreen, tg, startPath } from './telegram.ts';
import { TabBar } from './tabbar.tsx';
import { Field, Problem } from './ui.tsx';
import './style.css';

const Admin = lazy(() => import('./admin.tsx'));
const SellerShop = lazy(() => import('./seller.tsx'));

export type Go = (path: string) => void;

function App() {
  const [me, setMe] = useState<Me>();
  const [error, setError] = useState('');
  const [stack, setStack] = useState<string[]>([startPath()]);
  const path = stack.at(-1)!;

  const start = useCallback(async () => {
    setError('');
    try {
      await login();
      const next = await api<Me>('/me');
      setTexts(next.texts);
      features.ai = next.ai;
      document.documentElement.lang = next.lang === 'ru' ? 'ru' : next.lang === 'cy' ? 'uz-Cyrl' : 'uz';
      document.documentElement.style.setProperty('--brand', next.brand.brandColor);
      document.title = next.brand.brandName;
      setMe(next);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    tg?.ready();
    fillScreen();
    if (tg?.initData) void start();
  }, [start]);

  const back = useCallback(() => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s)), []);
  /** Har sahifada to'xtalgan joy: kartadan qaytganda ro'yxat boshidan boshlanmaydi. */
  const places = useRef<number[]>([]);
  useEffect(() => {
    const depth = stack.length;
    window.scrollTo(0, places.current[depth] ?? 0);
    places.current.length = depth;
    const note = () => { places.current[depth] = window.scrollY; };
    window.addEventListener('scroll', note, { passive: true });
    return () => window.removeEventListener('scroll', note);
  }, [stack]);
  useEffect(() => {
    if (!hasBackButton || stack.length < 2) return;
    tg!.BackButton.show();
    tg!.BackButton.onClick(back);
    return () => {
      tg!.BackButton.offClick(back);
      tg!.BackButton.hide();
    };
  }, [stack, back]);

  if (!tg?.initData) return <main><Problem text={t('app.openInTelegram')} /></main>;
  if (error) return <main><Problem text={error} retry={start} /></main>;
  if (!me) return <main><div className="skeleton" role="status" aria-label={t('app.loading')}><i /><i /><i /></div></main>;

  const go: Go = (next) => setStack((s) => [...s, next]);
  const open = (section: string) => setStack([section]);
  const [section, ...rest] = path.split('/');
  const sections = ['buyer', 'seller'];
  const corner = me.isStaff || me.adminGate;
  return (
    <>
      <header>
        {me.brand.brandLogo ? <img src={me.brand.brandLogo} alt="" width="32" height="32" /> : <span className="mark" aria-hidden="true">📚</span>}
        <strong>{me.brand.brandName}</strong>
        {corner && (
          <button className="corner" aria-current={section === 'admin' || section === 'login' ? 'page' : undefined} onClick={() => open(me.isStaff ? 'admin' : 'login')}>
            {t('login.button')}
          </button>
        )}
      </header>
      <nav className="sections">
        {sections.map((s) => (
          <button key={s} aria-current={s === section ? 'page' : undefined} onClick={() => open(s)}>{t(`section.${s}`)}</button>
        ))}
      </nav>
      <main key={path}>
        {stack.length > 1 && !hasBackButton && <button className="quiet" onClick={back}>{t('btn.back')}</button>}
        <Suspense fallback={<div className="skeleton"><i /><i /><i /></div>}>
          {section === 'admin' && me.isStaff ? <><Admin me={me} path={rest} go={go} back={back} refresh={start} />{me.adminGate && rest.length === 0 && <Logout done={async () => { await start(); open('buyer'); }} />}</>
            : section === 'login' || (section === 'admin' && me.adminGate) ? <AdminLogin done={async () => { await start(); open('admin'); }} />
            : section === 'seller' ? <Seller shop={me.shop} role={me.role} rights={me.rights} trade={me.trade} path={rest} go={go} back={back} />
            : <Buyer path={rest} me={me} go={go} sell={() => open('seller')} />}
        </Suspense>
      </main>
      {section === 'buyer' && <TabBar key={`tab:${path}`} path={path} trade={me.trade} open={open} />}
    </>
  );
}

function Seller({ shop, role, rights, trade, path, go, back }: { shop: OwnShop | null; role: MemberRole | null; rights: string[]; trade: boolean; path: string[]; go: Go; back(): void }) {
  if (shop && role && role !== 'OWNER' && shop.status !== 'APPROVED') return <><h1>{shop.name}</h1><p className="alert">{t('team.closed')}</p></>;
  if (!shop || !role || shop.status === 'REJECTED') {
    return (
      <>
        <h1>{shop?.name ?? t('section.seller')}</h1>
        {shop && <p>{t('status.REJECTED')}: {shop.statusNote ?? t(`reason.${shop.statusCode}`)}</p>}
        {!shop && <ShopKeyForm />}
        <p>{t('app.continueInChat')}</p>
        <button className={shop ? 'primary' : undefined} onClick={() => tg!.close()}>{t('app.toChat')}</button>
      </>
    );
  }
  return <SellerShop shop={shop} role={role} rights={rights} trade={trade && shop.status === 'APPROVED' && shop.plan === 'PRO'} path={path} go={go} back={back} />;
}

/** Boshqaruvga kirish. Server login va akkaunt rolini o'zi tekshiradi, ilova faqat natijani ko'rsatadi. */
function AdminLogin({ done }: { done(): Promise<void> }) {
  const [login, setLogin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      await api('/me/admin-login', 'POST', { login });
      await done();
    } catch (e) {
      setError((e as Error).message);
      setLogin('');
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="panel" onSubmit={(e) => { e.preventDefault(); if (login.trim()) void submit(); }}>
      <h1>{t('login.title')}</h1>
      <Field label={t('login.field')}>
        <input type="password" autoComplete="current-password" maxLength={200} value={login} onChange={(e) => setLogin(e.target.value)} autoFocus />
      </Field>
      <Problem text={error} />
      <button className="primary" disabled={busy || !login.trim()}>{t('login.submit')}</button>
    </form>
  );
}

function Logout({ done }: { done(): Promise<void> }) {
  return <button className="quiet" onClick={async () => { await api('/me/admin-logout', 'POST'); await done(); }}>{t('login.logout')}</button>;
}

/** Administrator tayyorlagan do'konga parol bilan kirish: parol, ofertaga rozilik, do'kon ochiladi. */
function ShopKeyForm() {
  const offer = useLoad<Offer>('/offer');
  const [password, setPassword] = useState('');
  const [agree, setAgree] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!offer.data) return null;
  const { version, body } = offer.data;
  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      await api('/me/shop-key', 'POST', { password, offerVersion: version });
      location.reload();
    } catch (e) {
      setError((e as Error).message);
      setPassword('');
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="panel" onSubmit={(e) => { e.preventDefault(); if (password.trim() && agree) void submit(); }}>
      <h2>{t('key.title')}</h2>
      <p className="muted">{t('key.lead')}</p>
      <Field label={t('keys.password')}>
        <input type="password" autoComplete="off" maxLength={100} value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <details>
        <summary>{t('key.readOffer')}</summary>
        <p className="text">{body[({ ru: 'ru', 'uz-Cyrl': 'cy' } as const)[document.documentElement.lang as 'ru' | 'uz-Cyrl'] ?? 'uz']}</p>
      </details>
      <label className="check"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />{t('key.agree')}</label>
      <Problem text={error} />
      <button className="primary" disabled={busy || !password.trim() || !agree}>{t('key.submit')}</button>
    </form>
  );
}

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? <main><Problem text={t('err.server')} retry={() => location.reload()} /></main> : this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(<StrictMode><Boundary><App /></Boundary></StrictMode>);

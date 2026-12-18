// Superadmin do'kon sahifasidagi asboblar: tahrir, ichki izoh, egani almashtirish, faqat o'qish uchun ko'rish.
import { useState } from 'react';
import type { AdminShop } from '@kb/contracts';
import { REGION_CODES } from '@kb/contracts/limits';
import { api, t, useAction, useLoad } from './api.ts';
import { newPassword } from './admin-keys.tsx';
import { Field, formatDateTime, Loaded, Problem, som } from './ui.tsx';

interface Note { id: string; text: string; author: string; createdAt: string }
interface Inspect { total: number; items: { id: string; title: string; line: string; qty: number; at: string }[] }

const hhmm = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
const daySet = (days: number[]) => (days.length === 7 ? 'all' : days.length === 5 ? 'monFri' : 'monSat');

export default function ShopTools({ shop, superadmin, reload }: { shop: AdminShop; superadmin: boolean; reload(): void }) {
  return (
    <>
      <Inspect id={shop.id} />
      <Notes id={shop.id} />
      {superadmin && shop.status === 'APPROVED' && <Plan shop={shop} reload={reload} />}
      {superadmin && <Edit shop={shop} reload={reload} />}
      {superadmin && (shop.status === 'APPROVED' || shop.status === 'SUSPENDED') && <Transfer id={shop.id} />}
    </>
  );
}

/** Tarif: Oddiy (kitob, son, do'kondagi sotuv, hisob-kitob) yoki PRO (onlayn buyurtma, to'lov, yetkazish, komissiya, aksiya). */
function Plan({ shop, reload }: { shop: AdminShop; reload(): void }) {
  const { busy, error, run } = useAction();
  const next = shop.plan === 'PRO' ? 'BASIC' : 'PRO';
  return (
    <section className="panel">
      <h2>{t('plan.title')}: {t(`plan.${shop.plan}`)}</h2>
      <p className="muted">{t(shop.plan === 'PRO' ? 'plan.proHas' : 'plan.basicHas')}</p>
      <button className={next === 'PRO' ? 'primary' : ''} disabled={busy} onClick={() => run(async () => { await api(`/admin/shops/${shop.id}/plan`, 'PUT', { plan: next }); reload(); })}>
        {t(next === 'PRO' ? 'plan.toPro' : 'plan.toBasic')}
      </button>
      <Problem text={error} />
    </section>
  );
}

function Edit({ shop, reload }: { shop: AdminShop; reload(): void }) {
  const first = {
    name: shop.name, phone: shop.phone, region: shop.region, address: shop.address, location: '',
    hours: `${hhmm(shop.opensAt)}-${hhmm(shop.closesAt)}`, days: daySet(shop.workDays), taxId: shop.taxId,
  };
  const [form, setForm] = useState(first);
  const [done, setDone] = useState(false);
  const { busy, error, run } = useAction();
  const set = (patch: Partial<typeof first>) => { setForm({ ...form, ...patch }); setDone(false); };
  const input = (key: keyof typeof first, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <Field label={label}><input value={form[key]} onChange={(e) => set({ [key]: e.target.value })} {...extra} /></Field>
  );
  return (
    <details className="panel">
      <summary>{t('shopAdm.edit')}</summary>
      <form onSubmit={(e) => {
        e.preventDefault();
        void run(async () => { await api(`/admin/shops/${shop.id}`, 'PUT', form); setDone(true); reload(); });
      }}>
        {input('name', t('field.name'), { required: true, maxLength: 80 })}
        {input('phone', t('field.phone'), { required: true, inputMode: 'tel' })}
        <Field label={t('field.region')}>
          <select value={form.region} onChange={(e) => set({ region: e.target.value })}>
            {REGION_CODES.map((r) => <option key={r} value={r}>{t(`region.${r}`)}</option>)}
          </select>
        </Field>
        {input('address', t('field.address'), { required: true, maxLength: 300 })}
        {input('location', t('shopAdm.location'), { placeholder: `${shop.latitude}, ${shop.longitude}` })}
        <div className="pair">
          {input('hours', t('keys.hours'), { required: true })}
          <Field label={t('keys.days')}>
            <select value={form.days} onChange={(e) => set({ days: e.target.value })}>
              {(['monSat', 'monFri', 'all'] as const).map((d) => <option key={d} value={d}>{t(`days.${d}`)}</option>)}
            </select>
          </Field>
        </div>
        {input('taxId', t('field.taxId'), { required: true, inputMode: 'numeric' })}
        <Problem text={error} />
        {done && <p role="status">{t('shopAdm.saved')}</p>}
        <button className="primary" disabled={busy}>{t('keys.save')}</button>
      </form>
    </details>
  );
}

function Notes({ id }: { id: string }) {
  const state = useLoad<Note[]>(`/admin/shops/${id}/notes`);
  const [text, setText] = useState('');
  const { busy, error, run } = useAction();
  return (
    <details className="panel">
      <summary>{t('shopAdm.notes')}{state.data?.length ? ` · ${state.data.length}` : ''}</summary>
      <p className="muted">{t('shopAdm.notesLead')}</p>
      <form onSubmit={(e) => { e.preventDefault(); void run(async () => { await api(`/admin/shops/${id}/notes`, 'POST', { text }); setText(''); state.reload(); }); }}>
        <Field label={t('shopAdm.note')}><textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} required rows={3} /></Field>
        <Problem text={error} />
        <button className="primary" disabled={busy || text.trim().length < 2}>{t('shopAdm.addNote')}</button>
      </form>
      <Loaded state={state}>
        {(notes) => notes.length === 0 ? <p className="empty">{t('app.empty')}</p> : (
          <ul className="list">{notes.map((n) => (
            <li key={n.id}><div className="row"><span>{n.text}</span><span className="muted">{n.author} · {formatDateTime(n.createdAt)}</span></div></li>
          ))}</ul>
        )}
      </Loaded>
    </details>
  );
}

function Transfer({ id }: { id: string }) {
  const [password, setPassword] = useState('');
  const [made, setMade] = useState('');
  const { busy, error, run } = useAction();
  return (
    <details className="panel">
      <summary>{t('shopAdm.transfer')}</summary>
      <p className="muted">{t('shopAdm.transferLead')}</p>
      <form onSubmit={(e) => { e.preventDefault(); void run(async () => { await api(`/admin/shops/${id}/transfer`, 'POST', { password }); setMade(password.trim()); setPassword(''); }); }}>
        <Field label={t('keys.password')}><input value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} required autoComplete="off" /></Field>
        <div className="actions">
          <button type="button" onClick={() => setPassword(newPassword())}>{t('keys.generate')}</button>
          <button className="primary" disabled={busy}>{t('shopAdm.transferMake')}</button>
        </div>
      </form>
      <Problem text={error} />
      {made && <p className="alert" role="status">{t('keys.created', { password: '' })}<code className="code">{made}</code></p>}
    </details>
  );
}

const VIEWS = ['offers', 'orders', 'team'] as const;

function Inspect({ id }: { id: string }) {
  const [view, setView] = useState<(typeof VIEWS)[number] | ''>('');
  const [page, setPage] = useState(0);
  return (
    <details className="panel" onToggle={(e) => { if (!(e.target as HTMLDetailsElement).open) setView(''); }}>
      <summary>{t('shopAdm.inspect')}</summary>
      <p className="muted">{t('shopAdm.inspectLead')}</p>
      <div className="split wrap">
        {VIEWS.map((v) => <button key={v} className={view === v ? 'primary' : ''} onClick={() => { setView(v); setPage(0); }}>{t(`shopAdm.view.${v}`)}</button>)}
      </div>
      {view && <InspectList id={id} view={view} page={page} setPage={setPage} />}
    </details>
  );
}

function InspectList({ id, view, page, setPage }: { id: string; view: (typeof VIEWS)[number]; page: number; setPage(p: number): void }) {
  const state = useLoad<Inspect>(`/admin/shops/${id}/inspect?view=${view}&page=${page}`);
  return (
    <>
      <p className="alert" role="status">{t('shopAdm.readOnly')}</p>
      <Loaded state={state}>
        {(r) => r.items.length === 0 ? <p className="empty">{t('app.empty')}</p> : (
          <>
            <ul className="list">{r.items.map((i) => (
              <li key={i.id}><div className="row">
                <b>{i.title}</b>
                <span>{view === 'offers' ? `${t('shopAdm.qty', { count: i.qty })} · ${t('price.som', { price: som(Number(i.line)) })}`
                  : view === 'orders' ? `${t(`ostatus.${i.line}`)} · ${t('price.som', { price: som(i.qty) })} · ${formatDateTime(i.at)}`
                  : t(`team.${i.line}`)}</span>
              </div></li>
            ))}</ul>
            {r.total > (page + 1) * 20 && <button onClick={() => setPage(page + 1)}>{t('app.next')}</button>}
          </>
        )}
      </Loaded>
    </>
  );
}

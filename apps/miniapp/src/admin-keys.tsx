// Superadmin: do'konni o'zi tayyorlaydi va sotuvchiga parol beradi. Parol faqat yaratilgan paytda bir marta ko'rinadi.
import { useState } from 'react';
import type { ShopKeyItem } from '@kb/contracts';
import { REGION_CODES } from '@kb/contracts/limits';
import { api, t, useAction, useLoad } from './api.ts';
import type { Go } from './main.tsx';
import { Field, formatDateTime, Loaded, Problem } from './ui.tsx';

/** O'qish va aytish oson parol: o'xshash belgilar (0/O, 1/l/I) yo'q. */
export function newPassword() {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return [...bytes].map((b) => abc[b % abc.length]).join('');
}

const blank = { name: '', phone: '', region: 'TAS', address: '', location: '', hours: '9:00-20:00', days: 'monSat', taxId: '', password: '', plan: 'BASIC' };

export default function ShopKeys({ go }: { go: Go }) {
  const state = useLoad<ShopKeyItem[]>('/admin/shop-keys');
  const [form, setForm] = useState(blank);
  const [made, setMade] = useState('');
  const { busy, error, run } = useAction();
  const set = (patch: Partial<typeof blank>) => setForm({ ...form, ...patch });
  const input = (key: keyof typeof blank, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <Field label={label}><input value={form[key]} onChange={(e) => set({ [key]: e.target.value })} {...extra} /></Field>
  );
  return (
    <>
      <h1>{t('keys.title')}</h1>
      {made && <p className="alert" role="status">{t('keys.created', { password: '' })}<code className="code">{made}</code></p>}
      <details className="panel" open={!made && state.data?.length === 0}>
        <summary>{t('keys.new')}</summary>
        <p className="muted">{t('keys.lead')}</p>
        <form onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await api('/admin/shop-keys', 'POST', form);
            setMade(form.password.trim());
            setForm(blank);
            state.reload();
            window.scrollTo(0, 0);
          });
        }}>
          {input('name', t('field.name'), { required: true, maxLength: 80 })}
          {input('phone', t('field.phone'), { required: true, inputMode: 'tel', placeholder: '+998 90 123 45 67' })}
          <Field label={t('field.region')}>
            <select value={form.region} onChange={(e) => set({ region: e.target.value })}>
              {REGION_CODES.map((r) => <option key={r} value={r}>{t(`region.${r}`)}</option>)}
            </select>
          </Field>
          {input('address', t('field.address'), { required: true, maxLength: 300 })}
          {input('location', t('keys.location'), { required: true, placeholder: '41.311, 69.279' })}
          <p className="muted">{t('keys.locationHint')}</p>
          <div className="pair">
            {input('hours', t('keys.hours'), { required: true })}
            <Field label={t('keys.days')}>
              <select value={form.days} onChange={(e) => set({ days: e.target.value })}>
                {(['monSat', 'monFri', 'all'] as const).map((d) => <option key={d} value={d}>{t(`days.${d}`)}</option>)}
              </select>
            </Field>
          </div>
          {input('taxId', t('field.taxId'), { required: true, inputMode: 'numeric' })}
          <Field label={t('plan.title')}>
            <select value={form.plan} onChange={(e) => set({ plan: e.target.value })}>
              {(['BASIC', 'PRO'] as const).map((p) => <option key={p} value={p}>{t(`plan.${p}`)}</option>)}
            </select>
          </Field>
          {input('password', t('keys.password'), { required: true, minLength: 8, autoComplete: 'off' })}
          <button type="button" onClick={() => set({ password: newPassword() })}>{t('keys.generate')}</button>
          <Problem text={error} />
          <button className="primary" disabled={busy}>{t('keys.create')}</button>
        </form>
      </details>
      <Loaded state={state}>
        {(items) => items.length === 0 ? <p className="empty">{t('keys.empty')}</p> : (
          <ul className="list">{items.map((k) => <KeyRow key={k.id} item={k} go={go} reload={state.reload} />)}</ul>
        )}
      </Loaded>
    </>
  );
}

function KeyRow({ item, go, reload }: { item: ShopKeyItem; go: Go; reload(): void }) {
  const [password, setPassword] = useState('');
  const [saved, setSaved] = useState('');
  const { busy, error, run } = useAction();
  const status = item.usedAt ? t('keys.used') : item.revokedAt ? t('keys.revoked') : t('keys.waiting');
  const waiting = !item.usedAt && !item.revokedAt;
  return (
    <li>
      <div className="row">
        <b>{item.name}</b>
        <span>{status} · {t(`region.${item.region}`)} · {formatDateTime(item.usedAt ?? item.createdAt)}</span>
        <span>{item.address}</span>
        {item.shopId && <button onClick={() => go(`admin/shop/${item.shopId}`)}>{t('keys.openShop')}</button>}
        {waiting && (
          <details>
            <summary>{t('keys.newPassword')}</summary>
            <form onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await api(`/admin/shop-keys/${item.id}/password`, 'POST', { password });
                setSaved(password.trim());
                setPassword('');
              });
            }}>
              <Field label={t('keys.password')}><input value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} required autoComplete="off" /></Field>
              <div className="actions">
                <button type="button" onClick={() => setPassword(newPassword())}>{t('keys.generate')}</button>
                <button className="primary" disabled={busy}>{t('keys.save')}</button>
              </div>
            </form>
            {saved && <p role="status">{t('keys.created', { password: '' })}<code className="code">{saved}</code></p>}
            <button className="danger" disabled={busy} onClick={() => run(async () => { await api(`/admin/shop-keys/${item.id}/revoke`, 'POST'); reload(); })}>{t('keys.revoke')}</button>
          </details>
        )}
        <Problem text={error} />
      </div>
    </li>
  );
}

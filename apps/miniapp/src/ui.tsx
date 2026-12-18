import { type ReactNode, useEffect, useState } from 'react';
import type { BookRow } from '@kb/contracts';
import { PAGE_SIZE } from '@kb/contracts/limits';
import { t } from './api.ts';

const dateTime = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Asia/Tashkent', dateStyle: 'short', timeStyle: 'short' });
export const formatDateTime = (iso: string) => dateTime.format(new Date(iso)).replace(',', '');
const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const hours = (s: { opensAt: number; closesAt: number; workDays: number[] }) =>
  `${clock(s.opensAt)}-${clock(s.closesAt)}, ${t(s.workDays.length >= 7 ? 'days.all' : s.workDays.length === 6 ? 'days.monSat' : 'days.monFri')}`;
export const mapUrl = (s: { latitude: number; longitude: number }) => `https://maps.google.com/?q=${s.latitude},${s.longitude}`;
/** Chat matnidagi teglar ilovada kerak emas. */
export const plain = (text: string) => text.replace(/<[^>]+>/g, '');

export const Problem = ({ text, retry }: { text?: string | undefined; retry?: () => void }) =>
  text ? (
    <div className="problem" role="alert">
      <p>{text}</p>
      {retry && <button onClick={retry}>{t('app.retry')}</button>}
    </div>
  ) : null;

export function Loaded<T>({ state, children }: { state: { data?: T | undefined; error?: string | undefined; reload(): void }; children: (data: T) => ReactNode }) {
  if (state.error) return <Problem text={state.error} retry={state.reload} />;
  if (state.data === undefined) return <div className="skeleton" role="status" aria-label={t('app.loading')}><i /><i /><i /></div>;
  return <>{children(state.data)}</>;
}

export const Facts = ({ rows }: { rows: [string, ReactNode][] }) => (
  <dl>
    {rows.map(([label, value]) => (
      <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
    ))}
  </dl>
);

export function Pager({ page, total, go }: { page: number; total: number; go(page: number): void }) {
  const pages = Math.ceil(total / PAGE_SIZE);
  if (pages <= 1) return null;
  return (
    <nav className="pager">
      <button disabled={page === 0} onClick={() => go(page - 1)}>{t('app.prev')}</button>
      <span>{page + 1} / {pages}</span>
      <button disabled={page >= pages - 1} onClick={() => go(page + 1)}>{t('app.next')}</button>
    </nav>
  );
}

export const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="field"><span>{label}</span>{children}</label>
);

/** Bosilganda ostida forma ochiladi, qaytarib bo'lmaydigan amal bir bosishda bajarilmaydi. */
export function Reveal({ label, danger, children }: { label: string; danger?: boolean; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  if (!open) return <button className={danger ? 'danger' : ''} onClick={() => setOpen(true)}>{label}</button>;
  return <section className="panel">{children(() => setOpen(false))}</section>;
}

export const Actions = ({ busy, label, run, close, disabled }: { busy: boolean; label: string; run(): void; close?: () => void; disabled?: boolean }) => (
  <div className="actions">
    {close && <button onClick={close}>{t('btn.cancel')}</button>}
    <button className="primary" disabled={busy || disabled} onClick={run}>{label}</button>
  </div>
);

export function useDebounced(value: string) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), 350);
    return () => clearTimeout(timer);
  }, [value]);
  return settled;
}

export function Select({ label, value, onChange, options, any }: {
  label: string; value: string; onChange(v: string): void; options: readonly (readonly [string, string])[]; any?: string;
}) {
  return (
    <Field label={label}>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {any !== undefined && <option value="">{any}</option>}
        {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
    </Field>
  );
}

/** Narx serverda tiyinda, ekranda so'mda. */
export const som = (tiyin: number) => String(Math.round(tiyin / 100)).replace(/\B(?=(\d{3})+$)/g, ' ');
export const toTiyin = (text: string) => Number(text.replace(/\D/g, '')) * 100;
export const PriceInput = ({ label, value, onChange, autoFocus }: { label: string; value: string; onChange(v: string): void; autoFocus?: boolean }) => (
  <Field label={label}>
    <input inputMode="numeric" autoFocus={autoFocus} onFocus={(e) => e.target.select()} value={value && som(toTiyin(value))} maxLength={11} onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))} />
  </Field>
);
export const NumberInput = ({ label, value, onChange, max }: { label: string; value: string; onChange(v: string): void; max: number }) => (
  <Field label={label}><input inputMode="numeric" onFocus={(e) => e.target.select()} value={value} maxLength={max} onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))} /></Field>
);

export const imageUrl = (id: string, size: 's' | 'm' | 'l') => `/images/${id}/${size}.webp`;
export const Cover = ({ id, title }: { id: string | null; title: string }) =>
  id ? <img className="cover" src={imageUrl(id, 's')} alt="" loading="lazy" width="56" height="80" /> : <span className="cover" aria-hidden="true">{title.trim()[0]}</span>;

export const BookList = ({ items, open }: { items: BookRow[]; open(book: BookRow): void }) => (
  <ul className="list books">
    {items.map((b) => (
      <li key={b.id}>
        <button onClick={() => open(b)}>
          <Cover id={b.coverImageId} title={b.title} />
          <div><b>{b.title}</b><span>{b.authors.join(', ')}</span>{b.price !== null && <strong>{t('price.from', { price: som(b.price) })}</strong>}</div>
        </button>
      </li>
    ))}
  </ul>
);

export const CodeInput = ({ value, onChange }: { value: string; onChange(v: string): void }) => (
  <Field label={t('adm.totpCode')}>
    <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))} />
  </Field>
);

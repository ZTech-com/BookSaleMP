// Do'kon egasi va menejerining bosh sahifasi: bugun nima bo'ldi, nima qilish kerak, xaridorlar.
import { useState } from 'react';
import type { CustomerPage, ShopToday } from '@kb/contracts';
import { t, useLoad } from './api.ts';
import type { Go } from './main.tsx';
import { formatDateTime, Loaded, Pager, som } from './ui.tsx';

const STEP_PATH = { book: 'seller/add', tenBooks: 'seller/import', channel: 'seller/channel', payment: 'seller/money' } as const;

export function Today({ go, filter }: { go: Go; filter(f: 'empty' | 'stale'): void }) {
  const state = useLoad<ShopToday>('/workspace', true);
  const s = state.data;
  if (!s) return null;
  const left = s.steps.filter((x) => !x.done);
  return (
    <>
      <section className="panel today" aria-label={t('ws.today')}>
        <h2>{t('ws.today')}</h2>
        <p className="big">{t('ws.ordersToday', { count: s.orders })}{s.revenue !== null && <> · <b className="price">{t('price.som', { price: som(s.revenue) })}</b></>}</p>
        <div className="chips">
          {s.waiting > 0 && <button className="primary" onClick={() => go('seller/orders')}>{t('ws.waiting', { count: s.waiting })}</button>}
          {s.soldOut > 0 && <button onClick={() => filter('empty')}>{t('ws.soldOut', { count: s.soldOut })}</button>}
          {s.lastOne > 0 && <span className="chip">{t('ws.lastOne', { count: s.lastOne })}</span>}
          {s.stale > 0 && <button onClick={() => filter('stale')}>{t('ws.stale', { count: s.stale })}</button>}
          {s.waiting + s.soldOut + s.lastOne + s.stale === 0 && <span className="chip">{t('ws.allGood')}</span>}
        </div>
      </section>
      {left.length > 0 && (
        <section className="panel steps" aria-label={t('ws.steps')}>
          <h2>{t('ws.steps')}</h2>
          <progress max={s.steps.length} value={s.steps.length - left.length} aria-label={t('ws.progress', { done: s.steps.length - left.length, all: s.steps.length })} />
          <p className="muted">{t('ws.progress', { done: s.steps.length - left.length, all: s.steps.length })}</p>
          <ol className="list">
            {s.steps.map((x) => (
              <li key={x.key}>
                {x.done ? <div className="row done">✓ {t(`ws.step.${x.key}`)}</div>
                  : <button onClick={() => go(STEP_PATH[x.key])}><b>{t(`ws.step.${x.key}`)}</b><span>{t(`ws.stepHint.${x.key}`)}</span></button>}
              </li>
            ))}
          </ol>
        </section>
      )}
    </>
  );
}

export function Customers() {
  const [page, setPage] = useState(0);
  const state = useLoad<CustomerPage>(`/customers?page=${page}`);
  return (
    <>
      <h1>{t('ws.customers')}</h1>
      <p className="muted">{t('ws.customersLead')}</p>
      <Loaded state={state}>
        {({ items, total }) => total === 0 ? <p className="empty">{t('ws.noCustomers')}</p> : (
          <>
            <ul className="list">
              {items.map((c) => (
                <li key={c.id}>
                  <div className="row">
                    <b>{c.name}</b>
                    <a href={`tel:${c.phone.replace(/\s/g, '')}`}>{c.phone}</a>
                    <span>{t('ws.customerLine', { count: c.orders, sum: som(c.spent) })} · {formatDateTime(c.last)}</span>
                  </div>
                </li>
              ))}
            </ul>
            <Pager page={page} total={total} go={setPage} />
          </>
        )}
      </Loaded>
    </>
  );
}

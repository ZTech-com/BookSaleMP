import { useRef, useState } from 'react';
import type { BonusPage, BookPage, MyQuote, SchoolList, Storefront } from '@kb/contracts';
import { REGION_CODES } from '@kb/contracts/limits';
import { api, t, upload, useAction, useLoad, useRemembered } from './api.ts';
import type { Go } from './main.tsx';
import { buzz, shareLink } from './telegram.ts';
import { BookList, Cover, Facts, Field, formatDateTime, imageUrl, Loaded, Pager, Problem, Reveal, Select, som } from './ui.tsx';

const money = (tiyin: number) => t('price.som', { price: som(tiyin) });
/** book:ID, shop:ID yoki collection:ID ilovadagi sahifaga aylanadi. */
export const targetPath = (target: string) => `buyer/${target.replace(':', '/')}`;

// ---------- Bosh sahifa ----------

export function Showcase({ go }: { go: Go }) {
  const { data } = useLoad<Storefront>('/storefront', true);
  if (!data || (!data.banners.length && !data.collections.length)) return null;
  return (
    <>
      {data.banners.length > 0 && (
        <div className="banners">
          {data.banners.map((b) => (
            <button key={b.id} className="banner" disabled={!b.target} onClick={() => go(targetPath(b.target))}>
              <img src={imageUrl(b.imageId, 'l')} alt={b.title} loading="lazy" />{b.ad && <small>{t('app.ad')}</small>}
            </button>
          ))}
        </div>
      )}
      {data.collections.length > 0 && (
        <div className="chips" role="group" aria-label={t('collections.open')}>{data.collections.map((c) => <button key={c.id} onClick={() => go(`buyer/collection/${c.id}`)}>{c.title}</button>)}</div>
      )}
    </>
  );
}

export function CollectionPage({ id, go }: { id: string; go: Go }) {
  const [page, setPage] = useState(0);
  const head = useLoad<{ title: string }>(`/collections/${id}`, true);
  const state = useLoad<BookPage>(`/books?collection=${id}&page=${page}&sort=match`, true);
  return (
    <Loaded state={head}>
      {({ title }) => (
        <>
          <h1>{title}</h1>
          <Loaded state={state}>
            {({ items, total }) => total === 0 ? <p className="empty">{t('app.empty')}</p> : <><BookList items={items} open={(b) => go(`buyer/book/${b.id}`)} /><Pager page={page} total={total} go={setPage} /></>}
          </Loaded>
        </>
      )}
    </Loaded>
  );
}

// ---------- Maktab ro'yxati ----------

export function NewList({ go }: { go: Go }) {
  const [text, setText] = useRemembered('school-list', '');
  const { busy, error, run } = useAction();
  const file = useRef<HTMLInputElement>(null);
  const open = (id: string) => {
    buzz();
    go(`buyer/list/${id}`);
  };
  return (
    <>
      <h1>{t('app.schoolList')}</h1>
      <p className="muted">{t('app.schoolHint')}</p>
      <Field label={t('app.schoolText')}><textarea rows={7} maxLength={20_000} value={text} placeholder={t('app.schoolExample')} onChange={(e) => setText(e.target.value)} /></Field>
      <button className="primary" disabled={busy || text.trim().length < 3} onClick={() => run(async () => open((await api<{ id: string }>('/lists', 'POST', { text })).id))}>{t('app.schoolFind')}</button>
      <input ref={file} type="file" hidden accept="image/*,.xlsx,.csv" aria-label={t('app.schoolFile')} onChange={(e) => {
        const chosen = e.target.files?.[0];
        e.target.value = '';
        if (chosen) void run(async () => open((await upload<{ id: string }>('/lists/file', chosen)).id));
      }} />
      <button disabled={busy} onClick={() => file.current?.click()}>{t('app.schoolFile')}</button>
      {busy && <p className="muted" role="status">{t('app.schoolReading')}</p>}
      <Problem text={error} />
      <button onClick={() => go('buyer/quotes')}>{t('bulk.open')}</button>
    </>
  );
}

type Row = SchoolList['items'][number];
export function ListPage({ id, go }: { id: string; go: Go }) {
  return <Loaded state={useLoad<SchoolList>(`/lists/${id}`)}>{(list) => <ListEditor list={list} go={go} />}</Loaded>;
}

const BULK = 11;
function ListEditor({ list, go }: { list: SchoolList; go: Go }) {
  const [rows, setRows] = useState<Row[]>(list.items);
  const [result, setResult] = useState<{ added: number; missing: string[] }>();
  const [region, setRegion] = useRemembered('request:region', '');
  const { busy, error, run } = useAction();
  const change = (i: number, patch: Partial<Row>) => {
    setRows(rows.map((r, n) => (n === i ? { ...r, ...patch } : r)));
    setResult(undefined);
  };
  const save = () => api(`/lists/${list.id}`, 'PUT', { items: rows.map((r) => ({ quantity: Math.max(1, r.quantity), bookId: r.bookId })) });
  const found = rows.filter((r) => r.bookId).length;
  return (
    <>
      <h1>{t('app.schoolList')}</h1>
      <p className="muted" role="status">{t('app.schoolFound', { found, total: rows.length })}</p>
      {rows.map((r, i) => {
        const book = r.options.find((b) => b.id === r.bookId);
        return (
          <section className="panel" key={i}>
            <p className="muted">{r.text}</p>
            {book ? <div className="line"><Cover id={book.coverImageId} title={book.title} /><div><b>{book.title}</b><span className="muted">{[book.authors.join(', '), book.price === null ? t('book.noOffers') : t('price.from', { price: som(book.price) })].filter(Boolean).join(' · ')}</span></div></div>
              : r.options.length === 0 && <p className="bad">{t('app.schoolNone')}</p>}
            <div className="pair">
              {r.options.length > 0 && <Select label={t('app.title')} value={r.bookId ?? ''} any={t('app.schoolSkip')} onChange={(v) => change(i, { bookId: v || null })} options={r.options.map((b) => [b.id, [b.title, b.authors[0]].filter(Boolean).join(', ')])} />}
              <Field label={t('app.count')}><input inputMode="numeric" maxLength={4} value={r.quantity || ''} onFocus={(e) => e.target.select()} onChange={(e) => change(i, { quantity: Math.min(1000, Number(e.target.value.replace(/\D/g, ''))) })} /></Field>
            </div>
          </section>
        );
      })}
      <Problem text={error} />
      {result && (
        <div className="alert" role="status">
          <p>✅ {t('app.schoolAdded', { count: result.added })}</p>
          {result.missing.length > 0 && <p>{t('app.schoolMissing')} {result.missing.join(', ')}</p>}
          <button className="primary" onClick={() => go('buyer/cart')}>{t('app.cart')}</button>
        </div>
      )}
      {!result && <button className="primary" disabled={busy || !found} onClick={() => run(async () => { await save(); setResult(await api(`/lists/${list.id}/cart`, 'POST')); buzz(); })}>{t('list.toCart')}</button>}
      {rows.some((r) => r.bookId && r.quantity >= BULK) && (
        <section className="panel">
          <h2>{t('bulk.ask')}</h2>
          <p className="muted">{t('app.bulkHint', { count: BULK })}</p>
          <Select label={t('cart.region')} value={region} any={t('app.choose')} onChange={setRegion} options={REGION_CODES.map((r) => [r, t(`region.${r}`)])} />
          <button disabled={busy || !region} onClick={() => run(async () => { await save(); await api(`/lists/${list.id}/quote`, 'POST', { region }); buzz(); go('buyer/quotes'); })}>{t('app.bulkSend')}</button>
        </section>
      )}
    </>
  );
}

export function Quotes({ go }: { go: Go }) {
  const state = useLoad<MyQuote[]>('/quotes');
  const { busy, error, run } = useAction();
  return (
    <>
      <h1>{t('app.quotes')}</h1>
      <Problem text={error} />
      <Loaded state={state}>
        {(rows) => rows.length === 0 ? <p className="empty">{t('app.empty')}</p> : rows.map((q) => (
          <section className="panel" key={q.id}>
            <p className="muted">{formatDateTime(q.createdAt)} · {t(`region.${q.region}`)}{!q.open && ` · ${t('request.closed')}`}</p>
            <ul>{q.items.map((i) => <li key={i.bookId}>{i.title} × {i.quantity}</li>)}</ul>
            {q.answers.length === 0 && q.open && <p>{t('request.waiting')}</p>}
            {q.answers.map((a) => (
              <div className="panel" key={a.shopId}>
                <h3>{a.shop}</h3>
                <p className="muted">{t(`region.${a.region}`)}</p>
                <Facts rows={[...a.lines.map((l): [string, string] => [`${l.title} × ${l.quantity}`, money(l.price)]), [t('order.total'), <b key="t">{money(a.total)}</b>]]} />
                {a.note && <p>💬 {a.note}</p>}
                {q.open && <button className="primary" disabled={busy} onClick={() => run(async () => { await api(`/quotes/${q.id}/accept`, 'POST', { shopId: a.shopId }); buzz(); go('buyer/cart'); })}>{t('app.bulkTake')}</button>}
              </div>
            ))}
            {q.open && <button disabled={busy} onClick={() => run(async () => { await api(`/quotes/${q.id}/close`, 'POST'); state.reload(); })}>{t('request.closeOne')}</button>}
          </section>
        ))}
      </Loaded>
    </>
  );
}

// ---------- Profil: bonus va xabarlar ----------

export function Bonus() {
  const state = useLoad<BonusPage>('/me/bonus', true);
  const { busy, error, run } = useAction();
  const save = (patch: Partial<Pick<BonusPage, 'ads' | 'priceAlerts'>>) => run(async () => { await api('/me/notify', 'PUT', patch); state.reload(); });
  return (
    <Loaded state={state}>
      {(b) => (
        <>
          {(b.open || b.balance !== 0 || b.entries.length > 0) && (
            <section className="panel">
              <h2>{t('app.bonus')}</h2>
              <p className="price">{money(b.balance)}</p>
              <p className="muted">{b.open ? t('app.bonusRule', { percent: b.bps / 100, max: b.maxBps / 100 }) : t('app.bonusOff')}</p>
              {b.open && b.reward > 0 && (
                <>
                  <p>{t('app.inviteText', { reward: som(b.reward), min: som(b.minOrder) })}</p>
                  {b.invited > 0 && <p className="muted">{t('app.inviteCount', { invited: b.invited, rewarded: b.rewarded })}</p>}
                  <button className="primary" onClick={() => shareLink(b.inviteUrl, t('app.inviteShare'))}>{t('bonus.inviteButton')}</button>
                </>
              )}
              {b.entries.length > 0 && (
                <Reveal label={t('app.bonusHistory')}>
                  {() => <Facts rows={b.entries.map((e): [string, string] => [`${t(`bonus.${e.kind}`)}${e.code ? ` № ${e.code}` : ''}, ${formatDateTime(e.at).slice(0, 10)}`, `${e.amount > 0 ? '+' : '−'}${som(Math.abs(e.amount))}`])} />}
                </Reveal>
              )}
            </section>
          )}
          <section className="panel">
            <h2>{t('app.notifications')}</h2>
            <label className="check"><input type="checkbox" disabled={busy} checked={b.priceAlerts} onChange={(e) => save({ priceAlerts: e.target.checked })} />{t('app.notifyPrices')}</label>
            <label className="check"><input type="checkbox" disabled={busy} checked={b.ads} onChange={(e) => save({ ads: e.target.checked })} />{t('app.notifyAds')}</label>
            <p className="muted">{t('app.notifyOrders')}</p>
            <Problem text={error} />
          </section>
        </>
      )}
    </Loaded>
  );
}

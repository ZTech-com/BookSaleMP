import { lazy, Suspense, useState } from 'react';
import type { BookCard, BookPage, CardOffer, Category, ComplaintReason, Me, Paged, PublicShop, ReviewPage } from '@kb/contracts';
import { COMPLAINT_LIST, LANG_LIST, MAX_RESULTS, PAGE_SIZE, REGION_CODES, SCRIPT_LIST, SORT_LIST } from '@kb/contracts/limits';
import { api, features, t, useAction, useLoad, useRemembered } from './api.ts';
import type { Go } from './main.tsx';
import { CollectionPage, Showcase } from './growth.tsx';
import { distanceKm, km, useHere } from './near.ts';
import { openLink, shareLink } from './telegram.ts';
import { Actions, BookList, Cover, Facts, Field, formatDateTime, hours, imageUrl, Loaded, mapUrl, Pager, plain, PriceInput, Problem, Reveal, Select, som, toTiyin, useDebounced } from './ui.tsx';

const Trade = lazy(() => import('./trade.tsx'));
const AiPage = lazy(() => import('./expand.tsx').then((x) => ({ default: x.AiPage })));

export function Buyer({ path, me, go, sell }: { path: string[]; me: Me; go: Go; sell(): void }) {
  const [page, id] = path;
  switch (page) {
    case 'cart': case 'orders': case 'order': case 'requests': case 'profile': case 'school': case 'list': case 'quotes': return <Trade path={path} me={me} go={go} />;
    case 'book': return <Book id={id!} me={me} go={go} />;
    case 'collection': return <CollectionPage id={id!} go={go} />;
    case 'favorites': return <Favorites go={go} />;
    case 'shops': return <Shops go={go} />;
    case 'shop': return <Shop id={id!} go={go} />;
    case 'ai': return <Suspense fallback={null}><AiPage go={go} /></Suspense>;
    case 'sorting': return <><h1>{t('app.howSorted')}</h1>{t('app.howSortedText').split('\n\n').map((p) => <p key={p}>{p}</p>)}</>;
    default: return <Search trade={me.trade} go={go} sell={sell} />;
  }
}

const empty = { q: '', page: 0, category: '', lang: '', script: '', condition: '', region: '', min: '', max: '', today: false, sort: 'match' };
type Filter = typeof empty;

const query = (f: Filter, q: string) => {
  const { page, min, max, today, sort, ...rest } = f;
  const params = new URLSearchParams(Object.entries({ ...rest, q }).filter(([, v]) => v));
  if (toTiyin(min)) params.set('min', String(toTiyin(min)));
  if (toTiyin(max)) params.set('max', String(toTiyin(max)));
  if (today) params.set('today', 'true');
  params.set('sort', sort);
  params.set('page', String(page));
  return `/books?${params}`;
};

function CartButton({ go, plain }: { go: Go; plain?: boolean }) {
  const { data } = useLoad<{ count: number }>('/cart/count', true);
  if (plain) return data?.count ? <div className="actions"><button onClick={() => go('buyer/cart')}>🛒 {t('cart.inCart', { count: data.count })}</button></div> : null;
  return <Tile text={data?.count ? `🛒 ${t('cart.inCart', { count: data.count })}` : t('buyer.cart')} onClick={() => go('buyer/cart')} />;
}

/** Bosh sahifadagi katta belgili tugma: matn boshidagi emoji yuqoriga, yozuv pastga. */
function Tile({ text, onClick }: { text: string; onClick(): void }) {
  const m = /^(\p{Extended_Pictographic}\uFE0F?)\s*(.+)$/u.exec(text);
  return <button className="tile" onClick={onClick}>{m ? <><span aria-hidden="true">{m[1]}</span>{m[2]}</> : text}</button>;
}

function Search({ trade, go, sell }: { trade: boolean; go: Go; sell(): void }) {
  const [f, setF] = useRemembered<Filter>('search', empty);
  const q = useDebounced(f.q);
  const categories = useLoad<Category[]>('/categories', true);
  const url = query(f, q.trim());
  const state = useLoad<BookPage>(url, true);
  const set = (patch: Partial<Filter>) => setF({ ...f, page: 0, ...patch });
  const on = [f.lang, f.script, f.condition, f.region, f.min, f.max, f.today].filter(Boolean).length;
  const browsing = !f.q.trim() && !f.category && !on && f.page === 0;
  /** Katalog butunlay bo'sh: filtr va saralash keraksiz, nima uchun bo'shligini aytamiz. */
  const bare = browsing && state.data?.total === 0;
  return (
    <>
      <form role="search" className="search" onSubmit={(e) => {
        e.preventDefault();
        (document.activeElement as HTMLElement | null)?.blur();
        if (f.q.trim()) void api(`${query({ ...f, page: 0 }, f.q.trim())}&submitted=true`).catch(() => {});
      }}>
        <input type="search" enterKeyHint="search" aria-label={t('app.search')} placeholder={t('app.search')} maxLength={120} value={f.q} onChange={(e) => set({ q: e.target.value })} />
      </form>
      <nav className="tiles">
        {/* Sevimli, savat, buyurtmalar va profil pastki panelda. */}
        <Tile text={t('buyer.shops')} onClick={() => go('buyer/shops')} />
        {trade && <Tile text={t('buyer.request')} onClick={() => go('buyer/requests')} />}
        {features.ai && <Tile text={t('ai.open')} onClick={() => go('buyer/ai')} />}
      </nav>
      {browsing && <Showcase go={go} />}
      {bare ? (
        <div className="shelf">
          <b aria-hidden="true">📚</b>
          <h2>{t('app.shelfEmpty')}</h2>
          <p className="muted">{t('app.shelfEmptyText')}</p>
          <button className="primary" onClick={sell}>{t('section.seller')}</button>
        </div>
      ) : (
      <details className="panel">
        <summary>{on || f.category ? t('app.filtersOn', { count: on + (f.category ? 1 : 0) }) : t('app.filters')}</summary>
        <div className="pair">
          <Select label={t('app.category')} value={f.category} onChange={(category) => set({ category })} any={t('offers.all')}
            options={(categories.data ?? []).map((c) => [c.id, c.name] as const)} />
          <Select label={t('app.sort')} value={f.sort} onChange={(sort) => set({ sort })} options={SORT_LIST.map((s) => [s, t(`app.sort.${s}`)])} />
        </div>
        <Select label={t('app.lang')} value={f.lang} onChange={(lang) => set({ lang })} any={t('app.any')} options={LANG_LIST.map((l) => [l, t(`blang.${l}`)])} />
        <Select label={t('app.script')} value={f.script} onChange={(script) => set({ script })} any={t('app.any')} options={SCRIPT_LIST.map((s) => [s, t(`bscript.${s}`)])} />
        <Select label={t('app.condition')} value={f.condition} onChange={(condition) => set({ condition })} any={t('app.any')} options={[['NEW', t('cond.NEW')], ['USED', t('cond.USED')]]} />
        <Select label={t('app.region')} value={f.region} onChange={(region) => set({ region })} any={t('app.any')} options={REGION_CODES.map((r) => [r, t(`region.${r}`)])} />
        <div className="pair">
          <PriceInput label={t('app.priceMin')} value={f.min} onChange={(min) => set({ min })} />
          <PriceInput label={t('app.priceMax')} value={f.max} onChange={(max) => set({ max })} />
        </div>
        <label className="check"><input type="checkbox" checked={f.today} onChange={(e) => set({ today: e.target.checked })} />{t('app.today')}</label>
        {(on > 0 || f.category) && <button onClick={() => setF({ ...empty, q: f.q, sort: f.sort })}>{t('app.clear')}</button>}
      </details>
      )}
      {!bare && <Loaded state={state}>
        {({ items, total, similar }) => (
          <>
            <p className="muted" role="status">{total >= MAX_RESULTS ? t('app.foundMany', { count: MAX_RESULTS }) : total ? t('app.found', { count: total }) : t('app.noResult')}</p>
            {items.length > 0 && <BookList items={items} open={(b) => go(`buyer/book/${b.id}`)} />}
            {trade && !total && <button className="primary" onClick={() => go('buyer/requests')}>{t('buyer.request')}</button>}
            <Pager page={f.page} total={total} go={(page) => { set({ page }); window.scrollTo(0, 0); }} />
            {similar.length > 0 && <><h2>{t('app.similar')}</h2><BookList items={similar} open={(b) => go(`buyer/book/${b.id}`)} /></>}
            {total > 0 && <button className="quiet link" onClick={() => go('buyer/sorting')}>{t('app.howSorted')}</button>}
          </>
        )}
      </Loaded>}
    </>
  );
}

function Book({ id, me, go }: { id: string; me: Me; go: Go }) {
  const state = useLoad<BookCard>(`/books/${id}`, true);
  const { busy, error, run } = useAction();
  const { here, ask, failed } = useHere();
  const far = (o: CardOffer) => (here ? distanceKm(here, o) : 0);
  return (
    <Loaded state={state}>
      {(b) => (
        <>
          {b.coverImageId && <img className="hero" src={imageUrl(b.coverImageId, 'm')} alt={b.title} />}
          <div><h1>{b.title}</h1><p className="muted">{b.authors.join(', ')}</p>{b.rating !== null && <p>{t('app.rating', { rating: b.rating.toFixed(1), count: b.reviewCount })}</p>}</div>
          {me.trade && <CartButton go={go} plain />}
          <div className="actions">
            <button disabled={busy} aria-pressed={b.favorite} onClick={() => run(async () => {
              await api(`/books/${b.id}/favorite`, 'PUT', { on: !b.favorite });
              state.reload();
            })}>{t(b.favorite ? 'fav.remove' : 'fav.add')}</button>
            <button onClick={() => shareLink(b.shareUrl, b.title)}>{t('book.share')}</button>
          </div>
          <Problem text={error} />
          <h2>{t('app.sellers')}</h2>
          {b.offers.length > 1 && 'geolocation' in navigator && (
            <div className="actions"><button onClick={ask}>{t(here ? 'near.again' : 'near.sort')}</button></div>
          )}
          {failed && <p className="muted">{t('near.failed')}</p>}
          {b.offers.length === 0 ? <p className="empty">{t('book.noOffers')}</p> : (
            <ul className="list">
              {(here ? [...b.offers].sort((x, y) => far(x) - far(y)) : b.offers).map((o) => <Offer key={o.id} offer={o} title={b.title} me={me} go={go} distance={here ? far(o) : null} />)}
            </ul>
          )}
          <Facts rows={([
            [t('app.category'), b.category], [t('app.publisher'), b.publisher], [t('app.year'), b.year], [t('app.pagesCount'), b.pages],
            [t('app.lang'), t(`blang.${b.lang}`)], [t('app.script'), t(`bscript.${b.script}`)], [t('app.coverType'), b.cover && t(`bcover.${b.cover}`)], [t('app.barcode'), b.barcode],
          ] as [string, string | number | null][]).filter(([, v]) => v)} />
          {b.description && <><h2>{t('app.description')}</h2><p className="text">{b.description}</p></>}
          {b.reviewCount > 0 && <Reviews id={b.id} me={me} />}
          <Reveal label={t('complaint.button')}>{(close) => <Complaint id={b.id} close={close} />}</Reveal>
        </>
      )}
    </Loaded>
  );
}

function Offer({ offer: o, title, me, go, distance }: { offer: CardOffer; title: string; me: Me; go: Go; distance: number | null }) {
  const { busy, error, run } = useAction();
  const [added, setAdded] = useState(false);
  const own = me.shop?.id === o.shopId;
  const add = async () => {
    const inCart = (await api<{ shops: { lines: { offerId: string; quantity: number }[] }[] }>('/cart')).shops.flatMap((s) => s.lines).find((l) => l.offerId === o.id)?.quantity ?? 0;
    return { inCart, put: (quantity: number) => api('/cart', 'PUT', { offerId: o.id, quantity }) };
  };
  return (
    <li>
      <div className="row">
        <div className="split">
          <strong className="price">{t('price.som', { price: som(o.price) })}</strong>{o.oldPrice !== null && <s className="muted">{som(o.oldPrice)}</s>}
        </div>
        <span>{t(`cond.${o.condition}`)}{o.grade && `, ${t(`grade.${o.grade}`)}`}{o.stale && ` · ${t('offer.stale')}`}</span>
        {o.note && <span>{o.note}</span>}
        {o.images.length > 0 && (
          <div className="photos">
            {o.images.map((image, i) => <img key={image} src={imageUrl(image, 'm')} alt={`${title}, ${i + 1}`} loading="lazy" width="140" height="186" />)}
          </div>
        )}
        <b>{o.shopName}{o.shopRating && ` ${t('app.rating', { rating: o.shopRating.rating.toFixed(1), count: o.shopRating.count })}`}</b>
        <span>{t(`region.${o.region}`)}, {o.address}{distance !== null && ` · 📍 ${km(distance)}`}</span>
        <span>{t(o.today ? 'shop.openToday' : 'shop.closedToday')} · {t('offer.stock', { count: o.stock })}</span>
        {!o.pro && <span className="muted">{t('offer.visitApp')}</span>}
        {me.trade && o.pro && o.deliveryFee !== null && <span>{t('cart.fromDelivery', { price: som(o.deliveryFee) })}</span>}
        {me.trade && o.pro && !own && (
          <div className="actions">
            <button disabled={busy} onClick={() => run(async () => { const { inCart, put } = await add(); await put(inCart + 1); setAdded(true); })}>{t(added ? 'app.addedMore' : 'cart.add')}</button>
            <button className="primary" disabled={busy} onClick={() => run(async () => { const { inCart, put } = await add(); if (!inCart) await put(1); go('buyer/cart'); })}>{t('cart.buyNow')}</button>
          </div>
        )}
        {added && <span role="status">✅ {t('cart.added')}</span>}
        <Problem text={error} />
        <div className="actions">
          <button onClick={() => go(`buyer/shop/${o.shopId}`)}>{t('shop.books')}</button>
          <button onClick={() => openLink(mapUrl(o))}>{t('shop.map')}</button>
        </div>
        {!own && <Reveal label={t('question.button')}>{(close) => <Ask offerId={o.id} close={close} />}</Reveal>}
      </div>
    </li>
  );
}

function Ask({ offerId, close }: { offerId: string; close(): void }) {
  const [text, setText] = useState('');
  const [sent, setSent] = useState(false);
  const { busy, error, run } = useAction();
  if (sent) return <p role="status">{t('question.sent')}</p>;
  return (
    <>
      <Field label={t('question.label')}><textarea maxLength={500} value={text} onChange={(e) => setText(e.target.value)} /></Field>
      <Problem text={error} />
      <Actions busy={busy} label={t('app.send')} close={close} disabled={text.trim().length < 2} run={() => run(async () => { await api(`/offers/${offerId}/questions`, 'POST', { text }); setSent(true); })} />
    </>
  );
}

function Reviews({ id, me }: { id: string; me: Me }) {
  const [page, setPage] = useState(0);
  const state = useLoad<ReviewPage>(`/books/${id}/reviews?page=${page}`);
  const { busy, error, run } = useAction();
  const [text, setText] = useState('');
  const send = (path: string, body: object) => run(async () => { await api(path, 'POST', body); setText(''); state.reload(); });
  return (
    <>
      <h2>{t('app.reviews')}</h2>
      <Loaded state={state}>
        {({ items, total }) => (
          <>
            <ul className="list">
              {items.map((r) => (
                <li key={r.id} className="row">
                  <b>{'★'.repeat(r.rating)}{'☆'.repeat(5 - r.rating)} {r.name}</b>
                  <span>{r.shop}, {formatDateTime(r.at)}</span>
                  {r.text && <p className="text">{r.text}</p>}
                  {r.reply && <p className="text"><b>{r.shop}:</b> {r.reply}</p>}
                  {r.mine && (
                    <Reveal label={t('app.replyAs')}>
                      {(close) => <><Field label={t('app.yourShopReply')}><textarea maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} /></Field><Actions busy={busy} label={t('app.send')} close={close} disabled={text.trim().length < 2} run={() => send(`/trade/reviews/${r.id}/reply`, { text })} /></>}
                    </Reveal>
                  )}
                  {me.permissions.includes('books.review') && (
                    <Reveal label={t('app.hideReview')} danger>
                      {(close) => <><Field label={t('app.reason')}><input maxLength={300} value={text} onChange={(e) => setText(e.target.value)} /></Field><Actions busy={busy} label={t('app.hideReview')} close={close} disabled={text.trim().length < 5} run={() => send(`/admin/reviews/${r.id}/hide`, { reason: text })} /></>}
                    </Reveal>
                  )}
                </li>
              ))}
            </ul>
            <Problem text={error} />
            <Pager page={page} total={total} go={setPage} />
          </>
        )}
      </Loaded>
    </>
  );
}

function Complaint({ id, close }: { id: string; close(): void }) {
  const [reason, setReason] = useState<ComplaintReason>('PIRATED');
  const [note, setNote] = useState('');
  const [sent, setSent] = useState(false);
  const { busy, error, run } = useAction();
  if (sent) return <p role="status">{t('done.complaint')}</p>;
  return (
    <>
      <Select label={t('app.reason')} value={reason} onChange={(v) => setReason(v as ComplaintReason)} options={COMPLAINT_LIST.map((r) => [r, t(`complaint.${r}`)])} />
      <Field label={t('app.note')}><textarea maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <Problem text={error} />
      <Actions busy={busy} label={t('complaint.button')} close={close} disabled={reason === 'OTHER' && note.trim().length < 5} run={() => run(async () => {
        await api(`/books/${id}/complaints`, 'POST', { reason, note });
        setSent(true);
      })} />
    </>
  );
}

function Favorites({ go }: { go: Go }) {
  const [page, setPage] = useRemembered('favorites', 0);
  return (
    <>
      <h1>{t('buyer.favorites')}</h1>
      <Loaded state={useLoad<BookPage>(`/favorites?page=${page}`)}>
        {({ items, total }) => total === 0 ? <p className="empty">{plain(t('fav.empty')).split('\n').at(-1)}</p> : (
          <>
            <ul className="list books">
              {items.map((b) => (
                <li key={b.id}>
                  <button onClick={() => go(`buyer/book/${b.id}`)}>
                    <Cover id={b.coverImageId} title={b.title} />
                    <div><b>{b.title}</b><span>{b.authors.join(', ')}</span>{b.price === null ? <span>{t('book.noOffers')}</span> : <strong>{t('price.from', { price: som(b.price) })}</strong>}</div>
                  </button>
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

function Shops({ go }: { go: Go }) {
  const [page, setPage] = useRemembered('shops', 0);
  return (
    <>
      <h1>{t('buyer.shops')}</h1>
      <Loaded state={useLoad<Paged<PublicShop>>(`/shops?page=${page}`, true)}>
        {({ items, total }) => total === 0 ? <p className="empty">{plain(t('buyer.shopsEmpty')).split('\n').at(-1)}</p> : (
          <>
            <ul className="list">
              {items.map((s) => (
                <li key={s.id}><button onClick={() => go(`buyer/shop/${s.id}`)}><b>{s.name}</b><span>{t(`region.${s.region}`)}, {s.address}</span></button></li>
              ))}
            </ul>
            <Pager page={page} total={total} go={setPage} />
          </>
        )}
      </Loaded>
    </>
  );
}

function Shop({ id, go }: { id: string; go: Go }) {
  const [page, setPage] = useRemembered(`shop:${id}`, 0);
  return (
    <Loaded state={useLoad<PublicShop>(`/shops/${id}`, true)}>
      {(s) => (
        <>
          <h1>{s.name}</h1>
          <Facts rows={[[t('field.address'), `${t(`region.${s.region}`)}, ${s.address}`], [t('field.hours'), hours(s)]]} />
          <button onClick={() => openLink(mapUrl(s))}>{t('shop.map')}</button>
          <ShopBranches id={id} />
          <h2>{t('shop.books')}</h2>
          <ShopBooks id={id} page={page} setPage={setPage} go={go} />
        </>
      )}
    </Loaded>
  );
}

function ShopBranches({ id }: { id: string }) {
  const state = useLoad<{ name: string; region: string; address: string; latitude: number; longitude: number }[]>(`/shops/${id}/branches`, true);
  if (!state.data?.length) return null;
  return (
    <>
      <h2>{t('shop.branchesTitle')}</h2>
      <ul className="list">
        {state.data.map((b) => (
          <li key={`${b.latitude}:${b.longitude}:${b.name}`} className="row">
            <div><b>{b.name}</b><span>{t(`region.${b.region}`)}, {b.address}</span></div>
            <button onClick={() => openLink(mapUrl(b))}>{t('shop.map')}</button>
          </li>
        ))}
      </ul>
    </>
  );
}

function ShopBooks({ id, page, setPage, go }: { id: string; page: number; setPage(p: number): void; go: Go }) {
  return (
    <Loaded state={useLoad<BookPage>(`/books?shopId=${id}&page=${page}`, true)}>
      {({ items, total }) => total === 0 ? <p className="empty">{t('app.empty')}</p> : (
        <>
          <BookList items={items} open={(b) => go(`buyer/book/${b.id}`)} />
          <Pager page={page} total={Math.min(total, PAGE_SIZE * 500)} go={setPage} />
        </>
      )}
    </Loaded>
  );
}

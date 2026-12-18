import { lazy, Suspense, useState } from 'react';
import type { BookBody, BookRow, BulkAction, Grade, Lookup, MemberRole, OfferFilter, OfferSaved, OwnShop, Paged, ShopOffer, PriceHint } from '@kb/contracts';
import { GRADE_LIST, OFFER_FILTER_LIST } from '@kb/contracts/limits';
import { api, t, useAction, useLoad, useRemembered } from './api.ts';
import { BookFields, bookOf, bookReady, emptyBook, Images, ImportForm } from './forms.tsx';
import type { Go } from './main.tsx';
import { Money } from './money.tsx';
import { Orders, OrderView } from './order.tsx';
import { Sale, ShopRequests } from './shop-trade.tsx';
import { buzz } from './telegram.ts';
import { Actions, BookList, Cover, Facts, Field, hours, Loaded, NumberInput, Pager, plain, PriceInput, Problem, Reveal, Select, som, toTiyin, useDebounced } from './ui.tsx';
import { Customers, Today } from './workspace.tsx';

const Scanner = lazy(() => import('./scanner.tsx'));
const Growth = lazy(() => import('./shop-growth.tsx'));
const Branches = lazy(() => import('./expand.tsx').then((x) => ({ default: x.OfferBranches })));
const Expand = lazy(() => import('./expand.tsx').then((x) => ({ default: ({ page }: { page: string }) => (page === 'team' ? <x.TeamPage /> : page === 'api' ? <x.ApiPage /> : <x.BranchesPage />) })));

/** Sotuvchi faqat buyurtma va do'kondagi sotuvni, menejer pul va jamoadan boshqasini ko'radi. Server ham shuni tekshiradi. */
const ALLOWED: Record<MemberRole, ReadonlySet<string> | null> = {
  OWNER: null,
  MANAGER: new Set(['add', 'import', 'offer', 'orders', 'order', 'sale', 'requests', 'channel', 'quotes', 'fix', 'branches', '']),
  CLERK: new Set(['orders', 'order', 'sale', '']),
};

/** Egasi bergan qo'shimcha huquqlar sahifalarni ochadi. Server baribir o'zi tekshiradi. */
const EXTRA: Record<string, string[]> = { managerReports: ['report', 'customers'], managerPromos: ['promos'], clerkCatalog: ['add', 'import', 'offer', 'fix'] };

export default function Seller({ shop, role, rights, trade, path: [page, id], go, back }: { shop: OwnShop; role: MemberRole; rights: string[]; trade: boolean; path: string[]; go: Go; back(): void }) {
  const allowed = ALLOWED[role];
  const extra = rights.flatMap((r) => EXTRA[r] ?? []);
  if (allowed && !allowed.has(page ?? '') && !extra.includes(page ?? '')) return <p className="empty">{t('team.noAccess')}</p>;
  if (role === 'CLERK' && !page) return <ClerkHome shop={shop} trade={trade} catalog={extra.includes('add')} go={go} />;
  switch (page) {
    case 'team': case 'api': case 'branches': return <Expand page={page} />;
    case 'add': return <Add live={shop.status === 'APPROVED'} go={go} />;
    case 'import': return <Import />;
    case 'offer': return <OfferPage id={id!} go={go} back={back} />;
    case 'orders': return <Orders viewer="shop" go={go} />;
    case 'order': return <OrderView id={id!} viewer="shop" go={go} />;
    case 'sale': return <Sale />;
    case 'money': return <Money go={go} />;
    case 'requests': return <ShopRequests go={go} />;
    case 'promos': case 'channel': case 'quotes': case 'report': return <Growth page={page} />;
    case 'fix': return <Fix id={id!} back={back} />;
    case 'customers': return <Customers />;
    default: return <Offers shop={shop} owner={role === 'OWNER'} extra={extra} trade={trade} go={go} />;
  }
}

function ClerkHome({ shop, trade, catalog, go }: { shop: OwnShop; trade: boolean; catalog: boolean; go: Go }) {
  return (
    <>
      <h1>{shop.name}</h1>
      <p className="muted">{t('team.CLERK')}</p>
      <div className="actions">
        {trade && <button className="primary" onClick={() => go('seller/orders')}>{t('app.orders')}</button>}
        <button onClick={() => go('seller/sale')}>{t('seller.sale')}</button>
        {catalog && <button onClick={() => go('seller/add')}>{t('seller.add')}</button>}
      </div>
    </>
  );
}

function Offers({ shop, owner, extra, trade, go }: { shop: OwnShop; owner: boolean; extra: string[]; trade: boolean; go: Go }) {
  const may = (page: string) => owner || extra.includes(page);
  const [f, setF] = useRemembered('offers', { q: '', filter: 'all' as OfferFilter, page: 0 });
  const [fresh, setFresh] = useState<Record<string, ShopOffer>>({});
  const [picked, setPicked] = useState<string[] | null>(null);
  const q = useDebounced(f.q).trim();
  const state = useLoad<Paged<ShopOffer>>(`/shop/offers?page=${f.page}&filter=${f.filter}&q=${encodeURIComponent(q)}`, true);
  const set = (patch: Partial<typeof f>) => setF({ ...f, page: 0, ...patch });
  return (
    <>
      <h1>{shop.name}</h1>
      {shop.status !== 'APPROVED' && <p className="alert">{t(`status.${shop.status}`)}{shop.status === 'SUSPENDED' && shop.statusNote && `: ${shop.statusNote}`}</p>}
      {shop.status === 'APPROVED' && <Today go={go} filter={(filter) => set({ filter })} />}
      {shop.status === 'APPROVED' && shop.plan === 'BASIC' && owner && (
        <details className="panel">
          <summary>{t('plan.basicTitle')}</summary>
          <p>{t('plan.basicHas')}</p>
          <p className="muted">{t('plan.proHas')}</p>
        </details>
      )}
      {/* Har kuni kerakli 3 ta amal ko'rinib turadi, qolgani "Ko'proq" ichida: ekran tugma devoriga aylanmaydi. */}
      {shop.status !== 'SUSPENDED' && (
        <div className="actions">
          <button className="primary" onClick={() => go('seller/add')}>{t('seller.add')}</button>
          {shop.status === 'APPROVED' && trade && <button onClick={() => go('seller/orders')}>{t('app.orders')}</button>}
          {shop.status === 'APPROVED' && <button onClick={() => go('seller/sale')}>{t('seller.sale')}</button>}
        </div>
      )}
      {shop.status !== 'SUSPENDED' && (
        <details className="panel more">
          <summary>{t('app.more')}</summary>
          <div className="actions">
            <button onClick={() => go('seller/import')}>{t('app.importExcel')}</button>
            {shop.status === 'APPROVED' && <>
              {trade && <button onClick={() => go('seller/requests')}>{t('app.requests')}</button>}
              {trade && owner && <button onClick={() => go('seller/money')}>{t('app.money')}</button>}
              {may('report') && <button onClick={() => go('seller/report')}>{t('app.report')}</button>}
              {trade && may('promos') && <button onClick={() => go('seller/promos')}>{t('app.promos')}</button>}
              <button onClick={() => go('seller/channel')}>{t('app.channel')}</button>
              {trade && <button onClick={() => go('seller/quotes')}>{t('app.quotes')}</button>}
              <button onClick={() => go('seller/branches')}>{t('branch.manage')}</button>
              {trade && may('customers') && <button onClick={() => go('seller/customers')}>{t('ws.customers')}</button>}
              {owner && <button onClick={() => go('seller/team')}>{t('team.manage')}</button>}
              {owner && <button onClick={() => go('seller/api')}>{t('api.manage')}</button>}
            </>}
          </div>
        </details>
      )}
      <input type="search" aria-label={t('app.findBook')} placeholder={t('app.findBook')} maxLength={120} value={f.q} onChange={(e) => set({ q: e.target.value })} />
      <Select label={t('field.status')} value={f.filter} onChange={(v) => set({ filter: v as OfferFilter })} options={OFFER_FILTER_LIST.map((x) => [x, t(`offers.${x}`)])} />
      <Loaded state={state}>
        {({ items, total }) => total === 0 ? <p className="empty">{t('app.empty')}</p> : (
          <>
            <label className="check">
              <input type="checkbox" checked={picked !== null} onChange={(e) => setPicked(e.target.checked ? [] : null)} />{t('app.bulk')}
            </label>
            {picked && <Bulk count={picked.length || total} picked={picked} scope={{ filter: f.filter, q }} done={() => { setFresh({}); state.reload(); }} />}
            <ul className="list">
              {items.map((o) => (
                <OfferRow key={o.id} offer={fresh[o.id] ?? o} go={go} onChange={(next) => setFresh({ ...fresh, [o.id]: next })}
                  {...(picked ? { checked: picked.includes(o.id), check: (on: boolean) => setPicked(on ? [...picked, o.id] : picked.filter((x) => x !== o.id)) } : {})} />
              ))}
            </ul>
            <Pager page={f.page} total={total} go={(page) => { setFresh({}); set({ page }); }} />
          </>
        )}
      </Loaded>
      <details className="panel">
        <summary>{t('section.seller')}</summary>
        <Facts rows={[
          [t('field.phone'), shop.phone], [t('field.address'), `${t(`region.${shop.region}`)}, ${shop.address}`], [t('field.hours'), hours(shop)], [t('field.taxId'), shop.taxId],
        ]} />
      </details>
    </>
  );
}

const stateText = (o: ShopOffer) =>
  o.book.status === 'BLOCKED' ? t('bstatus.BLOCKED') : o.book.status === 'PENDING' ? t('bstatus.PENDING') : o.status === 'HIDDEN' ? t('offers.hidden') : o.stale ? t('offers.stale') : '';

function OfferRow({ offer: o, go, onChange, checked, check }: { offer: ShopOffer; go: Go; onChange(o: ShopOffer): void; checked?: boolean; check?: (on: boolean) => void }) {
  const [price, setPrice] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  const step = (delta: 1 | -1) => run(async () => onChange(await api<ShopOffer>(`/shop/offers/${o.id}/step`, 'POST', { delta })));
  const note = stateText(o);
  return (
    <li>
      <div className="row">
        <div className="split">
          {check && <input type="checkbox" checked={checked} aria-label={`${t('app.select')}: ${o.book.title}`} onChange={(e) => check(e.target.checked)} />}
          <button className="plain" onClick={() => go(`seller/offer/${o.id}`)}>
            <b>{o.book.title}</b><span>{[o.book.authors[0], o.grade && `${t('cond.USED')}, ${t(`grade.${o.grade}`)}`].filter(Boolean).join(' · ')}</span>{note && <span>{note}</span>}
          </button>
        </div>
        {price === null ? (
          <div className="split">
            <button className="grow" onClick={() => setPrice(String(o.price / 100))} aria-label={`${t('app.price')}: ${som(o.price)}`}>
              {som(o.salePrice ?? o.price)}{o.salePrice !== null && <s className="muted"> {som(o.price)}</s>}
            </button>
            <button disabled={busy || o.quantity === 0} onClick={() => step(-1)} aria-label={`${t('offer.quantity')} −1`}>−</button>
            <output aria-label={t('offer.quantity')}>{o.quantity}</output>
            <button disabled={busy} onClick={() => step(1)} aria-label={`${t('offer.quantity')} +1`}>+</button>
          </div>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); void run(async () => { onChange(await api<ShopOffer>(`/shop/offers/${o.id}`, 'PATCH', { price: toTiyin(price) })); setPrice(null); }); }}>
            <PriceInput label={t('app.price')} value={price} onChange={setPrice} autoFocus />
            <div className="actions">
              <button type="button" onClick={() => setPrice(null)}>{t('btn.cancel')}</button>
              <button className="primary" disabled={busy || !toTiyin(price)}>{t('app.save')}</button>
            </div>
          </form>
        )}
        <Problem text={error} />
      </div>
    </li>
  );
}

const BULK = { price: 'app.bulkPrice', discount: 'app.bulkDiscount', hide: 'app.bulkHide', show: 'app.bulkShow', confirm: 'app.bulkConfirm' } as const;
function Bulk({ count, picked, scope, done }: { count: number; picked: string[]; scope: { filter: OfferFilter; q: string }; done(): void }) {
  const [type, setType] = useState<BulkAction['type']>('price');
  const [percent, setPercent] = useState('');
  const [result, setResult] = useState('');
  const { busy, error, run } = useAction();
  const asks = type === 'price' || type === 'discount';
  const value = Number(percent);
  const valid = !asks || (/^-?\d{1,3}$/.test(percent) && (type === 'price' ? value >= -90 && value <= 200 && value !== 0 : value >= 0 && value <= 90));
  return (
    <section className="panel">
      <p>{t(picked.length ? 'app.bulkSelected' : 'app.bulkScope', { count })}</p>
      <Select label={t('app.bulk')} value={type} onChange={(v) => { setType(v as BulkAction['type']); setResult(''); }} options={Object.entries(BULK).map(([k, key]) => [k, t(key)])} />
      {asks && (
        <Field label={t(type === 'price' ? 'app.percentPrice' : 'app.percentDiscount')}>
          <input inputMode={type === 'price' ? 'text' : 'numeric'} maxLength={4} value={percent} onChange={(e) => setPercent(e.target.value.replace('−', '-').replace(/[^\d-]/g, ''))} />
        </Field>
      )}
      <Problem text={error} />
      <button className="primary" disabled={busy || !valid} onClick={() => run(async () => {
        const action = asks ? { type, percent: value } : { type };
        const { changed, skipped } = await api<{ changed: number; skipped: number }>('/shop/offers/bulk', 'POST', { ids: picked.length ? picked : null, ...scope, action });
        setResult(t('app.bulkResult', { changed, skipped }));
        done();
      })}>{t('app.bulkRun')}</button>
      {result && <p role="status">{result}</p>}
    </section>
  );
}

type Pick = { book: BookRow; mine: Lookup['mine'] } | { create: BookBody };

/** Tashqi manba bergan maydonlargina to'ldiriladi. Bo'lim, rasm va narxni sotuvchi o'zi tanlaydi. */
const fromFound = (barcode: string | null, f: NonNullable<Lookup['found']>): BookBody => ({
  ...emptyBook, barcode, title: f.title, authors: f.authors, publisher: f.publisher, year: f.year, pages: f.pages, lang: f.lang ?? emptyBook.lang,
});

/** Bitta oyna: skaner, kod yoki nom. Saqlangach shu yerga qaytadi, skaner ochiq bo'lsa, keyingi kitobni kutadi. */
function Add({ live, go }: { live: boolean; go: Go }) {
  const [q, setQ] = useState('');
  const [scanning, setScanning] = useState(false);
  const [serial, setSerial] = useState(false);
  const [result, setResult] = useState<Lookup>();
  const [pick, setPick] = useState<Pick>();
  const [saved, setSaved] = useState('');
  const { busy, error, run } = useAction();
  const look = (text: string) => run(async () => {
    setSaved('');
    const next = await api<Lookup>(`/shop/lookup?q=${encodeURIComponent(text)}`);
    setResult(next);
    if (next.barcode && next.items[0] && !next.blocked) setPick({ book: next.items[0], mine: next.mine });
  });
  const reset = () => { setPick(undefined); setResult(undefined); setQ(''); };

  if (pick) {
    const title = 'book' in pick ? pick.book.title : '';
    return (
      <AddOffer pick={pick} cancel={reset} done={(name, status) => {
        buzz();
        setSaved(`${name || title}: ${t(status === 'PENDING' ? 'add.savedPending' : live ? 'add.savedLive' : 'add.savedShopPending')}`);
        reset();
        setScanning(serial);
      }} />
    );
  }
  return (
    <>
      <h1>{t('seller.add')}</h1>
      {saved && <p className="alert" role="status">✅ {saved}</p>}
      {scanning ? (
        <Suspense fallback={<div className="skeleton"><i /></div>}>
          <Scanner close={() => { setScanning(false); setSerial(false); }} found={(code) => { setScanning(false); setSerial(true); setQ(code); void look(code); }} />
        </Suspense>
      ) : <button className="primary" onClick={() => { setSaved(''); setScanning(true); }}>{t(serial ? 'app.scanNext' : 'app.scan')}</button>}
      <form onSubmit={(e) => { e.preventDefault(); if (q.trim()) void look(q.trim()); }}>
        <Field label={t('app.findBook')}><input type="search" enterKeyHint="search" maxLength={120} value={q} onChange={(e) => { setQ(e.target.value); setResult(undefined); }} /></Field>
        <button disabled={busy || !q.trim()}>{t('buyer.search')}</button>
      </form>
      <Problem text={error || (result?.blocked ? t('err.bookBlocked') : '')} />
      {result && !result.blocked && (
        <>
          <p>{plain(result.items.length ? t('add.choose', { q }) : result.barcode ? t('add.unknown', { barcode: result.barcode }) : t('add.notFound', { q })).split('\n').at(-1)}</p>
          {result.items.length > 0 && <BookList items={result.items} open={(book) => setPick({ book, mine: null })} />}
          {result.found && (
            <div className="panel" data-found="">
              <b>{result.found.title}</b>
              <p>{[result.found.authors.join(', '), result.found.publisher, result.found.year].filter(Boolean).join(' · ')}</p>
              <p className="muted">{t('app.foundNote', { source: t(`isbn.${result.found.source}`) })}</p>
              <button className="primary" onClick={() => setPick({ create: fromFound(result.barcode, result.found!) })}>{t('app.useFound')}</button>
            </div>
          )}
        </>
      )}
      <button onClick={() => setPick({ create: { ...emptyBook, barcode: result?.barcode ?? null, title: result && !result.barcode ? q.trim() : '' } })}>{t(result?.found ? 'add.manual' : 'add.create')}</button>
      <button onClick={() => go('seller/import')}>{t('app.importExcel')}</button>
    </>
  );
}

/** Boshqa do'konlardagi narx: sotuvchi raqobatbardosh narx qo'yadi. Bir bosishda o'rtacha narxni oladi. */
function MarketPrice({ bookId, setPrice }: { bookId: string; setPrice(p: string): void }) {
  const { data } = useLoad<PriceHint>(`/shop/price-hint/${bookId}`);
  if (!data) return null;
  if (!data.shops) return <p className="muted">{t('hint.alone')}</p>;
  return (
    <section className="panel" aria-label={t('hint.title')}>
      <p>{t('hint.line', { shops: data.shops, min: som(data.min!), max: som(data.max!) })}</p>
      <button type="button" onClick={() => setPrice(String(data.median! / 100))}>{t('hint.use', { price: som(data.median!) })}</button>
    </section>
  );
}

function AddOffer({ pick, cancel, done }: { pick: Pick; cancel(): void; done(title: string, status: OfferSaved['bookStatus']): void }) {
  const mine = 'book' in pick ? pick.mine : null;
  const [book, setBook] = useState('create' in pick ? pick.create : emptyBook);
  const [price, setPrice] = useState(mine ? String(mine.price / 100) : '');
  const [quantity, setQuantity] = useState(mine ? String(mine.quantity) : '1');
  const [grade, setGrade] = useState<Grade | ''>('');
  const [images, setImages] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const { busy, error, run } = useAction();
  const isNew = 'create' in pick;
  const ready = toTiyin(price) > 0 && quantity !== '' && (!grade || images.length >= 2) && (!isNew || (bookReady(book) && book.coverImageId));
  return (
    <form onSubmit={(e) => {
      e.preventDefault();
      if (!ready) return;
      void run(async () => {
        const offer = { price: toTiyin(price), quantity: Number(quantity), grade: grade || null, note: note || null, imageIds: grade ? images : [] };
        const saved = isNew ? await api<OfferSaved>('/shop/books', 'POST', { book, offer }) : await api<OfferSaved>('/shop/offers', 'POST', { ...offer, bookId: pick.book.id });
        done(isNew ? book.title : '', saved.bookStatus);
      });
    }}>
      <h1>{isNew ? t('add.create') : pick.book.title}</h1>
      {!isNew && <div className="split"><Cover id={pick.book.coverImageId} title={pick.book.title} /><span className="muted">{pick.book.authors.join(', ')}</span></div>}
      {mine && <p className="alert">{t('add.have', { price: som(mine.price), count: mine.quantity })}</p>}
      {!isNew && <MarketPrice bookId={pick.book.id} setPrice={setPrice} />}
      {isNew && <BookFields book={book} onChange={setBook} to="shop" />}
      <div className="pair">
        <PriceInput label={t('app.price')} value={price} onChange={setPrice} autoFocus={!isNew} />
        <NumberInput label={t('app.quantity')} value={quantity} max={6} onChange={setQuantity} />
      </div>
      <Select label={t('app.condition')} value={grade} onChange={(v) => setGrade(v as Grade | '')} any={t('cond.NEW')} options={GRADE_LIST.map((g) => [g, `${t('cond.USED')}: ${t(`grade.${g}`)}`])} />
      {grade && (
        <>
          <Images label={t('app.usedImagesHint')} ids={images} onChange={setImages} max={6} to="shop" />
          <Field label={t('app.note')}><input maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        </>
      )}
      <Problem text={error} />
      <div className="actions">
        <button type="button" onClick={cancel}>{t('btn.cancel')}</button>
        <button className="primary" disabled={busy || !ready}>{t('app.save')}</button>
      </div>
    </form>
  );
}

function OfferPage({ id, go, back }: { id: string; go: Go; back(): void }) {
  const state = useLoad<ShopOffer>(`/shop/offers/${id}`);
  return <Loaded state={state}>{(offer) => <OfferForm offer={offer} go={go} back={back} reload={state.reload} />}</Loaded>;
}

function OfferForm({ offer: o, go, back, reload }: { offer: ShopOffer; go: Go; back(): void; reload(): void }) {
  const [price, setPrice] = useState(String(o.price / 100));
  const [sale, setSale] = useState(o.salePrice === null ? '' : String(o.salePrice / 100));
  const [quantity, setQuantity] = useState(String(o.quantity));
  const [grade, setGrade] = useState(o.grade);
  const [images, setImages] = useState(o.images);
  const [note, setNote] = useState(o.note ?? '');
  const [weight, setWeight] = useState(o.weightGrams === null ? '' : String(o.weightGrams));
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();
  const patch = (body: object) => run(async () => {
    await api(`/shop/offers/${o.id}`, 'PATCH', body);
    setSaved(true);
    reload();
  });
  const sameImages = images.join() === o.images.join();
  return (
    <>
      <div className="split"><Cover id={o.book.coverImageId} title={o.book.title} /><div><h1>{o.book.title}</h1><p className="muted">{o.book.authors.join(', ')}</p></div></div>
      {o.book.status === 'PENDING' && <p className="alert">{t('offer.pending')}</p>}
      {o.book.status === 'BLOCKED' && <p className="alert">{t('offer.blocked', { reason: o.book.reason ?? '' })}</p>}
      {o.book.canFix && <button onClick={() => go(`seller/fix/${o.id}`)}>{t('app.fixBook')}</button>}
      {o.status === 'HIDDEN' && <p className="alert">{t('offer.hidden')}</p>}
      {o.stale && <p className="alert">{t('offer.staleHint')}</p>}
      <PriceInput label={t('app.price')} value={price} onChange={setPrice} />
      <PriceInput label={t('app.salePrice')} value={sale} onChange={setSale} />
      <NumberInput label={t('app.quantity')} value={quantity} max={6} onChange={setQuantity} />
      {grade && (
        <>
          <Select label={t('app.grade')} value={grade} onChange={(v) => setGrade(v as Grade)} options={GRADE_LIST.map((g) => [g, t(`grade.${g}`)])} />
          <Images label={t('app.usedImagesHint')} ids={images} onChange={setImages} max={6} to="shop" />
        </>
      )}
      <Field label={t('app.note')}><input maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <Field label={t('offer.weight')}><input inputMode="numeric" maxLength={5} placeholder={t('offer.weightAuto')} value={weight} onChange={(e) => setWeight(e.target.value.replace(/\D/g, ''))} /></Field>
      <p className="muted">{t('offer.weightHint')}</p>
      <Problem text={error} />
      <button className="primary" disabled={busy || !toTiyin(price) || quantity === '' || (weight !== '' && (Number(weight) < 10 || Number(weight) > 30_000))} onClick={() => patch({
        price: toTiyin(price), salePrice: toTiyin(sale) || null, note: note || null,
        ...((weight === '' ? null : Number(weight)) === o.weightGrams ? {} : { weightGrams: weight === '' ? null : Number(weight) }),
        // Son o'zgarmagan bo'lsa yuborilmaydi: shu orada sotilgan kitob qaytib qo'shilib qolmasin.
        ...(Number(quantity) === o.quantity ? {} : { quantity: Number(quantity) }), ...(grade && grade !== o.grade ? { grade } : {}), ...(sameImages ? {} : { imageIds: images }),
      })}>{t('app.save')}</button>
      {saved && <p className="saved" role="status">{t('app.saved')}</p>}
      <Suspense fallback={null}><Branches offerId={o.id} changed={reload} /></Suspense>
      <div className="actions">
        {o.stale && <button disabled={busy} onClick={() => patch({ quantity: o.quantity })}>{t('offer.confirm')}</button>}
        <button disabled={busy} onClick={() => patch({ status: o.status === 'HIDDEN' ? 'ACTIVE' : 'HIDDEN' })}>{t(o.status === 'HIDDEN' ? 'offer.show' : 'offer.hide')}</button>
      </div>
      <Reveal label={t('offer.remove')} danger>
        {(close) => (
          <>
            <p>{plain(t('offer.removeAsk', { title: o.book.title }))}</p>
            <Actions busy={busy} label={t('app.confirmRemove')} close={close} run={() => run(async () => { await api(`/shop/offers/${o.id}/archive`, 'POST'); back(); })} />
          </>
        )}
      </Reveal>
    </>
  );
}

function Fix({ id, back }: { id: string; back(): void }) {
  return <Loaded state={useLoad<ShopOffer>(`/shop/offers/${id}`)}>{(o) => <FixForm id={o.book.id} initial={bookOf(o.book)} back={back} />}</Loaded>;
}
function FixForm({ id, initial, back }: { id: string; initial: BookBody; back(): void }) {
  const [book, setBook] = useState(initial);
  const { busy, error, run } = useAction();
  return (
    <>
      <h1>{t('app.fixBook')}</h1>
      <BookFields book={book} onChange={setBook} to="shop" />
      <Problem text={error} />
      <button className="primary" disabled={busy || !bookReady(book)} onClick={() => run(async () => { await api(`/shop/books/${id}`, 'PUT', book); back(); })}>{t('app.save')}</button>
    </>
  );
}

function Import() {
  const [sent, setSent] = useState(false);
  const { busy, error, run } = useAction();
  return (
    <>
      <h1>{t('app.importExcel')}</h1>
      <p>{t('import.hintApp')}</p>
      <button disabled={busy} onClick={() => run(async () => { await api('/shop/imports/template', 'POST'); setSent(true); })}>{t('app.templateToChat')}</button>
      {sent && <p role="status">{t('app.templateSent')}</p>}
      <Problem text={error} />
      <ImportForm to="shop" />
    </>
  );
}

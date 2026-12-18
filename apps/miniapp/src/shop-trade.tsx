import { lazy, Suspense, useState } from 'react';
import type { Paged, ShopOffer, ShopRequest } from '@kb/contracts';
import { api, t, useAction, useLoad } from './api.ts';
import { RequestMode, useBranches } from './expand.tsx';
import type { Go } from './main.tsx';
import { buzz } from './telegram.ts';
import { Cover, Loaded, Pager, Problem, som, useDebounced } from './ui.tsx';

const Scanner = lazy(() => import('./scanner.tsx'));

const offerLine = (o: ShopOffer) => `${som(o.salePrice ?? o.price)}${o.grade ? ` · ${t(`grade.${o.grade}`)}` : ''} · ${t('offer.quantity')}: ${o.quantity}`;

/** Do'konning o'z ro'yxatidan kitob tanlash: nom, kod yoki kamera. */
export function PickOffer({ initial = '', label, busy, skip = [], pick }: { initial?: string; label: string; busy: boolean; skip?: string[]; pick(o: ShopOffer): void }) {
  const [text, setText] = useState(initial);
  const q = useDebounced(text).trim();
  const state = useLoad<Paged<ShopOffer>>(`/shop/offers?page=0&filter=all&q=${encodeURIComponent(q)}`);
  return (
    <>
      <input type="search" aria-label={t('app.findBook')} placeholder={t('app.findBook')} maxLength={120} value={text} onChange={(e) => setText(e.target.value)} />
      <Loaded state={state}>
        {({ items }) => {
          const ready = items.filter((o) => o.quantity > 0 && !skip.includes(o.id));
          return ready.length === 0 ? <p className="empty">{t('sale.none')}</p> : (
            <ul className="list">
              {ready.map((o) => (
                <li key={o.id} className="row books">
                  <div className="split"><Cover id={o.book.coverImageId} title={o.book.title} /><div><b>{o.book.title}</b><span>{offerLine(o)}</span></div></div>
                  <div className="actions"><button className="primary" disabled={busy} onClick={() => pick(o)}>{label}</button></div>
                </li>
              ))}
            </ul>
          );
        }}
      </Loaded>
    </>
  );
}

export function Sale() {
  const [code, setCode] = useState('');
  const [scanning, setScanning] = useState(false);
  const [saved, setSaved] = useState('');
  const [round, setRound] = useState(0);
  const { busy, error, run } = useAction();
  const branches = useBranches();
  const [branch, setBranch] = useState('');
  return (
    <>
      <h1>{t('seller.sale')}</h1>
      <p className="muted">{t('sale.hint')}</p>
      {branches.length > 0 && (
        <label className="field"><span>{t('branch.sale')}</span>
          <select value={branch} onChange={(e) => setBranch(e.target.value)}>
            <option value="">{t('branch.any')}</option>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>
      )}
      {saved && <p className="alert" role="status">✅ {saved}</p>}
      <Problem text={error} />
      {scanning ? (
        <Suspense fallback={<div className="skeleton"><i /></div>}>
          <Scanner close={() => setScanning(false)} found={(next) => { setScanning(false); setCode(next); setRound(round + 1); }} />
        </Suspense>
      ) : <button onClick={() => { setSaved(''); setScanning(true); }}>{t('app.scan')}</button>}
      <PickOffer key={round} initial={code} label={t('app.sell')} busy={busy} pick={(o) => run(async () => {
        const { title, left } = branch
          ? await api<{ title: string; left: number }>('/sale/branch', 'POST', { offerId: o.id, quantity: 1, branchId: branch })
          : await api<{ title: string; left: number }>('/trade/sale', 'POST', { offerId: o.id, quantity: 1 });
        buzz();
        setSaved(t('sale.done', { title, left }));
        setCode('');
        setRound(round + 1);
      })} />
    </>
  );
}

export function ShopRequests({ go }: { go: Go }) {
  const prefs = <details className="panel"><summary>{t('request.prefs')}</summary><RequestMode /></details>;
  const [page, setPage] = useState(0);
  const [chosen, setChosen] = useState<ShopRequest>();
  const [sent, setSent] = useState(false);
  const { busy, error, run } = useAction();
  const state = useLoad<Paged<ShopRequest>>(`/trade/requests?page=${page}`);
  const details = (r: ShopRequest) => [t(`region.${r.region}`), r.condition && t(`cond.${r.condition}`), r.maxPrice && t('request.upTo', { price: som(r.maxPrice) })].filter(Boolean).join(' · ');
  if (chosen) {
    return (
      <>
        <h1>{chosen.title}</h1>
        <p className="muted">{details(chosen)}</p>
        <Problem text={error} />
        <PickOffer initial={chosen.title} label={t('app.offerIt')} busy={busy} pick={(o) => run(async () => {
          await api(`/trade/requests/${chosen.id}/answer`, 'POST', { offerId: o.id });
          setSent(true);
          setChosen(undefined);
          state.reload();
        })} />
        <div className="actions"><button onClick={() => setChosen(undefined)}>{t('btn.back')}</button><button onClick={() => go('seller/add')}>{t('seller.add')}</button></div>
      </>
    );
  }
  return (
    <>
      <h1>{t('app.requests')}</h1>
      {prefs}
      {sent && <p className="alert" role="status">✅ {t('request.answered')}</p>}
      <Loaded state={state}>
        {({ items, total }) => total === 0 ? <p className="empty">{t('app.empty')}</p> : (
          <>
            <ul className="list">{items.map((r) => <li key={r.id}><button onClick={() => { setSent(false); setChosen(r); }}><b>{r.title}</b><span>{details(r)}</span></button></li>)}</ul>
            <Pager page={page} total={total} go={setPage} />
          </>
        )}
      </Loaded>
    </>
  );
}

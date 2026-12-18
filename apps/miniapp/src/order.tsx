import { type ReactNode, useEffect, useState } from 'react';
import type { Order, OrderPage, PayLinks } from '@kb/contracts';
import { DISPUTE_LIST, ORDER_FILTER_LIST, REJECT_LIST } from '@kb/contracts/limits';
import { api, loadImage, t, upload, useAction, useLoad, useRemembered } from './api.ts';
import { Images } from './forms.tsx';
import type { Go } from './main.tsx';
import { openLink } from './telegram.ts';
import { Actions, Cover, Facts, Field, formatDateTime, imageUrl, Loaded, mapUrl, Pager, Problem, Reveal, Select, som } from './ui.tsx';

type Viewer = 'buyer' | 'shop' | 'staff';
const BASE = { buyer: '/orders', shop: '/trade/orders', staff: '/admin/orders' } as const;
const PAGE = { buyer: 'buyer/order', shop: 'seller/order', staff: 'admin/order' } as const;
const money = (tiyin: number) => t('price.som', { price: som(tiyin) });
const fee = (tiyin: number) => (tiyin ? money(tiyin) : t('delivery.free'));

export const OrderRows = ({ items, viewer, go }: { items: Order[]; viewer: Viewer; go: Go }) => (
  <ul className="list">
    {items.map((o) => (
      <li key={o.id}>
        <button onClick={() => go(`${PAGE[viewer]}/${o.id}`)}>
          <b>№ {o.code} · {t(`ostatus.${o.status}`)}</b>
          <span>{o.items.map((i) => `${i.title}${i.quantity > 1 ? ` × ${i.quantity}` : ''}`).join(', ')}</span>
          {viewer === 'staff' && o.dispute && o.dispute.status !== 'RESOLVED' && <span className="bad">{t('app.disputeDays', { count: Math.floor((Date.now() - Date.parse(o.dispute.at)) / 86_400_000) })}</span>}
          <span>{money(o.total)} · {viewer === 'shop' ? t(`delivery.${o.method}`) : o.shop.name} · {formatDateTime(o.createdAt)}</span>
        </button>
      </li>
    ))}
  </ul>
);

export function Orders({ viewer, go }: { viewer: 'buyer' | 'shop'; go: Go }) {
  const [f, setF] = useRemembered(`orders:${viewer}`, { filter: viewer === 'shop' ? 'active' : 'all', page: 0 });
  return (
    <>
      <h1>{t(viewer === 'shop' ? 'app.orders' : 'app.myOrders')}</h1>
      <Select label={t('field.status')} value={f.filter} onChange={(filter) => setF({ filter, page: 0 })} options={ORDER_FILTER_LIST.map((x) => [x, t(`orders.${x}`)])} />
      <Loaded state={useLoad<OrderPage>(`${BASE[viewer]}?filter=${f.filter}&page=${f.page}`, true)}>
        {({ items, total }) => total === 0 ? <p className="empty">{t('app.empty')}</p> : (
          <><OrderRows items={items} viewer={viewer} go={go} /><Pager page={f.page} total={total} go={(page) => setF({ ...f, page })} /></>
        )}
      </Loaded>
    </>
  );
}

export function OrderView({ id, viewer, go }: { id: string; viewer: Viewer; go: Go }) {
  const state = useLoad<Order>(`${BASE[viewer]}/${id}`, true);
  const [sent, setSent] = useState('');
  const action = useAction();
  /** Amal bajarilgach yangi holat darhol ko'rinadi. Xato bo'lsa, forma yopilmaydi. */
  const send = (verb: string, body: object = {}, done?: () => void) => action.run(async () => {
    await api(`${BASE[viewer]}/${id}/${verb}`, 'POST', body);
    state.reload();
    done?.();
  });
  return (
    <Loaded state={state}>
      {(o) => (
        <>
          <h1>№ {o.code} · {t(`ostatus.${o.status}`)}</h1>
          {o.pickupCode && <p className="alert">{t('app.code4Mine')} <b className="price">{o.pickupCode}</b></p>}
          <Problem text={action.error} />
          {viewer === 'shop' && <ShopActions order={o} busy={action.busy} send={send} />}
          <ul className="list">
            {o.items.map((i) => (
              <li key={i.offerId} className="row books">
                <div className="split"><Cover id={i.coverImageId} title={i.title} /><div><b>{i.title}</b><span>{money(i.price)} × {i.quantity}</span></div></div>
                {o.canReview && i.rating === null && <Reveal label={t('app.rateIt')}>{(close) => <ReviewForm title={i.title} close={close} busy={action.busy} run={(r) => send('reviews', { bookId: i.bookId, ...r })} />}</Reveal>}
                {i.rating !== null && <span>{t('app.rate', { n: i.rating })}</span>}
              </li>
            ))}
          </ul>
          <Facts rows={[
            [t('cart.itemsTotal'), money(o.itemsTotal)],
            ...((viewer === 'buyer' ? [['cart.discount', o.shopDiscount + o.promoDiscount], ['cart.bonus', o.bonusUsed]] : [['cart.discount', o.shopDiscount], ['order.covered', o.promoDiscount + o.bonusUsed]]) as [string, number][])
              .filter(([, v]) => v > 0).map(([key, v]): [string, string] => [t(key), `−${money(v)}`]),
            [t(`delivery.${o.method}`), fee(o.deliveryFee)], [t('order.total'), <b key="t">{money(o.total)}</b>],
            ...(o.method === 'PICKUP' ? [] : [[t('cart.fee'), t('delivery.days', { min: o.daysMin, max: o.daysMax })] as [string, string]]),
            ...(o.trackNumber ? [[t('order.track'), <code key="c">{o.trackNumber}</code>] as [string, ReactNode]] : []),
          ]} />
          <p className={o.payment === 'CASH' ? 'muted' : ''}>{payText(o, viewer)}</p>
          {viewer === 'buyer' && o.payment === 'ONLINE' && !o.paidAt && (o.status === 'NEW' || o.status === 'AWAITING_PAYMENT') && <Pay order={o} reload={state.reload} />}
          {viewer === 'shop' && o.refund && !o.refund.done && (o.refund.provider === 'PAYME' ? <p className="muted">{t('err.refundPayme')}</p> : (
            <Reveal label={t('order.refundMark')}>{(close) => <><p>{t('order.refundAsk')}</p><Actions busy={action.busy} label={t('order.refundYes')} close={close} run={() => send('refunded', {}, close)} /></>}</Reveal>
          ))}
          {viewer !== 'shop' && (
            <Facts rows={[[t('app.seller'), o.shop.name], ...(o.shop.phone ? [[t('field.phone'), <a key="p" href={`tel:${o.shop.phone}`}>{o.shop.phone}</a>] as [string, ReactNode]] : []), [t('field.address'), `${t(`region.${o.shop.region}`)}, ${o.shop.address}`]]} />
          )}
          <Facts rows={[
            [t('order.recipient'), o.recipient.name],
            ...(o.recipient.phone ? [[t('field.phone'), <a key="p" href={`tel:${o.recipient.phone}`}>{o.recipient.phone}</a>] as [string, ReactNode]] : []),
            ...(o.recipient.region ? [[t('field.address'), [t(`region.${o.recipient.region}`), o.recipient.district, o.recipient.address].filter(Boolean).join(', ')] as [string, string]] : []),
            ...(o.note ? [[t('cart.note'), o.note] as [string, string]] : []), ...(o.gift ? [[t('order.giftMark'), o.giftText ?? '🎁'] as [string, string]] : []),
          ]} />
          {viewer === 'shop' && !o.recipient.phone && o.status === 'NEW' && <p className="muted">{t('order.phoneLater')}</p>}
          <div className="actions">
            {viewer === 'buyer' && o.method === 'PICKUP' && <button onClick={() => openLink(mapUrl(o.shop))}>{t('shop.map')}</button>}
            {viewer === 'shop' && o.recipient.latitude !== null && <button onClick={() => openLink(mapUrl({ latitude: o.recipient.latitude!, longitude: o.recipient.longitude! }))}>{t('shop.map')}</button>}
            {viewer === 'shop' && o.recipient.phone && <button disabled={action.busy} onClick={() => send('label', {}, () => setSent(t('app.sentToChat')))}>{t('order.label')}</button>}
            {viewer === 'buyer' && o.status === 'SHIPPED' && <button className="primary" disabled={action.busy} onClick={() => send('received')}>{t('order.gotIt')}</button>}
            {viewer === 'buyer' && <button disabled={action.busy} onClick={() => action.run(async () => {
              const { added, missing } = await api<{ added: number; missing: number }>(`/orders/${id}/repeat`, 'POST');
              if (added && !missing) go('buyer/cart');
              else setSent(t('app.repeatMissing', { count: missing }));
            })}>{t('app.repeat')}</button>}
          </div>
          {sent && <p className="saved" role="status">{sent}</p>}
          <Receipt order={o} viewer={viewer} />
          {o.dispute && <DisputeView order={o} viewer={viewer} busy={action.busy} send={send} />}
          {o.canDispute && <Reveal label={t('app.return')}>{(close) => <DisputeForm late={o.status === 'SHIPPED'} close={close} busy={action.busy} run={(body) => send('dispute', body)} />}</Reveal>}
          <h2>{t('app.history')}</h2>
          <ol className="timeline">
            {o.history.map((h) => <li key={h.at + h.status}><b>{t(`ostatus.${h.status}`)}</b><span className="muted">{formatDateTime(h.at)}{h.reason && ` · ${reasonText(h.reason)}`}</span></li>)}
          </ol>
          <Chat order={o} viewer={viewer} busy={action.busy} send={send} />
          {o.canCancel && <Reveal label={t('order.cancel')} danger>{(close) => <><p>{t('order.cancelAsk')}</p><Actions busy={action.busy} label={t('order.cancelYes')} close={close} run={() => send('cancel', {}, close)} /></>}</Reveal>}
        </>
      )}
    </Loaded>
  );
}

const payText = (o: Order, viewer: Viewer) => {
  if (o.payment === 'CASH') return t('order.cash');
  if (o.refund) return t(o.refund.done ? 'order.refunded' : viewer === 'shop' ? 'order.refundDue' : 'order.refundWait', { amount: som(o.refund.amount) });
  if (o.paidAt) return t('order.paid', { date: formatDateTime(o.paidAt) });
  if (o.status === 'AWAITING_PAYMENT') return t('order.payBy', { date: formatDateTime(o.payBy!) });
  return t(o.status === 'NEW' ? 'order.payLater' : 'order.unpaid');
};

/** To'lov to'lov tizimining sahifasida o'tadi. Buyurtma faqat uning serveri tasdiqlagach to'langan bo'ladi. */
function Pay({ order: o, reload }: { order: Order; reload(): void }) {
  const state = useLoad<PayLinks>(`/orders/${o.id}/pay`);
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (!opened) return;
    const timer = setInterval(() => document.visibilityState === 'visible' && reload(), 5000);
    return () => clearInterval(timer);
  }, [opened, reload]);
  return (
    <Loaded state={state}>
      {(links) => (
        <>
          {links.map((l) => <button key={l.provider} className="primary" onClick={() => { setOpened(true); openLink(l.url); }}>{t('order.payWith', { provider: t(`pay.${l.provider}`) })}</button>)}
          {opened && <p className="muted" role="status">{t('app.payWait')}</p>}
        </>
      )}
    </Loaded>
  );
}

const REASONS: Record<string, string> = { late: 'app.lateReason', unpaid: 'app.unpaidReason', refunded: 'app.refundedReason' };
const reasonText = (reason: string) => (REASONS[reason] ? t(REASONS[reason]) : (REJECT_LIST as readonly string[]).includes(reason) ? t(`reject.${reason}`) : reason);
type Send = (verb: string, body?: object, done?: () => void) => Promise<void>;

function ShopActions({ order: o, busy, send }: { order: Order; busy: boolean; send: Send }) {
  const [track, setTrack] = useState('');
  const [code, setCode] = useState('');
  const move = (to: string, extra = {}) => send('move', { to, ...extra });
  if (o.status === 'NEW') {
    return (
      <>
        <button className="primary" disabled={busy} onClick={() => move('ASSEMBLING')}>{t('order.accept')}</button>
        <Reveal label={t('order.reject')} danger>{(close) => <RejectForm order={o} close={close} busy={busy} run={(body) => send('reject', body)} />}</Reveal>
      </>
    );
  }
  if (o.status === 'ASSEMBLING' && o.method === 'PICKUP') return <button className="primary" disabled={busy} onClick={() => move('READY')}>{t('order.toREADY')}</button>;
  if (o.status === 'ASSEMBLING') {
    const needed = o.method !== 'COURIER';
    return (
      <section className="panel">
        {needed && <Field label={t('order.track')}><input maxLength={60} value={track} onChange={(e) => setTrack(e.target.value)} /></Field>}
        <button className="primary" disabled={busy || (needed && !track.trim())} onClick={() => move('SHIPPED', { track })}>{t('order.toSHIPPED')}</button>
      </section>
    );
  }
  if (o.status !== 'READY' && o.status !== 'SHIPPED') return null;
  const asks = o.status === 'READY';
  return (
    <section className="panel">
      {asks && <Field label={t('app.code4')}><input inputMode="numeric" autoComplete="off" maxLength={4} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></Field>}
      <button className="primary" disabled={busy || (asks && code.length !== 4)} onClick={() => move('DELIVERED', { code })}>{t('order.toDELIVERED')}</button>
      <Reveal label={t('order.toNOT_TAKEN')}>{(close) => <><p>{t('app.notTakenAsk')}</p><Actions busy={busy} label={t('order.toNOT_TAKEN')} close={close} run={() => move('NOT_TAKEN')} /></>}</Reveal>
    </section>
  );
}

function RejectForm({ order, busy, run, close }: { order: Order; busy: boolean; run(body: object): void; close(): void }) {
  const [reason, setReason] = useState<string>('OUT_OF_STOCK');
  const [note, setNote] = useState('');
  const [missing, setMissing] = useState(order.items.length === 1 ? [order.items[0]!.offerId] : []);
  const out = reason === 'OUT_OF_STOCK';
  return (
    <>
      <Select label={t('app.reason')} value={reason} onChange={setReason} options={REJECT_LIST.map((r) => [r, t(`reject.${r}`)])} />
      {out && order.items.length > 1 && (
        <fieldset>
          <legend>{t('app.missingWhich')}</legend>
          {order.items.map((i) => (
            <label className="check" key={i.offerId}>
              <input type="checkbox" checked={missing.includes(i.offerId)} onChange={(e) => setMissing(e.target.checked ? [...missing, i.offerId] : missing.filter((x) => x !== i.offerId))} />{i.title}
            </label>
          ))}
        </fieldset>
      )}
      {reason === 'OTHER' && <Field label={t('app.reason')}><input maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field>}
      <Actions busy={busy} label={t('order.reject')} close={close} disabled={(out && !missing.length) || (reason === 'OTHER' && note.trim().length < 5)} run={() => run({ reason, note: reason === 'OTHER' ? note : '', missing: out ? missing : [] })} />
    </>
  );
}

function Receipt({ order: o, viewer }: { order: Order; viewer: Viewer }) {
  const [image, setImage] = useState('');
  const [noPreview, setNoPreview] = useState(false);
  const [url, setUrl] = useState('');
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();
  useEffect(() => () => URL.revokeObjectURL(image), [image]);
  const path = `${BASE[viewer]}/${o.id}`;
  const canAttach = viewer === 'shop' && ['ASSEMBLING', 'READY', 'SHIPPED', 'DELIVERED', 'DISPUTED'].includes(o.status);
  const has = o.receiptUrl || o.receiptFile;
  if (!has && !canAttach) return null;
  return (
    <>
      <h2>{t('order.receipt')}</h2>
      {o.receiptUrl && <button onClick={() => openLink(o.receiptUrl!)}>{t('app.openReceipt')}</button>}
      {o.receiptFile && !image && <button disabled={busy} onClick={() => run(async () => setImage(await loadImage(`${path}/receipt`)))}>{t('app.openReceipt')}</button>}
      {image && (noPreview ? <p className="muted">{t('app.receiptInChat')}</p> : <img className="doc" src={image} alt={t('order.receipt')} onError={() => setNoPreview(true)} />)}
      {canAttach && (
        <form className="panel" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api(`${path}/receipt`, 'POST', { url }); setSaved(true); }); }}>
          <Field label={t('app.receiptUrl')}><input type="url" maxLength={500} value={url} onChange={(e) => setUrl(e.target.value.trim())} /></Field>
          <Problem text={error} />
          <button className="primary" disabled={busy || !url}>{t('app.save')}</button>
          <label className="file" aria-busy={busy}>
            {busy ? t('app.loading') : t('app.receiptPhoto')}
            <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void run(async () => { await upload(`${path}/receipt-photo`, file); setSaved(true); });
            }} />
          </label>
          {saved && <p className="saved" role="status">{t('app.saved')}</p>}
        </form>
      )}
    </>
  );
}

const Stars = ({ value, onChange }: { value: number; onChange(n: number): void }) => (
  <div className="stars" role="radiogroup" aria-label={t('app.review')}>
    {[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={t('app.rate', { n })} onClick={() => onChange(n)}>{n <= value ? '★' : '☆'}</button>)}
  </div>
);

function ReviewForm({ title, busy, run, close }: { title: string; busy: boolean; run(body: { rating: number; text: string }): void; close(): void }) {
  const [rating, setRating] = useState(0);
  const [text, setText] = useState('');
  return (
    <>
      <p>{t('app.reviewFor', { title })}</p>
      <Stars value={rating} onChange={setRating} />
      <Field label={t('app.review')}><textarea maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} /></Field>
      <Actions busy={busy} label={t('app.send')} close={close} disabled={!rating} run={() => run({ rating, text })} />
    </>
  );
}

function DisputeForm({ late, busy, run, close }: { late: boolean; busy: boolean; run(body: object): void; close(): void }) {
  const [reason, setReason] = useState<string>(late ? 'MISSING' : 'DEFECT');
  const [note, setNote] = useState('');
  const [imageIds, setImages] = useState<string[]>([]);
  return (
    <>
      <Select label={t('app.reason')} value={reason} onChange={setReason} options={(late ? ['MISSING'] as const : DISPUTE_LIST).map((r) => [r, t(`dispute.${r}`)])} />
      <Field label={t('app.disputeNote')}><textarea maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      {reason !== 'MISSING' && <Images label={t('app.disputePhotos')} ids={imageIds} onChange={setImages} max={6} to="orders" />}
      <Actions busy={busy} label={t('app.send')} close={close} disabled={note.trim().length < 5 || (reason !== 'MISSING' && !imageIds.length)} run={() => run({ reason, note, imageIds })} />
    </>
  );
}

function DisputeView({ order: o, viewer, busy, send }: { order: Order; viewer: Viewer; busy: boolean; send: Send }) {
  const d = o.dispute!;
  const [text, setText] = useState('');
  const short = text.trim().length < 5;
  return (
    <section className="panel">
      <h2>{t('app.return')}</h2>
      <p><b>{t(`dispute.${d.reason}`)}</b></p>
      <p className="text">{d.note}</p>
      {d.images.length > 0 && <div className="photos">{d.images.map((i, n) => <img key={i} src={imageUrl(i, 'm')} alt={`${t(`dispute.${d.reason}`)}, ${n + 1}`} width="140" height="186" />)}</div>}
      {d.shopReply && <p className="text"><b>{t('app.yourShopReply')}:</b> {d.shopReply}</p>}
      {d.decision && <p className="text"><b>{t('app.decision')}:</b> {d.decision}</p>}
      {d.status === 'ESCALATED' && viewer !== 'staff' && <p className="muted">{t('app.escalated')}</p>}
      {viewer === 'shop' && d.status === 'OPEN' && (
        <>
          <Field label={t('app.yourShopReply')}><textarea maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} /></Field>
          <div className="actions">
            <button disabled={busy || short} onClick={() => send('dispute', { agree: false, text })}>{t('app.disagree')}</button>
            <button className="primary" disabled={busy || short} onClick={() => send('dispute', { agree: true, text })}>{t('app.agree')}</button>
          </div>
        </>
      )}
      {viewer === 'staff' && d.status !== 'RESOLVED' && (
        <>
          <Field label={t('app.decisionText')}><textarea maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} /></Field>
          <div className="actions">
            <button disabled={busy || short} onClick={() => send('decide', { refund: false, text })}>{t('app.noRefund')}</button>
            <button className="primary" disabled={busy || short} onClick={() => send('decide', { refund: true, text })}>{t('app.refund')}</button>
          </div>
        </>
      )}
    </section>
  );
}

function Chat({ order: o, viewer, busy, send }: { order: Order; viewer: Viewer; busy: boolean; send: Send }) {
  const [text, setText] = useState('');
  if (viewer === 'staff' && !o.messages.length) return null;
  return (
    <>
      <h2>{t('app.chat')}</h2>
      {o.messages.length > 0 && (
        <ul className="chat">
          {o.messages.map((m) => <li key={m.id} className={m.side === viewer ? 'mine' : ''}><span className="muted">{m.side === 'shop' ? o.shop.name : o.recipient.name}, {formatDateTime(m.at)}</span><p className="text">{m.text}</p></li>)}
        </ul>
      )}
      {viewer !== 'staff' && (
        <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) void send('messages', { text }, () => setText('')); }}>
          <Field label={t('app.writeHere')}><textarea maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} /></Field>
          <button disabled={busy || !text.trim()}>{t('app.send')}</button>
        </form>
      )}
    </>
  );
}

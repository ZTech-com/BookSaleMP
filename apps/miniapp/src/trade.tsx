import { useRef, useState } from 'react';
import type { Cart, CartShop, CheckoutReply, Me, Method, MyRequest } from '@kb/contracts';
import { DISTRICTS } from '@kb/contracts/districts';
import { REGION_CODES } from '@kb/contracts/limits';
import { api, t, useAction, useLoad, useRemembered } from './api.ts';
import { Bonus, ListPage, NewList, Quotes } from './growth.tsx';
import type { Go } from './main.tsx';
import { Orders, OrderView } from './order.tsx';
import { buzz, tg } from './telegram.ts';
import { Actions, Cover, Facts, Field, imageUrl, Loaded, PriceInput, Problem, Reveal, Select, som, toTiyin } from './ui.tsx';

/** Xaridorning savat, buyurtma, so'rov va profil sahifalari. Faqat kerak bo'lganda yuklanadi. */
export default function Trade({ path: [page, id], me, go }: { path: string[]; me: Me; go: Go }) {
  switch (page) {
    case 'cart': return <CartPage me={me} go={go} />;
    case 'orders': return <Orders viewer="buyer" go={go} />;
    case 'order': return <OrderView id={id!} viewer="buyer" go={go} />;
    case 'requests': return <Requests open={me.trade} go={go} />;
    case 'school': return <NewList go={go} />;
    case 'list': return <ListPage id={id!} go={go} />;
    case 'quotes': return <Quotes go={go} />;
    default: return <Profile trade={me.trade} muted={me.muted} staff={Boolean(me.shop)} go={go} />;
  }
}

const money = (tiyin: number) => t('price.som', { price: som(tiyin) });
const emptyForm = {
  ready: false, name: '', phone: '+998 ', region: '', district: '', line: '', place: null as { latitude: number; longitude: number } | null,
  note: '', gift: false, giftText: '', consent: false, promo: '', bonus: false, methods: {} as Record<string, Method>, online: {} as Record<string, boolean>,
};
type Form = typeof emptyForm;

function CartPage({ me, go }: { me: Me; go: Go }) {
  const [f, setF] = useRemembered<Form>('checkout', emptyForm);
  const [requestId] = useState(() => crypto.randomUUID());
  const [done, setDone] = useState<number>();
  const [promo, setPromo] = useState(f.promo);
  const state = useLoad<Cart>(`/cart?${new URLSearchParams({ ...(f.region ? { region: f.region } : {}), promo: f.promo, bonus: String(f.bonus) })}`);
  // Viloyat almashganda eski savat ekranda turadi: yozilgan matn va joy yo'qolmaydi.
  const last = useRef<Cart>(undefined);
  if (state.data) last.current = state.data;
  const cart = state.data ?? last.current;
  const { busy, error, run } = useAction();

  if (done) {
    return (
      <>
        <p className="alert" role="status">✅ {t('cart.done', { number: done })}</p>
        <button className="primary" onClick={() => go('buyer/orders')}>{t('app.myOrders')}</button>
      </>
    );
  }
  if (!cart) return <Loaded state={state}>{() => null}</Loaded>;
  const recent = cart.addresses[0];
  const form: Form = f.ready ? f : { ...f, ready: true, name: recent?.name ?? me.name, phone: recent?.phone ?? f.phone, region: recent?.region ?? '', district: recent?.district ?? '', line: recent?.line ?? '', place: placeOf(recent) };
  const set = (patch: Partial<Form>) => setF({ ...form, ...patch });
  const methodOf = (s: CartShop): Method => s.options.find((o) => o.method === form.methods[s.id])?.method ?? s.options.at(1)?.method ?? 'PICKUP';
  const optionOf = (s: CartShop) => s.options.find((o) => o.method === methodOf(s))!;
  const isOnline = (s: CartShop) => s.online && (cart.cashBlocked || (form.online[s.id] ?? false));
  const change = (offerId: string, quantity: number) => run(async () => {
    await api('/cart', 'PUT', { offerId, quantity });
    state.reload();
  });
  if (!cart.shops.length) return <><h1>{t('app.cart')}</h1><p className="empty">{t('cart.empty')}</p><button onClick={() => go('buyer')}>{t('app.toCatalog')}</button></>;

  const total = cart.shops.reduce((sum, s) => sum + s.itemsTotal - s.discount - s.bonusUsed + optionOf(s).fee, 0);
  const discount = cart.shops.reduce((sum, s) => sum + s.discount, 0);
  const spent = cart.shops.reduce((sum, s) => sum + s.bonusUsed, 0);
  const promoOn = form.promo !== '' && !cart.promoError;
  const address = cart.shops.some((s) => methodOf(s) !== 'PICKUP');
  const ok = cart.shops.every((s) => s.lines.every((l) => l.available)) && form.name.trim().length > 1 && form.phone.replace(/\D/g, '').length === 12 && form.consent && (!cart.cashBlocked || cart.shops.every((s) => s.online))
    && (!address || (form.region && form.district.trim() && form.line.trim().length > 4));
  return (
    <>
      <h1>{t('app.cart')}</h1>
      {cart.cashBlocked && <p className="alert">{t('cart.onlyOnline')}</p>}
      {cart.tip && (
        <div className="alert">
          <p>{t('cart.tip', { shop: cart.tip.shop, saving: som(cart.tip.saving) })}</p>
          <button disabled={busy} onClick={() => run(async () => { await api('/cart/move', 'POST', { shopId: cart.tip!.shopId }); state.reload(); })}>{t('cart.tipTake')}</button>
        </div>
      )}
      {cart.shops.map((s) => (
        <section className="panel" key={s.id}>
          <h2>{s.name}</h2>
          {s.lines.map((l) => (
            <div className="line" key={l.offerId}>
              <Cover id={l.coverImageId} title={l.title} />
              <div>
                <b>{l.title}</b>
                <span className="muted">{money(l.price)}{l.bulk && ` · ${t('cart.bulk')}`}{l.grade && ` · ${t(`grade.${l.grade}`)}`}</span>
                {!l.available && <span className="bad">{t('cart.gone', { count: l.stock })}</span>}
                <div className="split">
                  <button disabled={busy} aria-label={`${l.title} −1`} onClick={() => change(l.offerId, l.quantity - 1)}>−</button>
                  <output>{l.quantity}</output>
                  <button disabled={busy || l.quantity >= l.stock} aria-label={`${l.title} +1`} onClick={() => change(l.offerId, l.quantity + 1)}>+</button>
                </div>
              </div>
            </div>
          ))}
          {s.bundles.map((b) => <p className="muted" key={`${b.count}:${b.price}`}>🎁 {t('cart.bundle', { count: b.count, price: som(b.price) })}</p>)}
          {s.freeFrom !== null && <p className="muted">🚚 {t('cart.freeFrom', { price: som(s.freeFrom) })}</p>}
          {s.discount > 0 && <p>{t('cart.discount')}: −{money(s.discount)}</p>}
          <Select label={t('cart.delivery')} value={methodOf(s)} onChange={(m) => set({ methods: { ...form.methods, [s.id]: m as Method } })} options={s.options.map((o) => [o.method, [
            t(`delivery.${o.method}`), o.fee ? money(o.fee) : t('delivery.free'), ...(o.method === 'PICKUP' ? [] : [t('delivery.days', { min: o.daysMin, max: o.daysMax })]),
          ].join(' · ')])} />
          {methodOf(s) === 'PICKUP' && <p className="muted">{t(`region.${s.region}`)}, {s.address}</p>}
          {form.region && s.options.length === 1 && <p className="muted">{t('cart.onlyPickup')}</p>}
          {s.online && <Select label={t('app.payMethod')} value={isOnline(s) ? 'ONLINE' : 'CASH'} onChange={(v) => set({ online: { ...form.online, [s.id]: v === 'ONLINE' } })} options={(cart.cashBlocked ? ['ONLINE'] as const : ['CASH', 'ONLINE'] as const).map((p) => [p, t(`pay.${p}`)])} />}
          {isOnline(s) && <p className="muted">{t('cart.payAfter')}</p>}
          {cart.cashBlocked && !s.online && <p className="bad">{t('cart.noOnline')}</p>}
        </section>
      ))}

      <section className="panel">
        {cart.addresses.length > 1 && (
          <Select label={t('app.addresses')} value="" any={t('app.choose')} onChange={(id) => {
            const a = cart.addresses.find((x) => x.id === id);
            if (a) set({ name: a.name, phone: a.phone, region: a.region, district: a.district, line: a.line, place: placeOf(a) });
          }} options={cart.addresses.map((a) => [a.id, `${a.name}, ${a.district}, ${a.line}`.slice(0, 60)])} />
        )}
        <Field label={t('cart.name')}><input autoComplete="name" maxLength={80} value={form.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label={t('cart.phone')}><input type="tel" autoComplete="tel" maxLength={20} value={form.phone} onChange={(e) => set({ phone: e.target.value })} /></Field>
        <Select label={t('cart.region')} value={form.region} any={t('app.choose')} onChange={(region) => set({ region })} options={REGION_CODES.map((r) => [r, t(`region.${r}`)])} />
        {address && (
          <>
            <Field label={t('cart.district')}><input maxLength={80} list="districts" autoComplete="off" value={form.district} onChange={(e) => set({ district: e.target.value })} /></Field>
            <datalist id="districts">{(DISTRICTS[form.region] ?? []).map((d) => <option key={d} value={d} />)}</datalist>
            <Field label={t('cart.line')}><input autoComplete="street-address" maxLength={200} value={form.line} onChange={(e) => set({ line: e.target.value })} /></Field>
            <button aria-pressed={Boolean(form.place)} disabled={busy} onClick={() => run(async () => set({ place: form.place ? null : await locate() }))}>{t(form.place ? 'cart.locationOn' : 'cart.location')}</button>
          </>
        )}
        <Field label={t('cart.note')}><input maxLength={300} value={form.note} onChange={(e) => set({ note: e.target.value })} /></Field>
        <label className="check"><input type="checkbox" checked={form.gift} onChange={(e) => set({ gift: e.target.checked })} />{t('cart.gift')}</label>
        {form.gift && <Field label={t('cart.giftText')}><textarea maxLength={300} value={form.giftText} onChange={(e) => set({ giftText: e.target.value })} /></Field>}
      </section>

      <section className="panel">
        <form className="split" onSubmit={(e) => { e.preventDefault(); set({ promo: promo.trim() }); }}>
          <input className="grow" aria-label={t('app.promoCode')} placeholder={t('app.promoCode')} autoCapitalize="characters" autoComplete="off" maxLength={20} value={promo} onChange={(e) => setPromo(e.target.value.toUpperCase())} />
          {form.promo && promo === form.promo ? <button type="button" onClick={() => { setPromo(''); set({ promo: '' }); }}>{t('app.remove')}</button> : <button disabled={!promo.trim()}>{t('cart.apply')}</button>}
        </form>
        {form.promo && cart.promoError && <p className="bad" role="alert">{cart.promoError}</p>}
        {promoOn && discount > 0 && <p role="status">✅ {t('cart.promoOn', { code: form.promo })}</p>}
        {cart.bonus.open && cart.bonus.balance > 0 && <label className="check"><input type="checkbox" checked={form.bonus} onChange={(e) => set({ bonus: e.target.checked })} />{t('cart.useBonus', { amount: som(cart.bonus.balance) })}</label>}
      </section>

      <Facts rows={[
        [t('cart.itemsTotal'), money(cart.shops.reduce((sum, s) => sum + s.itemsTotal, 0))], [t('cart.fee'), address ? money(cart.shops.reduce((sum, s) => sum + optionOf(s).fee, 0)) : t('delivery.free')],
        ...(discount ? [[t('cart.discount'), `−${money(discount)}`]] as [string, string][] : []), ...(spent ? [[t('cart.bonus'), `−${money(spent)}`]] as [string, string][] : []),
        [t('order.total'), <b key="t" className="price">{money(total)}</b>],
      ]} />
      {cart.shops.some((s) => !isOnline(s)) && <p className="muted">{t('order.cash')}</p>}
      <label className="check"><input type="checkbox" checked={form.consent} onChange={(e) => set({ consent: e.target.checked })} />{t('cart.consent')}</label>
      <Problem text={error || state.error} />
      <button className="primary" disabled={busy || !ok || !state.data} onClick={() => run(async () => {
        try {
          const { number } = await api<CheckoutReply>('/checkout', 'POST', {
            requestId, shops: cart.shops.map((s) => ({ shopId: s.id, method: methodOf(s), payment: isOnline(s) ? 'ONLINE' : 'CASH' })), name: form.name, phone: form.phone, region: form.region || null, district: form.district, line: form.line,
            latitude: form.place?.latitude ?? null, longitude: form.place?.longitude ?? null, note: form.note, gift: form.gift, giftText: form.giftText, promo: promoOn ? form.promo : '', bonus: form.bonus, expectedTotal: total, consent: true,
          });
          buzz();
          setF(emptyForm);
          setDone(number);
          window.scrollTo(0, 0);
        } catch (e) {
          // Narx yoki qoldiq o'zgargan bo'lishi mumkin: yangisi darhol ko'rinsin.
          state.reload();
          throw e;
        }
      })}>{t('cart.confirm', { total: som(total) })}</button>
      {cart.legal && <p className="muted">{t('cart.seller', { legal: cart.legal })}</p>}
    </>
  );
}

const placeOf = (a?: Cart['addresses'][number]) => (a?.latitude != null && a.longitude != null ? { latitude: a.latitude, longitude: a.longitude } : null);
const locate = () => new Promise<{ latitude: number; longitude: number }>((resolve, reject) => {
  const fail = () => reject(new Error(t('cart.locationFail')));
  if (!navigator.geolocation) return fail();
  navigator.geolocation.getCurrentPosition(({ coords }) => resolve({ latitude: coords.latitude, longitude: coords.longitude }), fail, { enableHighAccuracy: true, timeout: 15_000 });
});

function Requests({ open, go }: { open: boolean; go: Go }) {
  const state = useLoad<MyRequest[]>('/requests');
  const [title, setTitle] = useState('');
  const [region, setRegion] = useRemembered('request:region', '');
  const [condition, setCondition] = useState('');
  const [price, setPrice] = useState('');
  const [sent, setSent] = useState(false);
  const { busy, error, run } = useAction();
  return (
    <>
      <h1>{t('app.request')}</h1>
      {open && <button onClick={() => go('buyer/school')}>{t('list.open')}</button>}
      {open && (
        <form className="panel" onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await api('/requests', 'POST', { title, region, condition: condition || null, maxPrice: toTiyin(price) || null });
            setTitle('');
            setSent(true);
            state.reload();
          });
        }}>
          <Field label={t('request.title')}><input maxLength={200} value={title} onChange={(e) => { setTitle(e.target.value); setSent(false); }} /></Field>
          <Select label={t('cart.region')} value={region} any={t('app.choose')} onChange={setRegion} options={REGION_CODES.map((r) => [r, t(`region.${r}`)])} />
          <Select label={t('app.condition')} value={condition} any={t('app.any')} onChange={setCondition} options={[['NEW', t('cond.NEW')], ['USED', t('cond.USED')]]} />
          <PriceInput label={t('request.maxPrice')} value={price} onChange={setPrice} />
          <Problem text={error} />
          <button className="primary" disabled={busy || title.trim().length < 2 || !region}>{t('request.send')}</button>
          {sent && <p className="saved" role="status">{t('request.sent')}</p>}
        </form>
      )}
      <Loaded state={state}>
        {(rows) => rows.length === 0 ? <p className="empty">{t('app.empty')}</p> : rows.map((r) => (
          <section className="panel" key={r.id}>
            <h2>{r.title}</h2>
            <p className="muted">{[t(`region.${r.region}`), r.condition && t(`cond.${r.condition}`), r.maxPrice && t('request.upTo', { price: som(r.maxPrice) }), !r.open && t('request.closed')].filter(Boolean).join(' · ')}</p>
            {r.answers.length === 0 ? r.open && <p>{t('request.waiting')}</p> : (
              <ul className="list">
                {r.answers.map((a) => (
                  <li key={a.offerId}>
                    <button onClick={() => go(`buyer/book/${a.bookId}`)}>
                      <b>{a.title}</b><span>{a.shop}, {t(`region.${a.shopRegion}`)}{a.grade && ` · ${t(`grade.${a.grade}`)}`}</span><strong>{money(a.price)}</strong>
                      {a.images.length > 0 && <div className="photos">{a.images.map((i, n) => <img key={i} src={imageUrl(i, 's')} alt={`${a.title}, ${n + 1}`} width="90" height="120" />)}</div>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {r.open && <button disabled={busy} onClick={() => run(async () => { await api(`/requests/${r.id}/close`, 'POST'); state.reload(); })}>{t('request.closeOne')}</button>}
          </section>
        ))}
      </Loaded>
    </>
  );
}

function Profile({ trade, muted, staff, go }: { trade: boolean; muted: string[]; staff: boolean; go: Go }) {
  const [note, setNote] = useState('');
  const { busy, error, run } = useAction();
  if (note === 'gone') return <><p role="status">{t('profile.deleted')}</p><button className="primary" onClick={() => tg!.close()}>{t('app.toChat')}</button></>;
  return (
    <>
      <h1>{t('app.profile')}</h1>
      <ul className="list">
        <li><button onClick={() => go('buyer/orders')}>{t('app.myOrders')}</button></li>
        <li><button onClick={() => go('buyer/requests')}>{t('app.request')}</button></li>
        {trade && <li><button onClick={() => go('buyer/school')}>{t('app.schoolList')}</button></li>}
        <li><button onClick={() => go('buyer/favorites')}>{t('buyer.favorites')}</button></li>
      </ul>
      <Bonus />
      {staff && <Mute initial={muted} />}
      <button disabled={busy} onClick={() => run(async () => { await api('/me/export', 'POST'); setNote('sent'); })}>{t('profile.export')}</button>
      {note && <p className="saved" role="status">{t('app.sentToChat')}</p>}
      <Problem text={error} />
      <Reveal label={t('profile.delete')} danger>
        {(close) => <><p>{t('profile.deleteAsk')}</p><Actions busy={busy} label={t('profile.delete')} close={close} run={() => run(async () => { await api('/me/delete', 'POST'); setNote('gone'); })} /></>}
      </Reveal>
    </>
  );
}

/** Do'kon xodimi keraksiz bildirishnomani o'chiradi. Buyurtma va to'lov xabarlari o'chmaydi. */
function Mute({ initial }: { initial: string[] }) {
  const [muted, setMuted] = useState(initial);
  const { busy, error, run } = useAction();
  return (
    <section className="panel">
      <h2>{t('mute.title')}</h2>
      <p className="muted">{t('mute.lead')}</p>
      {(['daily', 'stock'] as const).map((k) => (
        <label key={k} className="check">
          <input type="checkbox" checked={!muted.includes(k)} disabled={busy}
            onChange={(e) => { const next = e.target.checked ? muted.filter((x) => x !== k) : [...muted, k]; void run(async () => { await api('/me/muted', 'PUT', { muted: next }); setMuted(next); }); }} />
          {t(`mute.${k}`)}
        </label>
      ))}
      <Problem text={error} />
    </section>
  );
}

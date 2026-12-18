import { useState } from 'react';
import type { ChannelPage, ChannelPost, PromoCode, ShopOffer, ShopPromos, ShopQuote, ShopReport } from '@kb/contracts';
import { api, t, useAction, useLoad } from './api.ts';
import { AiDraftButton } from './expand.tsx';
import { day, money } from './money.tsx';
import { PickOffer } from './shop-trade.tsx';
import { buzz, openTelegram } from './telegram.ts';
import { Actions, Cover, Facts, Field, formatDateTime, Loaded, NumberInput, PriceInput, Problem, Reveal, Select, som, toTiyin } from './ui.tsx';

/** Do'kon o'sishi: aksiyalar, kanal, hisobot va ulgurji so'rovlar. */
export default function ShopGrowth({ page }: { page: string }) {
  if (page === 'promos') return <Promos />;
  if (page === 'channel') return <Channel />;
  if (page === 'quotes') return <Quotes />;
  return <Report />;
}

const Day = ({ label, value, onChange }: { label: string; value: string; onChange(v: string): void }) => (
  <Field label={label}><input type="date" value={value} min={new Date().toISOString().slice(0, 10)} onChange={(e) => onChange(e.target.value)} /></Field>
);

// ---------- Aksiyalar ----------

const blankCode = { code: '', kind: 'percent', value: '', max: '', min: '', limit: '', perUser: '1', endsOn: '' };
export const codeReady = (f: typeof blankCode) => /^[A-Z0-9]{3,20}$/.test(f.code) && Boolean(Number(f.value)) && (f.kind !== 'percent' || Number(f.value) <= 90) && Boolean(Number(f.perUser));
export const codeBody = (f: typeof blankCode) => ({
  code: f.code, percent: f.kind === 'percent' ? Number(f.value) : null, amount: f.kind === 'amount' ? toTiyin(f.value) : null, maxDiscount: f.kind === 'percent' && toTiyin(f.max) ? toTiyin(f.max) : null, minTotal: toTiyin(f.min),
  usageLimit: Number(f.limit) || null, perUser: Number(f.perUser), endsOn: f.endsOn || null,
});
export function CodeFields({ f, set }: { f: typeof blankCode; set(patch: Partial<typeof blankCode>): void }) {
  return (
    <>
      <Field label={t('app.promoCode')}><input autoCapitalize="characters" autoComplete="off" maxLength={20} value={f.code} onChange={(e) => set({ code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })} /></Field>
      <div className="pair">
        <Select label={t('app.promoKind')} value={f.kind} onChange={(kind) => set({ kind, value: '' })} options={[['percent', '%'], ['amount', t('app.som')]]} />
        {f.kind === 'percent' ? <NumberInput label={t('app.promoPercent')} max={2} value={f.value} onChange={(value) => set({ value })} /> : <PriceInput label={t('app.promoAmount')} value={f.value} onChange={(value) => set({ value })} />}
      </div>
      <div className="pair">
        <PriceInput label={t('app.promoMin')} value={f.min} onChange={(min) => set({ min })} />
        {f.kind === 'percent' && <PriceInput label={t('app.promoMax')} value={f.max} onChange={(max) => set({ max })} />}
      </div>
      <div className="pair">
        <NumberInput label={t('app.promoLimit')} max={7} value={f.limit} onChange={(limit) => set({ limit })} />
        <NumberInput label={t('app.promoPerUser')} max={3} value={f.perUser} onChange={(perUser) => set({ perUser })} />
      </div>
      <Day label={t('app.endsOn')} value={f.endsOn} onChange={(endsOn) => set({ endsOn })} />
    </>
  );
}
export const newCode = blankCode;

export function CodeCard({ code: p, children }: { code: PromoCode; children: React.ReactNode }) {
  return (
    <section className="panel">
      <b>{p.code} · {p.percent === null ? money(p.amount!) : `${p.percent}%`}</b>
      <p className="muted">{[p.minTotal > 0 && t('app.promoFrom', { price: som(p.minTotal) }), p.maxDiscount && t('app.promoUpTo', { price: som(p.maxDiscount) }), p.endsAt && t('app.until', { date: day(p.endsAt) }), !p.enabled && t('app.off')].filter(Boolean).join(' · ')}</p>
      <p>{t('app.promoUsed', { used: p.used, limit: p.usageLimit ?? '∞', sum: som(p.given) })}</p>
      {children}
    </section>
  );
}

function Promos() {
  const state = useLoad<ShopPromos>('/trade/promos');
  return (
    <>
      <h1>{t('app.promos')}</h1>
      <p className="muted">{t('app.promosHint')}</p>
      <Loaded state={state}>
        {(p) => (
          <>
            <FreeDelivery key={p.freeFrom} from={p.freeFrom} reload={state.reload} />
            <h2>{t('app.bundles')}</h2>
            {p.bundles.map((b) => <BundleCard key={b.id} bundle={b} reload={state.reload} />)}
            <Reveal label={t('app.bundleAdd')}>{(close) => <NewBundle close={close} done={() => { close(); state.reload(); }} />}</Reveal>
            <h2>{t('app.promoCodes')}</h2>
            {p.codes.map((c) => <ShopCode key={c.id} code={c} reload={state.reload} />)}
            <Reveal label={t('app.promoAdd')}>{(close) => <NewShopCode close={close} done={() => { close(); state.reload(); }} />}</Reveal>
          </>
        )}
      </Loaded>
    </>
  );
}

function FreeDelivery({ from, reload }: { from: number | null; reload(): void }) {
  const [value, setValue] = useState(from === null ? '' : String(from / 100));
  const { busy, error, run } = useAction();
  const save = (minTotal: number | null) => run(async () => { await api('/trade/promos/free-delivery', 'PUT', { minTotal }); reload(); });
  return (
    <section className="panel">
      <h2>{t('app.freeDelivery')}</h2>
      <p className="muted">{from === null ? t('app.freeDeliveryHint') : t('cart.freeFrom', { price: som(from) })}</p>
      <PriceInput label={t('app.freeFrom')} value={value} onChange={setValue} />
      <Problem text={error} />
      <div className="actions">
        {from !== null && <button disabled={busy} onClick={() => save(null)}>{t('app.turnOff')}</button>}
        <button className="primary" disabled={busy || !toTiyin(value) || toTiyin(value) === from} onClick={() => save(toTiyin(value))}>{t('app.save')}</button>
      </div>
    </section>
  );
}

function BundleCard({ bundle: b, reload }: { bundle: ShopPromos['bundles'][number]; reload(): void }) {
  const { busy, error, run } = useAction();
  return (
    <section className="panel">
      <b>{t('cart.bundle', { count: b.count, price: som(b.price) })}</b>
      <p className="muted">{b.titles.slice(0, 8).join(', ')}{b.titles.length > 8 && ` +${b.titles.length - 8}`}{b.endsAt && ` · ${t('app.until', { date: day(b.endsAt) })}`}</p>
      <Problem text={error} />
      <button disabled={busy} onClick={() => run(async () => { await api(`/trade/promos/bundles/${b.id}/remove`, 'POST'); reload(); })}>{t('app.remove')}</button>
    </section>
  );
}

function NewBundle({ close, done }: { close(): void; done(): void }) {
  const [f, setF] = useState({ count: '3', price: '', endsOn: '' });
  const [offers, setOffers] = useState<ShopOffer[]>([]);
  const { busy, error, run } = useAction();
  return (
    <>
      <div className="pair">
        <NumberInput label={t('app.bundleCount')} max={2} value={f.count} onChange={(count) => setF({ ...f, count })} />
        <PriceInput label={t('app.bundlePrice')} value={f.price} onChange={(price) => setF({ ...f, price })} />
      </div>
      <Day label={t('app.endsOn')} value={f.endsOn} onChange={(endsOn) => setF({ ...f, endsOn })} />
      <p>{t('app.bundleBooks', { count: offers.length })}</p>
      {offers.length > 0 && <div className="chips">{offers.map((o) => <button key={o.id} aria-label={`${t('app.remove')}: ${o.book.title}`} onClick={() => setOffers(offers.filter((x) => x.id !== o.id))}>{o.book.title} ✕</button>)}</div>}
      <PickOffer label={t('app.add')} busy={busy} skip={offers.map((o) => o.id)} pick={(o) => setOffers([...offers, o])} />
      <Problem text={error} />
      <Actions busy={busy} label={t('app.save')} close={close} disabled={Number(f.count) < 2 || !toTiyin(f.price) || !offers.length}
        run={() => run(async () => { await api('/trade/promos/bundles', 'POST', { count: Number(f.count), price: toTiyin(f.price), offerIds: offers.map((o) => o.id), endsOn: f.endsOn || null }); done(); })} />
    </>
  );
}

function NewShopCode({ close, done }: { close(): void; done(): void }) {
  const [f, setF] = useState(blankCode);
  const { busy, error, run } = useAction();
  return (
    <>
      <CodeFields f={f} set={(patch) => setF({ ...f, ...patch })} />
      <Problem text={error} />
      <Actions busy={busy} label={t('app.save')} close={close} disabled={!codeReady(f)} run={() => run(async () => { await api('/trade/promos/codes', 'POST', codeBody(f)); done(); })} />
    </>
  );
}

function ShopCode({ code, reload }: { code: PromoCode; reload(): void }) {
  const { busy, error, run } = useAction();
  return (
    <CodeCard code={code}>
      <Problem text={error} />
      <button disabled={busy} onClick={() => run(async () => { await api(`/trade/promos/codes/${code.id}/switch`, 'POST', { enabled: !code.enabled }); reload(); })}>{t(code.enabled ? 'app.turnOff' : 'app.turnOn')}</button>
    </CodeCard>
  );
}

// ---------- Kanal ----------

function Channel() {
  const state = useLoad<ChannelPage>('/trade/channel');
  const [adding, setAdding] = useState(false);
  const { busy, error, run } = useAction();
  return (
    <>
      <h1>{t('app.channel')}</h1>
      <Loaded state={state}>
        {({ approved, connectUrl, channel: ch, posts }) => {
          if (!approved) return <p className="empty">{t('app.channelWait')}</p>;
          const queue = posts.filter((p) => p.status === 'QUEUED').sort((a, b) => a.dueAt.localeCompare(b.dueAt));
          const past = posts.filter((p) => p.status !== 'QUEUED');
          return (
            <>
              {(!ch || ch.lost) && (
                <section className="panel">
                  <p>{t(ch ? 'app.channelLost' : 'app.channelHow')}</p>
                  <button className="primary" onClick={() => openTelegram(connectUrl)}>{t('channel.connect')}</button>
                  <button onClick={state.reload}>{t('app.payCheck')}</button>
                </section>
              )}
              {ch && <ChannelForm key={JSON.stringify(ch)} channel={ch} reload={state.reload} />}
              {ch && (
                <>
                  <h2>{t('app.queue')}</h2>
                  {queue.length === 0 ? <p className="empty">{t('app.queueEmpty')}</p> : queue.map((p) => <Queued key={p.id} post={p} reload={state.reload} />)}
                  <Problem text={error} />
                  {adding ? (
                    <section className="panel">
                      <PickOffer label={t('app.queueAdd')} busy={busy} pick={(o) => run(async () => { await api('/trade/channel/posts', 'POST', { offerId: o.id }); setAdding(false); state.reload(); })} />
                      <button onClick={() => setAdding(false)}>{t('btn.cancel')}</button>
                    </section>
                  ) : <button onClick={() => setAdding(true)}>{t('app.queuePick')}</button>}
                  {past.length > 0 && <h2>{t('app.posted')}</h2>}
                  {past.length > 0 && <p className="muted">{t('app.postStatsHint')}</p>}
                  {past.map((p) => (
                    <section className="panel" key={p.id}>
                      <b>{p.title}</b>
                      <p className={p.status === 'FAILED' ? 'bad' : 'muted'}>{p.status === 'FAILED' ? t('app.postFailed') : `${formatDateTime(p.sentAt!)}${p.soldOut ? ` · ${t('channel.soldOut')}` : ''}`}</p>
                      {p.status === 'SENT' && <p>{t('app.postStats', { opened: p.opened, carts: p.carts, orders: p.orders })}</p>}
                      {p.url && <button onClick={() => openTelegram(p.url!)}>{t('app.postOpen')}</button>}
                    </section>
                  ))}
                </>
              )}
            </>
          );
        }}
      </Loaded>
    </>
  );
}

type ChannelInfo = NonNullable<ChannelPage['channel']>;
const LANGS = { uz: 'O‘zbekcha', cy: 'Ўзбекча', ru: 'Русский' } as const;
function ChannelForm({ channel, reload }: { channel: ChannelInfo; reload(): void }) {
  const [f, setF] = useState(channel);
  const { busy, error, run } = useAction();
  const set = (patch: Partial<ChannelInfo>) => setF({ ...f, ...patch });
  const hours = Array.from({ length: 25 }, (_, h) => [String(h), `${String(h).padStart(2, '0')}:00`] as const);
  return (
    <section className="panel">
      <h2>{channel.title}</h2>
      {!channel.lost && <label className="check"><input type="checkbox" checked={f.enabled} onChange={(e) => set({ enabled: e.target.checked })} />{t('app.channelOn')}</label>}
      <label className="check"><input type="checkbox" checked={f.autoNew} onChange={(e) => set({ autoNew: e.target.checked })} />{t('app.channelNew')}</label>
      <label className="check"><input type="checkbox" checked={f.autoSale} onChange={(e) => set({ autoSale: e.target.checked })} />{t('app.channelSale')}</label>
      <div className="pair">
        <Select label={t('btn.lang')} value={f.lang} onChange={(v) => set({ lang: v as ChannelInfo['lang'] })} options={Object.entries(LANGS)} />
        <NumberInput label={t('app.perDay')} max={2} value={String(f.perDay || '')} onChange={(v) => set({ perDay: Number(v) })} />
      </div>
      <div className="pair">
        <Select label={t('app.fromHour')} value={String(f.fromHour)} onChange={(v) => set({ fromHour: Number(v) })} options={hours.slice(0, 24)} />
        <Select label={t('app.toHour')} value={String(f.toHour)} onChange={(v) => set({ toHour: Number(v) })} options={hours.slice(1)} />
      </div>
      <Problem text={error} />
      <button className="primary" disabled={busy || f.perDay < 1 || f.perDay > 20 || JSON.stringify(f) === JSON.stringify(channel)} onClick={() => run(async () => {
        const { title: _title, lost: _lost, ...body } = f;
        await api('/trade/channel', 'PUT', body);
        buzz();
        reload();
      })}>{t('app.save')}</button>
    </section>
  );
}

const readable = (html: string) => html.replace(/<s>(.*?)<\/s>/g, '($1)').replace(/<[^>]+>/g, '').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
function Queued({ post: p, reload }: { post: ChannelPost; reload(): void }) {
  const [text, setText] = useState(p.description.slice(0, 500));
  const { busy, error, run } = useAction();
  const send = (path: string, method = 'POST', body?: unknown) => run(async () => { await api(`/trade/channel/posts/${p.id}${path}`, method, body); reload(); });
  return (
    <section className="panel">
      <p className="muted">{formatDateTime(p.dueAt)} · {t(`app.post${p.kind}`)}</p>
      <div className="line"><Cover id={p.coverImageId} title={p.title} /><p className="text">{readable(p.preview)}</p></div>
      <Reveal label={t('app.postEdit')}>
        {(close) => (
          <>
            <Field label={t('app.description')}><textarea rows={5} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} /></Field>
            <AiDraftButton body={{ kind: 'post', postId: p.id }} onText={setText} />
            <p className="muted">{t('app.postEditHint')}</p>
            <Actions busy={busy} label={t('app.save')} close={close} run={() => send('', 'PUT', { text })} />
          </>
        )}
      </Reveal>
      <Problem text={error} />
      <div className="actions"><button disabled={busy} onClick={() => send('/skip')}>{t('app.postSkip')}</button><button disabled={busy} onClick={() => send('/now')}>{t('app.postNow')}</button></div>
    </section>
  );
}

// ---------- Ulgurji so'rovlar ----------

function Quotes() {
  const state = useLoad<ShopQuote[]>('/trade/quotes');
  return (
    <>
      <h1>{t('app.quotes')}</h1>
      <p className="muted">{t('app.quotesHint')}</p>
      <Loaded state={state}>
        {(rows) => rows.length === 0 ? <p className="empty">{t('app.empty')}</p> : rows.map((q) => <QuoteCard key={`${q.id}${q.answered}`} quote={q} reload={state.reload} />)}
      </Loaded>
    </>
  );
}

function QuoteCard({ quote: q, reload }: { quote: ShopQuote; reload(): void }) {
  const [prices, setPrices] = useState<Record<string, string>>(Object.fromEntries(q.items.flatMap((i) => (i.offerId && i.answered ? [[i.offerId, String(i.answered / 100)]] : []))));
  const [note, setNote] = useState('');
  const { busy, error, run } = useAction();
  const able = q.items.some((i) => i.offerId && i.stock >= i.quantity);
  const filled = Object.entries(prices).filter(([, v]) => toTiyin(v));
  return (
    <section className="panel">
      <p className="muted">{formatDateTime(q.createdAt)} · {t(`region.${q.region}`)}{q.answered && ` · ${t('app.quoteAnswered')}`}</p>
      {q.items.map((i) => (
        <div key={i.bookId}>
          <b>{i.title} × {i.quantity}</b>
          {i.offerId && i.stock >= i.quantity ? <PriceInput label={t('app.quotePrice', { price: som(i.price!) })} value={prices[i.offerId] ?? ''} onChange={(v) => setPrices({ ...prices, [i.offerId!]: v })} />
            : <p className="muted">{i.offerId ? t('app.quoteStock', { count: i.stock }) : t('app.quoteMissing')}</p>}
        </div>
      ))}
      {able && <Field label={t('app.note')}><input maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field>}
      <Problem text={error} />
      {able && <button className="primary" disabled={busy || !filled.length} onClick={() => run(async () => {
        await api(`/trade/quotes/${q.id}/answer`, 'POST', { prices: filled.map(([offerId, v]) => ({ offerId, price: toTiyin(v) })), note });
        buzz();
        reload();
      })}>{t('app.quoteSend')}</button>}
    </section>
  );
}

// ---------- Hisobot ----------

function Report() {
  const [period, setPeriod] = useState('today');
  const [sent, setSent] = useState(false);
  const { busy, error, run } = useAction();
  const table = (title: string, rows: [string, string | number][]) => rows.length > 0 && <><h2>{title}</h2><Facts rows={rows} /></>;
  return (
    <>
      <h1>{t('app.report')}</h1>
      <Select label={t('money.period')} value={period} onChange={(v) => { setPeriod(v); setSent(false); }} options={(['today', 'week', 'month'] as const).map((p) => [p, t(`report.${p}`)])} />
      <Loaded state={useLoad<ShopReport>(`/trade/report?period=${period}`, true)}>
        {(r) => (
          <>
            <h2>{t('report.cash')}</h2>
            <Facts rows={[[t('report.total'), <b key="t" className="price">{money(r.total)}</b>], [t('report.quickRevenue'), `${money(r.quickRevenue)} · ${r.quickSales}`], [t('report.stock'), `${r.stockCount} · ${money(r.stockValue)}`]]} />
            <h2>{t('report.online')}</h2>
            <Facts rows={[[t('report.revenue'), <b key="r" className="price">{money(r.revenue)}</b>], [t('app.ordersCount'), r.orders], [t('app.average'), money(r.average)], [t('app.quickSales'), r.quickSales]]} />
            <p className="muted">{t('app.reportHint')}</p>
            {table(t('app.topBooks'), r.top.map((b) => [b.title, `${b.count} · ${som(b.sum)}`]))}
            {table(t('app.idleBooks'), r.idle.map((b) => [b.title, b.count]))}
            {table(t('app.wantedBooks'), r.wanted.map((b) => [b.query, b.count]))}
          </>
        )}
      </Loaded>
      <button disabled={busy} onClick={() => run(async () => { await api('/trade/report/excel', 'POST', { period }); setSent(true); })}>{t('report.excel')}</button>
      {sent && <p className="saved" role="status">{t('app.sentToChat')}</p>}
      <Problem text={error} />
    </>
  );
}

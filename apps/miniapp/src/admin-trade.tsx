import { useState } from 'react';
import type { OrderPage, Tariff } from '@kb/contracts';
import { CARRIER_LIST, ORDER_FILTER_LIST, REGION_CODES } from '@kb/contracts/limits';
import { api, t, useAction, useLoad } from './api.ts';
import type { Go } from './main.tsx';
import { Finance, Invoices } from './admin-finance.tsx';
import { OrderRows, OrderView } from './order.tsx';
import { Field, Loaded, NumberInput, Pager, PriceInput, Problem, Select, som, toTiyin, useDebounced } from './ui.tsx';

export default function AdminTrade({ page, arg, go }: { page: string; arg: string | undefined; go: Go }) {
  if (page === 'order') return <OrderView id={arg!} viewer="staff" go={go} />;
  if (page === 'disputes') return <Disputes go={go} />;
  if (page === 'tariffs') return <Tariffs />;
  if (page === 'finance') return <Finance go={go} />;
  if (page === 'invoices') return <Invoices />;
  return <AdminOrders go={go} initial={arg ?? 'active'} />;
}

function AdminOrders({ go, initial }: { go: Go; initial: string }) {
  const [filter, setFilter] = useState(initial);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const q = useDebounced(query);
  return (
    <>
      <h1>{t('adm.tab.orders')}</h1>
      <Field label={t('adm.findOrder')}><input type="search" maxLength={60} value={query} onChange={(e) => { setQuery(e.target.value); setPage(0); }} /></Field>
      <Select label={t('field.status')} value={filter} onChange={(v) => { setFilter(v); setPage(0); }} options={[...ORDER_FILTER_LIST.map((x) => [x, t(`orders.${x}`)] as const), ['late', t('adm.ordersLate')]]} />
      <Loaded state={useLoad<OrderPage>(`/admin/orders?filter=${filter}&page=${page}&q=${encodeURIComponent(q)}`, true)}>
        {({ items, total }) => total === 0 ? <p className="empty">{t('app.empty')}</p> : <><OrderRows items={items} viewer="staff" go={go} /><Pager page={page} total={total} go={setPage} /></>}
      </Loaded>
    </>
  );
}

function Disputes({ go }: { go: Go }) {
  const [page, setPage] = useState(0);
  return (
    <>
      <h1>{t('adm.tab.disputes')}</h1>
      <Loaded state={useLoad<OrderPage>(`/admin/disputes?page=${page}`)}>
        {({ items, total }) => total === 0 ? <p className="empty">{t('app.empty')}</p> : <><OrderRows items={items} viewer="staff" go={go} /><Pager page={page} total={total} go={setPage} /></>}
      </Loaded>
    </>
  );
}

const blank = { method: 'BTS' as Tariff['method'], region: '', basePrice: '', perKg: '0', daysMin: '1', daysMax: '3', enabled: true };
function Tariffs() {
  const state = useLoad<Tariff[]>('/admin/tariffs');
  const [f, setF] = useState(blank);
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();
  const set = (patch: Partial<typeof blank>) => { setF({ ...f, ...patch }); setSaved(false); };
  return (
    <>
      <h1>{t('adm.tab.tariffs')}</h1>
      <p className="muted">{t('adm.tariffHint')}</p>
      <form className="panel" onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          await api('/admin/tariffs', 'PUT', {
            method: f.method, regions: f.region ? [f.region] : REGION_CODES, basePrice: toTiyin(f.basePrice), perKg: toTiyin(f.perKg), daysMin: Number(f.daysMin), daysMax: Number(f.daysMax), enabled: f.enabled,
          });
          setSaved(true);
          state.reload();
        });
      }}>
        <Select label={t('adm.tariffMethod')} value={f.method} onChange={(v) => set({ method: v as Tariff['method'] })} options={CARRIER_LIST.map((m) => [m, t(`delivery.${m}`)])} />
        <Select label={t('cart.region')} value={f.region} any={t('adm.tariffAll')} onChange={(region) => set({ region })} options={REGION_CODES.map((r) => [r, t(`region.${r}`)])} />
        <div className="pair">
          <PriceInput label={t('adm.tariffBase')} value={f.basePrice} onChange={(basePrice) => set({ basePrice })} />
          <PriceInput label={t('adm.tariffPerKg')} value={f.perKg} onChange={(perKg) => set({ perKg })} />
        </div>
        <div className="pair">
          <NumberInput label={t('adm.daysMin')} value={f.daysMin} max={2} onChange={(daysMin) => set({ daysMin })} />
          <NumberInput label={t('adm.daysMax')} value={f.daysMax} max={2} onChange={(daysMax) => set({ daysMax })} />
        </div>
        <label className="check"><input type="checkbox" checked={f.enabled} onChange={(e) => set({ enabled: e.target.checked })} />{t('adm.tariffOn')}</label>
        <Problem text={error} />
        <button className="primary" disabled={busy || !toTiyin(f.basePrice) || !f.daysMin || !f.daysMax}>{t('app.save')}</button>
        {saved && <p className="saved" role="status">{t('app.saved')}</p>}
      </form>
      <Loaded state={state}>
        {(rows) => rows.length === 0 ? <p className="empty">{t('adm.tariffNone')}</p> : (
          <ul className="list">
            {rows.map((r) => (
              <li key={r.method + r.region}>
                <button onClick={() => {
                  set({ method: r.method, region: r.region, basePrice: String(r.basePrice / 100), perKg: String(r.perKg / 100), daysMin: String(r.daysMin), daysMax: String(r.daysMax), enabled: r.enabled });
                  window.scrollTo(0, 0);
                }}>
                  <b>{t(`delivery.${r.method}`)} · {t(`region.${r.region}`)}</b>
                  <span>{som(r.basePrice)} + {som(r.perKg)} · {t('delivery.days', { min: r.daysMin, max: r.daysMax })}{!r.enabled && ` · ${t('app.off')}`}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Loaded>
    </>
  );
}

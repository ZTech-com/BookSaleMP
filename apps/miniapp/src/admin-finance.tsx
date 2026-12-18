import { useState } from 'react';
import type { FinanceOverview, InvoiceRow, Paged } from '@kb/contracts';
import { INVOICE_FILTER_LIST } from '@kb/contracts/limits';
import { api, t, useAction, useLoad } from './api.ts';
import type { Go } from './main.tsx';
import { day, InvoiceFile, invoiceState, money, providerName } from './money.tsx';
import { Actions, Facts, Field, Loaded, Pager, Problem, Reveal, Select, som, useDebounced } from './ui.tsx';

export function Finance({ go }: { go: Go }) {
  const { busy, error, run } = useAction();
  const [sent, setSent] = useState(false);
  return (
    <>
      <h1>{t('adm.tab.finance')}</h1>
      <div className="actions">
        <button className="primary" onClick={() => go('admin/invoices')}>{t('adm.tab.invoices')}</button>
        <button disabled={busy} onClick={() => run(async () => { await api('/admin/finance/excel', 'POST'); setSent(true); })}>{t('adm.fin.excel')}</button>
      </div>
      {sent && <p className="saved" role="status">{t('app.sentToChat')}</p>}
      <Problem text={error} />
      <Loaded state={useLoad<FinanceOverview>('/admin/finance')}>
        {(o) => (
          <>
            <Facts rows={[
              [t('adm.fin.turnover'), `${money(o.turnover)} (${o.completed})`], [t('adm.fin.online'), `${money(o.online)} (${o.onlineCount})`], [t('adm.fin.current'), money(o.current)],
              [t('adm.fin.debt'), `${money(o.debt)} (${o.openCount})`], [t('adm.fin.late'), `${money(o.late)} (${o.lateCount})`],
            ]} />
            {o.refunds.length > 0 && (
              <>
                <h2>{t('adm.fin.refunds')}</h2>
                <ul className="list">
                  {o.refunds.map((r) => (
                    <li key={r.orderId}><button onClick={() => go(`admin/order/${r.orderId}`)}><b>№ {r.code} · {money(r.amount)}</b><span>{r.shop} · {providerName(r.provider)} · {day(r.at)}</span></button></li>
                  ))}
                </ul>
              </>
            )}
            <h2>{t('adm.fin.reconcile')}</h2>
            <p className="muted">{t('adm.fin.clickNote')}</p>
            {o.reconciliations.length === 0 ? <p className="empty">{t('adm.fin.reconcileNone')}</p> : o.reconciliations.map((r) => (
              <section className="panel" key={r.id}>
                <b>{r.day.split('-').reverse().join('.')} · {r.shop}</b>
                <p className={r.status === 'OK' ? 'muted' : 'bad'}>{t(`adm.fin.${r.status}`)}{r.status !== 'FAILED' && `: ${t('adm.fin.ours')} ${som(r.ours)}, ${t('adm.fin.theirs')} ${som(r.theirs ?? 0)}`}</p>
                {r.diffs.map((d, i) => <p key={i}>№ {d.code}: {t('adm.fin.ours')} {d.ours === null ? '—' : som(d.ours)}, {t('adm.fin.theirs')} {d.theirs === null ? '—' : som(d.theirs)}</p>)}
              </section>
            ))}
          </>
        )}
      </Loaded>
    </>
  );
}

export function Invoices() {
  const [filter, setFilter] = useState<string>('open');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const q = useDebounced(query);
  const state = useLoad<Paged<InvoiceRow>>(`/admin/invoices?filter=${filter}&page=${page}&q=${encodeURIComponent(q)}`);
  return (
    <>
      <h1>{t('adm.tab.invoices')}</h1>
      <Field label={t('adm.fin.find')}><input type="search" maxLength={60} value={query} onChange={(e) => { setQuery(e.target.value); setPage(0); }} /></Field>
      <Select label={t('field.status')} value={filter} onChange={(v) => { setFilter(v); setPage(0); }} options={INVOICE_FILTER_LIST.map((x) => [x, t(`adm.fin.f.${x}`)])} />
      <Loaded state={state}>
        {({ items, total }) => total === 0 ? <p className="empty">{t('app.empty')}</p> : (
          <>
            {items.map((i) => (
              <section className="panel" key={i.id}>
                <b>№ {i.number} · {i.month} · {money(i.amount)}</b>
                <p>{i.shop}</p>
                <p className={i.late ? 'bad' : 'muted'}>{invoiceState(i)}{i.payNote && ` · ${i.payNote}`}</p>
                <InvoiceFile id={i.id} />
                <Reveal label={t(i.paid ? 'adm.fin.reopen' : 'adm.fin.markPaid')} danger={i.paid}>{(close) => <PaidForm invoice={i} close={close} done={() => { close(); state.reload(); }} />}</Reveal>
              </section>
            ))}
            <Pager page={page} total={total} go={setPage} />
          </>
        )}
      </Loaded>
    </>
  );
}

function PaidForm({ invoice: i, close, done }: { invoice: InvoiceRow; close(): void; done(): void }) {
  const [note, setNote] = useState('');
  const { busy, error, run } = useAction();
  return (
    <>
      <Field label={t(i.paid ? 'adm.fin.reopenWhy' : 'adm.fin.payDoc')}><input maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <Problem text={error} />
      <Actions busy={busy} label={t(i.paid ? 'adm.fin.reopen' : 'adm.fin.markPaid')} close={close} disabled={note.trim().length < 3} run={() => run(async () => { await api(`/admin/invoices/${i.id}/paid`, 'POST', { paid: !i.paid, note }); done(); })} />
    </>
  );
}

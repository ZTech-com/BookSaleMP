import { useState } from 'react';
import type { InvoiceRow, PayAccount, Provider, ShopMoney } from '@kb/contracts';
import { api, t, useAction, useLoad } from './api.ts';
import type { Go } from './main.tsx';
import { openLink } from './telegram.ts';
import { Actions, Facts, Field, formatDateTime, Loaded, Problem, Reveal, som } from './ui.tsx';

export const money = (tiyin: number) => t('price.som', { price: som(tiyin) });
export const day = (iso: string) => formatDateTime(iso).slice(0, 10);
export const providerName = (p: Provider) => t(`pay.${p}`);
export const invoiceState = (i: InvoiceRow) => (i.paid ? `${t('money.paid')}: ${day(i.paidAt!)}` : `${t(i.late ? 'money.late' : 'money.unpaid')}, ${day(i.dueAt)}`);

export function InvoiceFile({ id }: { id: string }) {
  const [sent, setSent] = useState(false);
  const { busy, error, run } = useAction();
  return (
    <>
      <button disabled={busy} onClick={() => run(async () => { await api(`/invoices/${id}/pdf`, 'POST'); setSent(true); })}>{t('money.pdf')}</button>
      {sent && <p className="saved" role="status">{t('app.sentToChat')}</p>}
      <Problem text={error} />
    </>
  );
}

// ---------- Do'kon egasi ----------

export function Money({ go }: { go: Go }) {
  const state = useLoad<ShopMoney>('/trade/money', true);
  return (
    <>
      <h1>{t('app.money')}</h1>
      <Loaded state={state}>
        {(m) => (
          <>
            <Facts rows={[[t('app.debt'), <b key="d">{money(m.debt)}</b>], [t('app.currentMonth'), money(m.current)]]} />
            <p className="muted">{m.freeUntil ? t('money.free', { date: day(m.freeUntil), percent: m.nextBps / 100 }) : t('money.rate', { percent: m.bps / 100 })}</p>
            {m.refunds.length > 0 && (
              <>
                <h2>{t('app.refundsTitle')}</h2>
                <ul className="list">
                  {m.refunds.map((r) => (
                    <li key={r.orderId}>
                      <button onClick={() => go(`seller/order/${r.orderId}`)}>
                        <b>№ {r.code} · {money(r.amount)}</b><span>{t('app.refundHow', { provider: providerName(r.provider) })}{r.docId && ` ID ${r.docId}`}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <h2>{t('pay.ONLINE')}</h2>
            {m.providers.length === 0 ? <p className="empty">{t('app.payOff')}</p> : m.providers.map((p) => (
              <Account key={p} provider={p} account={m.accounts.find((a) => a.provider === p)} reload={state.reload} />
            ))}
            <h2>{t('money.invoices')}</h2>
            {m.invoices.length === 0 ? <p className="empty">{t('app.invoicesNone')}</p> : m.invoices.map((i) => (
              <section className="panel" key={i.id}>
                <b>№ {i.number} · {i.month} · {money(i.amount)}</b>
                <p className={i.late ? 'bad' : 'muted'}>{invoiceState(i)}</p>
                <InvoiceFile id={i.id} />
              </section>
            ))}
          </>
        )}
      </Loaded>
    </>
  );
}

function Account({ provider, account: a, reload }: { provider: Provider; account: PayAccount | undefined; reload(): void }) {
  const { busy, error, run } = useAction();
  const name = providerName(provider);
  const click = provider === 'CLICK';
  return (
    <section className="panel">
      <h3>{name}</h3>
      {a && (
        <>
          <p className={a.checkedAt ? 'saved' : 'muted'}>{a.enabled ? t('app.payLive') : t(a.checkedAt ? 'app.payChecked' : 'app.payUnchecked')}</p>
          {!a.checkedAt && (
            <>
              <p>{t('app.payUrls')}</p>
              {a.urls.map((url, i) => <CopyLine key={url} label={click ? t(i ? 'app.payUrlCOMPLETE' : 'app.payUrlPREPARE') : 'Endpoint URL'} text={url} />)}
              {!click && <p className="muted">{t('app.payParam')}</p>}
              <p className="muted">{t('app.payTestHint', { code: a.testCode })} {click && t('app.payTestClick')}</p>
              <div className="actions"><button onClick={() => openLink(a.testLink)}>{t('app.payTest')}</button><button onClick={reload}>{t('app.payCheck')}</button></div>
            </>
          )}
          {a.checkedAt && (
            <button className={a.enabled ? '' : 'primary'} disabled={busy} onClick={() => run(async () => { await api('/trade/money/switch', 'POST', { provider, enabled: !a.enabled }); reload(); })}>
              {t(a.enabled ? 'app.payClose' : 'app.payOpen')}
            </button>
          )}
          <Problem text={error} />
        </>
      )}
      <Reveal label={t(a ? 'app.payEdit' : 'app.payConnect', { provider: name })}>{(close) => <Keys provider={provider} account={a} close={close} done={() => { close(); reload(); }} />}</Reveal>
    </section>
  );
}

function CopyLine({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <Field label={label}><input readOnly value={text} onFocus={(e) => e.target.select()} /></Field>
      <button onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => undefined)}>{t(copied ? 'app.copied' : 'app.copy')}</button>
    </div>
  );
}

/** Kalitlar faqat shu yerda kiritiladi va serverdan qaytib kelmaydi. */
function Keys({ provider, account, close, done }: { provider: Provider; account: PayAccount | undefined; close(): void; done(): void }) {
  const [f, setF] = useState({ merchantId: account?.merchantId ?? '', serviceId: account?.serviceId ?? '', secret: '', testSecret: '' });
  const { busy, error, run } = useAction();
  const click = provider === 'CLICK';
  const text = (key: keyof typeof f, label: string, secret = false) => (
    <Field label={label}>
      <input type={secret ? 'password' : 'text'} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={secret ? 200 : 60} value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value.trim() })} />
    </Field>
  );
  const ready = f.merchantId && (!click || f.serviceId) && (account || (f.secret && (click || f.testSecret)));
  return (
    <>
      <p className="muted">{t('app.payHow', { provider: providerName(provider) })}</p>
      {text('merchantId', t(click ? 'app.payMerchant' : 'app.payKassa'))}
      {click && text('serviceId', t('app.payService'))}
      {text('secret', t('app.paySecret'), true)}
      {!click && text('testSecret', t('app.payTestSecret'), true)}
      {account && <p className="muted">{t('app.payKeep')}</p>}
      <Problem text={error} />
      <Actions busy={busy} label={t('app.save')} close={close} disabled={!ready} run={() => run(async () => { await api('/trade/money/account', 'PUT', { provider, ...f }); done(); })} />
    </>
  );
}

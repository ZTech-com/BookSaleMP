import { useState } from 'react';
import type { Paged, ShopMetrics, SignalPage, UserCard, UserRow } from '@kb/contracts';
import { api, t, useAction, useLoad } from './api.ts';
import type { Go } from './main.tsx';
import { Actions, Facts, Field, formatDateTime, Loaded, Pager, Problem, Reveal, Select, som } from './ui.tsx';

/** Boshqaruv bo'limi: foydalanuvchilar, signallar, do'kon ko'rsatkichlari. Faqat xodimlar ochadi. */
const name = (u: { firstName: string; lastName?: string | null; username?: string | null }) => `${[u.firstName, u.lastName].filter(Boolean).join(' ')}${u.username ? ` @${u.username}` : ''}`;

export function UsersPage({ go }: { go: Go }) {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const [query, setQuery] = useState('');
  const state = useLoad<Paged<UserRow>>(`/admin/users?q=${encodeURIComponent(query)}&page=${page}`);
  return (
    <>
      <h1>{t('adm.users.title')}</h1>
      <form className="split" onSubmit={(e) => { e.preventDefault(); setPage(0); setQuery(q.trim()); }}>
        <input className="grow" type="search" maxLength={64} aria-label={t('adm.users.search')} placeholder={t('adm.users.search')} value={q} onChange={(e) => setQ(e.target.value)} />
        <button>{t('buyer.search')}</button>
      </form>
      <button onClick={() => go('admin/signals')}>{t('adm.signals.title')}</button>
      <Loaded state={state}>
        {({ items, total }) => total === 0 ? <p className="empty">{t('app.empty')}</p> : (
          <>
            <ul className="list">
              {items.map((u) => (
                <li key={u.id} className="row">
                  <button className="plain" onClick={() => go(`admin/user/${u.id}`)}><b>{name(u)}</b><span>ID {u.telegramId}{u.blockedUntil && ` · ⛔ ${t('adm.users.blocked')}`}</span></button>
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

export function UserPage({ id, go }: { id: string; go: Go }) {
  const state = useLoad<UserCard>(`/admin/users/${id}`);
  return <Loaded state={state}>{(u) => <UserView user={u} reload={state.reload} go={go} />}</Loaded>;
}

function UserView({ user: u, reload, go }: { user: UserCard; reload(): void; go: Go }) {
  const [days, setDays] = useState('7');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [sent, setSent] = useState(false);
  const { busy, error, run } = useAction();
  return (
    <>
      <h1>{name(u)}</h1>
      <Facts rows={[
        ['Telegram ID', u.telegramId], [t('adm.users.since'), formatDateTime(u.createdAt)], [t('adm.users.orders'), `${u.orders} / ${t('adm.users.cancelled')}: ${u.cancelled}`],
        [t('adm.signals.title'), String(u.signals)], [t('adm.users.botBlocked'), u.botBlocked ? '✓' : '—'],
        ...u.shops.map((s) => [t('section.seller'), `${s.name} · ${t(`team.${s.role}`)}`] as [string, string]),
      ]} />
      {u.shops.map((s) => <button key={s.id} onClick={() => go(`admin/shop/${s.id}`)}>{s.name}</button>)}
      {u.blockedUntil ? (
        <section className="panel">
          <p className="alert">⛔ {u.forever ? t('adm.users.forever') : t('adm.users.until', { date: formatDateTime(u.blockedUntil) })}: {u.blockReason}</p>
          <button disabled={busy} onClick={() => run(async () => { await api(`/admin/users/${u.id}/unblock`, 'POST'); reload(); })}>{t('adm.users.unblock')}</button>
        </section>
      ) : !u.staff && (
        <Reveal label={t('adm.users.block')} danger>
          {(close) => (
            <>
              <Select label={t('adm.users.term')} value={days} onChange={setDays} options={(['1', '7', '30', '0'] as const).map((d) => [d, t(`adm.users.days.${d}`)])} />
              <Field label={t('adm.users.reason')}><textarea maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
              <Actions busy={busy} label={t('adm.users.block')} close={close} disabled={reason.trim().length < 5} run={() => run(async () => { await api(`/admin/users/${u.id}/block`, 'POST', { days: Number(days), reason }); reload(); })} />
            </>
          )}
        </Reveal>
      )}
      <Reveal label={t('adm.users.export')}>
        {(close) => (
          <>
            <p className="muted">{t('adm.users.exportHint')}</p>
            <Field label={t('adm.users.exportNote')}><input maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
            <Actions busy={busy} label={t('adm.users.exportDo')} close={close} disabled={note.trim().length < 5} run={() => run(async () => { await api(`/admin/users/${u.id}/export`, 'POST', { note }); setSent(true); setNote(''); })} />
          </>
        )}
      </Reveal>
      {sent && <p className="saved" role="status">{t('adm.users.exportSent')}</p>}
      <Problem text={error} />
    </>
  );
}

export function SignalsPage({ go }: { go: Go }) {
  const [all, setAll] = useState(false);
  const [page, setPage] = useState(0);
  const state = useLoad<SignalPage>(`/admin/signals?all=${all ? 1 : 0}&page=${page}`);
  const { busy, run } = useAction();
  return (
    <>
      <h1>{t('adm.signals.title')}</h1>
      <p className="muted">{t('adm.signals.hint')}</p>
      <label className="check"><input type="checkbox" checked={all} onChange={(e) => { setAll(e.target.checked); setPage(0); }} />{t('adm.signals.all')}</label>
      <Loaded state={state}>
        {({ items, total }) => total === 0 ? <p className="empty">{t('adm.signals.none')}</p> : (
          <>
            <ul className="list">
              {items.map((s) => (
                <li key={s.id} className="row">
                  <div>
                    <b>{t(`adm.signal.${s.kind}`, Object.fromEntries(Object.entries(s.details).map(([k, v]) => [k, String(v)])))}</b>
                    <span>{formatDateTime(s.createdAt)}{s.seenAt && ` · ✓ ${t('adm.signals.seen')}`}</span>
                  </div>
                  <div className="actions">
                    {s.user && <button onClick={() => go(`admin/user/${s.user!.id}`)}>{name(s.user)}</button>}
                    {s.shop && <button onClick={() => go(`admin/shop/${s.shop!.id}`)}>{s.shop.name}</button>}
                    {!s.seenAt && <button disabled={busy} onClick={() => run(async () => { await api(`/admin/signals/${s.id}/seen`, 'POST'); state.reload(); })}>{t('adm.signals.mark')}</button>}
                  </div>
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

export function ShopMetricsPanel({ id }: { id: string }) {
  const state = useLoad<ShopMetrics>(`/admin/shops/${id}/metrics`);
  return (
    <section className="panel">
      <h2>{t('adm.metrics.title')}</h2>
      <Loaded state={state}>
        {(m) => (
          <Facts rows={[
            [t('adm.metrics.orders'), `${m.orders} (${t('adm.metrics.completed')}: ${m.completed}, ${t('adm.metrics.rejected')}: ${m.rejected}, ${t('adm.metrics.late')}: ${m.late})`],
            [t('adm.metrics.turnover'), `${som(m.turnover)} ${t('app.som')}`],
            [t('adm.metrics.answer'), m.answerMinutes === null ? '—' : t('adm.metrics.minutes', { count: m.answerMinutes })],
            [t('adm.metrics.rating'), m.rating === null ? '—' : `${m.rating} (${m.reviews})`],
            [t('adm.metrics.offers'), `${m.inStock} / ${m.offers}`], [t('adm.metrics.team'), String(m.team)], [t('adm.metrics.branches'), String(m.branches)],
            [t('adm.signals.title'), String(m.signals)],
          ]} />
        )}
      </Loaded>
    </section>
  );
}


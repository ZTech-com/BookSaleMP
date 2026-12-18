import { lazy, Suspense, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  type AdminShop, type AdminShopRow, type AuditRow, type Dashboard, inviteRole, type InviteRole, lang as langs, type Lang, type Me, type Offer, type Paged,
  permission, type Permission, rejectCode, type RejectCode, type Settings, shopStatus, type StaffMember, type TextRow,
} from '@kb/contracts';
import { api, loadImage, t, useAction, useLoad } from './api.ts';
import type { Go } from './main.tsx';
import { openLink } from './telegram.ts';
import { Actions, CodeInput, Facts, Field, formatDateTime, hours, Loaded, mapUrl, Pager, plain, Problem, Reveal, som, useDebounced } from './ui.tsx';

const Moderation = lazy(() => import('./moderation.tsx'));
const AdminTrade = lazy(() => import('./admin-trade.tsx'));
const AdminGrowth = lazy(() => import('./admin-growth.tsx'));
const People = lazy(() => import('./admin-people.tsx').then((x) => ({
  default: ({ page, arg, go }: { page: string; arg: string | undefined; go: Go }) => (page === 'user' ? <x.UserPage id={arg!} go={go} /> : page === 'signals' ? <x.SignalsPage go={go} /> : <x.UsersPage go={go} />),
})));
const ShopKeys = lazy(() => import('./admin-keys.tsx'));
const ShopTools = lazy(() => import('./admin-shop.tsx'));
const Metrics = lazy(() => import('./admin-people.tsx').then((x) => ({ default: x.ShopMetricsPanel })));

interface Props {
  me: Me;
  path: string[];
  go: Go;
  back(): void;
  refresh(): Promise<void>;
}

export default function Admin({ me, path: [page, arg], go, back, refresh }: Props) {
  switch (page) {
    case 'shops': return <Shops go={go} initial={arg ?? ''} superadmin={me.isSuperadmin} />;
    case 'keys': return me.isSuperadmin ? <ShopKeys go={go} /> : null;
    case 'shop': return <ShopPage id={arg!} me={me} />;
    case 'staff': return arg ? <StaffForm id={arg} back={back} /> : <Staff go={go} />;
    case 'settings': return <SettingsPage refresh={refresh} />;
    case 'texts': return <Texts lang={me.lang} />;
    case 'offer': return <Offers lang={me.lang} />;
    case 'audit': return <Audit />;
    case 'users': case 'user': case 'signals': return <People page={page} arg={arg} go={go} />;
    case 'security': return <Security />;
    case 'books': case 'book': case 'complaints': case 'categories': case 'authors': case 'publishers': case 'import':
      return <Moderation me={me} page={page} arg={arg} go={go} back={back} />;
    case 'orders': case 'order': case 'disputes': case 'tariffs': case 'finance': case 'invoices': return <AdminTrade page={page} arg={arg} go={go} />;
    case 'broadcasts': case 'broadcast': case 'banners': case 'collections': case 'sources': case 'promos': case 'analytics': return <AdminGrowth page={page} arg={arg} go={go} />;
    default: return <Home me={me} go={go} />;
  }
}

function Home({ me, go }: { me: Me; go: Go }) {
  const can = (p: Permission) => me.permissions.includes(p);
  const links: [string, boolean][] = [
    ['shops', can('shops.view')], ['orders', can('orders.view')], ['disputes', can('disputes.decide')], ['finance', can('finance.edit')], ['tariffs', can('delivery.edit')], ['books', can('books.review')], ['complaints', can('books.review')], ['categories', can('books.edit')],
    ['authors', can('books.edit')], ['publishers', can('books.edit')], ['import', can('books.edit')], ['analytics', can('analytics.view')], ['broadcasts', can('marketing.edit')], ['banners', can('marketing.edit')], ['collections', can('marketing.edit')], ['promos', can('marketing.edit')],
    ['sources', can('marketing.edit')], ['users', can('users.manage')], ['signals', can('users.manage')], ['staff', me.isSuperadmin], ['settings', can('settings.edit')], ['offer', can('settings.edit')],
    ['texts', can('texts.edit')], ['audit', can('audit.view')], ['security', true],
  ];
  return (
    <Loaded state={useLoad<Dashboard>('/admin/dashboard')}>
      {(d) => (
        <>
          {d.alerts.map((a) => <p className="alert" key={a.key}>{plain(t(a.key, a.params))}</p>)}
          {me.isSuperadmin && <button className="primary" onClick={() => go('admin/keys')}>{t('keys.new')}</button>}
          {can('shops.view') && d.pending > 0 && (
            <button className="primary" onClick={() => go('admin/shops/PENDING')}>{t('adm.pending')}: {d.pending}</button>
          )}
          {can('books.review') && d.pendingBooks > 0 && <button onClick={() => go('admin/books/PENDING')}>{t('adm.pendingBooks')}: {d.pendingBooks}</button>}
          {can('books.review') && d.complaints > 0 && <button onClick={() => go('admin/complaints')}>{t('adm.openComplaints')}: {d.complaints}</button>}
          {can('disputes.decide') && d.disputes > 0 && <button onClick={() => go('admin/disputes')}>{t('adm.openDisputes')}: {d.disputes}</button>}
          <Facts rows={[
            ...(me.trade && can('orders.view') ? [[t('adm.ordersToday'), d.ordersToday], [t('adm.turnoverToday'), som(d.turnoverToday)], [t('adm.waitingOrders'), d.waitingOrders]] as [string, number | string][] : []),
            [t('adm.activeBooks'), d.activeBooks], [t('adm.pending'), d.pending], [t('adm.approved'), d.approved], [t('adm.suspended'), d.suspended],
            [t('adm.users'), d.users], [t('adm.usersToday'), d.usersToday],
          ]} />
          <ul className="list">
            {links.filter(([, on]) => on).map(([key]) => <li key={key}><button onClick={() => go(`admin/${key}`)}>{t(`adm.tab.${key}`)}</button></li>)}
          </ul>
        </>
      )}
    </Loaded>
  );
}

function Shops({ go, initial, superadmin }: { go: Go; initial: string; superadmin: boolean }) {
  const [status, setStatus] = useState(initial);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const q = useDebounced(query);
  const state = useLoad<Paged<AdminShopRow>>(`/admin/shops?page=${page}&q=${encodeURIComponent(q)}${status ? `&status=${status}` : ''}`);
  return (
    <>
      <h1>{t('adm.tab.shops')}</h1>
      {superadmin && <button className="primary" onClick={() => go('admin/keys')}>{t('keys.new')}</button>}
      <Field label={t('adm.searchShop')}><input type="search" value={query} onChange={(e) => { setQuery(e.target.value); setPage(0); }} /></Field>
      <Field label={t('field.status')}>
        <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(0); }}>
          <option value="">{t('adm.filterAll')}</option>
          {shopStatus.options.map((s) => <option key={s} value={s}>{t(`status.${s}`)}</option>)}
        </select>
      </Field>
      <Loaded state={state}>
        {({ items, total }) => total === 0 ? <p className="empty">{t('adm.nothing')}</p> : (
          <>
            <ul className="list">
              {items.map((s) => (
                <li key={s.id}>
                  <button onClick={() => go(`admin/shop/${s.id}`)}>
                    <b>{s.name}</b><span>{t(`status.${s.status}`)} · {t(`region.${s.region}`)}</span><span>{formatDateTime(s.submittedAt)}</span>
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

function ShopPage({ id, me }: { id: string; me: Me }) {
  const state = useLoad<AdminShop>(`/admin/shops/${id}`);
  const action = useAction();
  const can = (p: Permission) => me.permissions.includes(p);
  const send = (verb: string, body?: unknown) => action.run(async () => {
    try {
      await api(`/admin/shops/${id}/${verb}`, 'POST', body);
    } finally {
      state.reload();
    }
  });
  return (
    <Loaded state={state}>
      {(s) => (
        <>
          <h1>{s.name}</h1>
          <p>{t(`status.${s.status}`)}</p>
          {(s.status === 'REJECTED' || s.status === 'SUSPENDED') && <p>{t('adm.reasonLabel')}: {s.statusNote ?? t(`reason.${s.statusCode}`)}</p>}
          {s.sameTaxId > 0 && <p className="alert">{plain(t('admin.duplicateTax', { count: s.sameTaxId }))}</p>}
          {/* Biznes profili mavzular bo'yicha: kim, qayerda, qonuniy ma'lumot. */}
          <h2>{t('shopAdm.sec.contact')}</h2>
          <Facts rows={[[t('field.owner'), s.ownerUsername ? `${s.ownerName} @${s.ownerUsername}` : s.ownerName], [t('field.phone'), s.phone]]} />
          <h2>{t('shopAdm.sec.place')}</h2>
          <Facts rows={[[t('field.address'), `${t(`region.${s.region}`)}, ${s.address}`], [t('field.hours'), hours(s)]]} />
          <h2>{t('shopAdm.sec.legal')}</h2>
          <Facts rows={[
            [t('field.taxId'), s.taxId], [t('field.submitted'), formatDateTime(s.submittedAt)],
            ...(s.docExpiresOn ? [[t('field.docExpires'), s.docExpiresOn.split('-').reverse().join('.')] as [string, string]] : []),
          ]} />
          <button onClick={() => openLink(mapUrl(s))}>{t('shop.map')}</button>
          {s.status !== 'PENDING' && <Suspense fallback={null}><Metrics id={id} /></Suspense>}
          {can('shops.review') && s.docMime && <Certificate id={id} mime={s.docMime} />}
          <Problem text={action.error} />
          {s.status === 'PENDING' && can('shops.review') && (
            <>
              <Reveal label={t('admin.approve')}>{(close) => <Approve busy={action.busy} close={close} send={(d) => send('approve', { docExpiresOn: d || null })} />}</Reveal>
              <Reveal label={t('admin.reject')} danger>{(close) => <Reject busy={action.busy} close={close} send={(b) => send('reject', b)} />}</Reveal>
            </>
          )}
          {s.status === 'APPROVED' && can('shops.suspend') && (
            <Reveal label={t('admin.suspend')} danger>{(close) => <Suspend busy={action.busy} close={close} send={(note) => send('suspend', { note })} />}</Reveal>
          )}
          {s.status === 'SUSPENDED' && can('shops.suspend') && (
            <Reveal label={t('admin.resume')}>
              {(close) => (
                <>
                  <p>{plain(t('admin.resumeAsk', { name: s.name }))}</p>
                  <Actions busy={action.busy} label={t('admin.resumeYes')} run={() => send('resume')} close={close} />
                </>
              )}
            </Reveal>
          )}
          {can('settings.edit') && (
            <>
              <p>{s.commissionBps === null ? t('adm.fin.commissionCommon') : t('adm.fin.commissionOwn', { percent: s.commissionBps / 100 })}</p>
              <Reveal label={t('adm.fin.commissionSet')}>{(close) => <Commission shop={s} busy={action.busy} close={close} send={(b) => send('commission', b)} />}</Reveal>
            </>
          )}
          {s.status !== 'PENDING' && <Suspense fallback={null}><ShopTools shop={s} superadmin={me.isSuperadmin} reload={state.reload} /></Suspense>}
          <h2>{t('adm.history')}</h2>
          <AuditList items={s.history} />
        </>
      )}
    </Loaded>
  );
}

function Commission({ shop, busy, close, send }: { shop: AdminShop; busy: boolean; close(): void; send(body: { bps: number | null; code: string }): void }) {
  const [percent, setPercent] = useState(shop.commissionBps === null ? '' : String(shop.commissionBps / 100));
  const [code, setCode] = useState('');
  const bps = Math.round(Number(percent) * 100);
  return (
    <>
      <Field label={t('adm.fin.commission')}><input type="number" min={0} max={30} step={0.5} value={percent} onChange={(e) => setPercent(e.target.value)} /></Field>
      <p className="muted">{t('adm.fin.commissionHint')}</p>
      <CodeInput value={code} onChange={setCode} />
      {shop.commissionBps !== null && <button disabled={busy || code.length !== 6} onClick={() => send({ bps: null, code })}>{t('adm.fin.commissionReset')}</button>}
      <Actions busy={busy} label={t('app.save')} close={close} disabled={!percent || bps < 0 || bps > 3000 || code.length !== 6} run={() => send({ bps, code })} />
    </>
  );
}

function Certificate({ id, mime }: { id: string; mime: string }) {
  const [image, setImage] = useState('');
  const [sent, setSent] = useState(false);
  const { busy, error, run } = useAction();
  useEffect(() => () => { if (image) URL.revokeObjectURL(image); }, [image]);
  if (image) return <img className="doc" src={image} alt={t('field.certificate')} />;
  const isPdf = mime === 'application/pdf';
  return (
    <>
      <button disabled={busy} onClick={() => run(async () => {
        if (!isPdf) return setImage(await loadImage(`/admin/shops/${id}/certificate`));
        await api(`/admin/shops/${id}/certificate/send`, 'POST');
        setSent(true);
      })}>{t(isPdf ? 'adm.docToChat' : 'adm.openDoc')}</button>
      {sent && <p className="saved" role="status">{t('adm.docSent')}</p>}
      <Problem text={error} />
    </>
  );
}

function Approve({ busy, close, send }: { busy: boolean; close(): void; send(date: string): void }) {
  const [date, setDate] = useState('');
  return (
    <>
      <Field label={t('adm.docExpiresLabel')}><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      <Actions busy={busy} label={t('admin.approveYes')} run={() => send(date)} close={close} />
    </>
  );
}

function Reject({ busy, close, send }: { busy: boolean; close(): void; send(body: { code: RejectCode; note: string }): void }) {
  const [code, setCode] = useState<RejectCode>('docs_unreadable');
  const [note, setNote] = useState('');
  return (
    <>
      <Field label={t('adm.reasonLabel')}>
        <select value={code} onChange={(e) => setCode(e.target.value as RejectCode)}>
          {rejectCode.options.map((c) => <option key={c} value={c}>{t(`reason.${c}`)}</option>)}
        </select>
      </Field>
      {code === 'other' && <Field label={t('adm.reasonNote')}><textarea maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></Field>}
      <Actions busy={busy} label={t('admin.reject')} run={() => send({ code, note: code === 'other' ? note : '' })} close={close} disabled={code === 'other' && note.trim().length < 5} />
    </>
  );
}

function Suspend({ busy, close, send }: { busy: boolean; close(): void; send(note: string): void }) {
  const [note, setNote] = useState('');
  return (
    <>
      <Field label={t('adm.reasonLabel')}><textarea maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <Actions busy={busy} label={t('admin.suspend')} run={() => send(note)} close={close} disabled={note.trim().length < 5} />
    </>
  );
}

const show = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));
const AuditList = ({ items }: { items: AuditRow[] }) => items.length === 0 ? <p className="empty">{t('adm.nothing')}</p> : (
  <ul className="list">
    {items.map((r) => (
      <li key={r.id}>
        <div className="row">
          <b>{r.action}</b>
          <span>{formatDateTime(r.createdAt)} · {r.actor ?? t('adm.system')}</span>
          {r.before != null && <span>{show(r.before)} → {show(r.after)}</span>}
          {r.before == null && r.after != null && <span>{show(r.after)}</span>}
          {r.reason && <span>{r.reason}</span>}
        </div>
      </li>
    ))}
  </ul>
);

function Audit() {
  const [page, setPage] = useState(0);
  return (
    <>
      <h1>{t('adm.tab.audit')}</h1>
      <Loaded state={useLoad<Paged<AuditRow>>(`/admin/audit?page=${page}`)}>
        {({ items, total }) => <><AuditList items={items} /><Pager page={page} total={total} go={setPage} /></>}
      </Loaded>
    </>
  );
}

const PRESETS: Record<InviteRole, Permission[]> = {
  MODERATOR: ['shops.view', 'shops.review', 'books.review', 'books.edit'], SUPPORT: ['shops.view', 'orders.view', 'disputes.decide', 'users.manage'], FINANCE: ['shops.view', 'orders.view', 'finance.edit'], MARKETING: ['texts.edit', 'marketing.edit', 'analytics.view'],
};

function Staff({ go }: { go: Go }) {
  return (
    <>
      <h1>{t('adm.tab.staff')}</h1>
      <button className="primary" onClick={() => go('admin/staff/new')}>{t('adm.invite')}</button>
      <Loaded state={useLoad<StaffMember[]>('/admin/staff')}>
        {(staff) => (
          <ul className="list">
            {staff.map((s) => (
              <li key={s.id}>
                {s.role === 'SUPERADMIN'
                  ? <div className="row"><b>{s.name}</b><span>{t('role.SUPERADMIN')}</span></div>
                  : <button onClick={() => go(`admin/staff/${s.id}`)}><b>{s.name}</b><span>{t(`role.${s.role}`)}</span></button>}
              </li>
            ))}
          </ul>
        )}
      </Loaded>
    </>
  );
}

function StaffForm({ id, back }: { id: string; back(): void }) {
  const state = useLoad<StaffMember[]>('/admin/staff');
  return (
    <Loaded state={state}>
      {(staff) => {
        const member = staff.find((s) => s.id === id);
        return id !== 'new' && !member ? <Problem text={t('err.notFound')} /> : <StaffEditor member={member} back={back} />;
      }}
    </Loaded>
  );
}

function StaffEditor({ member, back }: { member: StaffMember | undefined; back(): void }) {
  const [role, setRole] = useState<InviteRole>((member?.role as InviteRole | undefined) ?? 'MODERATOR');
  const [granted, setGranted] = useState<Permission[]>(member?.permissions ?? PRESETS.MODERATOR);
  const [code, setCode] = useState('');
  const [url, setUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const { busy, error, run } = useAction();
  const body = { role, permissions: granted, code };
  if (url) {
    return (
      <>
        <h1>{t('adm.invite')}</h1>
        <p>{t('adm.inviteReady')}</p>
        <p className="alert"><code>{url}</code></p>
        <button className="primary" onClick={() => void navigator.clipboard.writeText(url).then(() => setCopied(true), () => {})}>{t(copied ? 'adm.copied' : 'adm.copy')}</button>
      </>
    );
  }
  return (
    <>
      <h1>{member?.name ?? t('adm.invite')}</h1>
      <Field label={t('adm.role')}>
        <select value={role} onChange={(e) => { const next = e.target.value as InviteRole; setRole(next); setGranted(PRESETS[next]); }}>
          {inviteRole.options.map((r) => <option key={r} value={r}>{t(`role.${r}`)}</option>)}
        </select>
      </Field>
      <div className="panel" role="group" aria-labelledby="permissions">
        <span className="muted" id="permissions">{t('adm.permissions')}</span>
        {permission.options.map((p) => (
          <label className="check" key={p}>
            <input type="checkbox" checked={granted.includes(p)} onChange={(e) => setGranted(e.target.checked ? [...granted, p] : granted.filter((x) => x !== p))} />
            {t(`perm.${p}`)}
          </label>
        ))}
      </div>
      <CodeInput value={code} onChange={setCode} />
      <Problem text={error} />
      <button className="primary" disabled={busy || code.length !== 6} onClick={() => run(async () => {
        if (!member) return setUrl((await api<{ url: string }>('/admin/staff/invites', 'POST', body)).url);
        await api(`/admin/staff/${member.id}`, 'PUT', body);
        back();
      })}>{t(member ? 'app.save' : 'adm.inviteCreate')}</button>
      {member && (
        <button className="danger" disabled={busy || code.length !== 6} onClick={() => run(async () => {
          await api(`/admin/staff/${member.id}/remove`, 'POST', { code });
          back();
        })}>{t('adm.remove')}</button>
      )}
    </>
  );
}

function SettingsPage({ refresh }: { refresh(): Promise<void> }) {
  return (
    <>
      <h1>{t('adm.tab.settings')}</h1>
      <Loaded state={useLoad<Settings>('/admin/settings')}>{(s) => <SettingsForm initial={s} refresh={refresh} />}</Loaded>
    </>
  );
}

function SettingsForm({ initial, refresh }: { initial: Settings; refresh(): Promise<void> }) {
  const [form, setForm] = useState(initial);
  const [base, setBase] = useState(initial);
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();
  const [code, setCode] = useState('');
  const set = (patch: Partial<Settings>) => { setForm({ ...form, ...patch }); setSaved(false); };
  const guarded = (['commissionBps', 'commissionFreeDays', 'legalName', 'legalTaxId', 'legalBank', 'bonusBps', 'bonusMaxBps', 'referralReward', 'aiMonthlyUsd'] as const).some((k) => form[k] !== base[k]) || (['tradeOpen', 'payClick', 'payPayme', 'bonusOpen', 'aiEnabled'] as const).some((k) => form[k] && !base[k]);
  return (
    <>
      <Field label={t('adm.set.brandName')}><input maxLength={40} value={form.brandName} onChange={(e) => set({ brandName: e.target.value })} /></Field>
      <Field label={t('adm.set.brandColor')}><input type="color" value={form.brandColor} onChange={(e) => set({ brandColor: e.target.value })} /></Field>
      <Field label={t('adm.set.brandLogo')}><input type="url" value={form.brandLogo} onChange={(e) => set({ brandLogo: e.target.value.trim() })} /></Field>
      <Field label={t('adm.set.docsWarnDays')}><input type="number" min={1} max={180} value={form.docsWarnDays} onChange={(e) => set({ docsWarnDays: Number(e.target.value) })} /></Field>
      <label className="check"><input type="checkbox" checked={form.maintenance} onChange={(e) => set({ maintenance: e.target.checked })} />{t('adm.set.maintenance')}</label>
      <p className="muted">{t('adm.set.maintenanceHint')}</p>
      <Field label={t('adm.set.legalName')}><input maxLength={120} value={form.legalName} onChange={(e) => set({ legalName: e.target.value })} /></Field>
      <Field label={t('adm.set.legalTaxId')}><input inputMode="numeric" maxLength={9} value={form.legalTaxId} onChange={(e) => set({ legalTaxId: e.target.value.replace(/\D/g, '') })} /></Field>
      <Field label={t('adm.set.legalBank')}><textarea maxLength={300} value={form.legalBank} onChange={(e) => set({ legalBank: e.target.value })} /></Field>
      <p className="muted">{t('adm.set.legalBankHint')}</p>
      <Field label={t('adm.set.commission')}><input type="number" min={0} max={30} step={0.5} value={form.commissionBps / 100} onChange={(e) => set({ commissionBps: Math.round(Number(e.target.value) * 100) })} /></Field>
      <Field label={t('adm.set.commissionFree')}><input type="number" min={0} max={730} value={form.commissionFreeDays} onChange={(e) => set({ commissionFreeDays: Number(e.target.value) })} /></Field>
      <label className="check"><input type="checkbox" checked={form.tradeOpen} onChange={(e) => set({ tradeOpen: e.target.checked })} />{t('adm.set.tradeOpen')}</label>
      <p className="muted">{t('adm.set.tradeHint')}</p>
      <label className="check"><input type="checkbox" checked={form.payClick} onChange={(e) => set({ payClick: e.target.checked })} />{t('adm.set.payClick')}</label>
      <label className="check"><input type="checkbox" checked={form.payPayme} onChange={(e) => set({ payPayme: e.target.checked })} />{t('adm.set.payPayme')}</label>
      <p className="muted">{t('adm.set.payHint')}</p>
      <Field label={t('adm.set.payHours')}><input type="number" min={1} max={72} value={form.payHours} onChange={(e) => set({ payHours: Number(e.target.value) })} /></Field>
      <Field label={t('adm.set.invoiceDueDays')}><input type="number" min={1} max={60} value={form.invoiceDueDays} onChange={(e) => set({ invoiceDueDays: Number(e.target.value) })} /></Field>
      <h2>{t('adm.set.bonus')}</h2>
      <label className="check"><input type="checkbox" checked={form.bonusOpen} onChange={(e) => set({ bonusOpen: e.target.checked })} />{t('adm.set.bonusOpen')}</label>
      <p className="muted">{t('adm.set.bonusHint')}</p>
      <Field label={t('adm.set.bonusBps')}><input type="number" min={0} max={20} step={0.5} value={form.bonusBps / 100} onChange={(e) => set({ bonusBps: Math.round(Number(e.target.value) * 100) })} /></Field>
      <Field label={t('adm.set.bonusMaxBps')}><input type="number" min={0} max={90} value={form.bonusMaxBps / 100} onChange={(e) => set({ bonusMaxBps: Math.round(Number(e.target.value) * 100) })} /></Field>
      <Field label={t('adm.set.referralReward')}><input type="number" min={0} max={1_000_000} step={1000} value={form.referralReward / 100} onChange={(e) => set({ referralReward: Math.round(Number(e.target.value)) * 100 })} /></Field>
      <h2>{t('adm.set.ai')}</h2>
      <AiState />
      <label className="check"><input type="checkbox" checked={form.aiEnabled} onChange={(e) => set({ aiEnabled: e.target.checked })} />{t('adm.set.aiEnabled')}</label>
      <p className="muted">{t('adm.set.aiHint')}</p>
      <Field label={t('adm.set.aiDailyLimit')}><input type="number" min={1} max={100} value={form.aiDailyLimit} onChange={(e) => set({ aiDailyLimit: Number(e.target.value) })} /></Field>
      <Field label={t('adm.set.aiMonthlyUsd')}><input type="number" min={1} max={10_000} value={form.aiMonthlyUsd} onChange={(e) => set({ aiMonthlyUsd: Number(e.target.value) })} /></Field>
      <h2>{t('adm.set.api')}</h2>
      <label className="check"><input type="checkbox" checked={form.apiEnabled} onChange={(e) => set({ apiEnabled: e.target.checked })} />{t('adm.set.apiEnabled')}</label>
      <p className="muted">{t('adm.set.apiHint')}</p>
      <h2>{t('adm.set.sellers')}</h2>
      <label className="check"><input type="checkbox" checked={form.sellerApply} onChange={(e) => set({ sellerApply: e.target.checked })} />{t('adm.set.sellerApply')}</label>
      <p className="muted">{t('adm.set.sellerApplyHint')}</p>
      {guarded && <CodeInput value={code} onChange={setCode} />}
      <Problem text={error} />
      <button className="primary" disabled={busy || (guarded && code.length !== 6)} onClick={() => run(async () => {
        await api('/admin/settings', 'PATCH', guarded ? { ...form, code } : form);
        setBase(form);
        setCode('');
        setSaved(true);
        await refresh();
      })}>{t('app.save')}</button>
      {saved && <p className="saved" role="status">{t('app.saved')}</p>}
    </>
  );
}

/** Kalit bormi va shu oyda qancha sarflangani. Kalitning o'zi hech qachon ko'rsatilmaydi. */
function AiState() {
  const state = useLoad<{ configured: boolean; spentCents: number; requests: number }>('/admin/ai');
  return (
    <Loaded state={state}>
      {(s) => <p className={s.configured ? 'muted' : 'alert'}>{s.configured ? t('adm.ai.spent', { usd: (s.spentCents / 100).toFixed(2), count: s.requests }) : t('adm.ai.noKey')}</p>}
    </Loaded>
  );
}

const LangSelect = ({ value, onChange }: { value: Lang; onChange(v: Lang): void }) => (
  <Field label={t('btn.lang')}>
    <select value={value} onChange={(e) => onChange(e.target.value as Lang)}>
      {langs.options.map((l) => <option key={l} value={l}>{{ uz: 'O‘zbekcha', cy: 'Ўзбекча', ru: 'Русский' }[l]}</option>)}
    </select>
  </Field>
);

function Texts({ lang: initial }: { lang: Lang }) {
  const [lang, setLang] = useState(initial);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const q = useDebounced(query);
  const state = useLoad<Paged<TextRow>>(`/admin/texts?lang=${lang}&page=${page}&q=${encodeURIComponent(q)}`);
  return (
    <>
      <h1>{t('adm.tab.texts')}</h1>
      <LangSelect value={lang} onChange={(l) => { setLang(l); setPage(0); }} />
      <Field label={t('adm.textSearch')}><input type="search" value={query} onChange={(e) => { setQuery(e.target.value); setPage(0); }} /></Field>
      <Loaded state={state}>
        {({ items, total }) => total === 0 ? <p className="empty">{t('adm.nothing')}</p> : (
          <>
            {items.map((row) => <TextEditor key={`${lang}:${row.key}:${row.value}`} lang={lang} row={row} done={state.reload} />)}
            <Pager page={page} total={total} go={setPage} />
          </>
        )}
      </Loaded>
    </>
  );
}

function TextEditor({ lang, row, done }: { lang: Lang; row: TextRow; done(): void }) {
  const [value, setValue] = useState(row.value);
  const { busy, error, run } = useAction();
  const save = (next: string | null) => run(async () => {
    await api('/admin/texts', 'PUT', { lang, key: row.key, value: next });
    done();
  });
  return (
    <section className="panel">
      <Field label={row.changed ? `${row.key} (${t('adm.textChanged')})` : row.key}>
        <textarea maxLength={3000} value={value} onChange={(e) => setValue(e.target.value)} />
      </Field>
      <Problem text={error} />
      {(value !== row.value || row.changed) && (
        <div className="actions">
          {row.changed && <button disabled={busy} onClick={() => save(null)}>{t('adm.textReset')}</button>}
          <button className="primary" disabled={busy || value === row.value || !value} onClick={() => save(value)}>{t('app.save')}</button>
        </div>
      )}
    </section>
  );
}

const DRAFT = 'offer-draft';
const emptyOffer = { uz: '', cy: '', ru: '', effectiveOn: '' };
const readDraft = (): typeof emptyOffer => {
  try {
    return { ...emptyOffer, ...JSON.parse(localStorage.getItem(DRAFT) ?? '{}') };
  } catch {
    return emptyOffer;
  }
};

function Offers({ lang }: { lang: Lang }) {
  const state = useLoad<Offer[]>('/admin/offers');
  const [form, setForm] = useState(readDraft);
  const { busy, error, run } = useAction();
  const set = (patch: Partial<typeof emptyOffer>) => {
    const next = { ...form, ...patch };
    setForm(next);
    localStorage.setItem(DRAFT, JSON.stringify(next));
  };
  const ready = langs.options.every((l) => form[l].trim().length >= 50);
  return (
    <>
      <h1>{t('adm.tab.offer')}</h1>
      <Loaded state={state}>
        {(offers) => (
          <>
            {offers.map((o) => (
              <details className="panel" key={o.version}>
                <summary>{t('adm.offerVersion', { version: o.version, date: formatDateTime(o.effectiveAt) })}</summary>
                <p style={{ whiteSpace: 'pre-wrap' }}>{o.body[lang]}</p>
              </details>
            ))}
            <h2>{t('adm.offerNew')}</h2>
            <p className="muted">{t('adm.offerHint')}</p>
            <Field label="O‘zbekcha"><textarea value={form.uz} onChange={(e) => set({ uz: e.target.value })} /></Field>
            <Field label="Ўзбекча"><textarea value={form.cy} onChange={(e) => set({ cy: e.target.value })} /></Field>
            <Field label="Русский"><textarea value={form.ru} onChange={(e) => set({ ru: e.target.value })} /></Field>
            {offers.length > 0 && <Field label={t('adm.offerDate')}><input type="date" value={form.effectiveOn} onChange={(e) => set({ effectiveOn: e.target.value })} /></Field>}
            <Problem text={error} />
            <Reveal label={t('adm.offerPublish')}>
              {(close) => (
                <Actions busy={busy} label={t('adm.offerPublish')} close={close} disabled={!ready || (offers.length > 0 && !form.effectiveOn)} run={() => run(async () => {
                  await api('/admin/offers', 'POST', { ...form, effectiveOn: offers.length ? form.effectiveOn : null });
                  localStorage.removeItem(DRAFT);
                  setForm(emptyOffer);
                  state.reload();
                })} />
              )}
            </Reveal>
          </>
        )}
      </Loaded>
    </>
  );
}

function Security() {
  const state = useLoad<{ enabled: boolean }>('/admin/totp');
  const [setup, setSetup] = useState<{ secret: string; image: string }>();
  const [code, setCode] = useState('');
  const { busy, error, run } = useAction();
  return (
    <>
      <h1>{t('adm.tab.security')}</h1>
      <Loaded state={state}>
        {({ enabled }) => enabled ? <p>{t('adm.totpOn')}</p> : (
          <>
            <p>{t('adm.totpIntro')}</p>
            {!setup ? (
              <button className="primary" disabled={busy} onClick={() => run(async () => {
                const { secret, uri } = await api<{ secret: string; uri: string }>('/admin/totp/begin', 'POST');
                setSetup({ secret, image: await QRCode.toDataURL(uri, { width: 440, margin: 2 }) });
              })}>{t('adm.totpStart')}</button>
            ) : (
              <>
                <img className="qr" src={setup.image} alt="QR" />
                <p>{t('adm.totpManual')} <code>{setup.secret}</code></p>
                <CodeInput value={code} onChange={setCode} />
                <button className="primary" disabled={busy || code.length !== 6} onClick={() => run(async () => {
                  await api('/admin/totp/confirm', 'POST', { code });
                  state.reload();
                })}>{t('adm.totpConfirm')}</button>
              </>
            )}
            <Problem text={error} />
          </>
        )}
      </Loaded>
    </>
  );
}

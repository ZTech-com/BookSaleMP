import { useEffect, useState } from 'react';
import type { AiPicks, ApiTokenList, Branch, BranchStock, MemberRole, RequestModeName, Team } from '@kb/contracts';
import { REGION_CODES } from '@kb/contracts/limits';
import { api, features, t, useAction, useLoad } from './api.ts';
import type { Go } from './main.tsx';
import { Actions, Cover, Field, formatDateTime, Loaded, Problem, Reveal, Select, som } from './ui.tsx';

function Copy({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return <button onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => undefined)}>{t(copied ? 'app.copied' : 'app.copy')}</button>;
}

const name = (u: { firstName: string; lastName?: string | null; username?: string | null }) => `${[u.firstName, u.lastName].filter(Boolean).join(' ')}${u.username ? ` @${u.username}` : ''}`;

// ---------- Do'kon jamoasi ----------

export function TeamPage() {
  const state = useLoad<Team>('/team');
  const [link, setLink] = useState('');
  const { busy, error, run } = useAction();
  const invite = (role: 'MANAGER' | 'CLERK') => run(async () => {
    setLink((await api<{ link: string }>('/team/invites', 'POST', { role })).link);
    state.reload();
  });
  return (
    <>
      <h1>{t('team.manage')}</h1>
      <p className="muted">{t('team.hint')}</p>
      <div className="actions">
        <button disabled={busy} onClick={() => invite('MANAGER')}>{t('team.inviteManager')}</button>
        <button disabled={busy} onClick={() => invite('CLERK')}>{t('team.inviteClerk')}</button>
      </div>
      {link && (
        <section className="panel">
          <p>{t('team.linkHint')}</p>
          <p className="code">{link}</p>
          <Copy text={link} />
        </section>
      )}
      <Problem text={error} />
      <Loaded state={state}>
        {({ members, invites, rights }) => (
          <>
            <Rights initial={rights} />
            {invites > 0 && <p className="muted">{t('team.pending', { count: invites })}</p>}
            <ul className="list">{members.map((m) => <Member key={m.id} member={m} reload={state.reload} />)}</ul>
          </>
        )}
      </Loaded>
    </>
  );
}

const RIGHTS = ['managerReports', 'managerPromos', 'clerkCatalog'] as const;
/** Tayyor to'plamlar: bir bosishda odatiy holat. */
const PRESETS: Record<string, readonly string[]> = { strict: [], trusted: ['managerReports', 'managerPromos'], small: RIGHTS };

function Rights({ initial }: { initial: string[] }) {
  const [rights, setRights] = useState(initial);
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();
  const save = (next: readonly string[]) => run(async () => { await api('/team-rights', 'PUT', { rights: next }); setRights([...next]); setSaved(true); });
  return (
    <details className="panel">
      <summary>{t('rights.title')}</summary>
      <p className="muted">{t('rights.lead')}</p>
      <div className="split wrap">
        {Object.entries(PRESETS).map(([k, v]) => <button key={k} disabled={busy} onClick={() => save(v)}>{t(`rights.preset.${k}`)}</button>)}
      </div>
      {RIGHTS.map((r) => (
        <label key={r} className="check">
          <input type="checkbox" checked={rights.includes(r)} disabled={busy} onChange={(e) => save(e.target.checked ? [...rights, r] : rights.filter((x) => x !== r))} />
          {t(`rights.${r}`)}
        </label>
      ))}
      {saved && <p role="status">{t('rights.saved')}</p>}
      <Problem text={error} />
    </details>
  );
}

function Member({ member: m, reload }: { member: Team['members'][number]; reload(): void }) {
  const { busy, error, run } = useAction();
  return (
    <li className="row">
      <div><b>{name(m)}</b><span>{t(`team.${m.role}`)}</span></div>
      {m.role !== 'OWNER' && (
        <>
          <Select label={t('team.role')} value={m.role} onChange={(role) => run(async () => { await api(`/team/${m.id}`, 'PUT', { role }); reload(); })}
            options={(['MANAGER', 'CLERK'] as const).map((r) => [r, t(`team.${r}`)])} />
          <Reveal label={t('team.remove')} danger>
            {(close) => <Actions busy={busy} label={t('team.removeYes')} close={close} run={() => run(async () => { await api(`/team/${m.id}/remove`, 'POST'); reload(); })} />}
          </Reveal>
        </>
      )}
      <Problem text={error} />
    </li>
  );
}

// ---------- Filiallar ----------

const blankBranch = { name: '', region: '', address: '', latitude: '', longitude: '' };

export function BranchesPage() {
  const state = useLoad<Branch[]>('/branches');
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <>
      <h1>{t('branch.manage')}</h1>
      <p className="muted">{t('branch.hint')}</p>
      {editing === 'new' ? <BranchForm initial={blankBranch} close={() => setEditing(null)} done={() => { setEditing(null); state.reload(); }} />
        : <button className="primary" onClick={() => setEditing('new')}>{t('branch.add')}</button>}
      <Loaded state={state}>
        {(items) => (
          <ul className="list">
            {items.map((b) => (
              <li key={b.id} className="row">
                {editing === b.id ? (
                  <BranchForm id={b.id} initial={{ name: b.name, region: b.region, address: b.address, latitude: String(b.latitude), longitude: String(b.longitude) }} close={() => setEditing(null)} done={() => { setEditing(null); state.reload(); }} />
                ) : (
                  <>
                    <div><b>{b.name}{b.isDefault && ` · ${t('branch.main')}`}</b><span>{t(`region.${b.region}`)}, {b.address}</span><span>{t('branch.books', { count: b.quantity })}</span></div>
                    <div className="actions">
                      <button onClick={() => setEditing(b.id)}>{t('app.edit')}</button>
                      {!b.isDefault && <RemoveBranch id={b.id} reload={state.reload} />}
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </Loaded>
    </>
  );
}

function RemoveBranch({ id, reload }: { id: string; reload(): void }) {
  const { busy, error, run } = useAction();
  return (
    <Reveal label={t('branch.remove')} danger>
      {(close) => (
        <>
          <p className="muted">{t('branch.removeHint')}</p>
          <Problem text={error} />
          <Actions busy={busy} label={t('branch.remove')} close={close} run={() => run(async () => { await api(`/branches/${id}/remove`, 'POST'); reload(); })} />
        </>
      )}
    </Reveal>
  );
}

function BranchForm({ id, initial, close, done }: { id?: string; initial: typeof blankBranch; close(): void; done(): void }) {
  const [f, setF] = useState(initial);
  const { busy, error, run } = useAction();
  const set = (patch: Partial<typeof f>) => setF({ ...f, ...patch });
  const lat = Number(f.latitude);
  const lng = Number(f.longitude);
  const ready = f.name.trim().length >= 2 && f.region && f.address.trim().length >= 5 && f.latitude !== '' && f.longitude !== '' && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  const locate = () => navigator.geolocation?.getCurrentPosition((p) => set({ latitude: p.coords.latitude.toFixed(6), longitude: p.coords.longitude.toFixed(6) }), () => {}, { timeout: 15_000 });
  return (
    <section className="panel">
      <Field label={t('branch.name')}><input maxLength={80} value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
      <Select label={t('field.region')} value={f.region} onChange={(region) => set({ region })} options={[['', '—'], ...REGION_CODES.map((r) => [r, t(`region.${r}`)] as [string, string])]} />
      <Field label={t('field.address')}><input maxLength={200} value={f.address} onChange={(e) => set({ address: e.target.value })} /></Field>
      <div className="pair">
        <Field label={t('branch.lat')}><input inputMode="decimal" value={f.latitude} onChange={(e) => set({ latitude: e.target.value.replace(',', '.') })} /></Field>
        <Field label={t('branch.lng')}><input inputMode="decimal" value={f.longitude} onChange={(e) => set({ longitude: e.target.value.replace(',', '.') })} /></Field>
      </div>
      {'geolocation' in navigator && <button type="button" onClick={locate}>{t('branch.here')}</button>}
      <Problem text={error} />
      <Actions busy={busy} label={t('app.save')} close={close} disabled={!ready} run={() => run(async () => {
        await api(id ? `/branches/${id}` : '/branches', id ? 'PUT' : 'POST', { name: f.name, region: f.region, address: f.address, latitude: lat, longitude: lng });
        done();
      })} />
    </section>
  );
}

/** Kitobning filiallardagi soni. Bitta filial bo'lsa ko'rinmaydi: jami son yetarli. */
export function OfferBranches({ offerId, changed }: { offerId: string; changed(): void }) {
  const state = useLoad<BranchStock>(`/offers/${offerId}/branches`);
  const [move, setMove] = useState({ from: '', to: '', quantity: '1' });
  const { busy, error, run } = useAction();
  if (!state.data || state.data.length < 2) return null;
  const rows = state.data;
  const after = async () => { state.reload(); changed(); };
  return (
    <section className="panel">
      <h2>{t('branch.stock')}</h2>
      <ul className="list">
        {rows.map((b) => <BranchCount key={b.id} branch={b} save={(quantity) => run(async () => { await api(`/offers/${offerId}/branches`, 'PUT', { branchId: b.id, quantity }); await after(); })} busy={busy} />)}
      </ul>
      <h3>{t('branch.move')}</h3>
      <div className="pair">
        <Select label={t('branch.from')} value={move.from} onChange={(from) => setMove({ ...move, from })} options={[['', '—'], ...rows.map((b) => [b.id, `${b.name} (${b.quantity})`] as [string, string])]} />
        <Select label={t('branch.to')} value={move.to} onChange={(to) => setMove({ ...move, to })} options={[['', '—'], ...rows.map((b) => [b.id, b.name] as [string, string])]} />
      </div>
      <Field label={t('app.quantity')}><input inputMode="numeric" maxLength={6} value={move.quantity} onChange={(e) => setMove({ ...move, quantity: e.target.value.replace(/\D/g, '') })} /></Field>
      <Problem text={error} />
      <button disabled={busy || !move.from || !move.to || move.from === move.to || !Number(move.quantity)} onClick={() => run(async () => {
        await api(`/offers/${offerId}/move`, 'POST', { from: move.from, to: move.to, quantity: Number(move.quantity) });
        setMove({ from: '', to: '', quantity: '1' });
        await after();
      })}>{t('branch.moveDo')}</button>
    </section>
  );
}

function BranchCount({ branch: b, save, busy }: { branch: BranchStock[number]; save(quantity: number): void; busy: boolean }) {
  const [value, setValue] = useState(String(b.quantity));
  return (
    <li className="row split">
      <span className="grow">{b.name}</span>
      <input aria-label={b.name} inputMode="numeric" maxLength={6} style={{ width: '6em' }} value={value} onChange={(e) => setValue(e.target.value.replace(/\D/g, ''))} />
      <button disabled={busy || value === '' || Number(value) === b.quantity} onClick={() => save(Number(value))}>{t('app.save')}</button>
    </li>
  );
}

/** Filial tanlovi: faqat bir nechta filial bo'lsa va odam ularni ko'ra olsa. */
export function useBranches(): Branch[] {
  const [list, setList] = useState<Branch[]>([]);
  useEffect(() => {
    api<Branch[]>('/branches').then(setList, () => setList([]));
  }, []);
  return list.length > 1 ? list : [];
}

// ---------- "Topib bering" sozlamasi ----------

export function RequestMode() {
  const state = useLoad<{ requestMode: RequestModeName }>('/shop-prefs');
  const { busy, error, run } = useAction();
  return (
    <Loaded state={state}>
      {({ requestMode }) => (
        <>
          <Select label={t('request.mode')} value={requestMode} onChange={(v) => !busy && run(async () => { await api('/shop-prefs', 'PUT', { requestMode: v }); state.reload(); })}
            options={(['all', 'region', 'off'] as const).map((m) => [m, t(`request.mode.${m}`)])} />
          <Problem text={error} />
        </>
      )}
    </Loaded>
  );
}

// ---------- Tashqi API ----------

export function ApiPage() {
  const state = useLoad<ApiTokenList>('/api-tokens');
  const [label, setLabel] = useState('');
  const [fresh, setFresh] = useState('');
  const { busy, error, run } = useAction();
  return (
    <>
      <h1>{t('api.manage')}</h1>
      <p className="muted">{t('api.hint', { url: `${location.origin}/v1/openapi.json` })}</p>
      {fresh && (
        <section className="panel">
          <p className="alert">{t('api.once')}</p>
          <p className="code">{fresh}</p>
          <Copy text={fresh} />
        </section>
      )}
      <Field label={t('api.name')}><input maxLength={60} value={label} onChange={(e) => setLabel(e.target.value)} /></Field>
      <Problem text={error} />
      <button className="primary" disabled={busy || label.trim().length < 2} onClick={() => run(async () => {
        setFresh((await api<{ token: string }>('/api-tokens', 'POST', { name: label })).token);
        setLabel('');
        state.reload();
      })}>{t('api.create')}</button>
      <Loaded state={state}>
        {(items) => items.length === 0 ? <p className="empty">{t('api.none')}</p> : (
          <ul className="list">
            {items.map((k) => (
              <li key={k.id} className="row">
                <div><b>{k.name}</b><span>{k.prefix}… · {k.lastUsedAt ? t('api.used', { date: formatDateTime(k.lastUsedAt) }) : t('api.unused')}</span></div>
                <Reveal label={t('api.revoke')} danger>
                  {(close) => <Actions busy={busy} label={t('api.revoke')} close={close} run={() => run(async () => { await api(`/api-tokens/${k.id}/revoke`, 'POST'); state.reload(); })} />}
                </Reveal>
              </li>
            ))}
          </ul>
        )}
      </Loaded>
    </>
  );
}

// ---------- AI ----------

export function AiPage({ go }: { go: Go }) {
  const [q, setQ] = useState('');
  const [picks, setPicks] = useState<AiPicks | null>(null);
  const { busy, error, run } = useAction();
  return (
    <>
      <h1>{t('ai.title')}</h1>
      <p className="muted">{t('ai.hint')}</p>
      <form onSubmit={(e) => { e.preventDefault(); run(async () => setPicks(await api<AiPicks>('/ai/pick', 'POST', { q }))); }}>
        <textarea rows={3} maxLength={300} aria-label={t('ai.title')} placeholder={t('ai.example')} value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="primary" disabled={busy || q.trim().length < 3}>{busy ? t('ai.thinking') : t('ai.ask')}</button>
      </form>
      <Problem text={error} />
      {picks && (picks.length === 0 ? <p className="empty">{t('ai.none')}</p> : (
        <ul className="list">
          {picks.map((p) => (
            <li key={p.bookId} className="row books">
              <button className="split plain" onClick={() => go(`buyer/book/${p.bookId}`)}>
                <Cover id={p.coverImageId} title={p.title} />
                <div><b>{p.title}</b><span>{p.authors.join(', ')}</span><span>{t('price.from', { price: som(p.price) })} · {t('ai.shops', { count: p.shops })}</span><span className="muted">💡 {p.reason}</span></div>
              </button>
            </li>
          ))}
        </ul>
      ))}
      <p className="muted small">{t('ai.note')}</p>
    </>
  );
}

/** Sotuvchi uchun qoralama tugmasi. Matn maydonga tushadi, saqlash odatdagidek sotuvchining o'zida. */
export function AiDraftButton({ body, onText }: { body: object; onText(text: string): void }) {
  const { busy, error, run } = useAction();
  if (!features.ai) return null;
  return (
    <>
      <button type="button" disabled={busy} onClick={() => run(async () => onText((await api<{ text: string }>('/ai/draft', 'POST', body)).text))}>{busy ? t('ai.thinking') : t('ai.draft')}</button>
      <Problem text={error} />
    </>
  );
}

export type { MemberRole };

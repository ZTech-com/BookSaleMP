import { useEffect, useRef, useState } from 'react';
import type { Banner, BookRow, Broadcast, Category, Collection, Paged, PlatformStats, PromoCode, Segment, Source, Target } from '@kb/contracts';
import { REGION_CODES } from '@kb/contracts/limits';
import { api, t, upload, useAction, useLoad } from './api.ts';
import type { Go } from './main.tsx';
import { day, money } from './money.tsx';
import { CodeCard, CodeFields, codeBody, codeReady, newCode } from './shop-growth.tsx';
import { Actions, CodeInput, Facts, Field, formatDateTime, imageUrl, Loaded, NumberInput, Pager, Problem, Reveal, Select, som, useDebounced } from './ui.tsx';

export default function AdminGrowth({ page, arg, go }: { page: string; arg: string | undefined; go: Go }) {
  if (page === 'broadcasts') return <Broadcasts go={go} />;
  if (page === 'broadcast') return <BroadcastPage id={arg!} go={go} />;
  if (page === 'banners') return <Banners />;
  if (page === 'collections') return <Collections />;
  if (page === 'sources') return <Sources />;
  if (page === 'promos') return <Codes />;
  return <Analytics />;
}

// ---------- Umumiy bo'laklar ----------

/** Havola qayerga olib boradi: kitob, do'kon yoki to'plam nomi bilan topiladi. */
function TargetPicker({ value, name, onChange }: { value: string; name: string; onChange(target: string, name: string): void }) {
  const [query, setQuery] = useState('');
  const q = useDebounced(query).trim();
  const { data } = useLoad<Target[]>(`/admin/targets?q=${encodeURIComponent(q)}`);
  if (value) return <div className="split"><p className="grow">{t('adm.target')}: <b>{name}</b></p><button onClick={() => onChange('', '')}>{t('app.remove')}</button></div>;
  return (
    <>
      <Field label={t('adm.targetFind')}><input type="search" maxLength={80} value={query} onChange={(e) => setQuery(e.target.value)} /></Field>
      {q.length > 1 && data && (data.length === 0 ? <p className="muted">{t('adm.nothing')}</p> : (
        <ul className="list">{data.map((x) => <li key={x.target}><button onClick={() => { onChange(x.target, x.name); setQuery(''); }}><b>{x.name}</b><span>{t(`adm.target.${x.target.split(':')[0]}`)}</span></button></li>)}</ul>
      ))}
    </>
  );
}

function ImagePicker({ id, onChange, wide }: { id: string | null; onChange(id: string | null): void; wide?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const { busy, error, run } = useAction();
  return (
    <>
      {id && <img className={wide ? 'wide' : 'hero'} src={imageUrl(id, 'm')} alt={t('adm.image')} />}
      <input ref={input} type="file" accept="image/*" hidden aria-label={t('adm.image')} onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (file) void run(async () => onChange((await upload<{ id: string }>('/admin/marketing/images', file)).id));
      }} />
      <div className="actions">
        {id && <button onClick={() => onChange(null)}>{t('adm.imageRemove')}</button>}
        <button disabled={busy} onClick={() => input.current?.click()}>{t(id ? 'adm.imageChange' : 'adm.imageAdd')}</button>
      </div>
      <Problem text={error} />
    </>
  );
}
const Check = ({ label, value, onChange }: { label: string; value: boolean; onChange(v: boolean): void }) => (
  <label className="check"><input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />{label}</label>
);

// ---------- Xabar tarqatish ----------

const statusOf = (b: Broadcast) => `${t(`adm.bc.${b.status}`)}${b.status === 'DRAFT' ? '' : ` · ${b.sent} / ${b.total}`}`;
function Broadcasts({ go }: { go: Go }) {
  const [page, setPage] = useState(0);
  return (
    <>
      <h1>{t('adm.tab.broadcasts')}</h1>
      <p className="muted">{t('adm.bc.hint')}</p>
      <button className="primary" onClick={() => go('admin/broadcast/new')}>{t('adm.bc.new')}</button>
      <Loaded state={useLoad<Paged<Broadcast>>(`/admin/broadcasts?page=${page}`)}>
        {({ items, total }) => total === 0 ? <p className="empty">{t('app.empty')}</p> : (
          <>
            <ul className="list">{items.map((b) => <li key={b.id}><button onClick={() => go(`admin/broadcast/${b.id}`)}><b>{b.text.uz.slice(0, 80)}</b><span>{statusOf(b)}</span><span>{formatDateTime(b.startedAt ?? b.createdAt)}</span></button></li>)}</ul>
            <Pager page={page} total={total} go={setPage} />
          </>
        )}
      </Loaded>
    </>
  );
}

const everyone: Segment = { region: '', lang: '', role: '', category: '', bought: '' };
const emptyDraft = { text: '', textRu: '', imageId: null as string | null, target: '', targetName: '', segment: everyone };
type Draft = typeof emptyDraft;
const bodyOf = ({ targetName: _name, ...rest }: Draft) => rest;

function BroadcastPage({ id, go }: { id: string; go: Go }) {
  const [created, setCreated] = useState(id === 'new' ? '' : id);
  return created ? <Existing id={created} go={go} /> : (
    <><h1>{t('adm.bc.new')}</h1><Editor initial={emptyDraft} save={async (d) => setCreated((await api<{ id: string }>('/admin/broadcasts', 'POST', bodyOf(d))).id)} /></>
  );
}

function segmentText(s: Segment, categories: Category[]) {
  const parts = [s.region && t(`region.${s.region}`), s.lang && t(`adm.bc.lang.${s.lang}`), s.role && t(`adm.bc.role.${s.role}`), s.category && (categories.find((c) => c.id === s.category)?.name ?? s.category), s.bought && t(`adm.bc.bought.${s.bought}`)].filter(Boolean);
  return parts.length ? parts.join(', ') : t('adm.bc.everyone');
}

function Existing({ id, go }: { id: string; go: Go }) {
  const state = useLoad<Broadcast>(`/admin/broadcasts/${id}`, true);
  const categories = useLoad<Category[]>('/categories', true).data ?? [];
  const [editing, setEditing] = useState(false);
  const [code, setCode] = useState('');
  const [note, setNote] = useState('');
  const { busy, error, run } = useAction();
  const running = state.data?.status === 'RUNNING';
  const { reload } = state;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(reload, 3000);
    return () => clearInterval(timer);
  }, [running, reload]);
  const send = (verb: string, body?: unknown) => run(async () => { await api(`/admin/broadcasts/${id}/${verb}`, 'POST', body); setCode(''); reload(); });
  return (
    <Loaded state={state}>
      {(b) => {
        if (editing) {
          const draft = { text: b.text.uz, textRu: b.text.ru === b.text.uz ? '' : b.text.ru, imageId: b.imageId, target: b.target, targetName: b.targetName, segment: b.segment };
          return <><h1>{t('adm.bc.edit')}</h1><Editor initial={draft} save={async (d) => { await api(`/admin/broadcasts/${id}`, 'PUT', bodyOf(d)); setEditing(false); setNote(''); reload(); }} /></>;
        }
        return (
          <>
            <h1>{t(`adm.bc.${b.status}`)}</h1>
            <section className="panel">
              {b.imageId && <img className="wide" src={imageUrl(b.imageId, 'm')} alt="" />}
              <p className="text">{b.text.uz}</p>
              {b.text.ru !== b.text.uz && <p className="text muted">{b.text.ru}</p>}
              {b.target && <p>{t('ads.open')}: <b>{b.targetName}</b></p>}
            </section>
            <Facts rows={[
              [t('adm.bc.to'), segmentText(b.segment, categories)], [t('adm.bc.people'), <b key="p">{b.total}</b>],
              ...(b.status === 'DRAFT' ? [] : [[t('adm.bc.sent'), b.sent], [t('adm.bc.left'), b.left], [t('adm.bc.skipped'), b.skipped], [t('adm.bc.failed'), b.failed]] as [string, number][]),
            ]} />
            <Problem text={error} />
            {b.status === 'DRAFT' && (
              <>
                <div className="actions"><button onClick={() => setEditing(true)}>{t('app.edit')}</button><button disabled={busy} onClick={() => run(async () => { await api(`/admin/broadcasts/${id}/test`, 'POST'); setNote(t('adm.bc.tested')); reload(); })}>{t('adm.bc.test')}</button></div>
                {note && <p className="saved" role="status">{note}</p>}
                {!b.tested && <p className="muted">{t('adm.bc.testFirst')}</p>}
              </>
            )}
            {b.status === 'DRAFT' && b.total === 0 && <p className="bad">{t('err.broadcastNobody')}</p>}
            {(b.status === 'DRAFT' ? b.total > 0 : b.status === 'STOPPED') && b.tested && (
              <section className="panel">
                <p>{t('adm.bc.ask', { count: b.status === 'DRAFT' ? b.total : b.left })}</p>
                <p className="muted">{t('adm.bc.rules')}</p>
                <CodeInput value={code} onChange={setCode} />
                <button className="primary" disabled={busy || code.length !== 6} onClick={() => send('start', { code })}>{t(b.status === 'DRAFT' ? 'adm.bc.start' : 'adm.bc.resume')}</button>
              </section>
            )}
            {b.status === 'RUNNING' && <button className="danger" disabled={busy} onClick={() => send('stop')}>{t('adm.bc.stop')}</button>}
            {b.status === 'DRAFT' && <Reveal label={t('app.remove')} danger>{(close) => <Actions busy={busy} label={t('app.remove')} close={close} run={() => run(async () => { await api(`/admin/broadcasts/${id}/remove`, 'POST'); go('admin/broadcasts'); })} />}</Reveal>}
          </>
        );
      }}
    </Loaded>
  );
}

function Editor({ initial, save }: { initial: Draft; save(d: Draft): Promise<void> }) {
  const [d, setD] = useState(initial);
  const categories = useLoad<Category[]>('/categories', true).data ?? [];
  const { busy, error, run } = useAction();
  const set = (patch: Partial<Draft>) => setD({ ...d, ...patch });
  const seg = (patch: Partial<Record<keyof Segment, string>>) => set({ segment: { ...d.segment, ...patch } as Segment });
  return (
    <>
      <Field label={t('adm.bc.textUz')}><textarea rows={6} maxLength={1000} value={d.text} onChange={(e) => set({ text: e.target.value })} /></Field>
      <p className="muted">{t('adm.bc.textHint')}</p>
      <Field label={t('adm.bc.textRu')}><textarea rows={6} maxLength={1000} value={d.textRu} onChange={(e) => set({ textRu: e.target.value })} /></Field>
      <ImagePicker id={d.imageId} onChange={(imageId) => set({ imageId })} wide />
      <TargetPicker value={d.target} name={d.targetName} onChange={(target, targetName) => set({ target, targetName })} />
      <section className="panel">
        <h2>{t('adm.bc.to')}</h2>
        <Select label={t('cart.region')} value={d.segment.region} any={t('app.any')} onChange={(region) => seg({ region })} options={REGION_CODES.map((r) => [r, t(`region.${r}`)])} />
        {d.segment.region && <p className="muted">{t('adm.bc.regionHint')}</p>}
        <Select label={t('btn.lang')} value={d.segment.lang} any={t('app.any')} onChange={(lang) => seg({ lang })} options={(['uz', 'cy', 'ru'] as const).map((l) => [l, t(`adm.bc.lang.${l}`)])} />
        <Select label={t('adm.role')} value={d.segment.role} any={t('app.any')} onChange={(role) => seg({ role })} options={(['buyer', 'seller'] as const).map((r) => [r, t(`adm.bc.role.${r}`)])} />
        <Select label={t('app.category')} value={d.segment.category} any={t('app.any')} onChange={(category) => seg({ category })} options={categories.map((c) => [c.id, c.name])} />
        <Select label={t('adm.bc.bought')} value={d.segment.bought} any={t('app.any')} onChange={(bought) => seg({ bought })} options={(['recent', 'idle', 'never'] as const).map((b) => [b, t(`adm.bc.bought.${b}`)])} />
      </section>
      <Problem text={error} />
      <button className="primary" disabled={busy || d.text.trim().length < 5} onClick={() => run(() => save(d))}>{t('app.save')}</button>
    </>
  );
}

// ---------- Bannerlar ----------

function Banners() {
  const state = useLoad<Banner[]>('/admin/banners');
  const [open, setOpen] = useState<Banner | 'new'>();
  const done = () => { setOpen(undefined); state.reload(); };
  if (open) return <BannerForm banner={open === 'new' ? undefined : open} done={done} />;
  return (
    <>
      <h1>{t('adm.tab.banners')}</h1>
      <button className="primary" onClick={() => setOpen('new')}>{t('app.add')}</button>
      <Loaded state={state}>
        {(rows) => rows.length === 0 ? <p className="empty">{t('app.empty')}</p> : (
          <ul className="list">
            {rows.map((b) => <li key={b.id}><button onClick={() => setOpen(b)}><img className="wide" src={imageUrl(b.imageId, 'm')} alt="" /><b>{b.title.uz}</b><span>{[b.targetName, b.ad && t('app.ad'), b.endsAt && t('app.until', { date: day(b.endsAt) }), !b.enabled && t('app.off')].filter(Boolean).join(' · ')}</span></button></li>)}
          </ul>
        )}
      </Loaded>
    </>
  );
}

const uzDay = (iso: string) => new Date(new Date(iso).getTime() + 5 * 3_600_000).toISOString().slice(0, 10);
const ruOf = (x: { uz: string; ru: string }) => (x.ru === x.uz ? '' : x.ru);
function BannerForm({ banner: b, done }: { banner: Banner | undefined; done(): void }) {
  const [f, setF] = useState({
    title: b?.title.uz ?? '', titleRu: b ? ruOf(b.title) : '', imageId: b?.imageId ?? null, target: b?.target ?? '', targetName: b?.targetName ?? '', ad: b?.ad ?? false, enabled: b?.enabled ?? true, sort: String(b?.sort ?? 0),
    endsOn: b?.endsAt ? uzDay(b.endsAt) : '',
  });
  const set = (patch: Partial<typeof f>) => setF({ ...f, ...patch });
  const { busy, error, run } = useAction();
  return (
    <>
      <h1>{t('adm.tab.banners')}</h1>
      <ImagePicker id={f.imageId} onChange={(imageId) => set({ imageId })} wide />
      <p className="muted">{t('adm.bannerSize')}</p>
      <Field label={t('adm.titleUz')}><input maxLength={100} value={f.title} onChange={(e) => set({ title: e.target.value })} /></Field>
      <Field label={t('adm.titleRu')}><input maxLength={100} value={f.titleRu} onChange={(e) => set({ titleRu: e.target.value })} /></Field>
      <TargetPicker value={f.target} name={f.targetName} onChange={(target, targetName) => set({ target, targetName })} />
      <div className="pair">
        <NumberInput label={t('adm.sort')} max={3} value={f.sort} onChange={(sort) => set({ sort })} />
        <Field label={t('app.endsOn')}><input type="date" value={f.endsOn} onChange={(e) => set({ endsOn: e.target.value })} /></Field>
      </div>
      <Check label={t('adm.bannerAd')} value={f.ad} onChange={(ad) => set({ ad })} />
      <Check label={t('adm.shown')} value={f.enabled} onChange={(enabled) => set({ enabled })} />
      <Problem text={error} />
      <Actions busy={busy} label={t('app.save')} close={done} disabled={!f.imageId || f.title.trim().length < 2} run={() => run(async () => {
        const { targetName: _name, sort, endsOn, ...body } = f;
        await api(`/admin/banners${b ? `/${b.id}` : ''}`, b ? 'PUT' : 'POST', { ...body, sort: Number(sort), endsOn: endsOn || null });
        done();
      })} />
      {b && <Reveal label={t('app.remove')} danger>{(close) => <Actions busy={busy} label={t('app.remove')} close={close} run={() => run(async () => { await api(`/admin/banners/${b.id}/remove`, 'POST'); done(); })} />}</Reveal>}
    </>
  );
}

// ---------- To'plamlar ----------

function Collections() {
  const state = useLoad<Collection[]>('/admin/collections');
  const [open, setOpen] = useState<Collection | 'new'>();
  const done = () => { setOpen(undefined); state.reload(); };
  if (open) return <CollectionForm collection={open === 'new' ? undefined : open} done={done} />;
  return (
    <>
      <h1>{t('adm.tab.collections')}</h1>
      <button className="primary" onClick={() => setOpen('new')}>{t('app.add')}</button>
      <Loaded state={state}>
        {(rows) => rows.length === 0 ? <p className="empty">{t('app.empty')}</p> : <ul className="list">{rows.map((c) => <li key={c.id}><button onClick={() => setOpen(c)}><b>{c.title.uz}</b><span>{t('adm.booksCount', { count: c.books.length })}{!c.enabled && ` · ${t('app.off')}`}</span></button></li>)}</ul>}
      </Loaded>
    </>
  );
}

function CollectionForm({ collection: c, done }: { collection: Collection | undefined; done(): void }) {
  const [f, setF] = useState({ title: c?.title.uz ?? '', titleRu: c ? ruOf(c.title) : '', enabled: c?.enabled ?? true, sort: String(c?.sort ?? 0), books: c?.books ?? [] });
  const [query, setQuery] = useState('');
  const q = useDebounced(query).trim();
  const found = useLoad<{ items: BookRow[] }>(q.length > 1 ? `/books?q=${encodeURIComponent(q)}&page=0` : '/books?page=0&sort=new').data?.items ?? [];
  const set = (patch: Partial<typeof f>) => setF({ ...f, ...patch });
  const { busy, error, run } = useAction();
  const has = (id: string) => f.books.some((b) => b.id === id);
  return (
    <>
      <h1>{t('adm.tab.collections')}</h1>
      <Field label={t('adm.titleUz')}><input maxLength={100} value={f.title} onChange={(e) => set({ title: e.target.value })} /></Field>
      <Field label={t('adm.titleRu')}><input maxLength={100} value={f.titleRu} onChange={(e) => set({ titleRu: e.target.value })} /></Field>
      <NumberInput label={t('adm.sort')} max={3} value={f.sort} onChange={(sort) => set({ sort })} />
      <Check label={t('adm.shown')} value={f.enabled} onChange={(enabled) => set({ enabled })} />
      <p>{t('adm.booksCount', { count: f.books.length })}</p>
      <div className="chips">{f.books.map((b) => <button key={b.id} aria-label={`${t('app.remove')}: ${b.title}`} onClick={() => set({ books: f.books.filter((x) => x.id !== b.id) })}>{b.title} ✕</button>)}</div>
      <section className="panel">
        <input type="search" aria-label={t('app.findBook')} placeholder={t('app.findBook')} maxLength={120} value={query} onChange={(e) => setQuery(e.target.value)} />
        <ul className="list">{found.filter((b) => !has(b.id)).slice(0, 8).map((b) => <li key={b.id}><button onClick={() => set({ books: [...f.books, { id: b.id, title: b.title }] })}><b>+ {b.title}</b><span>{b.authors.join(', ')}</span></button></li>)}</ul>
      </section>
      <Problem text={error} />
      <Actions busy={busy} label={t('app.save')} close={done} disabled={f.title.trim().length < 2} run={() => run(async () => {
        const { books, sort, ...body } = f;
        await api(`/admin/collections${c ? `/${c.id}` : ''}`, c ? 'PUT' : 'POST', { ...body, sort: Number(sort), bookIds: books.map((b) => b.id) });
        done();
      })} />
      {c && <Reveal label={t('app.remove')} danger>{(close) => <Actions busy={busy} label={t('app.remove')} close={close} run={() => run(async () => { await api(`/admin/collections/${c.id}/remove`, 'POST'); done(); })} />}</Reveal>}
    </>
  );
}

// ---------- Reklama havolalari ----------

function Sources() {
  const state = useLoad<Source[]>('/admin/sources');
  const [f, setF] = useState({ code: '', name: '', target: '', targetName: '' });
  const [copied, setCopied] = useState('');
  const { busy, error, run } = useAction();
  return (
    <>
      <h1>{t('adm.tab.sources')}</h1>
      <p className="muted">{t('adm.sourceHint')}</p>
      <Reveal label={t('app.add')}>
        {(close) => (
          <>
            <Field label={t('adm.sourceName')}><input maxLength={100} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
            <Field label={t('adm.sourceCode')}><input autoCapitalize="none" autoComplete="off" maxLength={40} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })} /></Field>
            <TargetPicker value={f.target} name={f.targetName} onChange={(target, targetName) => setF({ ...f, target, targetName })} />
            <Problem text={error} />
            <Actions busy={busy} label={t('app.save')} close={close} disabled={f.code.length < 2 || f.name.trim().length < 2} run={() => run(async () => {
              await api('/admin/sources', 'POST', { code: f.code, name: f.name, target: f.target });
              setF({ code: '', name: '', target: '', targetName: '' });
              close();
              state.reload();
            })} />
          </>
        )}
      </Reveal>
      <Loaded state={state}>
        {(rows) => rows.length === 0 ? <p className="empty">{t('app.empty')}</p> : rows.map((s) => (
          <section className="panel" key={s.id}>
            <b>{s.name}</b>
            <p><code>{s.url}</code></p>
            <button onClick={() => void navigator.clipboard?.writeText(s.url).then(() => setCopied(s.id), () => undefined)}>{t(copied === s.id ? 'app.copied' : 'app.copy')}</button>
            <Facts rows={[...(s.target ? [[t('adm.target'), s.targetName]] as [string, string][] : []), [t('adm.sourceClicks'), s.clicks], [t('adm.sourceUsers'), s.users], [t('adm.sourceBuyers'), s.buyers], [t('app.ordersCount'), s.orders], [t('adm.turnover'), money(s.turnover)]]} />
          </section>
        ))}
      </Loaded>
    </>
  );
}

// ---------- Platforma promokodlari ----------

function Codes() {
  const state = useLoad<PromoCode[]>('/admin/promos');
  return (
    <>
      <h1>{t('adm.tab.promos')}</h1>
      <p className="muted">{t('adm.promoHint')}</p>
      <Reveal label={t('app.promoAdd')}>{(close) => <NewPlatformCode close={close} done={() => { close(); state.reload(); }} />}</Reveal>
      <Loaded state={state}>{(rows) => rows.length === 0 ? <p className="empty">{t('app.empty')}</p> : rows.map((p) => <PlatformCode key={p.id} promo={p} reload={state.reload} />)}</Loaded>
    </>
  );
}
function NewPlatformCode({ close, done }: { close(): void; done(): void }) {
  const [f, setF] = useState(newCode);
  const [code, setCode] = useState('');
  const { busy, error, run } = useAction();
  return (
    <>
      <CodeFields f={f} set={(patch) => setF({ ...f, ...patch })} />
      <CodeInput value={code} onChange={setCode} />
      <Problem text={error} />
      <Actions busy={busy} label={t('app.save')} close={close} disabled={!codeReady(f) || code.length !== 6} run={() => run(async () => { await api('/admin/promos', 'POST', { promo: codeBody(f), code }); done(); })} />
    </>
  );
}
function PlatformCode({ promo, reload }: { promo: PromoCode; reload(): void }) {
  const [code, setCode] = useState('');
  const { busy, error, run } = useAction();
  const flip = () => run(async () => { await api(`/admin/promos/${promo.id}/switch`, 'POST', { enabled: !promo.enabled, code }); reload(); });
  return (
    <CodeCard code={promo}>
      <Problem text={error} />
      {promo.enabled ? <button disabled={busy} onClick={flip}>{t('app.turnOff')}</button>
        : <Reveal label={t('app.turnOn')}>{(close) => <><CodeInput value={code} onChange={setCode} /><Actions busy={busy} label={t('app.turnOn')} close={close} disabled={code.length !== 6} run={flip} /></>}</Reveal>}
    </CodeCard>
  );
}

// ---------- Analitika ----------

const STAT_PERIODS = ['today', 'yesterday', '7d', '30d', 'month', 'prevMonth', 'custom'] as const;

function Analytics() {
  const [period, setPeriod] = useState<string>('30d');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const custom = period === 'custom';
  const ready = !custom || (from && to);
  return (
    <>
      <h1>{t('adm.tab.analytics')}</h1>
      <Select label={t('money.period')} value={period} onChange={setPeriod} options={STAT_PERIODS.map((p) => [p, t(`adm.period.${p}`)])} />
      {custom && (
        <div className="pair">
          <label className="field"><span>{t('adm.from')}</span><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="field"><span>{t('adm.to')}</span><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
      )}
      {ready && <Loaded state={useLoad<PlatformStats>(`/admin/analytics?period=${period}${custom ? `&from=${from}&to=${to}` : ''}`, true)}>
        {(s) => (
          <>
            <p className="muted">{s.from === s.to ? s.from : `${s.from} — ${s.to}`}</p>
            <Facts rows={[
              [t('adm.turnover'), <b key="t" className="price">{money(s.turnover)}</b>], [t('adm.commission'), money(s.commission)],
              [t('app.ordersCount'), s.orders], [t('adm.completed'), s.completed], [t('adm.cancelled'), s.cancelled],
              [t('adm.unpaid'), `${money(s.unpaid)} · ${s.unpaidCount}`], [t('app.average'), money(s.average)], [t('adm.buyers'), s.buyers], [t('adm.activeShops'), s.shops], [t('adm.newUsers'), s.users],
              [t('adm.repeat'), `${s.repeat}%`], [t('adm.answerSpeed'), s.answerMinutes === null ? '—' : t('adm.minutes', { count: s.answerMinutes })],
            ]} />
            <h2>{t('adm.funnel')}</h2>
            <Facts rows={(['searches', 'views', 'carts', 'orders', 'completed'] as const).map((k) => [t(`adm.funnel.${k}`), s.funnel[k]])} />
            <p className="muted">{t('adm.funnelHint')}</p>
            {s.regions.length > 0 && <><h2>{t('adm.regions')}</h2><Facts rows={s.regions.map((r) => [t(`region.${r.region}`), `${r.orders} · ${som(r.turnover)}`])} /></>}
            <h2>{t('adm.notFound')}</h2>
            {s.notFound.length === 0 ? <p className="empty">{t('app.empty')}</p> : <Facts rows={s.notFound.map((n) => [n.query, n.count])} />}
          </>
        )}
      </Loaded>}
    </>
  );
}

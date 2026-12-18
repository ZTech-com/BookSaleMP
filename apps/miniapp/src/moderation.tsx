import { useState } from 'react';
import type { AdminBook, AdminBookRow, AdminCategory, BlockCode, BookBody, Me, Paged } from '@kb/contracts';
import { BLOCK_LIST } from '@kb/contracts/limits';
import { api, t, useAction, useLoad, useRemembered } from './api.ts';
import { BookFields, bookOf, bookReady, ImportForm } from './forms.tsx';
import type { Go } from './main.tsx';
import { Actions, BookList, Cover, Facts, Field, formatDateTime, imageUrl, Loaded, NumberInput, Pager, plain, Problem, Reveal, Select, som, useDebounced } from './ui.tsx';

interface Props {
  me: Me;
  page: string;
  arg: string | undefined;
  go: Go;
  back(): void;
}

export default function Moderation({ me, page, arg, go, back }: Props) {
  switch (page) {
    case 'book': return <Book key={arg} id={arg!} canEdit={me.permissions.includes('books.edit')} go={go} back={back} />;
    case 'complaints': return <Complaints go={go} />;
    case 'categories': return <Categories />;
    case 'authors': return <Names key="authors" kind="authors" />;
    case 'publishers': return <Names key="publishers" kind="publishers" />;
    case 'import': return <><h1>{t('adm.tab.import')}</h1><p>{t('adm.importHint')}</p><ImportForm to="admin" /></>;
    default: return <Books go={go} initial={arg ?? ''} />;
  }
}

function Books({ go, initial }: { go: Go; initial: string }) {
  const [f, setF] = useRemembered(`adminBooks:${initial}`, { status: initial, q: '', page: 0 });
  const [picked, setPicked] = useState<string[]>([]);
  const [result, setResult] = useState('');
  const q = useDebounced(f.q);
  const state = useLoad<Paged<AdminBookRow>>(`/admin/books?page=${f.page}&q=${encodeURIComponent(q)}${f.status ? `&status=${f.status}` : ''}`, true);
  const { busy, error, run } = useAction();
  const set = (patch: Partial<typeof f>) => { setF({ ...f, page: 0, ...patch }); setPicked([]); };
  const pending = f.status === 'PENDING';
  return (
    <>
      <h1>{t('adm.tab.books')}</h1>
      <input type="search" aria-label={t('app.findBook')} placeholder={t('app.findBook')} maxLength={120} value={f.q} onChange={(e) => set({ q: e.target.value })} />
      <Select label={t('field.status')} value={f.status} onChange={(status) => set({ status })} any={t('adm.filterAll')}
        options={['PENDING', 'ACTIVE', 'BLOCKED', 'MERGED'].map((s) => [s, t(`bstatus.${s}`)])} />
      <Loaded state={state}>
        {({ items, total }) => total === 0 ? <p className="empty">{t('adm.nothing')}</p> : (
          <>
            {pending && (
              <label className="check">
                <input type="checkbox" checked={picked.length === items.length} onChange={(e) => setPicked(e.target.checked ? items.map((b) => b.id) : [])} />{t('adm.selectPage')}
              </label>
            )}
            <ul className="list">
              {items.map((b) => (
                <li key={b.id}>
                  <div className="row split">
                    {pending && <input type="checkbox" aria-label={`${t('app.select')}: ${b.title}`} checked={picked.includes(b.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, b.id] : picked.filter((x) => x !== b.id))} />}
                    <Cover id={b.coverImageId} title={b.title} />
                    <button className="plain" onClick={() => go(`admin/book/${b.id}`)}>
                      <b>{b.title}</b><span>{b.authors.join(', ')}</span><span>{t(`bstatus.${b.status}`)} · {b.category}</span>
                      {b.complaints > 0 && <span className="danger">{t('adm.openComplaints')}: {b.complaints}</span>}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            <Problem text={error} />
            {picked.length > 0 && (
              <button className="primary" disabled={busy} onClick={() => run(async () => {
                const { count } = await api<{ count: number }>('/admin/books/approve', 'POST', { ids: picked });
                setResult(t('adm.approved2', { count }));
                setPicked([]);
                state.reload();
              })}>{t('adm.approveSelected', { count: picked.length })}</button>
            )}
            <Pager page={f.page} total={total} go={(page) => set({ page })} />
          </>
        )}
      </Loaded>
      {result && <p role="status">{result}</p>}
    </>
  );
}

function Book({ id, canEdit, go, back }: { id: string; canEdit: boolean; go: Go; back(): void }) {
  const state = useLoad<AdminBook>(`/admin/books/${id}`);
  const { busy, error, run } = useAction();
  const send = (verb: string, body?: unknown) => run(async () => {
    try {
      await api(`/admin/books/${id}/${verb}`, 'POST', body);
    } finally {
      state.reload();
    }
  });
  return (
    <Loaded state={state}>
      {(b) => (
        <>
          {b.coverImageId && <img className="hero" src={imageUrl(b.coverImageId, 'm')} alt={b.title} />}
          <div><h1>{b.title}</h1><p className="muted">{b.authors.join(', ')}</p></div>
          <p>{t(`bstatus.${b.status}`)}{b.reason && `: ${b.reason}`}</p>
          <Facts rows={([
            [t('app.category'), b.category], [t('app.lang'), t(`blang.${b.lang}`)], [t('app.script'), t(`bscript.${b.script}`)], [t('app.barcode'), b.barcode],
            [t('app.publisher'), b.publisher], [t('app.year'), b.year], [t('app.pagesCount'), b.pages], [t('mod.addedBy'), b.addedBy],
          ] as [string, string | number | null][]).filter(([, v]) => v)} />
          {b.description && <p className="text">{b.description}</p>}
          {b.twins.length > 0 && (
            <>
              <h2>{t('adm.twins')}</h2>
              <ul className="list">
                {b.twins.map((x) => <li key={x.id}><button onClick={() => go(`admin/book/${x.id}`)}><b>{x.title}</b><span>{x.authors.join(', ')} · {t(`bstatus.${x.status}`)}</span></button></li>)}
              </ul>
            </>
          )}
          {b.complaints.length > 0 && (
            <>
              <h2>{t('adm.openComplaints')}</h2>
              <ul className="list">
                {b.complaints.map((x) => <li key={x.id}><div className="row"><b>{t(`complaint.${x.reason}`)}</b>{x.note && <span>{x.note}</span>}<span>{formatDateTime(x.createdAt)}</span></div></li>)}
              </ul>
              <button disabled={busy} onClick={() => send('complaints/close')}>{t('mod.closeComplaints')}</button>
            </>
          )}
          <Problem text={error} />
          {b.status === 'PENDING' && (
            <button className="primary" disabled={busy} onClick={() => run(async () => { await api('/admin/books/approve', 'POST', { ids: [b.id] }); state.reload(); })}>{t('admin.approve')}</button>
          )}
          {b.status === 'BLOCKED' && <button className="primary" disabled={busy} onClick={() => send('unblock')}>{t('mod.unblock')}</button>}
          {(b.status === 'PENDING' || b.status === 'ACTIVE') && (
            <>
              <Reveal label={t('mod.block')} danger>{(close) => <Block title={b.title} busy={busy} close={close} send={(body) => send('block', body)} />}</Reveal>
              {canEdit && <Reveal label={t('adm.merge')}>{(close) => <Merge id={b.id} twins={b.twins} close={close} done={back} />}</Reveal>}
            </>
          )}
          {canEdit && b.status !== 'MERGED' && <Reveal label={t('adm.edit')}>{(close) => <Edit id={b.id} initial={bookOf(b)} close={close} done={() => { close(); state.reload(); }} />}</Reveal>}
          <h2>{t('app.sellers')}</h2>
          {b.offers.length === 0 ? <p className="empty">{t('adm.nothing')}</p> : (
            <ul className="list">
              {b.offers.map((o) => (
                <li key={o.id}>
                  <div className="row">
                    <b>{o.shop}</b><span>{t('price.som', { price: som(o.price) })} · {o.quantity} · {o.grade ? t(`grade.${o.grade}`) : t('cond.NEW')}</span>
                    {o.images.length > 0 && <div className="photos">{o.images.map((i, n) => <img key={i} src={imageUrl(i, 'm')} alt={`${o.shop}, ${n + 1}`} loading="lazy" width="140" height="186" />)}</div>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Loaded>
  );
}

function Block({ title, busy, close, send }: { title: string; busy: boolean; close(): void; send(body: { code: BlockCode; note: string }): void }) {
  const [code, setCode] = useState<BlockCode>('wrong_info');
  const [note, setNote] = useState('');
  return (
    <>
      <p>{plain(t('mod.blockAsk', { title }))}</p>
      <Select label={t('adm.reasonLabel')} value={code} onChange={(v) => setCode(v as BlockCode)} options={BLOCK_LIST.map((c) => [c, t(`block.${c}`)])} />
      {code === 'other' && <Field label={t('adm.reasonNote')}><textarea maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></Field>}
      <Actions busy={busy} label={t('mod.block')} close={close} disabled={code === 'other' && note.trim().length < 5} run={() => send({ code, note: code === 'other' ? note : '' })} />
    </>
  );
}

function Merge({ id, twins, close, done }: { id: string; twins: AdminBook['twins']; close(): void; done(): void }) {
  const [q, setQ] = useState('');
  const [into, setInto] = useState<{ id: string; title: string }>();
  const settled = useDebounced(q.trim());
  const found = useLoad<Paged<AdminBookRow>>(`/admin/books?status=ACTIVE&q=${encodeURIComponent(settled)}`);
  const { busy, error, run } = useAction();
  const rows = (settled ? (found.data?.items ?? []) : twins.filter((x) => x.status === 'ACTIVE').map((x) => ({ ...x, coverImageId: null }))).filter((b) => b.id !== id).slice(0, 8);
  return (
    <>
      <p>{t('adm.mergeHint')}</p>
      <Field label={t('adm.mergeFind')}><input type="search" value={q} onChange={(e) => { setQ(e.target.value); setInto(undefined); }} /></Field>
      {!into && rows.length > 0 && <BookList items={rows.map((b) => ({ id: b.id, title: b.title, authors: b.authors, coverImageId: b.coverImageId, price: null, shops: 0 }))} open={setInto} />}
      <Problem text={error || found.error} />
      <Actions busy={busy} close={close} disabled={!into} label={into ? t('adm.mergeInto', { title: into.title }) : t('adm.merge')} run={() => run(async () => {
        await api(`/admin/books/${id}/merge`, 'POST', { intoId: into!.id });
        done();
      })} />
    </>
  );
}

function Edit({ id, initial, close, done }: { id: string; initial: BookBody; close(): void; done(): void }) {
  const [book, setBook] = useState(initial);
  const { busy, error, run } = useAction();
  return (
    <>
      <BookFields book={book} onChange={setBook} to="admin" />
      <Problem text={error} />
      <Actions busy={busy} label={t('app.save')} close={close} disabled={!bookReady(book)} run={() => run(async () => { await api(`/admin/books/${id}`, 'PUT', book); done(); })} />
    </>
  );
}

function Complaints({ go }: { go: Go }) {
  const [page, setPage] = useRemembered('complaints', 0);
  return (
    <>
      <h1>{t('adm.tab.complaints')}</h1>
      <Loaded state={useLoad<Paged<{ id: string; title: string; count: number; since: string }>>(`/admin/complaints?page=${page}`)}>
        {({ items, total }) => total === 0 ? <p className="empty">{t('adm.nothing')}</p> : (
          <>
            <ul className="list">
              {items.map((b) => <li key={b.id}><button onClick={() => go(`admin/book/${b.id}`)}><b>{b.title}</b><span>{t('adm.openComplaints')}: {b.count} · {formatDateTime(b.since)}</span></button></li>)}
            </ul>
            <Pager page={page} total={total} go={setPage} />
          </>
        )}
      </Loaded>
    </>
  );
}

function Categories() {
  const state = useLoad<AdminCategory[]>('/admin/categories');
  return (
    <>
      <h1>{t('adm.tab.categories')}</h1>
      <Loaded state={state}>{(all) => all.map((c) => <CategoryForm key={c.id} category={c} />)}</Loaded>
    </>
  );
}
function CategoryForm({ category }: { category: AdminCategory }) {
  const [c, setC] = useState(category);
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();
  const set = (patch: Partial<AdminCategory>) => { setC({ ...c, ...patch }); setSaved(false); };
  const title = category.name.uz;
  return (
    <details className="panel">
      <summary>{title}{!category.enabled && ` (${t('offers.hidden')})`}</summary>
      {([['uz', 'O‘zbekcha'], ['cy', 'Ўзбекча'], ['ru', 'Русский']] as const).map(([l, label]) => (
        <Field key={l} label={label}><input maxLength={60} value={c.name[l]} onChange={(e) => set({ name: { ...c.name, [l]: e.target.value } })} /></Field>
      ))}
      <NumberInput label={t('adm.catSort')} value={String(c.sort)} max={3} onChange={(v) => set({ sort: Number(v) })} />
      <label className="check"><input type="checkbox" checked={c.enabled} onChange={(e) => set({ enabled: e.target.checked })} />{t('adm.catEnabled')}</label>
      <Problem text={error} />
      <button className="primary" disabled={busy} onClick={() => run(async () => {
        await api(`/admin/categories/${c.id}`, 'PUT', { name: c.name, enabled: c.enabled, sort: c.sort });
        setSaved(true);
      })}>{t('app.save')}</button>
      {saved && <p role="status">{t('app.saved')}</p>}
    </details>
  );
}

function Names({ kind }: { kind: 'authors' | 'publishers' }) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const q = useDebounced(query);
  const state = useLoad<Paged<{ id: string; name: string; books: number }>>(`/admin/names/${kind}?page=${page}&q=${encodeURIComponent(q)}`);
  return (
    <>
      <h1>{t(`adm.tab.${kind}`)}</h1>
      <p className="muted">{t('adm.namesHint')}</p>
      <input type="search" aria-label={t('buyer.search')} placeholder={t('buyer.search')} value={query} onChange={(e) => { setQuery(e.target.value); setPage(0); }} />
      <Loaded state={state}>
        {({ items, total }) => total === 0 ? <p className="empty">{t('adm.nothing')}</p> : (
          <>
            {items.map((n) => <NameForm key={`${n.id}:${n.name}`} kind={kind} item={n} done={state.reload} />)}
            <Pager page={page} total={total} go={setPage} />
          </>
        )}
      </Loaded>
    </>
  );
}
function NameForm({ kind, item, done }: { kind: string; item: { id: string; name: string; books: number }; done(): void }) {
  const [name, setName] = useState(item.name);
  const { busy, error, run } = useAction();
  return (
    <section className="panel">
      <Field label={t('adm.bookCount', { count: item.books })}><input maxLength={100} value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Problem text={error} />
      {name !== item.name && (
        <button className="primary" disabled={busy || !name.trim()} onClick={() => run(async () => { await api(`/admin/names/${kind}/${item.id}`, 'PUT', { name }); done(); })}>{t('app.save')}</button>
      )}
    </section>
  );
}

import { useEffect, useState } from 'react';
import type { BookBody, Category, ImportState } from '@kb/contracts';
import { COVER_LIST, LANG_LIST, SCRIPT_LIST } from '@kb/contracts/limits';
import { api, t, upload, useAction, useLoad } from './api.ts';
import { AiDraftButton } from './expand.tsx';
import { Field, imageUrl, Loaded, NumberInput, Problem, Select } from './ui.tsx';

export const emptyBook: BookBody = {
  title: '', authors: [], lang: 'uz', script: 'LATIN', categoryId: '', barcode: null, publisher: null, year: null, pages: null, cover: null, description: null, coverImageId: null,
};
/** Server javobidagi ortiqcha maydonlarsiz, formaga tegishlisi. */
export const bookOf = (b: BookBody): BookBody => ({
  title: b.title, authors: b.authors, lang: b.lang, script: b.script, categoryId: b.categoryId, barcode: b.barcode, publisher: b.publisher, year: b.year,
  pages: b.pages, cover: b.cover, description: b.description, coverImageId: b.coverImageId,
});
export const bookReady = (b: BookBody) => b.title.trim().length >= 2 && b.authors.some((a) => a.trim()) && b.categoryId !== '';

export function Images({ label, ids, onChange, max, to }: { label: string; ids: string[]; onChange(ids: string[]): void; max: number; to: 'shop' | 'admin' | 'orders' }) {
  const { busy, error, run } = useAction();
  return (
    <div className="field">
      <span>{label}</span>
      <div className="photos">
        {ids.map((id, i) => (
          <div key={id}>
            <img src={imageUrl(id, 's')} alt={`${label}, ${i + 1}`} width="90" height="120" />
            <button onClick={() => onChange(ids.filter((x) => x !== id))} aria-label={`${t('app.removeImage')} ${i + 1}`}>✕</button>
          </div>
        ))}
      </div>
      {ids.length < max && (
        <label className="file" aria-busy={busy}>
          {busy ? t('app.loading') : t('app.addImage')}
          <input type="file" accept="image/jpeg,image/png,image/webp" multiple={max > 1} disabled={busy} onChange={(e) => {
            const files = [...(e.target.files ?? [])].slice(0, max - ids.length);
            e.target.value = '';
            void run(async () => {
              let next = ids;
              for (const file of files) {
                next = [...next, (await upload<{ id: string }>(`/${to}/images`, file)).id];
                onChange(next);
              }
            });
          }} />
        </label>
      )}
      <Problem text={error} />
    </div>
  );
}

export function BookFields({ book, onChange, to }: { book: BookBody; onChange(book: BookBody): void; to: 'shop' | 'admin' }) {
  const set = (patch: Partial<BookBody>) => onChange({ ...book, ...patch });
  const [authors, setAuthors] = useState(book.authors.join(', '));
  const text = (key: 'publisher' | 'barcode', label: string, max: number) => (
    <Field label={label}><input maxLength={max} inputMode={key === 'barcode' ? 'numeric' : 'text'} value={book[key] ?? ''} onChange={(e) => set({ [key]: e.target.value || null })} /></Field>
  );
  const number = (key: 'year' | 'pages', label: string) => (
    <NumberInput label={label} value={book[key] ? String(book[key]) : ''} max={4} onChange={(v) => set({ [key]: v ? Number(v) : null })} />
  );
  return (
    <Loaded state={useLoad<Category[]>('/categories', true)}>
      {(categories) => (
        <>
          <Images label={t('app.images')} ids={book.coverImageId ? [book.coverImageId] : []} max={1} to={to} onChange={(ids) => set({ coverImageId: ids[0] ?? null })} />
          <Field label={t('app.title')}><input maxLength={200} value={book.title} onChange={(e) => set({ title: e.target.value })} /></Field>
          <Field label={t('app.authors')}>
            <input maxLength={400} value={authors} onChange={(e) => {
              setAuthors(e.target.value);
              set({ authors: e.target.value.split(',').map((a) => a.trim()).filter(Boolean) });
            }} />
          </Field>
          <Select label={t('app.category')} value={book.categoryId} onChange={(categoryId) => set({ categoryId })} {...(book.categoryId ? {} : { any: '—' })} options={categories.map((c) => [c.id, c.name])} />
          <Select label={t('app.lang')} value={book.lang} onChange={(v) => set({ lang: v as BookBody['lang'] })} options={LANG_LIST.map((l) => [l, t(`blang.${l}`)])} />
          <Select label={t('app.script')} value={book.script} onChange={(v) => set({ script: v as BookBody['script'] })} options={SCRIPT_LIST.map((s) => [s, t(`bscript.${s}`)])} />
          {text('barcode', t('app.barcode'), 20)}
          <details className="field">
            <summary>{t('app.optional')}</summary>
            {text('publisher', t('app.publisher'), 120)}
            <div className="pair">{number('year', t('app.year'))}{number('pages', t('app.pagesCount'))}</div>
            <Select label={t('app.coverType')} value={book.cover ?? ''} onChange={(v) => set({ cover: (v || null) as BookBody['cover'] })} any="—" options={COVER_LIST.map((c) => [c, t(`bcover.${c}`)])} />
            <Field label={t('app.description')}><textarea maxLength={2000} value={book.description ?? ''} onChange={(e) => set({ description: e.target.value || null })} /></Field>
            {to === 'shop' && book.title.trim() && (
              <AiDraftButton onText={(description) => set({ description })} body={{
                kind: 'description', title: book.title, authors: book.authors, categoryId: book.categoryId, year: book.year, pages: book.pages, description: book.description,
              }} />
            )}
          </details>
        </>
      )}
    </Loaded>
  );
}

/** Fayl tekshiriladi, xatolar ko'rsatiladi, faqat tasdiqlangach kiritiladi. */
export function ImportForm({ to }: { to: 'shop' | 'admin' }) {
  const [state, setState] = useState<ImportState>();
  const { busy, error, run } = useAction();
  const id = state?.id;
  const moving = state?.status === 'QUEUED' || state?.status === 'RUNNING';
  useEffect(() => {
    if (!id || !moving) return;
    const timer = setInterval(() => void api<ImportState>(`/imports/${id}`).then(setState, () => {}), 1500);
    return () => clearInterval(timer);
  }, [id, moving]);
  return (
    <>
      <label className="file primary" aria-busy={busy}>
        {busy ? t('app.loading') : t('app.chooseFile')}
        <input type="file" accept=".xlsx,.csv" disabled={busy || moving} onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void run(async () => {
            setState(undefined);
            setState(await upload<ImportState>(`/${to}/imports`, file));
          });
        }} />
      </label>
      <Problem text={error} />
      {state && (
        <section className="panel">
          <p role="status">
            {state.status === 'DONE' ? t('app.importDone', { added: state.added, updated: state.updated, errors: state.errors.length })
              : moving ? t('app.importProgress', { done: state.processed, total: state.total })
              : `${t('import.valid', { count: state.total })}. ${t('import.errors', { count: state.errors.length })}`}
          </p>
          {moving && <progress max={state.total} value={state.processed} />}
          {state.status === 'DRAFT' && state.total > 0 && (
            <button className="primary" disabled={busy} onClick={() => run(async () => {
              await api(`/imports/${state.id}/start`, 'POST');
              setState({ ...state, status: 'QUEUED' });
            })}>{t('import.start', { count: state.total })}</button>
          )}
          {state.errors.length > 0 && (
            <ul className="list">
              {state.errors.slice(0, 200).map((e, i) => <li key={`${e.row}:${i}`}><div className="row"><b>{t('import.row', { row: e.row })}</b><span>{e.message}</span></div></li>)}
            </ul>
          )}
        </section>
      )}
    </>
  );
}

import { useCallback, useEffect, useState } from 'react';
import type { TextKey } from '@kb/i18n';
import { fill, langOrder, type Params } from '@kb/i18n/pure';
import { tg } from './telegram.ts';

export class ApiError extends Error {}
/** /api/me dan keladigan imkoniyatlar: chuqur komponentlar ham ko'radi. */
export const features = { ai: false };

let token = '';
let texts: Record<string, string> = __BOOT_TEXTS__[langOrder(navigator.language)[0]!];
export const setTexts = (next: Record<string, string>) => {
  texts = next;
};
export const t = (key: TextKey | (string & {}), params?: Params) => fill(texts[key] ?? key, params);

async function request(path: string, init: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers: { ...init.headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  } catch {
    throw new ApiError(t('err.network'));
  }
  if (res.ok) return res;
  const body = (await res.json().catch(() => null)) as { message?: string } | null;
  throw new ApiError(body?.message ?? t('err.server'));
}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await request(`/api${path}`, {
    method, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  return (await res.json()) as T;
}

/** Faylni yuboradi. Telefon rasmi oldin kichraytiriladi: mobil internetda yuklash bir necha barobar tezlashadi. */
export async function upload<T>(path: string, file: Blob): Promise<T> {
  const form = new FormData();
  form.append('file', file.type.startsWith('image/') ? await shrink(file) : file, 'file');
  return (await (await request(`/api${path}`, { method: 'POST', body: form })).json()) as T;
}
async function shrink(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return file;
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [Math.round(bitmap.width * scale), Math.round(bitmap.height * scale)];
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const small = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  return small && small.size < file.size ? small : file;
}

export const loadImage = async (path: string) => URL.createObjectURL(await (await request(`/api${path}`, {})).blob());

export async function login() {
  token = (await api<{ token: string }>('/auth', 'POST', { initData: tg!.initData })).token;
}

const kept = new Map<string, unknown>();
/** Sahifa ma'lumoti: eskirgan javob yangisini bosib ketmaydi. keep: orqaga qaytganda oxirgi ma'lumot darhol ko'rinadi, keyin yangilanadi. */
export function useLoad<T>(path: string, keep = false) {
  const [loaded, setState] = useState<{ path: string; data?: T; error?: string }>({ path });
  const state = loaded.path !== path || (!loaded.data && !loaded.error) ? { path, ...(keep && kept.has(path) ? { data: kept.get(path) as T } : {}) } as typeof loaded : loaded;
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let live = true;
    api<T>(path).then(
      (data) => {
        if (keep) kept.set(path, data);
        if (live) setState({ path, data });
      },
      (error: Error) => live && setState({ path, error: error.message }),
    );
    return () => {
      live = false;
    };
  }, [path, version, keep]);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const fresh = state.path === path;
  return { data: fresh ? state.data : undefined, error: fresh ? state.error : undefined, reload };
}

const memory = new Map<string, unknown>();
/** Kartadan ro'yxatga qaytganda qidiruv so'zi, filtr va varaq joyida turadi. */
export function useRemembered<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => (memory.has(key) ? (memory.get(key) as T) : initial));
  const set = (next: T) => {
    memory.set(key, next);
    setValue(next);
  };
  return [value, set] as const;
}

/** Bitta amal: ikki marta bosishni to'sadi, xatoni matn qilib qaytaradi. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (work: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

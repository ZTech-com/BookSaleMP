import { useState } from 'react';

/** Ikki nuqta orasidagi masofa, km. Joylashuv serverga yuborilmaydi: hisob telefonning o'zida. */
export function distanceKm(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.latitude - a.latitude) * rad) / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(((b.longitude - a.longitude) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}
export const km = (d: number) => (d < 1 ? `${Math.round(d * 1000)} m` : `${d < 10 ? d.toFixed(1) : Math.round(d)} km`);

export function useHere(): { here: { latitude: number; longitude: number } | null; ask(): void; failed: boolean } {
  const [here, setHere] = useState<{ latitude: number; longitude: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const ask = () => navigator.geolocation?.getCurrentPosition(
    (p) => { setFailed(false); setHere({ latitude: p.coords.latitude, longitude: p.coords.longitude }); },
    () => setFailed(true), { timeout: 15_000, maximumAge: 300_000 },
  );
  return { here, ask, failed };
}

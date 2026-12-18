import { useEffect, useRef, useState } from 'react';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';
import { t } from './api.ts';
import { buzz } from './telegram.ts';

interface NativeDetector {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>;
}
interface NativeDetectorClass {
  new (options: { formats: string[] }): NativeDetector;
  getSupportedFormats(): Promise<string[]>;
}

type Read = (canvas: HTMLCanvasElement, hard?: boolean) => Promise<string | undefined>;

/** Telefonning o'z o'qigichi tezroq. U bo'lmasa, WebAssembly kutubxonasi yuklanadi. Telegram skaneri faqat QR o'qiydi. */
async function makeReader(): Promise<Read> {
  const Native = (window as { BarcodeDetector?: NativeDetectorClass }).BarcodeDetector;
  if (Native && (await Native.getSupportedFormats().catch((): string[] => [])).includes('ean_13')) {
    const detector = new Native({ formats: ['ean_13'] });
    return async (canvas) => (await detector.detect(canvas))[0]?.rawValue;
  }
  prepareZXingModule({ overrides: { locateFile: () => wasmUrl } });
  return async (canvas, hard = false) => {
    const image = canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, canvas.width, canvas.height);
    return (await readBarcodes(image, { formats: ['EAN13'], tryHarder: hard, maxNumberOfSymbols: 1 }))[0]?.text;
  };
}
let reader: Promise<Read> | undefined;
const getReader = () => (reader ??= makeReader());

const draw = (source: CanvasImageSource, sw: number, sh: number, top = 0, height = sh) => {
  const scale = Math.min(1, 1280 / sw);
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [Math.round(sw * scale), Math.round(height * scale)];
  canvas.getContext('2d', { willReadFrequently: true })!.drawImage(source, 0, top, sw, height, 0, 0, canvas.width, canvas.height);
  return canvas;
};

export default function Scanner({ found, close }: { found(code: string): void; close(): void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [problem, setProblem] = useState('');
  const done = useRef(found);
  done.current = found;

  useEffect(() => {
    let stream: MediaStream | undefined;
    let live = true;
    (async () => {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false });
      const view = video.current;
      if (!live || !view) return stream.getTracks().forEach((track) => track.stop());
      view.srcObject = stream;
      await view.play();
      const read = await getReader();
      let last = '';
      while (live) {
        await new Promise((resolve) => setTimeout(resolve, 120));
        if (!live || !view.videoWidth) continue;
        // Faqat ramka ichi o'qiladi: kadrning o'rtadagi uchdan biri.
        const code = await read(draw(view, view.videoWidth, view.videoHeight, view.videoHeight / 3, view.videoHeight / 3)).catch(() => undefined);
        if (!live) return;
        if (code && code === last) {
          buzz();
          return done.current(code);
        }
        last = code ?? last;
      }
    })().catch(() => live && setProblem(t('err.camera')));
    return () => {
      live = false;
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  return (
    <section className="panel">
      {problem ? <p role="alert">{problem}</p> : (
        <>
          <div className="camera"><video ref={video} muted playsInline /><i /></div>
          <p className="muted">{t('app.scanHint')}</p>
        </>
      )}
      <div className="actions">
        <PhotoCode found={found} failed={setProblem} />
        <button onClick={close}>{t('btn.close')}</button>
      </div>
    </section>
  );
}

/** Kamera ochilmasa yoki ruxsat berilmasa: shtrix-kod rasmidan o'qish. */
function PhotoCode({ found, failed }: { found(code: string): void; failed(text: string): void }) {
  return (
    <label className="file">
      {t('app.scanPhoto')}
      <input type="file" accept="image/*" onChange={async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        const read = await getReader();
        const bitmap = await createImageBitmap(file).catch(() => null);
        const code = bitmap && (await read(draw(bitmap, bitmap.width, bitmap.height), true).catch(() => undefined));
        if (code) found(code);
        else failed(t('err.barcodeUnread'));
      }} />
    </label>
  );
}

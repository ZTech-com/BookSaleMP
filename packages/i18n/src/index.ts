import uz from '../locales/uz.json' with { type: 'json' };
import cy from '../locales/cy.json' with { type: 'json' };
import ru from '../locales/ru.json' with { type: 'json' };

import type { LangCode } from './pure.ts';

export * from './pure.ts';
export { latinToCyrillic } from './translit.ts';

export type TextKey = keyof typeof uz;

export const LANGS: readonly LangCode[] = ['uz', 'cy', 'ru'];
export const defaults: Record<LangCode, Record<TextKey, string>> = { uz, cy, ru };
export const textKeys = Object.keys(uz) as TextKey[];

export const isTextKey = (key: string): key is TextKey => Object.hasOwn(uz, key);

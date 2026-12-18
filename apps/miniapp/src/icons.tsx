// Ilova ikonkalari: chiziqli SVG, rang matndan olinadi (currentColor). Chatda emoji qoladi.
import type { ReactNode } from 'react';

const Svg = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{children}</svg>
);

export const icons = {
  home: <Svg><path d="M4 11.5 12 5l8 6.5" /><path d="M6 10v9h4.5v-5h3v5H18v-9" /></Svg>,
  heart: <Svg><path d="M12 19s-7-4.4-7-9.5A3.8 3.8 0 0 1 12 7.3a3.8 3.8 0 0 1 7 2.2C19 14.6 12 19 12 19Z" /></Svg>,
  cart: <Svg><path d="M3.5 5h2l2 10h9.5l2-7H7" /><circle cx="9.5" cy="19" r="1.3" /><circle cx="16.5" cy="19" r="1.3" /></Svg>,
  box: <Svg><path d="M4 8.5 12 4.5l8 4v7l-8 4-8-4Z" /><path d="m4 8.5 8 4 8-4M12 12.5v7" /></Svg>,
  user: <Svg><circle cx="12" cy="8.5" r="3.5" /><path d="M5 19.5c1.2-3.3 3.8-5 7-5s5.8 1.7 7 5" /></Svg>,
} as const;
export type IconName = keyof typeof icons;

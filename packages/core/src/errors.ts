import type { Params, TextKey } from '@kb/i18n';

export type ErrorKey = Extract<TextKey, `err.${string}`>;

/** Foydalanuvchiga tarjima qilib ko'rsatiladigan, kutilgan xato. */
export class AppError extends Error {
  readonly key: ErrorKey;
  readonly params: Params;
  readonly status: number;

  constructor(key: ErrorKey, params: Params = {}, status = 400) {
    super(key);
    this.key = key;
    this.params = params;
    this.status = status;
  }
}

export const notFound = () => new AppError('err.notFound', {}, 404);

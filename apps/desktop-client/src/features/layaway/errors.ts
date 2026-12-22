import { LayawayError } from '@pulse/core-logic';

/** What the layaway service refused, in words */
export const layawayError = (error: unknown, t: (key: string) => string) =>
  t(error instanceof LayawayError ? `error.${error.code}` : 'error.save');

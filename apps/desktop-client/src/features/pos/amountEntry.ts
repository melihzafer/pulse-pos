import { money } from '../../lib/format';

/** The separator the money formatter prints, so a typed amount looks like the amounts around it */
export const decimalSeparator = (): string => money(1.5).match(/\d([.,])\d/)?.[1] ?? '.';

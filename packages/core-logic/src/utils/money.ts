/** Rounds to whole cents. The tiny nudge keeps 1.005 from becoming 1.00. */
export const roundMoney = (amount: number): number => {
  const cents = Math.round((Math.abs(amount) + Number.EPSILON) * 100) / 100;
  return cents === 0 ? 0 : Math.sign(amount) * cents;
};

/** Adds amounts without collecting float residue (0.1 + 0.2 stays 0.3). */
export const sumMoney = (amounts: number[]): number => roundMoney(amounts.reduce((sum, amount) => sum + amount, 0));

/** The VAT inside a price that already includes it, which is how every shelf price in the app works. */
export const includedTax = (amount: number, ratePercent: number): number =>
  roundMoney(amount - amount / (1 + ratePercent / 100));

/**
 * How a sale's VAT is shared between its lines: by the VAT inside each one, so a low rate
 * line carries less than a high rate one. Old sales did not store line rates and share by price.
 */
export function taxWeight(lines: Array<{ tax_rate?: number }>) {
  const rated = lines.every((line) => line.tax_rate !== undefined);
  return (line: { tax_rate?: number }, amount: number): number =>
    rated ? (amount * (line.tax_rate ?? 0)) / (100 + (line.tax_rate ?? 0)) : amount;
}

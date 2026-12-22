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

/** A typed quantity, with up to three decimals for goods sold by weight. NaN for anything else. */
export const parseQuantity = (text: string): number => {
  const clean = text.trim().replace(',', '.');
  return /^(\d+(\.\d{0,3})?|\.\d{1,3})$/.test(clean) ? Number(clean) : NaN;
};

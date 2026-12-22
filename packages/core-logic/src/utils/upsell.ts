import { Product, CartItem } from '../types';

/** What tends to go with what. Matched against product names. */
const PAIRS: Array<{ when: string[]; offer: string[] }> = [
  { when: ['coffee'], offer: ['muffin', 'croissant', 'chocolate', 'cookie'] },
  { when: ['sandwich', 'burger', 'pizza'], offer: ['coke', 'cola', 'water', 'juice', 'soda'] },
];
const IMPULSE = ['gum', 'mint', 'candy'];

/**
 * At most two products worth offering with this cart. Only products that can be added
 * with one tap: in stock and without an age check.
 */
export const getUpsellProducts = (cartItems: CartItem[], allProducts: Product[]): Product[] => {
  if (cartItems.length === 0) return [];

  const inCart = new Set(cartItems.map(item => item.product.id));
  const names = cartItems.map(item => item.product.name.toLowerCase());
  const candidates = allProducts.filter(p => !inCart.has(p.id) && p.stock_quantity > 0 && !p.age_restricted);
  const find = (keywords: string[]) => {
    for (const keyword of keywords) {
      const match = candidates.find(p => p.name.toLowerCase().includes(keyword));
      if (match) return match;
    }
    return undefined;
  };

  const suggestions = PAIRS
    .filter(pair => names.some(name => pair.when.some(word => name.includes(word))))
    .map(pair => find(pair.offer));
  if (suggestions.filter(Boolean).length < 2) suggestions.push(find(IMPULSE));

  return [...new Set(suggestions.filter((p): p is Product => Boolean(p)))].slice(0, 2);
};

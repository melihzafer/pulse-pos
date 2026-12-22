/**
 * Works out a typed sum such as "2+3*4" with the usual precedence. Returns null for
 * anything that is not a complete sum, including division by zero.
 */
export function calculate(input: string): number | null {
  const text = input.replace(/\s/g, '').replace(/,/g, '.').replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-');
  const tokens = text.match(/\d+\.?\d*|\.\d+|[-+*/()]/g);
  if (!tokens || tokens.join('') !== text) return null;
  let at = 0;

  const factor = (): number => {
    const token = tokens[at++];
    if (token === '-') return -factor();
    if (token === '+') return factor();
    if (token === '(') {
      const value = sum();
      return tokens[at++] === ')' ? value : NaN;
    }
    return token !== undefined && /\d/.test(token) ? Number(token) : NaN;
  };
  const product = (): number => {
    let value = factor();
    while (tokens[at] === '*' || tokens[at] === '/') value = tokens[at++] === '*' ? value * factor() : value / factor();
    return value;
  };
  const sum = (): number => {
    let value = product();
    while (tokens[at] === '+' || tokens[at] === '-') value = tokens[at++] === '+' ? value + product() : value - product();
    return value;
  };

  const result = sum();
  // Twelve significant digits drops the float residue of 0.1 + 0.2 without cutting real decimals
  return at === tokens.length && Number.isFinite(result) ? Number(result.toPrecision(12)) : null;
}

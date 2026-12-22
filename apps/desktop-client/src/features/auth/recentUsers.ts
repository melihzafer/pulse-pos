/** Names used to sign in on this computer, newest first. Names only, never anything secret. */
const KEY = 'pulse-recent-users';
const MAX = 5;

export const recentUsers = (): string[] => {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(stored) ? stored.filter((n): n is string => typeof n === 'string') : [];
  } catch {
    return [];
  }
};

export const rememberUser = (username: string) => {
  const name = username.trim();
  const others = recentUsers().filter((n) => n.toLowerCase() !== name.toLowerCase());
  localStorage.setItem(KEY, JSON.stringify([name, ...others].slice(0, MAX)));
};

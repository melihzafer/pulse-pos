import { useEffect, useState } from 'react';

/** Counts a sign-in lockout down to zero. Pass 0 to clear it. */
export function useLockout() {
  const [retryAt, setRetryAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const secondsLeft = Math.max(0, Math.ceil((retryAt - now) / 1000));

  useEffect(() => {
    if (!secondsLeft) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [secondsLeft]);

  const lockUntil = (time: number) => {
    setNow(Date.now());
    setRetryAt(time);
  };
  return [secondsLeft, lockUntil] as const;
}

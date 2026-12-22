import React, { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Delete } from 'lucide-react';
import { LoginLockedError, db, useAuthStore } from '@pulse/core-logic';
import { Button, Card, Field, Input, Segmented } from '../../components/ui';
import { useBusiness } from '../../hooks/useBusiness';
import { SecretInput } from './SecretInput';
import { LanguagePicker } from './LanguagePicker';
import { recentUsers, rememberUser } from './recentUsers';

type LoginMode = 'pin' | 'password';
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'back'];

export const LoginScreen: React.FC = () => {
  const { t } = useTranslation('staff');
  const { login, loginWithPassword } = useAuthStore();
  const business = useBusiness();
  const [username, setUsername] = useState('');
  const [secret, setSecret] = useState('');
  const [mode, setMode] = useState<LoginMode>('pin');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Only a rejected sign-in has something that could have been forgotten
  const [rejected, setRejected] = useState(false);
  const [lockedUntil, setLockedUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const secretRef = useRef<HTMLInputElement>(null);
  const usernameRef = useRef<HTMLInputElement>(null);

  // Only people who can still sign in get a button
  const recent = useLiveQuery(async () => {
    const [users, cashiers] = await Promise.all([db.users.toArray(), db.cashiers.toArray()]);
    const active = new Set([...users, ...cashiers].filter((u) => u.is_active && !u._deleted).map((u) => u.username.toLowerCase()));
    return recentUsers().filter((n) => active.has(n.toLowerCase()));
  }, []);

  const secondsLeft = Math.max(0, Math.ceil((lockedUntil - now) / 1000));
  useEffect(() => {
    if (!secondsLeft) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [secondsLeft]);

  const changeSecret = (value: string) => {
    setSecret(value);
    setError('');
    setRejected(false);
  };
  const pick = (name: string) => {
    setUsername(name);
    changeSecret('');
    setLockedUntil(0);
    secretRef.current?.focus();
  };
  const changeMode = (next: LoginMode) => {
    setMode(next);
    changeSecret('');
  };
  const press = (key: string) => {
    if (key === 'clear') changeSecret('');
    else if (key === 'back') changeSecret(secret.slice(0, -1));
    else changeSecret((secret + key).slice(0, 6));
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || secondsLeft) return;
    setRejected(false);
    if (!username.trim()) {
      setError(t('login.usernameRequired'));
      usernameRef.current?.focus();
      return;
    }
    if (mode === 'pin' ? secret.length < 4 : !secret) {
      setError(t(mode === 'pin' ? 'error.PIN_FORMAT' : 'login.passwordRequired'));
      secretRef.current?.focus();
      return;
    }

    setBusy(true);
    setError('');
    try {
      // The screen closes on success, so the name is remembered first
      const name = username.trim();
      const success = mode === 'pin' ? await login(name, secret) : await loginWithPassword(name, secret);
      if (success) {
        rememberUser(name);
        if (useAuthStore.getState().usesDefaultSecret) toast.warning(t('login.changeDefault'), { duration: 20_000 });
        return;
      }
      changeSecret('');
      setError(t(mode === 'pin' ? 'login.wrongPin' : 'login.wrongPassword'));
      setRejected(true);
      secretRef.current?.focus();
    } catch (caught) {
      changeSecret('');
      if (caught instanceof LoginLockedError) {
        setNow(Date.now());
        setLockedUntil(caught.retryAt);
      } else {
        console.error(caught);
        setError(t('error.failed'));
      }
    }
    setBusy(false);
  };

  const message = secondsLeft ? t('login.locked', { count: secondsLeft }) : error;

  return (
    <main className="relative flex h-screen overflow-y-auto bg-canvas p-4 text-ink">
      <div className="m-auto w-full max-w-sm">
        <Card>
          <h1 className="text-center text-xl font-semibold">{business.business_name || 'Pulse'}</h1>
          <p className="mt-0.5 text-center text-sm text-ink-muted">{t('login.title')}</p>

          <form noValidate onSubmit={submit} className="mt-3 space-y-2.5">
            {recent && recent.length > 0 && (
              <div role="group" aria-label={t('login.recent')} className="flex flex-wrap justify-center gap-2">
                {recent.map((name) => (
                  <Button key={name} aria-pressed={name === username} className={name === username ? '!border-accent !bg-accent-soft !text-accent-ink' : ''} onClick={() => pick(name)}>
                    {name}
                  </Button>
                ))}
              </div>
            )}
            <Field label={t('users.username')}>
              <Input
                ref={usernameRef}
                value={username}
                autoFocus
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                onChange={(e) => { setUsername(e.target.value); setError(''); setRejected(false); setLockedUntil(0); }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && username.trim() && !secret) {
                    e.preventDefault();
                    secretRef.current?.focus();
                  }
                }}
              />
            </Field>

            <Segmented<LoginMode>
              label={t('login.method')}
              className="!flex"
              value={mode}
              onChange={changeMode}
              options={[{ value: 'pin', label: t('userForm.pin') }, { value: 'password', label: t('userForm.password') }]}
            />

            <Field label={t(mode === 'pin' ? 'userForm.pin' : 'userForm.password')}>
              <SecretInput
                key={mode}
                ref={secretRef}
                pin={mode === 'pin'}
                value={secret}
                onChange={changeSecret}
                autoComplete={mode === 'pin' ? 'off' : 'current-password'}
                className={mode === 'pin' ? '!h-14 pl-11 text-center text-2xl tracking-[0.5em]' : ''}
              />
            </Field>

            {mode === 'pin' && (
              <div className="grid grid-cols-3 gap-2" role="group" aria-label={t('login.keypad')}>
                {KEYS.map((key) => (
                  <Button
                    key={key}
                    size="lg"
                    // The PIN field keeps the focus, so Enter still signs in
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => press(key)}
                    aria-label={key === 'back' ? t('login.erase') : undefined}
                    className="!h-11 tabular-nums"
                  >
                    {key === 'back' ? <Delete size={20} aria-hidden /> : key === 'clear' ? t('login.clear') : key}
                  </Button>
                ))}
              </div>
            )}

            {message && (
              <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">
                {message}
                {!secondsLeft && rejected && <span className="block text-ink-muted">{t('login.forgot')}</span>}
              </p>
            )}

            <Button type="submit" variant="primary" size="xl" className="w-full" loading={busy} disabled={secondsLeft > 0}>
              {t('login.signIn')}
            </Button>
          </form>
        </Card>
      </div>
      <div className="absolute right-4 top-4">
        <LanguagePicker />
      </div>
    </main>
  );
};

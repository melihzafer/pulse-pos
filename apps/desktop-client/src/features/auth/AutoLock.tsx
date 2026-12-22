import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AuthService, LoginLockedError, useAuthStore, usePerson, useSettingsStore } from '@pulse/core-logic';
import { Button, Field, Modal } from '../../components/ui';
import { SecretInput } from './SecretInput';
import { useLockout } from './useLockout';

const INPUT_EVENTS = ['keydown', 'pointerdown', 'pointermove', 'wheel', 'touchstart'] as const;
const CHECK_MS = 5_000;
const SAVE_MS = 15_000;
const REFRESH_MS = 60_000;

/**
 * Mount once, next to the app. Covers the screen after settings.autoLockMinutes without input,
 * leaving the screen and the cart as they were. It also keeps the signed-in account current:
 * a changed role applies and a deactivated person is signed out.
 */
export const AutoLock: React.FC = () => {
  const signedIn = useAuthStore((s) => s.isAuthenticated);
  return signedIn ? <Watch /> : null;
};

const Watch: React.FC = () => {
  const { t } = useTranslation('staff');
  const minutes = useSettingsStore((s) => s.autoLockMinutes);
  const idleLimit = minutes * 60_000;

  // A restart must not skip the lock, so the first reading is the stored one
  const lastInput = useRef(Date.parse(useAuthStore.getState().lastActivityTime ?? '') || Date.now());
  const lastSaved = useRef(0);
  const [locked, setLocked] = useState(() => idleLimit > 0 && Date.now() - lastInput.current >= idleLimit);

  useEffect(() => {
    if (locked) return;
    const onInput = () => {
      const now = Date.now();
      // Time may have passed while the computer slept, before the timer had a chance to run
      if (idleLimit > 0 && now - lastInput.current >= idleLimit) {
        setLocked(true);
        return;
      }
      lastInput.current = now;
      if (now - lastSaved.current >= SAVE_MS) {
        lastSaved.current = now;
        useAuthStore.getState().updateLastActivity();
      }
    };
    INPUT_EVENTS.forEach((name) => window.addEventListener(name, onInput, true));
    const timer = setInterval(() => {
      if (idleLimit > 0 && Date.now() - lastInput.current >= idleLimit) setLocked(true);
    }, CHECK_MS);
    return () => {
      INPUT_EVENTS.forEach((name) => window.removeEventListener(name, onInput, true));
      clearInterval(timer);
    };
  }, [locked, idleLimit]);

  const refresh = useCallback(async () => {
    await useAuthStore.getState().refreshPermissions();
    if (!useAuthStore.getState().isAuthenticated) toast.info(t('lock.removed'), { duration: 10_000 });
  }, [t]);

  useEffect(() => {
    const run = () => void refresh().catch((error) => console.error(error));
    run();
    window.addEventListener('focus', run);
    const timer = setInterval(run, REFRESH_MS);
    return () => {
      window.removeEventListener('focus', run);
      clearInterval(timer);
    };
  }, [refresh]);

  if (!locked) return null;
  return (
    <LockDialog
      onUnlock={() => {
        lastInput.current = Date.now();
        useAuthStore.getState().updateLastActivity();
        setLocked(false);
      }}
    />
  );
};

const LockDialog: React.FC<{ onUnlock: () => void }> = ({ onUnlock }) => {
  const { t } = useTranslation('staff');
  const person = usePerson();
  const [secret, setSecret] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [secondsLeft, lockUntil] = useLockout();

  const unlock = async () => {
    if (!person || !secret || secondsLeft) return;
    setBusy(true);
    try {
      if (await AuthService.verifyAccount(person.id, secret)) {
        onUnlock();
        return;
      }
      setError(t('lock.wrong'));
    } catch (caught) {
      if (caught instanceof LoginLockedError) {
        setError('');
        lockUntil(caught.retryAt);
      } else {
        console.error(caught);
        setError(t('error.failed'));
      }
    }
    setSecret('');
    setBusy(false);
  };

  return (
    <>
      {/* Hides what is on the screen from whoever walks past */}
      {createPortal(<div className="fixed inset-0 z-50 bg-canvas" aria-hidden />, document.body)}
      <Modal
        open
        size="sm"
        title={t('lock.title')}
        description={t('lock.about', { name: person?.name ?? '' })}
        onClose={() => undefined}
        onSubmit={unlock}
        dismissible={false}
        footer={
          <>
            <Button onClick={() => useAuthStore.getState().logout()}>{t('lock.signOut')}</Button>
            <Button type="submit" variant="primary" loading={busy} disabled={!secret || secondsLeft > 0}>{t('lock.unlock')}</Button>
          </>
        }
      >
        <Field label={t('lock.secret')} error={(secondsLeft ? t('login.locked', { count: secondsLeft }) : error) || undefined}>
          <SecretInput value={secret} onChange={(v) => { setSecret(v); setError(''); }} autoComplete="off" autoFocus />
        </Field>
      </Modal>
    </>
  );
};

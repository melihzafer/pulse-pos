import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { MIN_STAFF_PASSWORD_LENGTH, SetupService, isValidPin, isWeakPin, useSettingsStore } from '@pulse/core-logic';
import { Button, Card, Field, Input, Skeleton } from '../../components/ui';
import { parseAmount } from '../../lib/format';
import { SecretInput } from '../auth/SecretInput';
import { LanguagePicker } from '../auth/LanguagePicker';
import { rememberUser } from '../auth/recentUsers';

/** The owner's password opens everything, so it has to be longer than a till password */
const OWNER_PASSWORD_LENGTH = Math.max(10, MIN_STAFF_PASSWORD_LENGTH);
const STEPS = ['shop', 'owner', 'start'] as const;

interface SetupWizardProps {
  workspaceId: string;
  onComplete: () => void;
}

const EMPTY = {
  businessName: '',
  address: '',
  vatNumber: '',
  taxRate: '20',
  fullName: '',
  username: '',
  password: '',
  passwordRepeat: '',
  pin: '',
  pinRepeat: '',
};
type Form = typeof EMPTY;

export function SetupWizard({ workspaceId, onComplete }: SetupWizardProps) {
  const { t } = useTranslation('staff');
  const [step, setStep] = useState(0);
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState<Partial<Form>>({});
  const [sample, setSample] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState('');

  const field = (key: keyof Form) => ({
    value: form[key],
    onChange: (value: string) => {
      setForm((f) => ({ ...f, [key]: value }));
      setErrors((e) => ({ ...e, [key]: undefined }));
    },
  });
  const text = (key: keyof Form) => ({
    value: form[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => field(key).onChange(e.target.value),
    autoComplete: 'off',
  });

  const check = (): Partial<Form> => {
    const found: Partial<Form> = {};
    if (step === 0) {
      if (!form.businessName.trim()) found.businessName = t('setup.nameRequired');
      const rate = parseAmount(form.taxRate);
      if (Number.isNaN(rate) || rate > 100) found.taxRate = t('setup.badRate');
    }
    if (step === 1) {
      const username = form.username.trim();
      if (username.length < 3 || /\s/.test(username)) found.username = t('error.USERNAME_SHORT');
      if (form.password.length < OWNER_PASSWORD_LENGTH) found.password = t('setup.passwordShort', { length: OWNER_PASSWORD_LENGTH });
      if (form.passwordRepeat !== form.password) found.passwordRepeat = t('userForm.passwordDiffers');
      if (!isValidPin(form.pin)) found.pin = t('error.PIN_FORMAT');
      else if (isWeakPin(form.pin)) found.pin = t('error.PIN_WEAK');
      if (form.pinRepeat !== form.pin) found.pinRepeat = t('userForm.pinDiffers');
    }
    return found;
  };

  const next = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const found = check();
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    if (step < STEPS.length - 1) {
      setStep(step + 1);
      return;
    }

    setSaving(true);
    setFailure('');
    try {
      await SetupService.runSetup({
        workspaceId,
        businessName: form.businessName.trim(),
        address: form.address,
        vatNumber: form.vatNumber,
        defaultCurrency: 'EUR',
        defaultTaxRate: parseAmount(form.taxRate),
        defaultTaxType: 'inclusive',
        adminFullName: form.fullName,
        adminUsername: form.username,
        adminPassword: form.password,
        adminPin: form.pin,
        seedDemoData: sample,
      });
      // Reports and settings screens read these from this computer's settings
      useSettingsStore.getState().updateSettings({ workspaceName: form.businessName.trim(), taxRate: parseAmount(form.taxRate) });
      rememberUser(form.username);
      toast.success(t('setup.done', { username: form.username.trim() }));
      onComplete();
    } catch (error) {
      console.error(error);
      setFailure(t('setup.failed'));
      setSaving(false);
    }
  };

  const current = STEPS[step];

  return (
    <main className="flex h-screen overflow-y-auto bg-canvas p-4 text-ink">
      <div className="m-auto w-full max-w-xl space-y-3">
        <Card padding="lg">
          <p className="text-sm text-ink-muted">{t('setup.progress', { step: step + 1, total: STEPS.length })}</p>
          <h1 className="mt-0.5 text-xl font-semibold">{t(`setup.${current}.title`)}</h1>
          <p className="mt-1 text-sm text-ink-muted">{t(`setup.${current}.about`)}</p>

          <form noValidate onSubmit={next} className="mt-5 space-y-4">
            {saving ? (
              <div role="status" className="space-y-3">
                <p className="text-sm text-ink">{t(sample ? 'setup.creatingSample' : 'setup.creating')}</p>
                <Skeleton className="h-9 w-full" />
                <Skeleton className="h-9 w-full" />
              </div>
            ) : (
              <>
                {current === 'shop' && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label={t('setup.shopName')} required error={errors.businessName} className="sm:col-span-2">
                      <Input {...text('businessName')} autoFocus />
                    </Field>
                    <Field label={t('setup.address')} className="sm:col-span-2">
                      <Input {...text('address')} />
                    </Field>
                    <Field label={t('setup.vatNumber')}>
                      <Input {...text('vatNumber')} />
                    </Field>
                    <Field label={t('setup.taxRate')} required error={errors.taxRate} hint={t('setup.taxHint')}>
                      <Input {...text('taxRate')} inputMode="decimal" />
                    </Field>
                  </div>
                )}

                {current === 'owner' && (
                  <>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field label={t('userForm.fullName')}>
                        <Input {...text('fullName')} autoFocus />
                      </Field>
                      <Field label={t('users.username')} required error={errors.username}>
                        <Input {...text('username')} autoCapitalize="none" spellCheck={false} />
                      </Field>
                      <Field label={t('userForm.password')} required error={errors.password} hint={t('setup.passwordHint', { length: OWNER_PASSWORD_LENGTH })}>
                        <SecretInput {...field('password')} />
                      </Field>
                      <Field label={t('userForm.passwordRepeat')} required error={errors.passwordRepeat}>
                        <SecretInput {...field('passwordRepeat')} />
                      </Field>
                      <Field label={t('userForm.pin')} required error={errors.pin} hint={t('userForm.pinHint')}>
                        <SecretInput pin {...field('pin')} />
                      </Field>
                      <Field label={t('userForm.pinRepeat')} required error={errors.pinRepeat}>
                        <SecretInput pin {...field('pinRepeat')} />
                      </Field>
                    </div>
                    <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">{t('setup.noRecovery')}</p>
                  </>
                )}

                {current === 'start' && (
                  <fieldset className="space-y-2">
                    <legend className="sr-only">{t('setup.start.title')}</legend>
                    {[false, true].map((withSample) => (
                      <label key={String(withSample)} className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${sample === withSample ? 'border-accent bg-accent-soft' : 'border-line-strong'}`}>
                        <input type="radio" name="start" className="mt-0.5 h-4 w-4 accent-accent" checked={sample === withSample} onChange={() => setSample(withSample)} autoFocus={!withSample} />
                        <span>
                          <span className="block text-sm font-medium text-ink">{t(withSample ? 'setup.sample' : 'setup.empty')}</span>
                          <span className="block text-sm text-ink-muted">{t(withSample ? 'setup.sampleAbout' : 'setup.emptyAbout')}</span>
                        </span>
                      </label>
                    ))}
                  </fieldset>
                )}
              </>
            )}

            {failure && <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{failure}</p>}

            <div className="flex justify-between gap-3 pt-1">
              {step > 0 ? <Button size="lg" onClick={() => { setErrors({}); setFailure(''); setStep(step - 1); }} disabled={saving}>{t('setup.back')}</Button> : <span />}
              <Button type="submit" size="lg" variant="primary" loading={saving}>{t(step === STEPS.length - 1 ? 'setup.finish' : 'setup.next')}</Button>
            </div>
          </form>
        </Card>
        {step === 0 && (
          <div className="flex justify-center">
            <LanguagePicker />
          </div>
        )}
      </div>
    </main>
  );
}

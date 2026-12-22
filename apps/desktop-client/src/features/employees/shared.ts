import type { TFunction } from 'i18next';
import { StaffError, signedInPerson, type LocalRole } from '@pulse/core-logic';
import { locale } from '../../lib/format';

const SYSTEM_ROLES: Record<string, string> = { Admin: 'admin', Manager: 'manager', Cashier: 'cashier', 'Stock Clerk': 'stockClerk' };

/** Built-in roles are stored in English, so they get a translated name */
export const roleName = (role: LocalRole | undefined, t: TFunction) => {
  if (!role) return t('users.noRole');
  return role.is_system && SYSTEM_ROLES[role.name] ? t(`roleName.${SYSTEM_ROLES[role.name]}`) : role.name;
};

export const roleDescription = (role: LocalRole, t: TFunction) =>
  role.is_system && SYSTEM_ROLES[role.name] ? t(`roleAbout.${SYSTEM_ROLES[role.name]}`) : role.description ?? '';

export const staffErrorText = (error: unknown, t: TFunction) => {
  if (error instanceof StaffError) return t(`error.${error.code}`);
  console.error(error);
  return t('error.failed');
};

export const actorId = () => signedInPerson()?.id;

export const durationText = (minutes: number, t: TFunction) => {
  const total = Math.max(0, Math.round(minutes));
  return t('clock.duration', { hours: Math.floor(total / 60), minutes: String(total % 60).padStart(2, '0') });
};

/** Monday, 00:00 of the week that holds `date` */
export const startOfWeek = (date: Date) => {
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return monday;
};

export const addDays = (date: Date, days: number) => {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
};

export const weekdayDate = (value: string | Date, long = false) =>
  new Intl.DateTimeFormat(locale(), long
    ? { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }
    : { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(value));

import { db, useSettingsStore } from '@pulse/core-logic';
import { toDateInput } from '../../lib/format';
import { loadTemplates } from '../receipts/templates';

const SECRETS = new Set(['password', 'password_hash', 'pin', 'pin_code', 'pin_hash']);
/** Failed sign-in counters belong to this computer only */
const SKIPPED = new Set(['login_throttle']);

const withoutSecrets = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(withoutSecrets);
  if (value === null || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !SECRETS.has(key)).map(([key, v]) => [key, withoutSecrets(v)]));
};

/** Records and settings this computer keeps outside the database */
const STORED = ['pulse-label-settings', 'pulse-z-reports', 'pulse-running-breaks'];

function storedOutside(): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of STORED) {
    const text = localStorage.getItem(key);
    if (!text) continue;
    try {
      out[key] = withoutSecrets(JSON.parse(text));
    } catch {
      out[key] = text; // kept as it is rather than lost
    }
  }
  return out;
}

/** Every table of the database as one object, passwords and PINs left out */
export async function collectBackup(templateName: string) {
  const tables = await db.transaction('r', db.tables, async () => {
    const out: Record<string, unknown> = {};
    for (const table of db.tables) {
      if (!SKIPPED.has(table.name)) out[table.name] = withoutSecrets(await table.toArray());
    }
    return out;
  });
  const { updateSettings: _update, resetSettings: _reset, ...preferences } = useSettingsStore.getState();
  return {
    app: 'Pulse',
    database_version: db.verno,
    created_at: new Date().toISOString(),
    preferences,
    receipt_designs: loadTemplates(templateName),
    stored: storedOutside(),
    tables,
  };
}

/** Writes the backup to a file the person picks. Returns its name, or null when cancelled. */
export async function saveBackupFile(templateName: string): Promise<string | null> {
  const data = await collectBackup(templateName);
  const name = `pulse-backup-${toDateInput()}.json`;
  const text = JSON.stringify(data, null, 1);
  if (window.electronAPI?.saveTextFile) return (await window.electronAPI.saveTextFile(name, text)) ? name : null;
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // Electron reads the data after the click returns
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return name;
}

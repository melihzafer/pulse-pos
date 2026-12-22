import {
  db, SetupService, TaxService, useSettingsStore, type LocalWorkspaceSettings, type WorkspaceSettings,
} from '@pulse/core-logic';

export type ShopChanges = Partial<Pick<WorkspaceSettings,
  'business_name' | 'address' | 'phone' | 'vat_number' | 'default_tax_rate' | 'receipt_header' | 'receipt_footer'>>;

/** Installs from before the setup wizard have no settings row yet */
async function ensureRow(workspaceId: string): Promise<void> {
  if (await SetupService.getSettings(workspaceId)) return;
  const { workspaceName, taxRate } = useSettingsStore.getState();
  const row: LocalWorkspaceSettings = {
    id: crypto.randomUUID(),
    workspace_id: workspaceId,
    setup_completed: true,
    business_name: workspaceName,
    default_currency: 'EUR',
    default_tax_rate: taxRate,
    default_tax_type: 'inclusive',
    created_at: new Date().toISOString(),
    _synced: false,
    _dirty: true,
  };
  await db.workspace_settings.add(row);
}

/** Sales read the default tax rule, not the settings row */
async function setDefaultTaxRate(workspaceId: string, rate: number): Promise<void> {
  const rules = (await TaxService.getTaxRules(workspaceId)).filter((r) => r.is_default && r.applies_to === 'all');
  const change = { rate, type: 'inclusive' as const, name: `Default Tax (${rate}%)` };
  if (rules.length > 0) {
    for (const rule of rules) await TaxService.updateTaxRule(rule.id, change);
    return;
  }
  await TaxService.createTaxRule({ workspace_id: workspaceId, applies_to: 'all', is_default: true, is_active: true, priority: 0, ...change });
}

export async function saveShop(workspaceId: string, changes: ShopChanges): Promise<void> {
  await db.transaction('rw', db.workspace_settings, db.tax_rules, async () => {
    await ensureRow(workspaceId);
    await SetupService.updateSettings(workspaceId, changes);
    if (changes.default_tax_rate !== undefined) await setDefaultTaxRate(workspaceId, changes.default_tax_rate);
  });
  // Older screens still read these two from the computer's own preferences
  const { updateSettings } = useSettingsStore.getState();
  if (changes.business_name) updateSettings({ workspaceName: changes.business_name });
  if (changes.default_tax_rate !== undefined) updateSettings({ taxRate: changes.default_tax_rate });
}

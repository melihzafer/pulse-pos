import { db, LocalWorkspaceSettings } from '../database/dexieDb';
import type { WorkspaceSettings } from '../types';
import { AuthService } from './AuthService';
import { DemoDataService } from './DemoDataService';
import { LocationService } from './LocationService';
import { TaxService } from './TaxService';

export const SetupService = {
  /**
   * Setup is done once an account exists. Installs from before the wizard have
   * accounts but no workspace settings and must not be asked to create an admin.
   */
  async isSetupComplete(): Promise<boolean> {
    return !(await AuthService.needsSetup());
  },

  /**
   * Get workspace settings
   */
  async getSettings(workspaceId: string): Promise<WorkspaceSettings | null> {
    const settings = await db.workspace_settings
      .where('workspace_id')
      .equals(workspaceId)
      .first();
    return settings || null;
  },

  /**
   * Run initial workspace setup. The admin account is written last: if anything
   * before it fails, the wizard opens again and can simply be repeated.
   */
  async runSetup(data: {
    workspaceId: string;
    businessName: string;
    businessType?: string;
    defaultCurrency?: string;
    defaultTaxRate?: number;
    defaultTaxType?: 'inclusive' | 'exclusive';
    receiptHeader?: string;
    receiptFooter?: string;
    address?: string;
    vatNumber?: string;
    adminFullName?: string;
    adminUsername: string;
    adminPassword: string;
    adminPin: string;
    seedDemoData?: boolean;
  }): Promise<WorkspaceSettings> {
    const {
      workspaceId,
      businessName,
      businessType,
      defaultCurrency = 'EUR',
      defaultTaxRate = 20,
      // Shelf prices include VAT everywhere in the app
      defaultTaxType = 'inclusive',
      receiptHeader,
      receiptFooter,
    } = data;

    if (!(await AuthService.needsSetup())) throw new Error('Setup is already complete');

    // 1. Save workspace settings
    const previous = await this.getSettings(workspaceId);
    const settings: LocalWorkspaceSettings = {
      id: previous?.id ?? crypto.randomUUID(),
      workspace_id: workspaceId,
      setup_completed: true,
      business_name: businessName,
      business_type: businessType,
      address: data.address?.trim() || undefined,
      vat_number: data.vatNumber?.trim() || undefined,
      default_currency: defaultCurrency,
      default_tax_rate: defaultTaxRate,
      default_tax_type: defaultTaxType,
      receipt_header: receiptHeader,
      receipt_footer: receiptFooter,
      created_at: new Date().toISOString(),
      _synced: false,
      _dirty: true,
    };

    await db.workspace_settings.put(settings);

    // 2. Initialize default tax rules. A run that was interrupted and repeated has one already,
    // so the default it created is brought in line with the settings of this run.
    await TaxService.initializeDefaultTaxRules(workspaceId, defaultTaxRate, defaultTaxType);
    await db.tax_rules
      .where('workspace_id')
      .equals(workspaceId)
      .filter(rule => !rule._deleted && rule.is_active && rule.applies_to === 'all' && rule.is_default)
      .modify({
        name: `Default Tax (${defaultTaxRate}%)`,
        rate: defaultTaxRate,
        type: defaultTaxType,
        updated_at: new Date().toISOString(),
        _synced: false,
        _dirty: true,
      });

    // The first shop, so sales, stock and hours have a location from the first day
    const location = await LocationService.getOrCreateDefaultLocation(workspaceId);
    if (settings.address && location.address !== settings.address) {
      await db.locations.update(location.id, { address: settings.address });
    }

    // 3. Create roles, permissions and the admin account
    await AuthService.createFirstAdmin({
      workspaceId,
      username: data.adminUsername.trim(),
      fullName: data.adminFullName?.trim() || data.adminUsername.trim(),
      password: data.adminPassword,
      pin: data.adminPin,
    });

    // 4. Sample products and customers, only when asked for. Last, so that a setup refused
    // for a weak PIN leaves none behind for the next try.
    if (data.seedDemoData) await DemoDataService.seed(workspaceId);

    return settings;
  },

  /**
   * Update workspace settings
   */
  async updateSettings(
    workspaceId: string,
    updates: Partial<Omit<WorkspaceSettings, 'id' | 'workspace_id' | 'created_at'>>
  ): Promise<void> {
    const settings = await db.workspace_settings
      .where('workspace_id')
      .equals(workspaceId)
      .first();

    if (!settings) {
      throw new Error('Workspace settings not found. Run setup first.');
    }

    await db.workspace_settings.update(settings.id, {
      ...updates,
      updated_at: new Date().toISOString(),
      _dirty: true,
    });
  },

};

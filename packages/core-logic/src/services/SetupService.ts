import { db, LocalWorkspaceSettings } from '../database/dexieDb';
import type { WorkspaceSettings } from '../types';
import { AuthService } from './AuthService';
import { TaxService } from './TaxService';

export const SetupService = {
  /**
   * Check if workspace has completed setup
   */
  async isSetupComplete(workspaceId: string): Promise<boolean> {
    const settings = await db.workspace_settings
      .where('workspace_id')
      .equals(workspaceId)
      .first();
    return settings?.setup_completed === true;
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
   * Run initial workspace setup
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
    adminUsername?: string;
    adminPassword?: string;
    adminPin?: string;
    seedDemoData?: boolean;
  }): Promise<WorkspaceSettings> {
    const {
      workspaceId,
      businessName,
      businessType,
      defaultCurrency = 'BGN',
      defaultTaxRate = 20,
      defaultTaxType = 'exclusive',
      receiptHeader,
      receiptFooter,
    } = data;

    // 1. Create workspace settings
    const settings: LocalWorkspaceSettings = {
      id: crypto.randomUUID(),
      workspace_id: workspaceId,
      setup_completed: true,
      business_name: businessName,
      business_type: businessType,
      default_currency: defaultCurrency,
      default_tax_rate: defaultTaxRate,
      default_tax_type: defaultTaxType,
      receipt_header: receiptHeader,
      receipt_footer: receiptFooter,
      created_at: new Date().toISOString(),
      _synced: false,
      _dirty: true,
    };

    await db.workspace_settings.add(settings);

    // 2. Initialize auth (roles, permissions, default admin)
    await AuthService.initializeAuth(workspaceId);

    // 3. Initialize default tax rules
    await TaxService.initializeDefaultTaxRules(workspaceId, defaultTaxRate, defaultTaxType);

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

  /**
   * Quick setup with sensible defaults (for dev/testing)
   */
  async quickSetup(workspaceId: string): Promise<WorkspaceSettings> {
    const existing = await this.getSettings(workspaceId);
    if (existing?.setup_completed) {
      return existing;
    }

    return this.runSetup({
      workspaceId,
      businessName: 'My Store',
      defaultCurrency: 'BGN',
      defaultTaxRate: 20,
      defaultTaxType: 'exclusive',
    });
  },
};

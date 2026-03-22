import { db, LocalTaxRule } from '../database/dexieDb';
import type { TaxRule } from '../types';

export const TaxService = {
  /**
   * Create default 20% exclusive tax rule if none exist for the workspace
   */
  async initializeDefaultTaxRules(workspaceId: string, rate: number = 20, type: 'inclusive' | 'exclusive' = 'exclusive'): Promise<void> {
    const existing = await db.tax_rules
      .where('workspace_id')
      .equals(workspaceId)
      .toArray();

    if (existing.length > 0) return;

    const now = new Date().toISOString();

    const defaultRule: LocalTaxRule = {
      id: crypto.randomUUID(),
      workspace_id: workspaceId,
      name: `Default Tax (${rate}%)`,
      rate,
      type,
      applies_to: 'all',
      is_default: true,
      is_active: true,
      priority: 0,
      created_at: now,
      updated_at: now,
      _synced: false,
      _dirty: true,
    };

    await db.tax_rules.add(defaultRule);
  },

  /**
   * Get all active tax rules for a workspace
   */
  async getTaxRules(workspaceId: string): Promise<TaxRule[]> {
    const rules = await db.tax_rules
      .where('workspace_id')
      .equals(workspaceId)
      .filter(r => r.is_active && !r._deleted)
      .toArray();

    return rules;
  },

  /**
   * Resolve the applicable tax rule for a product using priority:
   * product-specific > category-specific > default
   */
  async getTaxRuleForProduct(
    workspaceId: string,
    productId: string,
    categoryId?: string
  ): Promise<TaxRule | null> {
    const rules = await this.getTaxRules(workspaceId);

    // Priority 1: product-specific rule
    const productRule = rules.find(
      r => r.applies_to === 'product' && r.product_id === productId
    );
    if (productRule) return productRule;

    // Priority 2: category-specific rule
    if (categoryId) {
      const categoryRule = rules.find(
        r => r.applies_to === 'category' && r.category_id === categoryId
      );
      if (categoryRule) return categoryRule;
    }

    // Priority 3: default rule
    const defaultRule = rules.find(r => r.is_default && r.applies_to === 'all');
    return defaultRule || null;
  },

  /**
   * Calculate tax based on rate and type (inclusive/exclusive)
   */
  calculateTax(amount: number, taxRule: TaxRule): number {
    if (taxRule.type === 'exclusive') {
      return amount * (taxRule.rate / 100);
    }
    // Inclusive: extract tax from amount
    return amount - (amount / (1 + taxRule.rate / 100));
  },

  /**
   * Insert a new tax rule
   */
  async createTaxRule(
    data: Omit<TaxRule, 'id' | 'created_at' | 'updated_at'>
  ): Promise<TaxRule> {
    const now = new Date().toISOString();

    const rule: LocalTaxRule = {
      ...data,
      id: crypto.randomUUID(),
      created_at: now,
      updated_at: now,
      _synced: false,
      _dirty: true,
    };

    await db.tax_rules.add(rule);
    return rule;
  },

  /**
   * Update an existing tax rule
   */
  async updateTaxRule(id: string, updates: Partial<TaxRule>): Promise<void> {
    await db.tax_rules.update(id, {
      ...updates,
      updated_at: new Date().toISOString(),
      _dirty: true,
      _synced: false,
    });
  },

  /**
   * Soft-delete a tax rule
   */
  async deleteTaxRule(id: string): Promise<void> {
    await db.tax_rules.update(id, {
      _deleted: true,
      _dirty: true,
      _synced: false,
    });
  },
};

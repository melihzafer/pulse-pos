import { db } from '@pulse/core-logic';
import { seedDatabase } from './seedData';


/**
 * Database Testing Utilities
 * Open browser console and type: window.dbTest.[functionName]()
 */
export const dbTest = {
  /**
   * Check database status
   */
  async checkDb() {
    console.log('🔍 Checking database...');
    try {
      await db.open();
      console.log('✅ Database:', db.name, 'Version:', db.verno);
      console.log('✅ Database is open');
      
      const tables = db.tables.map(t => t.name);
      console.log('📋 Tables:', tables);
      
      return { status: 'ok', name: db.name, version: db.verno, tables };
    } catch (error) {
      console.error('❌ Database error:', error);
      return { status: 'error', error };
    }
  },

  /**
   * List all cashiers
   */
  async listCashiers() {
    console.log('👥 Listing cashiers...');
    try {
      const cashiers = await db.cashiers.toArray();
      console.log(`Found ${cashiers.length} cashiers:`);
      cashiers.forEach(c => {
        console.log(`  ${c.is_active ? '✅' : '❌'} ${c.username} (${c.role}) ${c._deleted ? '[DELETED]' : ''}`);
      });
      return cashiers;
    } catch (error) {
      console.error('❌ Error:', error);
      return [];
    }
  },

  /** Add sample products and customers to empty tables */
  seedDemoData: () => seedDatabase(),

  /**
   * Delete all cashiers (for testing)
   */
  async deleteAllCashiers() {
    console.log('🗑️ Deleting all cashiers...');
    try {
      const count = await db.cashiers.count();
      await db.cashiers.clear();
      console.log(`✅ Deleted ${count} cashiers`);
      return { status: 'ok', deleted: count };
    } catch (error) {
      console.error('❌ Error:', error);
      return { status: 'error', error };
    }
  },

  /**
   * Reset database (delete everything)
   */
  async resetDb() {
    console.log('⚠️ Resetting database...');
    const confirm = window.confirm('Are you sure you want to delete ALL data?');
    if (!confirm) {
      console.log('❌ Cancelled');
      return { status: 'cancelled' };
    }

    try {
      await db.delete();
      console.log('✅ Database deleted');
      console.log('🔄 Refresh the page to reinitialize');
      return { status: 'ok' };
    } catch (error) {
      console.error('❌ Error:', error);
      return { status: 'error', error };
    }
  }
};

// Make it available globally for console testing
if (typeof window !== 'undefined') {
  (window as typeof window & { dbTest: typeof dbTest }).dbTest = dbTest;
  console.log('🔧 Database test utilities loaded. Type "dbTest" in console to see available commands.');
  console.log('   dbTest.checkDb() - Check database status');
  console.log('   dbTest.listCashiers() - List all cashiers');
  console.log('   dbTest.deleteAllCashiers() - Delete all cashiers');
  console.log('   dbTest.resetDb() - Reset entire database');
}

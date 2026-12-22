import { DemoDataService, DEFAULT_WORKSPACE_ID } from '@pulse/core-logic';

/**
 * Adds the sample products and customers by hand during development, through
 * window.dbTest.seedDemoData(). In the app they are offered in the setup wizard.
 * Only fills empty tables and never creates accounts.
 */
export const seedDatabase = (workspaceId: string = DEFAULT_WORKSPACE_ID) => DemoDataService.seed(workspaceId);

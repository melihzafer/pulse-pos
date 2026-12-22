/** The one workspace every screen and service uses until the owner enters a real one. */
export const DEFAULT_WORKSPACE_ID = 'default-workspace';

/**
 * Older builds split local data over two ids: accounts and setup used
 * DEFAULT_WORKSPACE_ID, products and settings used this placeholder. Rows and
 * settings that still carry it are moved to DEFAULT_WORKSPACE_ID (Dexie v24).
 */
export const PLACEHOLDER_WORKSPACE_ID = '00000000-0000-0000-0000-000000000000';

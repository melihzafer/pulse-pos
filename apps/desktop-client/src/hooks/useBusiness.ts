import { useLiveQuery } from 'dexie-react-hooks';
import { db, useSettingsStore, type WorkspaceSettings } from '@pulse/core-logic';

/**
 * The shop itself: name, address, phone, VAT number, tax rate, receipt texts. Stored in
 * the workspace_settings row (SetupService.updateSettings), not in useSettingsStore,
 * which holds the preferences of this one computer.
 */
export function useBusiness(): Partial<WorkspaceSettings> {
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  return useLiveQuery(() => db.workspace_settings.where('workspace_id').equals(workspaceId).first(), [workspaceId]) ?? {};
}

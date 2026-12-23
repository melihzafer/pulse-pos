import React, { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Copy, Plus, Shield, Trash2 } from 'lucide-react';
import { AuthService, PERMISSION_KEYS, db, logActivity, repairPermissions, signedInPerson, useSettingsStore, type LocalRole } from '@pulse/core-logic';
import { Badge, Button, Card, DataTable, EmptyState, IconButton, Page, SearchInput, confirm, type Column } from '../../components/ui';
import { RequirePermission } from '../../components/RequirePermission';
import type { ScreenProps } from '../../lib/navigation';
import { RoleDialog, type RoleDraft } from './RoleDialog';
import { roleDescription, roleName, staffErrorText } from './shared';

interface Row {
  role: LocalRole;
  name: string;
  description: string;
  allowed: number;
  people: number;
  needsRepair: boolean;
}

export const RoleManagementScreen: React.FC<Partial<ScreenProps>> = () => (
  <RequirePermission permission="settings.roles" showAccessDenied>
    <RoleList />
  </RequirePermission>
);

const RoleList: React.FC = () => {
  const { t } = useTranslation('staff');
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState<RoleDraft | null>(null);

  const rows = useLiveQuery(async (): Promise<Row[]> => {
    const [roles, users] = await Promise.all([
      db.roles.where('workspace_id').equals(workspaceId).filter((r) => !r._deleted).toArray(),
      db.users.filter((u) => !u._deleted).toArray(),
    ]);
    return roles.map((role) => ({
      role,
      name: roleName(role, t),
      description: roleDescription(role, t),
      // The built-in administrator may do everything, whatever its stored list says
      allowed: role.is_system && role.name === 'Admin' ? PERMISSION_KEYS.length : role.permissions.filter((k) => PERMISSION_KEYS.includes(k)).length,
      people: users.filter((u) => u.role_id === role.id).length,
      needsRepair: !role.is_system && repairPermissions(role.permissions).unknown.length > 0,
    }));
  }, [workspaceId, t]);

  const query = search.trim().toLocaleLowerCase();
  const visible = (rows ?? []).filter((r) => !query || `${r.name} ${r.description}`.toLocaleLowerCase().includes(query));

  const open = ({ role, name, description }: Row) => setDraft({ role, name, description, permissions: role.permissions });
  const duplicate = ({ role, name, description }: Pick<Row, 'role' | 'name' | 'description'>) =>
    setDraft({ name: t('roles.copyName', { name }), description, permissions: role.permissions });

  const remove = async ({ role, name, people }: Row) => {
    if (people > 0) {
      toast.error(t('roles.inUse', { name, count: people }));
      return;
    }
    if (!(await confirm({ title: t('roles.deleteTitle', { name }), message: t('roles.deleteMessage'), confirmLabel: t('roles.delete'), danger: true }))) return;
    try {
      await AuthService.deleteRole(role.id, signedInPerson()?.id);
      toast.success(t('roles.deleted', { name }));
      await logActivity('delete', 'role', t('history.roleDeleted', { name }), role.id);
    } catch (error) {
      toast.error(staffErrorText(error, t));
    }
  };

  const columns: Column<Row>[] = [
    {
      key: 'name',
      header: t('roles.name'),
      sortValue: (r) => r.name,
      cell: (r) => (
        <div className="flex flex-wrap items-center gap-2 font-medium">
          {r.name}
          {r.role.is_system && <Badge>{t('roles.builtIn')}</Badge>}
          {r.needsRepair && <Badge tone="warn">{t('roles.needsRepair')}</Badge>}
        </div>
      ),
    },
    { key: 'description', header: t('roles.description'), className: 'text-ink-muted', cell: (r) => <span className="text-ink-muted">{r.description || '–'}</span> },
    { key: 'allowed', header: t('roles.permissions'), align: 'right', sortValue: (r) => r.allowed, cell: (r) => t('roles.ofTotal', { count: r.allowed, total: PERMISSION_KEYS.length }) },
    { key: 'people', header: t('roles.people'), align: 'right', sortValue: (r) => r.people, cell: (r) => r.people },
  ];

  const newRole = () => setDraft({ name: '', description: '', permissions: [] });

  return (
    <Page
      title={t('roles.title')}
      actions={<Button variant="primary" icon={Plus} onClick={newRole}>{t('roles.add')}</Button>}
      toolbar={<SearchInput value={search} onChange={setSearch} placeholder={t('roles.search')} className="w-full max-w-sm" />}
    >
      <Card padding="none">
        <DataTable
          caption={t('roles.title')}
          columns={columns}
          rows={visible}
          rowKey={(r) => r.role.id}
          onRowClick={open}
          loading={!rows}
          initialSort={{ key: 'allowed', desc: true }}
          actions={(row) => (
            <>
              <IconButton icon={Copy} label={t('roles.duplicate')} onClick={() => duplicate(row)} />
              <IconButton icon={Trash2} tone="danger" label={row.role.is_system ? t('error.SYSTEM_ROLE') : t('roles.delete')} disabled={row.role.is_system} onClick={() => remove(row)} />
            </>
          )}
          empty={
            query ? (
              <EmptyState icon={Shield} title={t('roles.noMatch')} action={<Button onClick={() => setSearch('')}>{t('clearFilters')}</Button>} />
            ) : (
              <EmptyState icon={Shield} title={t('roles.empty')} hint={t('roles.emptyHint')} action={<Button icon={Plus} onClick={newRole}>{t('roles.add')}</Button>} />
            )
          }
        />
      </Card>

      {draft && (
        <RoleDialog
          key={draft.role?.id ?? 'new'}
          draft={draft}
          onClose={() => setDraft(null)}
          onDuplicate={() => draft.role && duplicate({ role: draft.role, name: draft.name, description: draft.description })}
        />
      )}
    </Page>
  );
};

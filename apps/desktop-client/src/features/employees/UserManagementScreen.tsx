import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { KeyRound, Lock, Plus, Trash2, UserCheck, UserPlus, UserX, Users } from 'lucide-react';
import {
  AuthService, StaffError, db, isAdminRole, logActivity, useAuthStore, usePerson, useSettingsStore,
  type Cashier, type LocalRole, type LocalUser,
} from '@pulse/core-logic';
import {
  Badge, Button, Card, DataTable, EmptyState, IconButton, Page, SearchInput, Segmented, askText, confirm, type Column,
} from '../../components/ui';
import { RequirePermission } from '../../components/RequirePermission';
import { formatDateTime, money } from '../../lib/format';
import type { ScreenProps } from '../../lib/navigation';
import { UserDialog } from './UserDialog';
import { SecretDialog } from './SecretDialog';
import { actorId, roleName, staffErrorText } from './shared';

interface Row {
  id: string;
  name: string;
  username: string;
  email?: string;
  role: string;
  isAdmin: boolean;
  active: boolean;
  lastLogin?: string;
  hourlyRate?: number;
  user?: LocalUser;
  /** An account from the older cashier list */
  cashier?: Cashier;
}

type Filter = 'all' | 'active' | 'inactive';
type Dialog = { kind: 'create' } | { kind: 'edit'; user: LocalUser } | { kind: 'pin' | 'password'; user: LocalUser } | null;

export const UserManagementScreen: React.FC<Partial<ScreenProps>> = () => (
  <RequirePermission permission={['settings.users', 'employees.manage']} showAccessDenied>
    <UserList />
  </RequirePermission>
);

const UserList: React.FC = () => {
  const { t } = useTranslation('staff');
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const me = usePerson();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [dialog, setDialog] = useState<Dialog>(null);

  const data = useLiveQuery(async () => {
    const [users, cashiers, roles] = await Promise.all([
      db.users.where('workspace_id').equals(workspaceId).filter((u) => !u._deleted).toArray(),
      db.cashiers.filter((c) => !c._deleted).toArray(),
      db.roles.where('workspace_id').equals(workspaceId).filter((r) => !r._deleted).toArray(),
    ]);
    return { users, cashiers, roles };
  }, [workspaceId]);
  const iAmAdmin = useLiveQuery(() => (me ? AuthService.isAdminAccount(me.id) : false), [me?.id]) ?? false;

  const rows = useMemo<Row[]>(() => {
    if (!data) return [];
    const roleOf = (id: string) => data.roles.find((r) => r.id === id);
    const systemRole = (name: string): LocalRole | undefined => data.roles.find((r) => r.is_system && r.name === name);
    const legacyRole = { admin: 'Admin', manager: 'Manager', cashier: 'Cashier' };
    return [
      ...data.users.map((user) => ({
        id: user.id,
        name: user.full_name || user.username,
        username: user.username,
        email: user.email,
        role: roleName(roleOf(user.role_id), t),
        isAdmin: isAdminRole(roleOf(user.role_id)),
        active: user.is_active,
        lastLogin: user.last_login,
        hourlyRate: user.hourly_rate,
        user,
      })),
      ...data.cashiers.map((cashier) => ({
        id: cashier.id,
        name: cashier.full_name || cashier.username,
        username: cashier.username,
        role: roleName(systemRole(legacyRole[cashier.role]), t),
        isAdmin: cashier.role === 'admin',
        active: cashier.is_active,
        cashier,
      })),
    ];
  }, [data, t]);

  const query = search.trim().toLocaleLowerCase();
  const visible = rows.filter(
    (r) =>
      (filter === 'all' || r.active === (filter === 'active')) &&
      (!query || [r.name, r.username, r.email, r.role].some((v) => v?.toLocaleLowerCase().includes(query))),
  );

  /** Runs an account change, says what happened and writes it to the log */
  const apply = async (change: () => Promise<unknown>, done: string, log: string, id: string, action: 'update' | 'delete' = 'update') => {
    try {
      await change();
      toast.success(done);
      await logActivity(action, 'user', log, id);
    } catch (error) {
      toast.error(staffErrorText(error, t));
    }
  };

  const toggleActive = async (row: Row) => {
    const { id, name, active, user } = row;
    if (active && !(await confirm({ title: t('users.deactivateTitle', { name }), message: t('users.deactivateMessage', { name }), confirmLabel: t('users.deactivate'), danger: true }))) return;
    await apply(
      () => (user ? AuthService.updateUser(id, { isActive: !active }, actorId()) : AuthService.setCashierActive(id, !active, actorId())),
      t(active ? 'users.deactivated' : 'users.activated', { name }),
      t(active ? 'history.deactivated' : 'history.activated', { name }),
      id,
    );
  };

  const remove = async (row: Row) => {
    const { id, name, user } = row;
    if (!(await confirm({ title: t('users.deleteTitle', { name }), message: t('users.deleteMessage', { name }), confirmLabel: t('users.delete'), danger: true }))) return;
    await apply(
      () => (user ? AuthService.deleteUser(id, actorId()) : AuthService.deleteCashier(id, actorId())),
      t('users.deleted', { name }),
      t('history.userDeleted', { name }),
      id,
      'delete',
    );
  };

  const move = async (row: Row) => {
    const { id, name } = row;
    if (!(await confirm({ title: t('users.moveTitle', { name }), message: t('users.moveMessage'), confirmLabel: t('users.move') }))) return;
    let username: string | undefined;
    for (;;) {
      try {
        await AuthService.moveCashierToUser(id, { workspaceId, username, actorId: actorId() });
        break;
      } catch (error) {
        if (error instanceof StaffError && (error.code === 'USERNAME_TAKEN' || error.code === 'USERNAME_SHORT')) {
          const next = await askText({ title: t('users.moveTitle', { name }), message: staffErrorText(error, t), label: t('users.username'), confirmLabel: t('users.move'), initialValue: username ?? row.username, required: true });
          if (next === null) return;
          username = next;
          continue;
        }
        toast.error(staffErrorText(error, t));
        return;
      }
    }
    toast.success(t('users.moved', { name }));
    await logActivity('create', 'user', t('history.userMoved', { name }), id);
    // Someone who moved their own account carries on as the new user
    await useAuthStore.getState().refreshPermissions();
  };

  const columns: Column<Row>[] = [
    {
      key: 'name',
      header: t('users.name'),
      sortValue: (r) => r.name,
      cell: (r) => (
        <div className="min-w-0">
          <div className="flex items-center gap-2 font-medium">
            <span className="truncate">{r.name}</span>
            {r.id === me?.id && <Badge tone="accent">{t('users.you')}</Badge>}
          </div>
          {/* Below xl the username column is dropped so the row actions stay on screen */}
          <div className="truncate text-ink-faint xl:hidden">{r.username}</div>
          {r.cashier && <Badge tone="warn">{t('users.older')}</Badge>}
          {r.email && <div className="truncate text-ink-faint">{r.email}</div>}
        </div>
      ),
    },
    { key: 'username', header: t('users.username'), className: 'hidden xl:table-cell', sortValue: (r) => r.username, cell: (r) => r.username },
    { key: 'role', header: t('users.role'), sortValue: (r) => r.role, cell: (r) => r.role },
    { key: 'status', header: t('users.status'), sortValue: (r) => (r.active ? 0 : 1), cell: (r) => <Badge tone={r.active ? 'good' : 'neutral'}>{t(r.active ? 'users.isActive' : 'users.isInactive')}</Badge> },
    { key: 'lastLogin', header: t('users.lastSignIn'), className: 'whitespace-nowrap', sortValue: (r) => r.lastLogin, cell: (r) => (r.cashier ? '–' : r.lastLogin ? formatDateTime(r.lastLogin) : t('users.never')) },
    { key: 'rate', header: t('users.hourlyRate'), align: 'right', className: 'hidden 2xl:table-cell', sortValue: (r) => r.hourlyRate, cell: (r) => (r.hourlyRate != null ? money(r.hourlyRate) : '–') },
  ];

  const actions = (row: Row) => {
    const self = row.id === me?.id;
    const locked = row.isAdmin && !iAmAdmin ? t('error.ADMIN_ONLY') : undefined;
    const activeLabel = locked ?? (self ? t('error.SELF') : t(row.active ? 'users.deactivate' : 'users.activate'));
    return (
      <>
        {row.user ? (
          <>
            <IconButton icon={KeyRound} label={locked ?? t('users.resetPin')} disabled={Boolean(locked)} onClick={() => setDialog({ kind: 'pin', user: row.user! })} />
            <IconButton icon={Lock} label={locked ?? t('users.resetPassword')} disabled={Boolean(locked)} onClick={() => setDialog({ kind: 'password', user: row.user! })} />
          </>
        ) : (
          <IconButton icon={UserPlus} label={locked ?? t('users.move')} disabled={Boolean(locked)} onClick={() => move(row)} />
        )}
        <IconButton icon={row.active ? UserX : UserCheck} label={activeLabel} disabled={Boolean(locked) || self} onClick={() => toggleActive(row)} />
        <IconButton icon={Trash2} tone="danger" label={locked ?? (self ? t('error.SELF') : t('users.delete'))} disabled={Boolean(locked) || self} onClick={() => remove(row)} />
      </>
    );
  };

  const openRow = (row: Row) => {
    if (row.isAdmin && !iAmAdmin) toast.info(t('error.ADMIN_ONLY'));
    else if (row.user) setDialog({ kind: 'edit', user: row.user });
    else void move(row);
  };

  const addButton = <Button variant="primary" icon={Plus} onClick={() => setDialog({ kind: 'create' })}>{t('users.add')}</Button>;

  return (
    <Page
      title={t('users.title')}
      actions={addButton}
      toolbar={
        <>
          <SearchInput value={search} onChange={setSearch} placeholder={t('users.search')} className="w-full max-w-sm" />
          <Segmented<Filter>
            label={t('users.status')}
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: t('users.all'), count: rows.length },
              { value: 'active', label: t('users.active'), count: rows.filter((r) => r.active).length },
              { value: 'inactive', label: t('users.inactive'), count: rows.filter((r) => !r.active).length },
            ]}
          />
        </>
      }
    >
      <Card padding="none">
        <DataTable
          caption={t('users.title')}
          columns={columns}
          rows={visible}
          rowKey={(r) => r.id}
          onRowClick={openRow}
          actions={actions}
          loading={!data}
          initialSort={{ key: 'name' }}
          empty={
            rows.length === 0 ? (
              <EmptyState icon={Users} title={t('users.empty')} hint={t('users.emptyHint')} action={<Button icon={UserPlus} onClick={() => setDialog({ kind: 'create' })}>{t('users.add')}</Button>} />
            ) : (
              <EmptyState icon={Users} title={t('users.noMatch')} action={<Button onClick={() => { setSearch(''); setFilter('all'); }}>{t('clearFilters')}</Button>} />
            )
          }
        />
      </Card>

      {data && (dialog?.kind === 'create' || dialog?.kind === 'edit') && (
        <UserDialog
          user={dialog.kind === 'edit' ? dialog.user : undefined}
          roles={data.roles}
          iAmAdmin={iAmAdmin}
          isSelf={dialog.kind === 'edit' && dialog.user.id === me?.id}
          onClose={() => setDialog(null)}
        />
      )}
      {(dialog?.kind === 'pin' || dialog?.kind === 'password') && (
        <SecretDialog kind={dialog.kind} user={dialog.user} onClose={() => setDialog(null)} />
      )}
    </Page>
  );
};

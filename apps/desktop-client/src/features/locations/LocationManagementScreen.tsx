import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MapPin, Monitor, Pencil, Plus, Power, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { LocationError, LocationService, logActivity, useAuthStore, type Location } from '@pulse/core-logic';
import { Badge, Button, confirm, DataTable, EmptyState, Field, IconButton, Input, Modal, Page, Panel, Textarea, type Column } from '../../components/ui';
import { usePermission } from '../../hooks/usePermission';
import { useTill } from './till';

export const LocationManagementScreen: React.FC = () => {
  const { t } = useTranslation('settings');
  const canManage = useAuthStore((s) => s.hasPermission('locations.manage'));
  const { all, till, changeTill, workspaceId } = useTill();
  /** null: a new one */
  const [editing, setEditing] = useState<Location | null | undefined>(undefined);
  const rows = [...(all ?? [])].sort((a, b) => Number(b.is_active) - Number(a.is_active));

  const deactivate = async (location: Location) => {
    if (!canManage) return;
    const ok = await confirm({
      title: t('locations.deactivateTitle', { name: location.name }),
      message: t('locations.deactivateMessage'),
      confirmLabel: t('locations.deactivate'),
      danger: true,
    });
    if (!ok) return;
    try {
      await LocationService.deactivateLocation(workspaceId, location.id, till?.id ?? '');
      await logActivity('update', 'location', `Deactivated location ${location.name}`, location.id);
      toast.success(t('locations.deactivated', { name: location.name }));
    } catch (error) {
      if (!(error instanceof LocationError)) console.error('Location was not deactivated:', error);
      toast.error(error instanceof LocationError ? t(`locations.error.${error.code}`) : t('saveFailed'));
    }
  };

  const activate = async (location: Location) => {
    if (!canManage) return;
    try {
      await LocationService.activateLocation(location.id);
      await logActivity('update', 'location', `Activated location ${location.name}`, location.id);
      toast.success(t('locations.activated', { name: location.name }));
    } catch (error) {
      console.error('Location was not activated:', error);
      toast.error(t('saveFailed'));
    }
  };

  const columns: Column<Location>[] = [
    {
      key: 'name', header: t('locations.name'), sortValue: (l) => l.name,
      cell: (l) => (
        <span className="flex flex-wrap items-center gap-2">
          <span className={l.is_active ? 'font-medium' : 'text-ink-muted'}>{l.name}</span>
          {l.id === till?.id && <Badge tone="accent">{t('locations.thisTill')}</Badge>}
        </span>
      ),
    },
    { key: 'address', header: t('locations.address'), cell: (l) => <span className="text-ink-muted">{l.address || '–'}</span>, sortValue: (l) => l.address },
    {
      key: 'contact', header: t('locations.contact'),
      cell: (l) => (
        <div className="text-ink-muted">
          <div className="whitespace-nowrap">{l.phone || (l.email ? '' : '–')}</div>
          {l.email && <div>{l.email}</div>}
        </div>
      ),
    },
    {
      key: 'status', header: t('locations.status'),
      cell: (l) => <Badge tone={l.is_active ? 'good' : 'neutral'}>{t(l.is_active ? 'locations.active' : 'locations.inactive')}</Badge>,
    },
  ];

  const add = canManage && <Button variant="primary" icon={Plus} onClick={() => setEditing(null)}>{t('locations.add')}</Button>;

  return (
    <Page title={t('locations.title')} subtitle={t('locations.subtitle')} actions={add}>
      <Panel title={t('locations.list')} flush>
        <DataTable
          columns={columns}
          rows={rows}
          rowKey={(l) => l.id}
          loading={!all}
          caption={t('locations.title')}
          onRowClick={canManage ? setEditing : undefined}
          empty={<EmptyState icon={MapPin} title={t('locations.empty')} action={add || undefined} />}
          actions={canManage ? (l) => (
            <>
              {l.is_active && l.id !== till?.id && (
                <IconButton icon={Monitor} label={t('locations.useForTill', { name: l.name })} onClick={() => void changeTill(l.id)} />
              )}
              <IconButton icon={Pencil} label={t('locations.edit', { name: l.name })} onClick={() => setEditing(l)} />
              {l.is_active ? (
                <IconButton
                  icon={Power}
                  tone="danger"
                  label={t('locations.deactivateTitle', { name: l.name })}
                  // The till's own location stays; the service also refuses the last one
                  disabled={l.id === till?.id}
                  onClick={() => void deactivate(l)}
                />
              ) : (
                <IconButton icon={RotateCcw} label={t('locations.activate', { name: l.name })} onClick={() => void activate(l)} />
              )}
            </>
          ) : undefined}
        />
      </Panel>
      {editing !== undefined && <LocationDialog location={editing} workspaceId={workspaceId} onClose={() => setEditing(undefined)} />}
    </Page>
  );
};

const LocationDialog: React.FC<{ location: Location | null; workspaceId: string; onClose: () => void }> = ({ location, workspaceId, onClose }) => {
  const { t } = useTranslation('settings');
  const canManage = usePermission('locations.manage');
  const [form, setForm] = useState({
    name: location?.name ?? '',
    address: location?.address ?? '',
    phone: location?.phone ?? '',
    email: location?.email ?? '',
  });
  const [errors, setErrors] = useState<{ name?: string; email?: string }>({});
  const [saving, setSaving] = useState(false);
  const running = useRef(false);
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  const save = async () => {
    if (!canManage) return;
    if (running.current) return;
    const email = form.email.trim();
    const next = {
      name: form.name.trim() ? undefined : t('locations.error.NAME_REQUIRED'),
      email: !email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? undefined : t('locations.error.EMAIL'),
    };
    setErrors(next);
    if (next.name || next.email) return;
    running.current = true;
    setSaving(true);
    try {
      const saved = await LocationService.saveLocation(workspaceId, { id: location?.id, ...form });
      await logActivity(location ? 'update' : 'create', 'location', `${location ? 'Changed' : 'Added'} location ${saved.name}`, saved.id);
      toast.success(t('locations.saved', { name: saved.name }));
      onClose();
    } catch (error) {
      running.current = false;
      setSaving(false);
      if (error instanceof LocationError && error.code === 'NAME_TAKEN') setErrors({ name: t('locations.error.NAME_TAKEN') });
      else {
        console.error('Location was not saved:', error);
        toast.error(t('saveFailed'));
      }
    }
  };

  return (
    <Modal
      open
      title={location ? t('locations.edit', { name: location.name }) : t('locations.add')}
      onClose={onClose}
      onSubmit={() => void save()}
      dismissible={!saving}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>{t('cancel')}</Button>
          <Button type="submit" variant="primary" loading={saving} disabled={!canManage}>{t(location ? 'save' : 'locations.add')}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label={t('locations.name')} required error={errors.name}>
          <Input value={form.name} onChange={set('name')} />
        </Field>
        <Field label={t('locations.address')}>
          <Textarea rows={2} value={form.address} onChange={set('address')} />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label={t('locations.phone')}>
            <Input type="tel" value={form.phone} onChange={set('phone')} />
          </Field>
          <Field label={t('locations.email')} error={errors.email}>
            <Input type="email" value={form.email} onChange={set('email')} />
          </Field>
        </div>
      </div>
    </Modal>
  );
};

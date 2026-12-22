import React from 'react';
import { ShieldX } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '@pulse/core-logic';
import { usePermission } from '../hooks/usePermission';
import { Button, EmptyState } from './ui';

interface RequirePermissionProps {
  permission: string | string[];
  requireAll?: boolean; // If true, user must have ALL permissions. If false, ANY permission is enough.
  children: React.ReactNode;
  fallback?: React.ReactNode;
  showAccessDenied?: boolean;
}

/**
 * Wrapper component that renders children only if user has the required permission(s).
 *
 * @example
 * <RequirePermission permission="pos.refund"><RefundButton /></RequirePermission>
 * <RequirePermission permission={['inventory.view', 'inventory.edit']} requireAll><InventoryEditor /></RequirePermission>
 */
export const RequirePermission: React.FC<RequirePermissionProps> = ({
  permission,
  requireAll = false,
  children,
  fallback = null,
  showAccessDenied = false,
}) => {
  const { t } = useTranslation('nav');
  const { hasPermission, isAuthenticated } = useAuthStore();

  if (!isAuthenticated) return <>{fallback}</>;

  const permissions = Array.isArray(permission) ? permission : [permission];
  const hasAccess = requireAll ? permissions.every((p) => hasPermission(p)) : permissions.some((p) => hasPermission(p));

  if (hasAccess) return <>{children}</>;
  if (showAccessDenied) return <EmptyState className="h-full" icon={ShieldX} title={t('noAccess')} hint={t('noAccessHint')} />;
  return <>{fallback}</>;
};

/**
 * Permission-aware button that disables itself when user lacks permission
 */
interface PermissionButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  permission: string;
  children: React.ReactNode;
  disabledMessage?: string;
}

export const PermissionButton: React.FC<PermissionButtonProps> = ({ permission, children, disabledMessage, disabled, ...props }) => {
  const { t } = useTranslation('nav');
  const hasAccess = usePermission(permission);

  return (
    <Button {...props} disabled={disabled || !hasAccess} title={hasAccess ? props.title : disabledMessage ?? t('noAccess')}>
      {children}
    </Button>
  );
};

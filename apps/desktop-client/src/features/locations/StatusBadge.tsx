import React from 'react';
import { useTranslation } from 'react-i18next';
import type { StockTransferStatus } from '@pulse/core-logic';
import { Badge, type Tone } from '../../components/ui';

const TONES: Record<StockTransferStatus, Tone> = { requested: 'accent', approved: 'accent', shipped: 'warn', received: 'good', cancelled: 'neutral' };

export const StatusBadge: React.FC<{ status: StockTransferStatus }> = ({ status }) => {
  const { t } = useTranslation('settings');
  return <Badge tone={TONES[status]}>{t(`transfers.status.${status}`)}</Badge>;
};

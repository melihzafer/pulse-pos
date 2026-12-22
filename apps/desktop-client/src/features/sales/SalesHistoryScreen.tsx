import React from 'react';
import { useTranslation } from 'react-i18next';
import { Page } from '../../components/ui';

export const SalesHistoryScreen: React.FC = () => {
  const { t } = useTranslation('nav');
  return <Page title={t('screen.sales')}>{null}</Page>;
};

import React from 'react';
import { useTranslation } from 'react-i18next';
import { Page } from '../../components/ui';

export const CustomersScreen: React.FC = () => {
  const { t } = useTranslation('nav');
  return <Page title={t('screen.customers')}>{null}</Page>;
};

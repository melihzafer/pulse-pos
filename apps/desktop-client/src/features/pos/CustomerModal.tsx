import React from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useCartStore, type Customer } from '@pulse/core-logic';
import { Button, Modal } from '../../components/ui';
import { CustomerPicker } from '../customers/CustomerPicker';

interface CustomerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onViewProfile?: (customerId: string) => void;
}

/** Chooses who the sale on the register is for */
export const CustomerModal: React.FC<CustomerModalProps> = (props) => (props.isOpen ? <PickerDialog {...props} /> : null);

const PickerDialog: React.FC<CustomerModalProps> = ({ onClose, onViewProfile }) => {
  const { t } = useTranslation('customers');
  const current = useCartStore((s) => s.customer);
  const setCustomer = useCartStore((s) => s.setCustomer);

  const pick = (customer: Customer) => {
    setCustomer(customer);
    toast.success(t('picker.added', { name: customer.name }));
    onClose();
  };

  return (
    <Modal
      open
      title={t('picker.title')}
      onClose={onClose}
      footer={current ? <Button onClick={() => { setCustomer(null); onClose(); }}>{t('picker.remove', { name: current.name })}</Button> : undefined}
    >
      <CustomerPicker
        selectedId={current?.id}
        onPick={pick}
        onViewProfile={onViewProfile && ((id) => { onViewProfile(id); onClose(); })}
      />
    </Modal>
  );
};

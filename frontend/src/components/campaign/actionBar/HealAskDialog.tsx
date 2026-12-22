// ============================================
// "Heal this one all the same?", before a heal goes to someone hostile or
// with full hit points (utils/healDoubt.ts). Choose another keeps the action
// picked. Mounted by the table arrangements beside the concentration question.
// ============================================

import { useTranslation } from 'react-i18next';
import { useActionStore } from '@/stores/actionStore';
import ConfirmDialog from '@/components/common/ConfirmDialog';

export default function HealAskDialog() {
  const { t } = useTranslation();
  const ask = useActionStore((s) => s.healAsk);
  const close = () => useActionStore.setState({ healAsk: null });
  return (
    <ConfirmDialog
      isOpen={ask !== null}
      title={t('actionBar.healAsk.title')}
      message={ask ? t(`actionBar.healAsk.${ask.why}`, { name: ask.name }) : ''}
      confirmLabel={t('actionBar.healAsk.heal')}
      cancelLabel={t('actionBar.healAsk.another')}
      variant="warning"
      onConfirm={() => { close(); ask?.go(); }}
      onCancel={close}
    />
  );
}

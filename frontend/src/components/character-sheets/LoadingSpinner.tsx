/**
 * Loading spinner for lazy-loaded character sheets
 */

import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';

export const CharacterSheetLoadingSpinner: React.FC = () => {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col items-center justify-center py-12 space-y-4">
      <Loader2 className="w-8 h-8 text-brand-ink animate-spin" />
      <p className="text-sm text-stone-gray">{t('sheetStates.loading')}</p>
    </div>
  );
};

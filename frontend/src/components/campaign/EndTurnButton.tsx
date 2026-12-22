/**
 * "End turn", for a player on their own turn; nothing for anyone else or at
 * any other time (useMyTurn). In the action bar's turn strip, the compact
 * layout's turn row and the Initiative tab.
 */

import { useTranslation } from 'react-i18next';
import { SkipForward } from 'lucide-react';
import { advanceTurn } from '@/utils/advanceTurn';
import { useMyTurn } from './useMyTurn';

export default function EndTurnButton({ className = '' }: { className?: string }) {
  const { t } = useTranslation();
  if (useMyTurn() === null) return null;
  return (
    <button
      type="button"
      onClick={(e) => advanceTurn(e)}
      className={`inline-flex min-h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-accent px-3 text-sm font-semibold text-accent-text transition-colors hover:bg-accent-hover focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand ${className}`}
    >
      <SkipForward className="h-4 w-4" aria-hidden="true" />
      {t('initiative.endTurn')}
    </button>
  );
}

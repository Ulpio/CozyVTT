// ============================================
// "It is your turn", in a row under the map on the compact layout, where the
// turn is otherwise only inside the Actions sheet: with the character's name,
// the way to its actions and End turn. Not drawn while a target is being
// picked, whose own row stands there.
// ============================================

import { useTranslation } from 'react-i18next';
import { Swords } from 'lucide-react';
import { useGameStore } from '@/stores/gameStore';
import { useActionStore } from '@/stores/actionStore';
import EndTurnButton from '@/components/campaign/EndTurnButton';
import { useMyTurn } from '@/components/campaign/useMyTurn';
import Button from '@/components/ui/Button';

export default function TurnNotice({ onActions }: { /** Open the actions, where the player has a bar. */ onActions?: () => void }) {
  const { t } = useTranslation();
  const mine = useMyTurn();
  const name = useGameStore((s) => (mine ? s.tokens[mine]?.name : undefined));
  const picking = useActionStore((s) => s.pending !== null);
  if (mine === null || picking) return null;
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 border-t-2 border-accent bg-accent/15 px-3 py-1.5 text-sm text-ink">
      <p role="status" className="flex min-w-0 items-center gap-1.5 font-semibold">
        <Swords className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 truncate">{name ? t('compact.yourTurnAs', { name }) : t('compact.yourTurn')}</span>
      </p>
      {onActions && <Button size="sm" variant="secondary" onClick={onActions}>{t('compact.toActions')}</Button>}
      <EndTurnButton />
    </div>
  );
}

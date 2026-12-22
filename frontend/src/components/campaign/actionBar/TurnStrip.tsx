// ============================================
// The turn at a glance, over the bar while the actor is in a fight: Action,
// Bonus and Reaction as pips (filled = still free), the attack of the Attack
// action it is on, the movement left in metres, and whose turn it is.
// ============================================

import { useTranslation } from 'react-i18next';
import type { ActionCombatTurn } from '@/types/actions';
import { feetToMetresLabel } from '@/utils/turnEconomy';
import EndTurnButton from '../EndTurnButton';

function Pip({ label, free }: { label: string; free: boolean }) {
  const { t } = useTranslation();
  return (
    <span className="inline-flex items-center gap-1">
      <span
        role="img"
        aria-label={t(free ? 'actionBar.turn.pipFree' : 'actionBar.turn.pipUsed', { name: label })}
        className={`inline-block size-2.5 rounded-full border border-brand ${free ? 'bg-brand' : 'bg-transparent opacity-50'}`}
      />
      <span className="text-xs text-ink-muted">{label}</span>
    </span>
  );
}

/** A creature with no sheet is given 100 attacks (the server's economy.ts), which is not a count to show. */
const UNCOUNTED = 100;

/** `multiattack`: the creature's stat block has a Multiattack. */
export default function TurnStrip({ combat, multiattack = false }: { combat: ActionCombatTurn; multiattack?: boolean }) {
  const { t } = useTranslation();
  const { spend, yourTurn, attacksPerAction, budgetFeet } = combat;
  const left = Math.max(0, budgetFeet - spend.movedFeet);
  const nextAttack = attacksPerAction - spend.attacksLeft + 1;
  const attack = attacksPerAction < UNCOUNTED ? t('actionBar.turn.attackOf', { n: nextAttack, max: attacksPerAction }) : multiattack ? t('actionBar.turn.multiattack') : null;

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" data-testid="turn-strip">
      <span className={`font-semibold ${yourTurn ? 'text-brand-ink' : 'text-ink-muted'}`}>{t(yourTurn ? 'actionBar.turn.yours' : 'actionBar.turn.notYours')}</span>
      <Pip label={t('actionBar.turn.action')} free={!spend.action} />
      <Pip label={t('actionBar.turn.bonus')} free={!spend.bonus} />
      <Pip label={t('actionBar.turn.reaction')} free={!spend.reaction} />
      {spend.attackActionTaken && spend.attacksLeft > 0 && attack && <span className="tabular-nums">{attack}</span>}
      <span className="tabular-nums text-ink-muted">{t('actionBar.turn.movement', { left: feetToMetresLabel(left), max: feetToMetresLabel(budgetFeet) })}</span>
      {yourTurn && <EndTurnButton />}
    </div>
  );
}

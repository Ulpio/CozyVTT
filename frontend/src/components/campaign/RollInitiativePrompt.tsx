// ============================================
// "Roll your initiative", over the action bar, for a player with a combatant
// that has no value yet: the tracker's own die is in a tab that may be
// closed. One button for each of their combatants, gone with its value, and
// all of them once the fight is on, when only the GM may roll.
// ============================================

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Dices } from 'lucide-react';
import socketClient from '@/services/socket';
import type { CombatantEntry } from '@/types';
import { tokenDisplayName } from '@/utils/tokenDisplayName';
import { useInitiativeRolls } from './useInitiativeRolls';

/** How long a press waits for its value before it can be made again: a player rolls once, and a refusal does not say whose it was. */
const ANSWER_WAIT_MS = 4000;

function RollButton({ entry, named, onRoll }: { entry: CombatantEntry; named: boolean; onRoll: (tokenId: string) => void }) {
  const { t } = useTranslation();
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setWaiting(false), ANSWER_WAIT_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  const name = tokenDisplayName(entry);
  return (
    <button
      type="button"
      disabled={waiting}
      aria-label={t('initiative.rollLabel', { name })}
      onClick={() => { setWaiting(true); onRoll(entry.tokenId); }}
      className="inline-flex min-h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-accent px-3 text-sm font-semibold text-accent-text transition-colors hover:bg-accent-hover disabled:opacity-50 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand"
    >
      <Dices className="h-4 w-4" aria-hidden="true" />
      {named ? name : t('initiative.rollNow')}
    </button>
  );
}

export default function RollInitiativePrompt() {
  const { t } = useTranslation();
  const { ownUnrolled, roll } = useInitiativeRolls(socketClient);
  if (ownUnrolled.length === 0) return null;
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 border-t-2 border-accent bg-accent/15 px-3 py-1.5 text-sm text-ink">
      <p role="status" className="font-semibold">{t('initiative.rollPrompt')}</p>
      {ownUnrolled.map((entry) => <RollButton key={entry.tokenId} entry={entry} named={ownUnrolled.length > 1} onRoll={roll} />)}
    </div>
  );
}

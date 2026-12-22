// ============================================
// The left of the bar: the actor's portrait, name, hit points and armor
// class (only the actor's own), and, for a player with several characters,
// the other portraits to switch by.
// ============================================

import { useTranslation } from 'react-i18next';
import type { Token } from '@/types';
import { cn } from '@/utils/cn';
import type { FifthEditionHitDice } from '@/types/game-systems/fifthEdition';
import RestControls from './RestControls';

interface ActorSummaryProps {
  token: Token;
  hp: { current: number; max: number } | null;
  ac: number | null;
  /** Worn items changed the armor class: said to a screen reader and on hover, with no room taken. */
  acWithItems?: boolean;
  /** The player's own tokens, when there is more than one to switch between. */
  candidates?: Token[];
  onChoose?: (tokenId: string) => void;
  /** A character actor, whose rests the summary offers; a creature has none. */
  restFor?: { characterId: string; hitDice?: FifthEditionHitDice[]; con?: number };
}

const portraitSize = 'h-10 w-10 shrink-0 rounded-full border border-moss-green/30';

/** The token's picture, or its initial where it has none. Its name is said beside it. */
function Portrait({ token }: { token: Token }) {
  return token.imageUrl ? (
    <img src={token.imageUrl} alt="" className={cn(portraitSize, 'object-cover bg-surface-light')} />
  ) : (
    <span aria-hidden="true" className={cn(portraitSize, 'flex items-center justify-center bg-soft-cream font-semibold text-brand-ink')}>
      {token.name.trim().charAt(0).toUpperCase()}
    </span>
  );
}

export default function ActorSummary({ token, hp, ac, acWithItems = false, candidates = [], onChoose, restFor }: ActorSummaryProps) {
  const { t } = useTranslation();
  return (
    <div className="flex min-w-0 items-center gap-2 max-lg:flex-wrap">
      {candidates.length > 1 ? (
        <div role="group" aria-label={t('actionBar.switchCharacter')} className="flex gap-1">
          {candidates.map((candidate) => (
            <button
              key={candidate.id}
              type="button"
              aria-label={candidate.name}
              aria-pressed={candidate.id === token.id}
              onClick={() => onChoose?.(candidate.id)}
              className={cn('rounded-full focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand', candidate.id !== token.id && 'opacity-50 hover:opacity-100')}
            >
              <Portrait token={candidate} />
            </button>
          ))}
        </div>
      ) : (
        <Portrait token={token} />
      )}
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-ink">{token.name}</p>
        <p className="flex gap-2 whitespace-nowrap text-xs text-ink-muted">
          {hp && <span>{t('actionBar.hp', { current: hp.current, max: hp.max })}</span>}
          {ac !== null && (
            <span title={acWithItems ? t('actionBar.withItems') : undefined}>
              <span>{t('actionBar.ac', { ac })}</span>
              {acWithItems && <> <span className="sr-only">{t('actionBar.withItems')}</span></>}
            </span>
          )}
        </p>
      </div>
      {restFor && <RestControls characterId={restFor.characterId} hitDice={restFor.hitDice} con={restFor.con} />}
    </div>
  );
}

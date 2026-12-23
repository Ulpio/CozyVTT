// ============================================
// "Descanso curto" and "Descanso longo" for one character: on the bar's
// actor summary and on the 5E sheet. Both are off while a fight is on, with
// the server's refusal as their text. A long rest asks first; a short one
// opens the hit dice to spend (one die per click) and the button that takes
// the rest: the server rolls them, heals and says how much on the rest's card.
// Each says when it is done.
// ============================================

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useOptionalWebSocket } from '@/contexts/WebSocketContext';
import { useToast } from '@/contexts/ToastContext';
import { useCombatState } from '@/stores/gameStore';
import { actionErrorKey } from '@/utils/actionTargeting';
import { hitDieExpression, canSpendHitDie } from '@/utils/hitDice';
import type { FifthEditionHitDice } from '@/types/game-systems/fifthEdition';
import Modal from '@/components/ui/Modal';
import { expectOwnRest } from './ownRests';
import ReasonButton from './ReasonButton';
import ConfirmDialog from '@/components/common/ConfirmDialog';

interface RestControlsProps {
  characterId: string;
  hitDice?: FifthEditionHitDice[];
  /** Constitution modifier, which tells whether a die can be read; the server adds its own. */
  con?: number;
}

const buttonClass = 'min-h-9 rounded-cozy border border-moss-green/30 px-3 text-sm text-ink-muted transition-colors hover:bg-moss-green/10 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand aria-disabled:cursor-not-allowed aria-disabled:opacity-50 disabled:cursor-not-allowed disabled:opacity-50';

/**
 * Nothing where there is no table to rest at (the Characters page has no
 * socket). The panel is the character's: an open question, or hit dice chosen,
 * for one never pass to another as the bar changes character.
 */
export default function RestControls(props: RestControlsProps) {
  const socket = useOptionalWebSocket()?.socket;
  return socket ? <RestPanel key={props.characterId} {...props} socket={socket} /> : null;
}

function RestPanel({ characterId, hitDice = [], con = 0, socket }: RestControlsProps & { socket: NonNullable<ReturnType<typeof useOptionalWebSocket>>['socket'] }) {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const inCombat = useCombatState().active;
  const [shortOpen, setShortOpen] = useState(false);
  const [longAsked, setLongAsked] = useState(false);
  const [busy, setBusy] = useState(false);
  /** How many dice to spend of each pool, by its place on the sheet. */
  const [chosen, setChosen] = useState<Record<number, number>>({});

  const refusal = inCombat ? t('actionBar.errors.noRestInCombat') : undefined;

  const spends = Object.entries(chosen).filter(([, count]) => count > 0).map(([index, count]) => ({ characterId, index: Number(index), count }));

  const closeShort = () => {
    setShortOpen(false);
    setChosen({});
  };

  const take = async (kind: 'short' | 'long') => {
    setBusy(true);
    const answered = expectOwnRest();
    const answer = await socket.takeRest({ characterIds: [characterId], kind, ...(kind === 'short' && spends.length > 0 ? { hitDice: spends } : {}) });
    answered(answer.ok ? answer.messageId : undefined);
    setBusy(false);
    setLongAsked(false);
    if (!answer.ok) {
      showToast(t(actionErrorKey(answer.error)), 'error');
      return;
    }
    closeShort();
    showToast(t(kind === 'short' ? 'actionBar.rest.shortDone' : 'actionBar.rest.longDone'), 'success');
  };

  const choose = (index: number, by: 1 | -1) => setChosen((now) => ({ ...now, [index]: (now[index] ?? 0) + by }));

  const rows = hitDice.map((hd, index) => ({ hd, index })).filter(({ hd }) => (hd.remaining ?? 0) > 0);

  return (
    <>
      <div className="flex gap-1.5">
        <ReasonButton reason={refusal} onClick={() => setShortOpen(true)} className={buttonClass}>{t('actionBar.rest.short')}</ReasonButton>
        <ReasonButton disabled={busy} reason={refusal} onClick={() => setLongAsked(true)} className={buttonClass}>{t('actionBar.rest.long')}</ReasonButton>
      </div>
      <ConfirmDialog
        isOpen={longAsked}
        title={t('actionBar.rest.longTitle')}
        message={t('actionBar.rest.longBody')}
        confirmLabel={t('actionBar.rest.takeLong')}
        variant="info"
        isLoading={busy}
        onConfirm={() => void take('long')}
        onCancel={() => setLongAsked(false)}
      />
      <Modal open={shortOpen} onClose={closeShort} title={t('actionBar.rest.shortTitle')} size="sm">
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-ink">{t('actionBar.rest.hitDice')}</h3>
          <p className="text-sm text-ink-muted">{t('actionBar.rest.hitDiceHint')}</p>
          {rows.length === 0 ? <p className="text-sm text-ink-muted">{t('actionBar.rest.noHitDice')}</p> : (
            <ul className="space-y-1">
              {rows.map(({ hd, index }) => (
                <li key={index} className="flex items-center justify-between gap-2">
                  <span className="flex-1 text-sm text-ink">{t('actionBar.rest.hitDie', { class: hd.class, left: hd.remaining, die: hitDieExpression(hd, con) ?? '?' })}</span>
                  {(chosen[index] ?? 0) > 0 && (
                    <>
                      <span className="text-sm font-semibold text-ink">{t('actionBar.rest.spending', { n: chosen[index] })}</span>
                      <button type="button" aria-label={t('actionBar.rest.keep', { class: hd.class })} onClick={() => choose(index, -1)} className={buttonClass}>-1</button>
                    </>
                  )}
                  <button type="button" disabled={!canSpendHitDie(hd, con) || (chosen[index] ?? 0) >= (hd.remaining ?? 0)} aria-label={t('actionBar.rest.spend', { class: hd.class })} onClick={() => choose(index, 1)} className={buttonClass}>
                    {t('actionBar.rest.spendLabel')}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <ReasonButton disabled={busy} reason={refusal} onClick={() => void take('short')} className={`${buttonClass} w-full bg-brand/20 font-semibold text-brand-ink`}>
            {t('actionBar.rest.take')}
          </ReasonButton>
        </div>
      </Modal>
    </>
  );
}

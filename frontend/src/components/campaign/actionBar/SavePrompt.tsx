// ============================================
// The saves waiting on this player, over the map: one row per save
// ("Merlin's Fireball — Dexterity saving throw DC 15") with Normal,
// Advantage and Disadvantage. The rows come from pendingSaveStore, which the
// campaign page keeps up to date (usePendingSaveSync).
// The card in the chat has the same buttons (SaveModeButtons). They come
// where another control was, so a press meant for that one is dropped
// (usePressGuard).
// ============================================

import { useLayoutEffect, useMemo, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useCampaign } from '@/contexts/CampaignContext';
import { usePendingSaveStore, pendingSaveRows, rollKey, type PendingSaveRow } from '@/stores/pendingSaveStore';
import { useActionStore } from '@/stores/actionStore';
import { promptKey, promptStanding, useEffectPromptStore } from '@/stores/effectPromptStore';
import { useGmNoticeStore } from '@/stores/gmNoticeStore';
import { usePressGuard } from '@/hooks/usePressGuard';
import { actionErrorKey } from '@/utils/actionTargeting';
import { ROLL_MODES } from '@/utils/rollModes';
import Toast, { useToast } from '@/components/Toast';
import type { ActionMaskedName, ActionRollMode } from '@/types/actions';

const BUTTON = 'min-h-8 rounded-sm border border-brand/40 bg-brand/10 px-2.5 text-xs font-medium text-brand-ink hover:bg-brand/20 disabled:opacity-50 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand';

/** The three roll modes as buttons, for one pending save. */
export function SaveModeButtons({ disabled, onRoll }: { disabled?: boolean; onRoll: (mode: ActionRollMode, event: MouseEvent) => void }) {
  const { t } = useTranslation();
  return (
    <>
      {ROLL_MODES.map((mode) => (
        <button key={mode} type="button" className={BUTTON} disabled={disabled} onClick={(event) => onRoll(mode, event)}>
          {t(`actionBar.mode.${mode}`)}
        </button>
      ))}
    </>
  );
}

/**
 * Rolls one pending save through the store, saying why when the server
 * refuses. `moved` is what changes when its buttons come or move: a press
 * right after is one meant for what stood there, and rolls nothing.
 */
export function useRollSave(moved?: string) {
  const { t } = useTranslation();
  const { toast, showToast, hideToast } = useToast();
  const rolling = usePendingSaveStore((s) => s.rolling);
  const { left, strayed } = usePressGuard();
  useLayoutEffect(() => { left('moved'); }, [left, moved]);
  const roll = async (messageId: string, targetTokenId: string, mode: ActionRollMode, event: MouseEvent) => {
    const key = rollKey(messageId, targetTokenId);
    if (strayed(key, event)) return;
    left(key);
    const answer = await usePendingSaveStore.getState().roll(messageId, targetTokenId, mode);
    if (!answer.ok) showToast(t(actionErrorKey(answer.error)), 'error');
  };
  const isRolling = (messageId: string, targetTokenId: string) => rolling[rollKey(messageId, targetTokenId)] === true;
  const toastElement = <Toast message={toast.message} type={toast.type} show={toast.show} onClose={hideToast} />;
  return { roll, isRolling, toastElement };
}

export default function SavePrompt({ className = '' }: { className?: string }) {
  const { t } = useTranslation();
  const { userRole } = useCampaign();
  // The GM rolls through the card's Roll the rest; a spectator rolls nothing.
  const enabled = userRole === 'PLAYER';
  const entries = usePendingSaveStore((s) => s.entries);
  const rows = useMemo(() => pendingSaveRows(entries), [entries]);
  // What is drawn around the rows and moves them as it comes or goes: a picked action's hint, an item's question, a notice.
  const pending = useActionStore((s) => s.pending !== null);
  const questions = useEffectPromptStore((s) => s.entries.flatMap(({ messageId, prompts }) => prompts
    .map((p) => promptKey(messageId, p.id)).filter((key, i) => promptStanding(prompts[i], s.answers[key]).status === 'open')).join());
  const notices = useGmNoticeStore((s) => s.notices.length);
  const { roll, isRolling, toastElement } = useRollSave([rows.map((r) => rollKey(r.messageId, r.targetTokenId)).join(), pending, questions, notices].join('|'));

  const masked = (name: string | undefined, maskedName: ActionMaskedName | undefined) =>
    name ?? t(maskedName === 'something-invisible' ? 'actionCard.somethingInvisible' : 'actionCard.something');
  const label = (row: PendingSaveRow) => t('actionBar.savePrompt.row', {
    actor: masked(row.actorName, row.actorMaskedName),
    action: row.actionName,
    ability: t(`guidedCreation.ability.${row.ability}`),
    dc: row.dc,
  });

  if (!enabled) return null;
  return (
    <>
      {rows.length > 0 && (
        <div
          role="region"
          aria-label={t('actionBar.savePrompt.label')}
          className={`space-y-1 rounded-cozy border border-brand/30 bg-parchment/95 px-3 py-2 text-sm text-brand-ink shadow-md ${className}`}
        >
          {rows.map((row) => (
            <div key={rollKey(row.messageId, row.targetTokenId)} role="group" aria-label={label(row)} className="flex flex-wrap items-center gap-2">
              <span className="text-ink-muted">{t('actionBar.savePrompt.target', { name: masked(row.targetName, row.maskedName) })}</span>
              <span className="font-semibold">{label(row)}</span>
              <span className="flex gap-1.5">
                <SaveModeButtons disabled={isRolling(row.messageId, row.targetTokenId)} onRoll={(mode, event) => void roll(row.messageId, row.targetTokenId, mode, event)} />
              </span>
            </div>
          ))}
        </div>
      )}
      {toastElement}
    </>
  );
}

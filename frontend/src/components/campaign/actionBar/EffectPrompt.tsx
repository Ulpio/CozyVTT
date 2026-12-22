// ============================================
// An item that fired and costs a use asks here, over the map: whose it is,
// what it does and what a yes spends, with "Use" and "Don't use". One question
// at a time, the newest first. Like the GM's notices it is not drawn while an
// action waits for its target, when the map is needed, and it is asked again
// after. The rows come from effectPromptStore (usePendingSaveSync); the card
// in the chat has the same question (EffectQuestion).
//
// A player is asked about their own characters, the only ones they are sent.
// The GM is asked what no player can answer; the rest waits on the card.
// ============================================

import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useCampaign } from '@/contexts/CampaignContext';
import { useActionStore } from '@/stores/actionStore';
import { promptKey, promptStanding, useEffectPromptStore } from '@/stores/effectPromptStore';
import { describeEffect } from '@/utils/itemEffectText';
import { actionErrorKey } from '@/utils/actionTargeting';
import { promptOutcomeText } from '../actionCardText';
import Toast, { useToast } from '@/components/Toast';
import type { ActionCardPrompt } from '@/types/actions';

const BUTTON = 'min-h-9 rounded-sm border px-3 text-sm font-medium disabled:opacity-50 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand';

/** Answers through the store; `toastElement` says why the server refused and, with `sayOutcome`, why a question could no longer be answered. */
export function useAnswerPrompt(sayOutcome = false) {
  const { t } = useTranslation();
  const { toast, showToast, hideToast } = useToast();
  const answer = async (messageId: string, prompt: ActionCardPrompt, use: boolean) => {
    const ack = await useEffectPromptStore.getState().answer(messageId, prompt.id, use);
    const standing = promptStanding(prompt, useEffectPromptStore.getState().answers[promptKey(messageId, prompt.id)]);
    if (standing.status === 'closed' || standing.status === 'answered') {
      if (sayOutcome) showToast(promptOutcomeText(t, prompt.itemName, standing) ?? '', 'info');
    } else if (!ack.ok) showToast(t(actionErrorKey(ack.error)), 'error');
  };
  return { answer, toastElement: <Toast message={toast.message} type={toast.type} show={toast.show} onClose={hideToast} /> };
}

/** One question with its two buttons. */
export function EffectQuestion({ messageId, prompt, onAnswer }: { messageId: string; prompt: ActionCardPrompt; onAnswer: (use: boolean) => void }) {
  const { t } = useTranslation();
  const { campaign } = useCampaign();
  const sending = useEffectPromptStore((s) => s.sending[promptKey(messageId, prompt.id)] === true);
  const name = campaign?.characters?.find((c) => c.id === prompt.characterId)?.name;
  const title = name ? t('effectPrompt.question', { name, item: prompt.itemName }) : t('effectPrompt.questionUnnamed', { item: prompt.itemName });
  return (
    <div role="group" aria-label={title} className="space-y-1.5">
      <p className="font-semibold wrap-break-word">{title}</p>
      <p className="max-h-24 overflow-y-auto wrap-break-word">{describeEffect(prompt.effect, t)}</p>
      {prompt.effect.limit.kind === 'charges' && <p className="text-xs">{t('effectPrompt.spendsCharge')}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={sending} onClick={() => onAnswer(true)} className={`${BUTTON} border-brand/40 bg-brand/15 text-brand-ink hover:bg-brand/25`}>{t('effectPrompt.use')}</button>
        <button type="button" disabled={sending} onClick={() => onAnswer(false)} className={`${BUTTON} border-moss-green/30 bg-paper/60 text-ink-secondary hover:bg-moss-green/10`}>{t('effectPrompt.decline')}</button>
      </div>
    </div>
  );
}

const noPlayerCanAnswer = ({ asked }: ActionCardPrompt) => !!asked && (asked.gmOnly === true || asked.controllerUserIds.length === 0);

export default function EffectPrompt({ className = '' }: { className?: string }) {
  const { t } = useTranslation();
  const { userRole } = useCampaign();
  const targeting = useActionStore((s) => s.pending !== null);
  const entries = useEffectPromptStore((s) => s.entries);
  const answers = useEffectPromptStore((s) => s.answers);
  const { answer, toastElement } = useAnswerPrompt(true);

  const waiting = useMemo(() => [...entries].reverse().flatMap(({ messageId, prompts }) => prompts
    .filter((p) => promptStanding(p, answers[promptKey(messageId, p.id)]).status === 'open' && (userRole === 'PLAYER' || (userRole === 'GM' && noPlayerCanAnswer(p))))
    .map((prompt) => ({ messageId, prompt }))), [entries, answers, userRole]);
  const [first, ...rest] = waiting;

  return (
    <>
      {first && !targeting && (
        <div role="region" aria-label={t('effectPrompt.label')} aria-live="polite" className={`rounded-cozy border border-brand/40 bg-parchment/95 px-3 py-2 text-sm text-ink shadow-md ${className}`}>
          <EffectQuestion key={promptKey(first.messageId, first.prompt.id)} messageId={first.messageId} prompt={first.prompt} onAnswer={(use) => void answer(first.messageId, first.prompt, use)} />
          {rest.length > 0 && <p className="mt-1 text-xs text-ink-muted">{t('effectPrompt.more', { count: rest.length })}</p>}
        </div>
      )}
      {toastElement}
    </>
  );
}

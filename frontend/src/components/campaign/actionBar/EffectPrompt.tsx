// ============================================
// An item that fired and costs a use asks here, over the map: whose it is,
// what it does and what a yes spends, with "Use" and "Don't use". One question
// at a time: the one shown stays until it is answered or closes, and the others
// wait in the order they came. Like the GM's notices it is not drawn while an
// action waits for its target, when the map is needed, and it is asked again
// after. The rows come from effectPromptStore (usePendingSaveSync); the card
// in the chat has the same question (EffectQuestion).
//
// A player is asked about their own characters, the only ones they are sent.
// The GM is asked what no player can answer; the rest waits on the card.
//
// With two or more waiting, "Use none" declines the ones it counted; one that
// arrives after the press is asked as any other.
// ============================================

import { useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useCampaign } from '@/contexts/CampaignContext';
import { useActionStore } from '@/stores/actionStore';
import { promptKey, promptStanding, useEffectPromptStore } from '@/stores/effectPromptStore';
import { usePressGuard } from '@/hooks/usePressGuard';
import { describeEffect } from '@/utils/itemEffectText';
import { actionErrorKey } from '@/utils/actionTargeting';
import { promptOutcomeText } from '../actionCardText';
import Toast, { useToast } from '@/components/Toast';
import type { ActionCardPrompt } from '@/types/actions';

const BUTTON = 'min-h-9 rounded-sm border px-3 text-sm font-medium aria-disabled:opacity-50 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand';

/**
 * Answers through the store. `press` is what a question's buttons call: right
 * after another question was answered or gave way, the second press of a double
 * click or tap would land on this one, and is dropped. `toastElement` says why
 * the server refused and, with `sayOutcome`, why a question could no longer be
 * answered.
 */
export function useAnswerPrompt(sayOutcome = false) {
  const { t } = useTranslation();
  const { toast, showToast, hideToast } = useToast();
  const { left, strayed } = usePressGuard();

  const press = async (messageId: string, prompt: ActionCardPrompt, use: boolean, event: MouseEvent) => {
    const key = promptKey(messageId, prompt.id);
    const store = useEffectPromptStore.getState();
    if (store.sending[key]) return;
    if (strayed(key, event)) return;
    left(key);
    const ack = await store.answer(messageId, prompt.id, use);
    left(key);
    const standing = promptStanding(prompt, useEffectPromptStore.getState().answers[key]);
    if (standing.status === 'closed' || standing.status === 'answered' || standing.status === 'refused') {
      if (sayOutcome) showToast(promptOutcomeText(t, prompt.itemName, standing) ?? '', 'info');
    } else if (!ack.ok) showToast(t(actionErrorKey(ack.error)), 'error');
  };
  return { press, left, strayed, showToast, toastElement: <Toast message={toast.message} type={toast.type} show={toast.show} onClose={hideToast} /> };
}

/** For the area questions are drawn in: when a focused button leaves with its question, the area takes the focus, so the keyboard goes on from there. */
export function useKeptFocus() {
  const area = useRef<HTMLDivElement>(null);
  const focused = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (!focused.current || focused.current.isConnected) return;
    focused.current = null;
    area.current?.focus({ preventScroll: true });
  });
  return {
    area,
    onFocus: (e: FocusEvent) => { focused.current = e.target; },
    onBlur: () => { focused.current = null; },
  };
}

/** Held down, Enter would go on to press what comes next. */
const ignoreHeldKey = (e: KeyboardEvent) => { if (e.repeat) e.preventDefault(); };

const DECLINE_BUTTON = `${BUTTON} border-moss-green/30 bg-paper/60 text-ink-secondary hover:bg-moss-green/10`;

/** One question with its two buttons. */
export function EffectQuestion({ messageId, prompt, onAnswer }: { messageId: string; prompt: ActionCardPrompt; onAnswer: (use: boolean, event: MouseEvent) => void }) {
  const { t } = useTranslation();
  const { campaign } = useCampaign();
  const sending = useEffectPromptStore((s) => s.sending[promptKey(messageId, prompt.id)] === true);
  const name = campaign?.characters?.find((c) => c.id === prompt.characterId)?.name;
  const title = name ? t('effectPrompt.question', { name, item: prompt.itemName }) : t('effectPrompt.questionUnnamed', { item: prompt.itemName });
  // Off while the answer is on its way, but still focusable: a disabled button drops the keyboard.
  const button = {
    type: 'button' as const,
    'aria-disabled': sending || undefined,
    onKeyDown: ignoreHeldKey,
  };
  return (
    <div role="group" aria-label={title} className="space-y-1.5">
      <p className="font-semibold wrap-break-word">{title}</p>
      <p className="max-h-24 overflow-y-auto wrap-break-word">{describeEffect(prompt.effect, t)}</p>
      {prompt.effect.limit.kind === 'charges' && <p className="text-xs">{t('effectPrompt.spendsCharge')}</p>}
      <div className="flex flex-wrap gap-2">
        <button {...button} onClick={(e) => onAnswer(true, e)} className={`${BUTTON} border-brand/40 bg-brand/15 text-brand-ink hover:bg-brand/25`}>{t('effectPrompt.use')}</button>
        <button {...button} onClick={(e) => onAnswer(false, e)} className={DECLINE_BUTTON}>{t('effectPrompt.decline')}</button>
      </div>
    </div>
  );
}

const noPlayerCanAnswer = ({ asked }: ActionCardPrompt) => !!asked && (asked.gmOnly === true || asked.controllerUserIds.length === 0);

/** The press guard's name for the button that declines all. */
const ALL = 'all';

export default function EffectPrompt({ className = '' }: { className?: string }) {
  const { t } = useTranslation();
  const { userRole } = useCampaign();
  const targeting = useActionStore((s) => s.pending !== null);
  const entries = useEffectPromptStore((s) => s.entries);
  const answers = useEffectPromptStore((s) => s.answers);
  const { press, left, strayed, showToast, toastElement } = useAnswerPrompt(true);
  /** The questions a press on "Use none" is declining, no longer asked here. */
  const [declining, setDeclining] = useState<ReadonlySet<string>>(new Set());
  const { area, ...keptFocus } = useKeptFocus();

  const waiting = useMemo(() => entries.flatMap(({ messageId, prompts }) => prompts
    .map((prompt) => ({ key: promptKey(messageId, prompt.id), messageId, prompt }))
    .filter(({ key, prompt }) => !declining.has(key) && promptStanding(prompt, answers[key]).status === 'open' && (userRole === 'PLAYER' || (userRole === 'GM' && noPlayerCanAnswer(prompt))))), [entries, answers, userRole, declining]);
  // The question last shown, which another never takes the place of while it waits.
  const [shown, setShown] = useState<string | null>(null);
  const current = waiting.find(({ key }) => key === shown) ?? waiting[0];
  if (current && current.key !== shown) setShown(current.key);

  // However the one before it left, a press meant for it must not answer this one.
  const before = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (before.current && before.current !== shown) left(before.current);
    before.current = shown;
  }, [shown, left]);

  // A question that has just come is in the count before anyone has read it:
  // a press on "Use none" made then was for the ones before.
  const { left: arrived, strayed: justArrived } = usePressGuard();
  const counted = useRef<ReadonlySet<string>>(new Set());
  useLayoutEffect(() => {
    if (waiting.some(({ key }) => !counted.current.has(key))) arrived('arrival');
    counted.current = new Set([...counted.current, ...waiting.map(({ key }) => key)]);
  }, [waiting, arrived]);

  const declineAll = async (event: MouseEvent) => {
    if (strayed(ALL, event) || justArrived(ALL, event)) return;
    left(ALL);
    const keys = waiting.map(({ key }) => key);
    setDeclining((now) => new Set([...now, ...keys]));
    const error = await useEffectPromptStore.getState().declineEach(waiting.map(({ messageId, prompt }) => ({ messageId, promptId: prompt.id })));
    setDeclining((now) => new Set([...now].filter((key) => !keys.includes(key))));
    if (error === null) return;
    left(ALL); // those left are asked again, under where the pointer may be
    showToast(t(actionErrorKey(error)), 'error');
  };

  return (
    <>
      {/* Always there, so that what appears in it is announced; it takes no room while empty. */}
      <div ref={area} tabIndex={-1} aria-live="polite" className="grid w-full shrink-0 grid-cols-1 rounded-cozy empty:absolute focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand" {...keptFocus}>
        {current && !targeting && (
          <div role="region" aria-label={t('effectPrompt.label')} className={`rounded-cozy border border-brand/40 bg-parchment/95 px-3 py-2 text-sm text-ink shadow-md ${className}`}>
            <EffectQuestion key={current.key} messageId={current.messageId} prompt={current.prompt} onAnswer={(use, event) => void press(current.messageId, current.prompt, use, event)} />
            {waiting.length > 1 && (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-moss-green/20 pt-2">
                <p className="text-xs text-ink-muted">{t('effectPrompt.more', { count: waiting.length - 1 })}</p>
                <button type="button" onKeyDown={ignoreHeldKey} onClick={(e) => void declineAll(e)} className={DECLINE_BUTTON}>{t('effectPrompt.declineAll', { total: waiting.length })}</button>
              </div>
            )}
          </div>
        )}
      </div>
      {toastElement}
    </>
  );
}

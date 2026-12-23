// ============================================
// The questions of items that fired and wait for a yes (zustand).
//
// `take` fills it with the cards the server lists on joining
// (`action.pendingSaves`), so a question from before a reload is asked again;
// `apply` follows each new or changed card of the chat. An answer is kept
// here as the server gave it: the card is sent again only to readers it
// changed for, and one that had closed already is not. The notice over the
// map (EffectPrompt) and the card's own buttons answer through `answer`, and
// the notice declines several in one press through `declineEach`.
// ============================================

import { create } from 'zustand';
import { actionsService } from '@/services/actions.service';
import { actionErrorKey } from '@/utils/actionTargeting';
import type { ActionCardPrompt, ActionCardView, PendingSaveCard, PromptAnswerAck } from '@/types/actions';

/** How a question stands for this reader; `answered` when another's answer came first and is not known yet, `refused` when it is not theirs to answer. */
export interface PromptStanding { status: ActionCardPrompt['status'] | 'answered' | 'refused'; reason?: ActionCardPrompt['reason'] }

interface EffectPromptState {
  /** The cards with a question open, oldest first. */
  entries: { messageId: string; prompts: ActionCardPrompt[] }[];
  /** What the server answered, by `promptKey`. */
  answers: Record<string, PromptStanding>;
  /** The answers on their way, by `promptKey`. */
  sending: Record<string, true>;
  take: (cards: PendingSaveCard[]) => void;
  apply: (messageId: string, metadata: unknown) => void;
  answer: (messageId: string, promptId: string, use: boolean) => Promise<PromptAnswerAck>;
  /**
   * Declines these questions one after another, passing over any that is no
   * longer open or is being answered. Stops at the first that could not be
   * answered and can be pressed again, and gives the error; null when done.
   */
  declineEach: (questions: readonly { messageId: string; promptId: string }[]) => Promise<string | null>;
  clear: () => void;
}

/** Between one answer and the next of `declineEach`: the server takes 10 a second. */
const DECLINE_PACE_MS = 120;

/** The server's words for "not yours to answer": the character changed hands, the question is not there for this reader, or they only watch. */
const NOT_THEIRS = ['Not your token', 'Ação não encontrada.', 'Espectadores não podem usar ações.'];

export const promptKey = (messageId: string, promptId: string) => `${messageId}:${promptId}`;

/** How a question stands: as its card says, else as it was answered here; one still open on an undone card is closed. */
export function promptStanding(prompt: ActionCardPrompt, answered: PromptStanding | undefined, cardUndone = false): PromptStanding {
  if (prompt.status !== 'open') return { status: prompt.status, reason: prompt.reason };
  if (answered) return answered;
  return cardUndone ? { status: 'closed', reason: 'undone' } : { status: 'open' };
}

function openPrompts(metadata: unknown): ActionCardPrompt[] {
  const card = metadata as ActionCardView | null;
  if (!card || card.kind !== 'action' || card.undoneAt || !Array.isArray(card.prompts)) return [];
  return card.prompts.filter((p) => p.status === 'open');
}

export const useEffectPromptStore = create<EffectPromptState>((set, get) => ({
  entries: [],
  answers: {},
  sending: {},

  take: (cards) => set({ entries: cards.map(({ messageId, card }) => ({ messageId, prompts: openPrompts(card) })).filter((e) => e.prompts.length > 0) }),

  apply: (messageId, metadata) =>
    set((state) => {
      const prompts = openPrompts(metadata);
      const at = state.entries.findIndex((e) => e.messageId === messageId);
      if (at < 0) return prompts.length > 0 ? { entries: [...state.entries, { messageId, prompts }] } : state;
      if (prompts.length === 0) return { entries: state.entries.filter((_, i) => i !== at) };
      return { entries: state.entries.map((e, i) => (i === at ? { messageId, prompts } : e)) };
    }),

  answer: async (messageId, promptId, use) => {
    const key = promptKey(messageId, promptId);
    set((state) => ({ sending: { ...state.sending, [key]: true } }));
    let ack: PromptAnswerAck | undefined;
    try {
      ack = await actionsService.answerEffect(messageId, promptId, use);
      return ack;
    } finally {
      const standing: PromptStanding | undefined = ack?.ok ? { status: ack.status, reason: ack.reason }
        : ack && actionErrorKey(ack.error) === 'actionBar.errors.alreadyAnswered' ? { status: 'answered' }
        : ack && NOT_THEIRS.includes(ack.error) ? { status: 'refused' }
        // No answer, or no connection: it can be pressed again.
        : undefined;
      set((state) => {
        const { [key]: _sent, ...sending } = state.sending;
        return { sending, ...(standing ? { answers: { ...state.answers, [key]: standing } } : {}) };
      });
    }
  },

  declineEach: async (questions) => {
    let sent = 0;
    for (const { messageId, promptId } of questions) {
      if (sent > 0) await new Promise((resolve) => setTimeout(resolve, DECLINE_PACE_MS));
      const key = promptKey(messageId, promptId);
      const { entries, answers, sending, answer } = get();
      const prompt = entries.find((e) => e.messageId === messageId)?.prompts.find((p) => p.id === promptId);
      if (!prompt || sending[key] || promptStanding(prompt, answers[key]).status !== 'open') continue;
      sent += 1;
      const ack = await answer(messageId, promptId, false);
      if (!ack.ok && promptStanding(prompt, get().answers[key]).status === 'open') return ack.error;
    }
    return null;
  },

  clear: () => set({ entries: [], answers: {}, sending: {} }),
}));

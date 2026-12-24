// ============================================
// The action bar's pick, as the map reads it (zustand).
//
// An action is picked first (`begin`), then the map asks for its targets:
//   • one target: a click on a token calls `resolvePending(tokenId)`;
//   • several (rays, or up to N creatures): each click calls `pickTarget`,
//     and Enter or the hint's Confirm calls `confirmPending`;
//   • an area: the template follows the pointer (`setAreaAim`), and a click
//     places it and resolves (`placeArea`); a tap only aims, and the hint's
//     Confirm resolves.
// Self-reach actions with no area and no target list resolve at once, unless
// an item effect can be chosen for them: those wait for Confirm. The
// targeting logic lives here and in utils/actionTargeting.ts; the map only
// reads `pending` and calls these.
// ============================================

import { create } from 'zustand';
import type { CharacterHpInfo } from '@/utils/characterHp';
import type { Token } from '@/types';
import { actionsService } from '@/services/actions.service';
import { AIM_THE_AREA, BUSY, PICK_A_TARGET, PICK_EVERY_RAY, centredOnCaster } from '@/utils/actionTargeting';
import type { Pt } from '@/utils/aoeGeometry';
import { healDoubt, type HealDoubt } from '@/utils/healDoubt';
import { useGameStore } from './gameStore';
import type { ActionAreaPlacement, ActionOption, ActionRequest, ActionRiderChoice, ActionRollMode } from '@/types/actions';

export { PICK_EVERY_RAY };

export interface PendingAction {
  actorTokenId: string;
  option: ActionOption;
  slotLevel?: number;
  grip?: 'one' | 'two';
  /** Features added to a weapon attack, chosen while the target is picked (a slot rider carries its slot level). */
  riders?: ActionRiderChoice[];
  /** The limited item effects chosen for it, by key, while the target is picked. */
  itemEffects?: string[];
  /** A feature that heals from a pool (Lay on Hands): how much to spend. */
  amount?: number;
  /** The tokens picked so far, in order, for an action with several targets (a ray may repeat one). */
  picked: string[];
  /** Where an area action is aimed, in map pixels; null until it is. */
  area: ActionAreaPlacement | null;
  /** The player moves the token before picking the target: the map takes clicks as it does with nothing picked. */
  moving?: true;
}

/** A heal that looks like a mistake, asked about before it goes (utils/healDoubt.ts); `go` sends it. */
export interface HealAsk { name: string; why: HealDoubt; go: () => void }

/** How many item effects one action takes; the server refuses more. */
export const MAX_ITEM_EFFECTS = 10;

export interface ResolveResult { ok: boolean; error?: string; code?: string }

interface ActionState {
  pending: PendingAction | null;
  mode: ActionRollMode;
  /** The request the server held back until the player agrees to drop their concentration (Task 8's dialog reads it). */
  concentrationConfirm: ActionRequest | null;
  /** The last refusal, for a toast; `seq` makes a repeat of the same text a new event. */
  lastError: { message: string; seq: number } | null;
  healAsk: HealAsk | null;
  begin: (p: Omit<PendingAction, 'picked' | 'area' | 'moving'>) => void;
  /** Keep the action, with all that was chosen for it, while its token is moved. */
  moveFirst: () => void;
  /** Back to picking the target, after the move. */
  pickAgain: () => void;
  /** Turn a rider of the pending weapon attack on (with its slot level, if it spends one) or off. */
  setRider: (rider: ActionRiderChoice, on: boolean) => void;
  /** Turn a limited item effect of the pending action on or off. */
  setItemEffect: (key: string, on: boolean) => void;
  /** The actor's options as listed now: item effects chosen that left the pending one are no longer chosen. */
  relisted: (options: ActionOption[]) => void;
  cancel: () => void;
  setMode: (m: ActionRollMode) => void;
  resolvePending: (targetTokenId?: string) => Promise<ResolveResult>;
  /** Add a token to a several-target pick, up to the count; with distinct targets a second click takes it off. Never sends. */
  pickTarget: (tokenId: string) => void;
  /** Take the last pick back (Backspace). */
  unpickLast: () => void;
  /** Send a several-target pick or an aimed area; refused here when it is not complete. */
  confirmPending: () => Promise<ResolveResult>;
  /** Aim an area action at a map point, without sending. */
  setAreaAim: (p: Pt) => void;
  /** Aim an area action at a map point and resolve it (a click). */
  placeArea: (p: Pt) => Promise<ResolveResult>;
  confirmConcentration: () => Promise<ResolveResult>;
  /** A refusal from another bar request (a recharge roll), shown as the same toast. */
  report: (error: string) => void;
}

/** How many targets the pick is for: the option's count, plus its per-slot extra for each slot above the spell's level. */
export function targetsNeeded(pending: Pick<PendingAction, 'option' | 'slotLevel'>): number {
  const t = pending.option.targeting;
  if (t?.kind !== 'multi') return 1;
  const above = Math.max(0, (pending.slotLevel ?? 0) - (pending.option.spellLevel ?? 0));
  return t.count + (t.perSlot ?? 0) * above;
}

/** Whether an item effect can be chosen for the action: it is then never sent as it is picked. */
export function choosesItems(option: ActionOption): boolean {
  return option.itemOptions?.some((o) => o.usesLeft !== 0) ?? false;
}

/** Whether the action is aimed at nobody: a self action with no area and no target list (a draining touch reads "self" but attacks someone). */
function aimedAtNobody(option: ActionOption): boolean {
  const kind = option.targeting?.kind;
  // A feature aimed at no one (Rage, Second Wind, Action Surge) has no reach, nor an item whose use only says something.
  if ((option.resolution === 'feature' || option.resolution === 'item') && !option.reach) return true;
  return option.reach?.kind === 'self' && kind !== 'area' && kind !== 'multi' && option.resolution !== 'attack';
}

/** A cast or posted action, sent as it is picked: it names no target. One that helps someone (Bless) is aimed. */
const castWithoutTarget = (option: ActionOption) => !option.targeting && option.reach?.kind !== 'self' && (option.resolution === 'cast' || option.resolution === 'post');

/** Whether `begin` sends the action itself. */
const resolvesAtOnce = (option: ActionOption) => aimedAtNobody(option) && !choosesItems(option);

/** Whether the action waits for Confirm alone: it has no target, only item effects to choose. */
export function confirmsOnly(option: ActionOption): boolean {
  return choosesItems(option) && (aimedAtNobody(option) || castWithoutTarget(option));
}

/** Whether the bar sends the action as it is picked, beside those `begin` sends. */
export const sentWhenPicked = (option: ActionOption): boolean => castWithoutTarget(option) && !choosesItems(option);

/**
 * Whether picking the action leaves a step to back out of, a target to choose
 * or an area to confirm, before anything is sent. A spell that is only cast,
 * or a posted action, is sent as it is picked.
 */
export function waitsForTarget(option: ActionOption): boolean {
  return !sentWhenPicked(option) && !resolvesAtOnce(option);
}

/**
 * Picks an action for a token, sending at once the ones that name no target.
 * A heal of oneself sent so has no step to back out of, so it asks first when
 * it looks like a mistake; `hp` is the actor's as this viewer sees it.
 */
export function pickAction(
  actor: Pick<Token, 'id' | 'name' | 'disposition'>, option: ActionOption, hp: CharacterHpInfo | null, extra: Partial<Pick<PendingAction, 'slotLevel' | 'grip' | 'amount'>> = {},
): void {
  const go = () => {
    const store = useActionStore.getState();
    store.begin({ actorTokenId: actor.id, option, ...extra });
    if (sentWhenPicked(option)) void store.resolvePending();
  };
  const why = waitsForTarget(option) ? null : healDoubt(option, actor, actor, hp);
  if (why) useActionStore.setState({ healAsk: { name: actor.name, why, go } });
  else go();
}

let errorSeq = 0;
/** Which pick is waiting: each `begin` is another. */
let pickNo = 0;
/** The request out, and the pick it was sent for; none for the answer to a concentration question. */
let inFlight: { pick: number | null; asked: string } | null = null;

export const useActionStore = create<ActionState>((set, get) => {
  /**
   * One request at a time. The second press of a double click, for the same
   * pick or asking the same, says nothing; anything else is refused aloud. An
   * action sent as it is picked has nothing left to wait for, and is let go.
   */
  function busy(request: ActionRequest, out: { pick: number | null; asked: string }): ResolveResult {
    const { pending } = get();
    if (pending && out.pick !== pickNo && !waitsForTarget(pending.option)) set({ pending: null });
    if (out.pick === pickNo || out.asked === JSON.stringify(request)) return { ok: false, error: BUSY };
    return refuseLocally(BUSY);
  }

  /**
   * Send a request and file the answer: refusals go to `lastError`, the
   * concentration question to its confirm. Only the pick it was sent for is
   * cleared by it, not one made while it was out.
   */
  async function send(request: ActionRequest, pick: number | null = pickNo): Promise<ResolveResult> {
    if (inFlight) return busy(request, inFlight);
    inFlight = { pick, asked: JSON.stringify(request) };
    let answer;
    try {
      answer = await actionsService.resolve(request);
    } finally {
      inFlight = null;
    }
    const cleared = pick === pickNo ? { pending: null } : {};
    if (answer.ok) {
      set({ ...cleared, concentrationConfirm: null });
      return { ok: true };
    }
    if (answer.code === 'needs-concentration-confirm') {
      set({ ...cleared, concentrationConfirm: request });
    } else {
      // A refusal keeps the pick (try another target or spot); an action aimed at nobody has nothing to retry.
      const pending = get().pending;
      const keep = pending !== null && !resolvesAtOnce(pending.option);
      set({ ...(keep ? {} : cleared), concentrationConfirm: null, lastError: { message: answer.error ?? '', seq: ++errorSeq } });
    }
    return { ok: false, error: answer.error, code: answer.code };
  }

  /** Refuse here, before the server is asked, with a toast. */
  function refuseLocally(error: string): ResolveResult {
    set({ lastError: { message: error, seq: ++errorSeq } });
    return { ok: false, error };
  }

  /** The request for the pending action, with what it is aimed at. */
  function requestFor(pending: PendingAction, aimedAt: Pick<ActionRequest, 'targetTokenId' | 'targetTokenIds' | 'area'>): ActionRequest | null {
    const mapId = useGameStore.getState().tokensMapId;
    if (!mapId) return null;
    return {
      mapId,
      actorTokenId: pending.actorTokenId,
      actionId: pending.option.id,
      ...aimedAt,
      mode: get().mode,
      ...(pending.slotLevel !== undefined ? { slotLevel: pending.slotLevel } : {}),
      ...(pending.grip !== undefined ? { grip: pending.grip } : {}),
      ...(pending.riders && pending.riders.length > 0 ? { riders: pending.riders.map((r) => ({ ...r })) } : {}),
      ...(pending.itemEffects && pending.itemEffects.length > 0 ? { itemEffects: [...pending.itemEffects] } : {}),
      ...(pending.amount !== undefined ? { amount: pending.amount } : {}),
      ...(pending.option.active ? { end: true as const } : {}),
    };
  }

  return {
    pending: null,
    mode: 'normal',
    concentrationConfirm: null,
    lastError: null,
    healAsk: null,

    moveFirst: () => set((s) => (s.pending ? { pending: { ...s.pending, moving: true } } : s)),
    pickAgain: () => {
      const pending = get().pending;
      if (!pending?.moving) return;
      const { moving: _moving, ...rest } = pending;
      set({ pending: rest });
    },

    begin: (p) => {
      // An area centred on its caster is aimed already: where the pointer is does not move it.
      const area = centredOnCaster(p.option) ? { anchor: { x: 0, y: 0 } } : null;
      pickNo += 1;
      set({ pending: { ...p, picked: [], area }, concentrationConfirm: null });
      if (resolvesAtOnce(p.option)) void get().resolvePending();
    },

    cancel: () => set({ pending: null, concentrationConfirm: null, healAsk: null }),

    setRider: (rider, on) => {
      const pending = get().pending;
      if (!pending) return;
      const others = (pending.riders ?? []).filter((r) => r.featureId !== rider.featureId);
      set({ pending: { ...pending, riders: on ? [...others, rider] : others } });
    },

    setItemEffect: (key, on) => {
      const pending = get().pending;
      if (!pending) return;
      const others = (pending.itemEffects ?? []).filter((k) => k !== key);
      if (on && others.length >= MAX_ITEM_EFFECTS) return;
      set({ pending: { ...pending, itemEffects: on ? [...others, key] : others } });
    },

    relisted: (options) => {
      const pending = get().pending;
      const chosen = pending?.itemEffects ?? [];
      const listed = options.find((o) => o.id === pending?.option.id);
      if (!pending || !listed || chosen.length === 0) return;
      const itemEffects = chosen.filter((key) => listed.itemOptions?.some((o) => o.key === key));
      if (itemEffects.length < chosen.length) set({ pending: { ...pending, itemEffects } });
    },

    report: (error) => { refuseLocally(error); },

    setMode: (mode) => set({ mode }),

    resolvePending: async (targetTokenId) => {
      const { pending } = get();
      // A click on a token is no Confirm: the action has no target.
      if (pending && targetTokenId !== undefined && confirmsOnly(pending.option)) return { ok: false, error: 'Nothing to aim' };
      const request = pending && requestFor(pending, targetTokenId !== undefined ? { targetTokenId } : {});
      if (!request) return { ok: false, error: 'Nothing to resolve' };
      return send(request);
    },

    pickTarget: (tokenId) => {
      const pending = get().pending;
      const targeting = pending?.option.targeting;
      if (!pending || targeting?.kind !== 'multi') return;
      if (targeting.distinct && pending.picked.includes(tokenId)) {
        set({ pending: { ...pending, picked: pending.picked.filter((id) => id !== tokenId) } });
        return;
      }
      if (pending.picked.length >= targetsNeeded(pending)) return;
      set({ pending: { ...pending, picked: [...pending.picked, tokenId] } });
    },

    unpickLast: () => {
      const pending = get().pending;
      if (!pending || pending.picked.length === 0) return;
      set({ pending: { ...pending, picked: pending.picked.slice(0, -1) } });
    },

    confirmPending: async () => {
      const pending = get().pending;
      if (!pending) return { ok: false, error: 'Nothing to resolve' };
      const targeting = pending.option.targeting;
      let aimedAt: Pick<ActionRequest, 'targetTokenIds' | 'area'>;
      if (targeting?.kind === 'area') {
        if (!pending.area) return refuseLocally(AIM_THE_AREA);
        aimedAt = { area: pending.area };
      } else if (targeting?.kind === 'multi') {
        // Rays need one target each; distinct targets are one up to the count.
        if (!targeting.distinct && pending.picked.length !== targetsNeeded(pending)) return refuseLocally(PICK_EVERY_RAY);
        if (pending.picked.length === 0) return refuseLocally(PICK_A_TARGET);
        aimedAt = { targetTokenIds: [...pending.picked] };
      } else if (confirmsOnly(pending.option)) {
        aimedAt = {};
      } else {
        return { ok: false, error: 'Nothing to confirm' };
      }
      const request = requestFor(pending, aimedAt);
      if (!request) return { ok: false, error: 'Nothing to resolve' };
      return send(request);
    },

    setAreaAim: (p) => {
      const pending = get().pending;
      const targeting = pending?.option.targeting;
      if (!pending || targeting?.kind !== 'area') return;
      // A template that leaves the caster turns towards the point; one at a point is centred there.
      const turns = targeting.origin === 'self' && (targeting.area.shape === 'cone' || targeting.area.shape === 'line');
      const area: ActionAreaPlacement = turns ? { anchor: { ...p }, aim: { ...p } } : { anchor: { ...p } };
      set({ pending: { ...pending, area } });
    },

    placeArea: async (p) => {
      get().setAreaAim(p);
      return get().confirmPending();
    },

    confirmConcentration: async () => {
      const request = get().concentrationConfirm;
      if (!request) return { ok: false, error: 'Nothing to confirm' };
      return send({ ...request, replaceConcentration: true }, null);
    },
  };
});

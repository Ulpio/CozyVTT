// ============================================
// The features a weapon attack can add to its hit (Sneak Attack, Divine
// Smite), ticked while the target is picked. One that spends a spell slot
// asks which, among the circles the caster still has a free slot in. What is
// ticked goes in the pending action (actionStore.setRider) and from there in
// the request; the server rolls it, and only on a hit.
//
// The limited effects of the actor's items stand in the same group, for a
// spell too: each as its sentence, with the uses left. One that cannot be used
// now, a feature or an item, says why in text, as the others do once as many as an action takes are
// ticked.
// ============================================

import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { MAX_ITEM_EFFECTS, useActionStore } from '@/stores/actionStore';
import { describeEffect } from '@/utils/itemEffectText';
import { sharesCharges } from '@/utils/itemEffects';
import type { ActionCombatTurn, ActionFeatureRider, ActionItemOption, ActionOption } from '@/types/actions';
import type { FifthEditionSpellSlots } from '@/types/game-systems';
import { riderGate } from './turnGate';

const CIRCLES = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

/** The circles with a slot left to spend. */
export function freeCircles(slots: Partial<FifthEditionSpellSlots> | undefined): number[] {
  return CIRCLES.filter((level) => {
    const slot = slots?.[String(level) as keyof FifthEditionSpellSlots];
    return slot !== undefined && slot.total - slot.expended > 0;
  });
}

interface RiderTogglesProps {
  riders: ActionFeatureRider[];
  itemOptions?: ActionItemOption[];
  /** The spell of an item being cast, which may spend the same charges as its effects. */
  casting?: ActionOption;
  slots: Partial<FifthEditionSpellSlots> | undefined;
  combat?: ActionCombatTurn;
}

export default function RiderToggles({ riders, itemOptions = [], casting, slots, combat }: RiderTogglesProps) {
  const { t } = useTranslation();
  const pendingRiders = useActionStore((s) => s.pending?.riders);
  const chosenItems = useActionStore((s) => s.pending?.itemEffects) ?? [];
  const chosen = pendingRiders ?? [];
  const circles = freeCircles(slots);
  const whyId = useId();
  /** The charges of the item that what is ticked, and the spell being cast, already take. */
  const taken = (itemId: string) => itemOptions.filter((o) => chosenItems.includes(o.key) && sharesCharges(o.effect.limit) && itemOf(o) === itemId).length
    + (casting?.source?.itemId === itemId && casting.effects?.some(({ effect }) => sharesCharges(effect.limit)) ? casting.chargeCost ?? 0 : 0);

  return (
    <div role="group" aria-label={t(riders.length > 0 ? 'actionBar.riders.label' : 'actionBar.itemOptions')} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
      {riders.map((rider) => {
        const pick = chosen.find((r) => r.featureId === rider.featureId);
        const noSlot = rider.slot === true && circles.length === 0;
        const why = riderGate(rider, combat, t) ?? (noSlot ? t('actionBar.riders.noSlot') : undefined);
        return (
          <span key={rider.featureId} className="inline-flex items-center gap-1.5">
            <label className={`inline-flex items-center gap-1.5 ${why ? 'cursor-not-allowed text-ink-muted' : ''}`}>
              <input
                type="checkbox"
                checked={pick !== undefined}
                disabled={why !== undefined}
                aria-describedby={why ? `${whyId}-${rider.featureId}` : undefined}
                onChange={(e) => useActionStore.getState().setRider(
                  rider.slot ? { featureId: rider.featureId, slotLevel: circles[0] } : { featureId: rider.featureId },
                  e.target.checked,
                )}
              />
              {t('actionBar.riders.with', { name: rider.name })}
            </label>
            {why && <span id={`${whyId}-${rider.featureId}`} className="font-semibold text-ink-muted">{why}</span>}
            {rider.slot && pick && (
              <select
                aria-label={t('actionBar.riders.slotFor', { name: rider.name })}
                value={pick.slotLevel}
                onChange={(e) => useActionStore.getState().setRider({ featureId: rider.featureId, slotLevel: Number(e.target.value) }, true)}
                className="min-h-8 rounded-cozy border border-moss-green/30 bg-paper/60 px-1 text-sm"
              >
                {circles.map((level) => <option key={level} value={level}>{t('actionBar.circle', { level })}</option>)}
              </select>
            )}
          </span>
        );
      })}
      {itemOptions.map((option) => (
        <ItemOptionToggle key={option.key} option={option} picked={chosenItems.includes(option.key)} taken={sharesCharges(option.effect.limit) ? taken(itemOf(option)) : 0} full={chosenItems.length >= MAX_ITEM_EFFECTS} combat={combat} />
      ))}
    </div>
  );
}

/** The inventory entry an effect is of: its key is `item:<entry>:<effect>`. */
const itemOf = ({ key }: ActionItemOption): string => key.slice('item:'.length, key.lastIndexOf(':'));

function ItemOptionToggle({ option, picked, taken, full, combat }: { option: ActionItemOption; picked: boolean; taken: number; full: boolean; combat?: ActionCombatTurn }) {
  const { t } = useTranslation();
  const { key, itemName, effect, usesLeft } = option;
  const max = effect.limit.kind === 'charges' ? effect.limit.max : 1;
  // Once a turn is the turn's to refuse, in its own words.
  const uses = usesLeft === null || effect.limit.kind === 'oncePerTurn' ? undefined : { left: picked ? usesLeft : usesLeft - taken, max };
  const why = riderGate({ featureId: key, uses }, combat, t) ?? (full && !picked ? t('actionBar.itemLimit', { max: MAX_ITEM_EFFECTS }) : undefined);
  return (
    // One that ran out while ticked can still be unticked.
    <label className={`inline-flex min-w-0 items-center gap-2 pointer-coarse:min-h-11 ${why && !picked ? 'cursor-not-allowed text-ink-muted' : ''}`}>
      <input
        type="checkbox"
        className="shrink-0"
        checked={picked}
        disabled={why !== undefined && !picked}
        onChange={(e) => useActionStore.getState().setItemEffect(key, e.target.checked)}
      />
      <span className="min-w-0 wrap-break-word">
        <span className="font-semibold">{itemName}</span>: {describeEffect(effect, t)}
        {effect.limit.kind === 'charges' && usesLeft !== null && <> {t(sharesCharges(effect.limit) ? 'inventoryPanel.itemCharges' : 'inventoryPanel.charges', { left: usesLeft, max })}</>}
        {why && <span className="font-semibold"> · {why}</span>}
      </span>
    </label>
  );
}

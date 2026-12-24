// ============================================
// The spell menu: cantrips first, then each circle with its free/total slots.
// A leveled spell asks the circle to cast it at, right after its own button:
// only circles from its own level up that have a free slot can be chosen. The
// question takes the keyboard and is scrolled into view; Esc, or the spell
// pressed again, closes it. With one circle to choose it is skipped, unless
// the spell would be sent at once: a slip must not spend a slot, nor may the
// second click of a double click that lands on a circle. The slots are the caster's
// own sheet's; without them (a sheet not read yet, or one with no slots) a
// leveled spell cannot be cast from here, as the server would refuse it.
//
// Above them all, the spells already cast that go on: the attack one makes
// again, and the end of each.
// ============================================

import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { ActionOption } from '@/types/actions';
import type { FifthEditionSpellSlots } from '@/types/game-systems';
import ActionButton from './ActionButton';
import { SpellIcon } from './ActionIcon';
import { spellDetail } from './optionDetail';
import { waitsForTarget } from '@/stores/actionStore';
import { spellSlugOf } from '@/utils/actionIcons';

export type SlotsByCircle = Partial<FifthEditionSpellSlots> | undefined;

interface SpellMenuProps {
  spells: ActionOption[];
  slots: SlotsByCircle;
  /** Cast `option`, at `slotLevel` when it is a leveled spell. */
  onCast: (option: ActionOption, slotLevel?: number) => void;
  /** Why a spell cannot be cast now (the turn), if it cannot. */
  gate?: (option: ActionOption) => string | undefined;
}

const CIRCLES = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

const slotsOf = (slots: SlotsByCircle, level: number) => {
  const slot = slots?.[String(level) as keyof FifthEditionSpellSlots];
  return { total: slot?.total ?? 0, free: Math.max(0, (slot?.total ?? 0) - (slot?.expended ?? 0)) };
};

/** The circles a spell of `level` may be cast at, from its own up: those the caster has slots in. */
function castCircles(slots: SlotsByCircle, level: number): number[] {
  if (!slots) return [];
  return CIRCLES.filter((circle) => circle >= level && slotsOf(slots, circle).total > 0);
}

/** How long after the question opens a press on a circle is taken as meant for what was there before. */
const SETTLE_MS = 400;

export default function SpellMenu({ spells, slots, onCast, gate }: SpellMenuProps) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState<ActionOption | null>(null);
  const question = useRef<HTMLDivElement>(null);
  const openedAt = useRef(0);

  useEffect(() => {
    if (!asking) return;
    question.current?.querySelector<HTMLElement>('button:not(:disabled):not([aria-disabled="true"])')?.focus({ preventScroll: true });
    question.current?.scrollIntoView?.({ block: 'nearest' });
  }, [asking]);

  const press = (spell: ActionOption, e: MouseEvent) => {
    const level = spell.spellLevel ?? 0;
    if (level === 0) return onCast(spell);
    // The second click of a double click does not close what the first opened.
    if (asking?.id === spell.id) return e.detail > 1 ? undefined : setAsking(null);
    const free = castCircles(slots, level).filter((circle) => slotsOf(slots, circle).free > 0);
    if (free.length === 1 && waitsForTarget(spell)) return onCast(spell, free[0]);
    // eslint-disable-next-line react-hooks/purity -- runs on a press only; the rule takes it for render code because `spellButton` is called while rendering
    openedAt.current = performance.now();
    setAsking(spell);
  };

  const choose = (spell: ActionOption, circle: number, e: MouseEvent) => {
    // A pointer's press only: one from the keyboard has no click count, and a held Enter is refused below.
    // eslint-disable-next-line react-hooks/purity -- runs on a press only; the rule takes it for render code because `spellButton` is called while rendering
    if (e.detail > 1 || (e.detail === 1 && performance.now() - openedAt.current < SETTLE_MS)) return;
    onCast(spell, circle);
    setAsking(null);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!asking) return;
    if (e.key === 'Escape') {
      // The sheet the bar is in, and the map, are not to take the same press.
      e.preventDefault();
      e.stopPropagation();
      // Back to the spell's own button, which the question stands after.
      (question.current?.previousElementSibling as HTMLElement | null)?.focus({ preventScroll: true });
      setAsking(null);
    } else if (e.key === 'Enter' && e.repeat) {
      // The Enter still held from choosing the spell does not choose the circle.
      e.preventDefault();
    }
  };

  // What the spells already cast still offer: nothing here is cast, so no circle is asked.
  const inForce = spells.filter((s) => s.again || s.active);
  const castable = spells.filter((s) => !s.again && !s.active);
  const cantrips = castable.filter((s) => !s.spellLevel);
  const circles = CIRCLES.filter((level) => slotsOf(slots, level).total > 0 || castable.some((s) => s.spellLevel === level));

  const inForceButton = (spell: ActionOption) => {
    const why = gate?.(spell);
    return (
      <ActionButton
        key={spell.id}
        menu={spell.active === true}
        disabled={why !== undefined}
        title={why}
        detail={spell.again && [spellDetail(spell, t), t('actionBar.spellAgain', { level: spell.again.slotLevel })].filter(Boolean).join(' · ')}
        // The second click of a double click that made it appear does not end it.
        onClick={(e) => { if (!spell.active || e.detail <= 1) onCast(spell); }}
      >
        <span className="flex min-w-0 items-center gap-1.5"><SpellIcon spell={spell} slug={undefined} /><span className="min-w-0 truncate">{spell.active ? t('actionBar.endFeature', { name: spell.name }) : spell.name}</span></span>
      </ActionButton>
    );
  };

  const spellButton = (spell: ActionOption) => {
    const level = spell.spellLevel ?? 0;
    const free = level === 0 || castCircles(slots, level).some((circle) => slotsOf(slots, circle).free > 0);
    const why = gate?.(spell) ?? (free ? undefined : t('actionBar.riders.noSlot'));
    return (
      <Fragment key={spell.id}>
        <ActionButton
          disabled={why !== undefined}
          title={why}
          pressed={asking?.id === spell.id}
          detail={spellDetail(spell, t)}
          onClick={(e) => press(spell, e)}
        >
          <span className="flex min-w-0 items-center gap-1.5"><SpellIcon spell={spell} slug={spellSlugOf(spell.id)} /><span className="min-w-0 truncate">{spell.name}</span></span>
        </ActionButton>
        {asking?.id === spell.id && (
          <div ref={question} role="group" aria-label={t('actionBar.castAt', { name: spell.name })} className="flex basis-full flex-wrap items-center gap-1.5 rounded-cozy border border-brand/40 bg-brand/10 p-2">
            <span className="text-sm text-ink">{t('actionBar.castAt', { name: spell.name })}</span>
            {castCircles(slots, level).map((circle) => {
              const { total, free: left } = slotsOf(slots, circle);
              return (
                <ActionButton key={circle} menu disabled={left === 0} title={left === 0 ? t('actionBar.riders.noSlot') : undefined} onClick={(e) => choose(spell, circle, e)}>
                  {t('actionBar.circleOption', { level: circle, free: left, total })}
                </ActionButton>
              );
            })}
          </div>
        )}
      </Fragment>
    );
  };

  if (spells.length === 0) return <p className="text-sm text-ink-muted">{t('actionBar.noSpells')}</p>;

  return (
    <div className="space-y-2" onKeyDown={onKeyDown}>
      {inForce.length > 0 && (
        <section>
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-warm-gray">{t('actionBar.spellsInForce')}</h3>
          <div className="flex flex-wrap gap-1.5">{inForce.map(inForceButton)}</div>
        </section>
      )}
      {cantrips.length > 0 && (
        <section>
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-warm-gray">{t('actionBar.cantrips')}</h3>
          <div className="flex flex-wrap gap-1.5">{cantrips.map(spellButton)}</div>
        </section>
      )}
      {circles.map((level) => {
        const { total, free } = slotsOf(slots, level);
        const here = castable.filter((s) => s.spellLevel === level);
        return (
          <section key={level}>
            <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-warm-gray">
              {total > 0 ? t('actionBar.circleSlots', { level, free, total }) : t('actionBar.circle', { level })}
            </h3>
            <div className="flex flex-wrap gap-1.5">{here.map(spellButton)}</div>
          </section>
        );
      })}
    </div>
  );
}

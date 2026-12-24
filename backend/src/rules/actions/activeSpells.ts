/**
 * Spells in force on their caster beside the one it concentrates on, kept in
 * the sheet's `activeSpells`: one whose attack is made again on later turns
 * (Spiritual Weapon) is listed as that attack, for no slot and at the level it
 * was cast at, and every one of them as something its caster may end.
 */

import type { FifthEditionCharacterData } from '../../validators/game-systems/fifthEdition.schema';
import type { ActionOption, ResolvedActionSpec } from './catalogue';

export type ActiveSpell = NonNullable<FifthEditionCharacterData['activeSpells']>[number];

/** How many rounds a minute is. */
export const ROUNDS_IN_A_MINUTE = 10;

/** Whether an attack spell goes on after its cast: it lasts minutes or hours, and nothing but its duration holds it (one held by concentration has rules of its own for attacking again). */
export const attackGoesOn = (spell: { level: number; concentration: boolean; duration?: string }): boolean =>
  spell.level > 0 && !spell.concentration && /\d\s*(minuto|hora|minute|hour)/i.test(spell.duration ?? '');

/** The options with those of the spells in force: the attack made again, and the end of each. */
export function withActiveSpells(specs: ResolvedActionSpec[], sheet: FifthEditionCharacterData | null): ResolvedActionSpec[] {
  // One it concentrates on that helps someone is ended the same way.
  const { name, castId } = sheet?.concentratingOn ?? {};
  const held = specs.find((s) => s.boon?.lasts === 'concentration' && s.option.name === name);
  const running: Pick<ActiveSpell, 'id' | 'actionId' | 'name' | 'slotLevel'>[] = [
    ...(name !== undefined && castId !== undefined ? [{ id: castId, actionId: held?.option.id ?? '', name }] : []),
    ...(sheet?.activeSpells ?? []),
  ];
  if (running.length === 0) return specs;
  return [...specs, ...running.flatMap((spell): ResolvedActionSpec[] => {
    const cast = specs.find((s) => s.option.id === spell.actionId);
    const look: Partial<ActionOption> = cast
      ? { school: cast.option.school, icon: cast.option.icon, damageType: cast.option.damageType }
      : {};
    const end: ResolvedActionSpec = {
      option: { ...look, id: `spell-end:${spell.id}`, name: spell.name, group: 'spell', resolution: 'cast', reach: { kind: 'self' }, cost: 'none', active: true },
      damage: [],
      source: 'spell',
      endsSpell: spell.id,
    };
    // Only one that goes on after its cast has an attack to make again, whatever the sheet says.
    if (!cast || !cast.lasts || cast.option.resolution !== 'attack' || spell.slotLevel === undefined) return [end];
    // Where the weapon has got to is not kept, so no distance is measured from the caster.
    const { reach: _reach, castingTime: _castingTime, itemOptions: _itemOptions, ...option } = cast.option;
    const { lasts: _lasts, ...rest } = cast;
    const again: ResolvedActionSpec = {
      ...rest,
      option: { ...option, id: `spell-again:${spell.id}`, again: { slotLevel: spell.slotLevel } },
      castAgain: { id: spell.id, slotLevel: spell.slotLevel },
    };
    return [again, end];
  })];
}

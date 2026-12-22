// ============================================
// The small print under a bar button: what a spell is (its range, whether it
// takes the bonus action or the reaction, whether it is concentration) and
// the numbers of a character's weapon, read from the character's own sheet.
// Only what the option or the sheet carries is said.
// ============================================

import type { TFunction } from 'i18next';
import type { ActionOption } from '@/types/actions';
import type { FifthEditionAttack, FifthEditionInventoryItem } from '@/types/game-systems/fifthEdition';
import { feetToMetresLabel } from '@/utils/turnEconomy';

/** "Bonus action · 18 m · Concentration"; undefined when the option says none of it. */
export function spellDetail(option: ActionOption, t: TFunction): string | undefined {
  const parts: string[] = [];
  if (option.cost === 'bonus') parts.push(t('actionBar.spell.bonus'));
  if (option.cost === 'reaction') parts.push(t('actionBar.spell.reaction'));
  if (option.reach?.kind === 'self') parts.push(t('actionBar.spell.self'));
  if (option.reach?.kind === 'touch') parts.push(t('actionBar.spell.touch'));
  if (option.reach?.kind === 'feet') parts.push(t('actionBar.spell.metres', { metres: feetToMetresLabel(option.reach.normal) }));
  if (option.concentration) parts.push(t('actionBar.spell.concentration'));
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

/** The label of the line that holds a versatile weapon's two-handed dice, as the server reads it. */
const TWO_HANDS = /^duas m[aã]os$/i;

const diceText = (dice: string | undefined, type: string | undefined) => {
  const spaced = dice?.replace(/\s*([+-])\s*/g, ' $1 ').trim();
  return spaced ? [spaced, type].filter(Boolean).join(' ') : null;
};

/**
 * "+4, 1d6 + 2 cortante" for a weapon attack of the sheet. The server names
 * the option by the row's place in `attacks` ("attack:0", "attack:0:thrown");
 * a row whose name is not the option's is a sheet that has moved on since,
 * and says nothing.
 */
export function weaponDetail(option: ActionOption, attacks: FifthEditionAttack[] | undefined, inventory: FifthEditionInventoryItem[]): string | undefined {
  const row = /^attack:(\d+)(:thrown)?$/.exec(option.id);
  const attack = row ? attacks?.[Number(row[1])] : undefined;
  if (!attack || !option.name.startsWith(attack.name)) return undefined;
  const extra = attack.additionalDamage ?? [];
  const inBothHands = !row?.[2] && attack.itemId !== undefined && inventory.some((i) => i.id === attack.itemId && i.slot === 'both');
  const twoHanded = inBothHands ? extra.find((line) => TWO_HANDS.test((line.label ?? '').trim())) : undefined;
  const parts = [
    Number.isFinite(attack.attackBonus) ? `${attack.attackBonus >= 0 ? '+' : ''}${attack.attackBonus}` : null,
    twoHanded ? diceText(twoHanded.damageRoll, twoHanded.damageType) : diceText(attack.damageRoll, attack.damageType),
    ...extra.filter((line) => !TWO_HANDS.test((line.label ?? '').trim())).map((line) => diceText(line.damageRoll, line.damageType)),
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : undefined;
}

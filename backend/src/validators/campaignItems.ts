/**
 * What a GM may save as a campaign library item.
 *
 * Effects are a closed vocabulary (see utils/itemEffects.ts), validated as
 * discriminated unions so an item can never carry a trigger, condition or
 * action the rules engine does not understand. Any invalid input is answered
 * with the one message, ITEM_INPUT_INVALID.
 */

import { z } from 'zod';
import { ABILITIES, ITEM_CHARGES, ITEM_KINDS, RARITIES, sharesCharges, takesBaseWeapon } from '../utils/itemEffects';

export const ITEM_INPUT_INVALID = 'Item inválido.';

const MAX_EFFECTS = 40;
const MAX_NOTE = 1000;
const MAX_TEXT = 120;
/** The longest name an item may have. */
export const ITEM_NAME_MAX = MAX_TEXT;

const text = z.string().trim().min(1).max(MAX_TEXT);
/** A picture of the table's icon folder (a plain file name) or one of the editor's lucide glyphs. */
const ICON_PATTERN = /^(local:[^/\\]{1,100}|lucide:[A-Za-z0-9]{1,40})$/;
const ability = z.enum(ABILITIES);
const DICE_PATTERN = /^\d{1,2}d(4|6|8|10|12|20)(\s*[+-]\s*\d{1,2})?$/;
const dice = z.string().regex(DICE_PATTERN);
/** Healing is fixed ("5", 1..999) or in dice ("1d6+2"). */
const healAmount = z.string().refine((v) => DICE_PATTERN.test(v) || (/^[1-9]\d{0,2}$/.test(v)));
const wearerOr = z.union([z.number().int().min(1).max(40), z.literal('wearer')]);

const bookRef = z.object({ bookId: text, slug: text });

const trigger = z.discriminatedUnion('on', [
  z.object({ on: z.literal('always') }),
  z.object({
    on: z.enum(['attack', 'hit', 'crit']),
    scope: z.enum(['thisWeapon', 'anyWeapon', 'melee', 'ranged', 'rangedWeapon', 'thrown', 'unarmed', 'spell', 'any']),
  }),
  z.object({
    on: z.literal('castSpell'),
    school: text.optional(),
    damageType: text.optional(),
    minLevel: z.number().int().min(0).max(9).optional(),
  }),
  z.object({ on: z.enum(['save', 'takeDamage', 'kill', 'turnStart']) }),
  z.object({ on: z.literal('rest'), rest: z.enum(['short', 'long']) }),
  z.object({ on: z.literal('use'), cost: z.enum(['action', 'bonus', 'reaction']) }),
]);

const condition = z.discriminatedUnion('is', [
  z.object({ is: z.enum(['targetConcentrating', 'selfConcentrating']) }),
  z.object({ is: z.enum(['targetHasCondition', 'selfHasCondition']), condition: text }),
  z.object({ is: z.literal('targetCreatureType'), creatureType: text }),
  z.object({ is: z.literal('selfHp'), band: z.enum(['full', 'belowHalf', 'zero']) }),
  z.object({ is: z.literal('rollMode'), mode: z.enum(['advantage', 'disadvantage']) }),
  z.object({ is: z.literal('targetWithin'), feet: z.number().int().min(0).max(1000) }),
  z.object({ is: z.literal('damageType'), damageType: text }),
]);

const action = z.discriminatedUnion('do', [
  z.object({
    do: z.literal('bonus'),
    to: z.enum(['attack', 'damage', 'ac', 'save', 'spellDc', 'spellAttack', 'skill', 'initiative']),
    amount: z.number().int().min(-10).max(10),
    ability: ability.optional(),
    skill: text.optional(),
  }),
  z.object({ do: z.literal('extraDamage'), dice, damageType: text }),
  z.object({
    do: z.literal('damageDefense'),
    defense: z.enum(['resistance', 'immunity', 'vulnerability']),
    damageType: text,
  }),
  z.object({ do: z.literal('conditionImmunity'), condition: text }),
  z.object({
    do: z.literal('rollMode'),
    mode: z.enum(['advantage', 'disadvantage']),
    on: z.enum(['attack', 'save', 'skill']),
    ability: ability.optional(),
    skill: text.optional(),
  }),
  z.object({
    do: z.literal('applyCondition'),
    condition: text,
    save: z.object({ ability, dc: wearerOr }).optional(),
    rounds: z.number().int().min(1).max(100).optional(),
  }),
  z.object({ do: z.literal('heal'), amount: healAmount, temporary: z.boolean() }),
  z.object({
    do: z.literal('ability'),
    ability,
    mode: z.enum(['set', 'add']),
    value: z.number().int().min(1).max(30),
  }),
  z.object({
    do: z.literal('grantSpell'),
    spell: z.object({ bookId: text, slug: text, name: text }),
    dc: wearerOr.optional(),
    attackBonus: z.union([z.number().int().min(-10).max(30), z.literal('wearer')]).optional(),
    chargeCost: z.number().int().min(0).max(20),
  }),
  z.object({ do: z.literal('speed'), amount: z.number().int().min(-60).max(120) }),
  z.object({ do: z.literal('critImmunity') }),
  z.object({ do: z.literal('critRange'), min: z.union([z.literal(18), z.literal(19)]) }),
  z.object({ do: z.literal('note'), text: z.string().trim().min(1).max(MAX_NOTE) }),
]);

const limit = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('always') }),
  z.object({
    kind: z.literal('charges'),
    max: z.number().int().min(1).max(20),
    recharge: z.enum(['short', 'long', 'none']),
    shared: z.literal(true).optional(),
  }),
  z.object({ kind: z.literal('oncePerTurn') }),
  z.object({ kind: z.literal('oncePerRest'), rest: z.enum(['short', 'long']) }),
]);

const effect = z.object({
  id: z.string().min(1).max(40),
  when: trigger,
  if: z.array(condition).max(10),
  do: action,
  limit,
});

export const CampaignItemInputSchema = z
  .object({
    name: z.string().trim().min(1).max(MAX_TEXT),
    description: z.string().max(4000).default(''),
    kind: z.enum(ITEM_KINDS),
    rarity: z.enum(RARITIES),
    requiresAttunement: z.boolean(),
    icon: z.string().regex(ICON_PATTERN).optional(),
    weight: z.number().min(0).optional(),
    value: z.number().min(0).optional(),
    baseWeaponRef: bookRef.optional(),
    baseArmorRef: bookRef.optional(),
    effects: z.array(effect).max(MAX_EFFECTS),
  })
  .refine((item) => item.baseWeaponRef === undefined || takesBaseWeapon(item.kind), {
    path: ['baseWeaponRef'],
  })
  .refine((item) => item.baseArmorRef === undefined || item.kind === 'armor', {
    path: ['baseArmorRef'],
  })
  // Uses spent are counted by effect id: two effects under one id would share a count.
  .superRefine((item, ctx) => {
    // The count of the item's own charges is no effect's.
    const seen = new Set<string>([ITEM_CHARGES]);
    const [pool] = item.effects.flatMap((e) => (e.limit.kind === 'charges' && sharesCharges(e.limit) ? [e.limit] : []));
    item.effects.forEach((e, index) => {
      if (seen.has(e.id)) ctx.addIssue({ code: 'custom', path: ['effects', index, 'id'], message: ITEM_INPUT_INVALID });
      seen.add(e.id);
      // The item has one set of charges, whichever effect describes it.
      if (e.limit.kind === 'charges' && sharesCharges(e.limit) && (e.limit.max !== pool.max || e.limit.recharge !== pool.recharge)) {
        ctx.addIssue({ code: 'custom', path: ['effects', index, 'limit'], message: ITEM_INPUT_INVALID });
      }
    });
  });

export type CampaignItemInput = z.infer<typeof CampaignItemInputSchema>;

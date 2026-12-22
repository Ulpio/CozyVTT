/**
 * The campaign library's item effects, as the resolver reads them: which are in
 * force on a character, its sheet with the always-on ones applied, and what
 * they do to a saving throw. The rules are in rules/effects; this file only
 * reads what they need from the database.
 *
 * An effective sheet is a copy to read numbers from. Only a held sheet's `data`
 * is ever stored. A character with no library item in a slot costs no query
 * and is read from its stored sheet as it is.
 */

import type { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from '../../config/database';
import { enabledBookIds } from '../../compendium/campaignBooks';
import { collectEffects } from '../../rules/effects/collect';
import { sameCondition } from '../../rules/effects/conditions';
import { effectiveSheet } from '../../rules/effects/effectiveSheet';
import { saveModifiers } from '../../rules/effects/modifiers';
import type { ActiveEffect, ArmourFacts, CreatureFacts, EffectSource, LibraryEffects } from '../../rules/effects/types';
import type { ActionCardTarget, CardModifier, UndoRecord } from '../../rules/actions/actionCard';
import type { Ability } from '../../rules/actions/monsterActions';
import { ABILITY_NAMES, characterSaveBonus } from '../../rules/actions/savingThrow';
import type { RollMode } from '../../rules/actions/types';
import { extractCharacterHp } from '../../utils/characterHp';
import type { ItemEffect } from '../../utils/itemEffects';
import { sheetAbilityModifier, spellcastingAbilityKey, type FifthEditionAbilityName } from '../../utils/rules/fifthEdition';
import type { Token } from '../../websocket/shared';
import { stateNameOf, stateResistances } from '../../rules/actions/features';
import { armourWorn } from '../inventory';
import { featuresFor } from './catalogueFor';
import { combineModes, holdSheets, type HeldSheet, type Sheet } from './common';
import { MARK } from './concentration';

type Db = PrismaClient | Prisma.TransactionClient;
export type EffectChange = ReturnType<typeof effectiveSheet>['changes'][number];

interface BookWeapon {
  properties: string[];
  range?: 'melee' | 'ranged';
}

/** The rest of what the effective sheet is worked out from, read once with the effects. */
export interface ItemRules {
  armour: ArmourFacts;
  /** What the book says of the weapons the attack rows point at, by `bookId/slug`, from the campaign's enabled books. */
  weapons: Map<string, BookWeapon>;
}

/** The effects in force of the campaign's library items on a sheet; no query when it wears none. */
export async function activeEffectsFor(campaignId: string, sheet: Sheet, db: Db = prisma): Promise<ActiveEffect[]> {
  const worn = Array.isArray(sheet?.inventory) ? sheet.inventory.filter((i) => i?.slot !== undefined && typeof i.campaignItemId === 'string') : [];
  if (worn.length === 0) return [];
  const rows = await db.campaignItem.findMany({
    where: { campaignId, id: { in: [...new Set(worn.map((i) => i.campaignItemId as string))] } },
    select: { id: true, name: true, requiresAttunement: true, effects: true },
  });
  const library = new Map<string, LibraryEffects>(
    rows.map((row) => [row.id, { name: row.name, requiresAttunement: row.requiresAttunement, effects: (Array.isArray(row.effects) ? row.effects : []) as unknown as ItemEffect[] }]),
  );
  return collectEffects(worn, library);
}

/** The armour worn and the weapons' properties, read only when an item changes an ability: nothing else depends on them. */
async function itemRulesFor(campaignId: string, sheet: Sheet, active: ActiveEffect[], db: Db): Promise<ItemRules> {
  const rules: ItemRules = { armour: { body: undefined, shield: false }, weapons: new Map() };
  if (!active.some(({ effect }) => effect.do.do === 'ability')) return rules;
  rules.armour = await armourWorn(campaignId, sheet.inventory ?? [], db);
  const pointed = (sheet.attacks ?? []).flatMap((a) => (a.compendiumRef ? [{ bookId: a.compendiumRef.bookId, slug: a.compendiumRef.slug }] : []));
  if (pointed.length === 0) return rules;
  const enabled = await enabledBookIds(campaignId, db);
  const refs = pointed.filter((r) => enabled.includes(r.bookId));
  if (refs.length === 0) return rules;
  const weapons = await db.compendiumEntry.findMany({ where: { type: 'weapon', OR: refs }, select: { bookId: true, slug: true, data: true } });
  for (const { bookId, slug, data } of weapons) {
    const { properties, range } = (data ?? {}) as { properties?: unknown; range?: unknown };
    rules.weapons.set(`${bookId}/${slug}`, {
      properties: Array.isArray(properties) ? properties.filter((p): p is string => typeof p === 'string') : [],
      ...(range === 'melee' || range === 'ranged' ? { range } : {}),
    });
  }
  return rules;
}

/** Each attack row with its book weapon's properties beside its own and its kind, as the catalogue reads it. */
function withBookWeapons(sheet: Sheet, weapons: ItemRules['weapons']): Sheet {
  if (weapons.size === 0 || !sheet.attacks) return sheet;
  const attacks = sheet.attacks.map((row) => {
    const book = row.compendiumRef ? weapons.get(`${row.compendiumRef.bookId}/${row.compendiumRef.slug}`) : undefined;
    return book ? { ...row, properties: [...new Set([...(row.properties ?? []), ...book.properties])], ...(book.range ? { bookRange: book.range } : {}) } : row;
  });
  return { ...sheet, attacks };
}

function applied(sheet: Sheet, active: ActiveEffect[], rules: ItemRules, token: Token | undefined): { sheet: Sheet; changes: EffectChange[] } {
  return effectiveSheet(withBookWeapons(sheet, rules.weapons), active, rules.armour, factsOf(token, sheet));
}

/** A character's sheet with its items' always-on effects, the effects themselves and what they changed. `token` brings its conditions. */
export async function effectiveFor(
  campaignId: string,
  sheet: Sheet,
  token?: Token,
  db: Db = prisma,
): Promise<{ sheet: Sheet; active: ActiveEffect[]; changes: EffectChange[] }> {
  const active = await activeEffectsFor(campaignId, sheet, db);
  if (active.length === 0) return { sheet, active, changes: [] };
  return { active, ...applied(sheet, active, await itemRulesFor(campaignId, sheet, active, db), token) };
}

/** What a character's running states resist, as the items' defenses are told; no query with no state running. */
async function stateDefensesFor(campaignId: string, sheet: Sheet, db: Db): Promise<NonNullable<HeldSheet['stateDefenses']>> {
  if ((sheet.activeStates ?? []).length === 0) return [];
  const found = stateResistances(await featuresFor(campaignId, sheet, db), sheet);
  // An armour the books do not know is not taken for a heavy one.
  const heavy = async () => {
    const { body } = await armourWorn(campaignId, Array.isArray(sheet.inventory) ? sheet.inventory : [], db);
    return typeof body === 'object' && body.category === 'heavy';
  };
  const inHeavyArmour = found.some((f) => f.unlessHeavyArmor) && (await heavy());
  return found
    .filter((f) => !(f.unlessHeavyArmor && inHeavyArmour))
    .flatMap(({ feature, damageTypes }) => damageTypes.map((damageType) => ({
      defense: 'resistance' as const,
      damageType,
      source: { itemId: feature.id, itemName: stateNameOf(feature), effectId: feature.action.key },
    })));
}

/** holdSheets with the effects of each sheet's items and the resistances of its states, for what reads numbers off them; nothing is set on a sheet with none. */
export async function holdSheetsWithItems(tx: Prisma.TransactionClient, ids: string[]): Promise<Map<string, HeldSheet>> {
  const held = await holdSheets(tx, ids);
  for (const sheet of held.values()) {
    const { campaignId, gameSystem } = sheet.character;
    if (!campaignId || gameSystem !== 'FIFTH_EDITION') continue;
    const stateDefenses = await stateDefensesFor(campaignId, sheet.data, tx);
    if (stateDefenses.length > 0) sheet.stateDefenses = stateDefenses;
    const active = await activeEffectsFor(campaignId, sheet.data, tx);
    if (active.length === 0) continue;
    sheet.active = active;
    sheet.itemRules = await itemRulesFor(campaignId, sheet.data, active, tx);
  }
  return held;
}

/**
 * A held sheet as its items leave it now. Worked out again on every call, since
 * the action may have changed its hit points or concentration, or its token's
 * conditions.
 */
export function effectiveOf(held: HeldSheet, token?: Token): { sheet: Sheet; changes: EffectChange[] } {
  if (!held.active || !held.itemRules) return { sheet: held.data, changes: [] };
  return applied(held.data, held.active, held.itemRules, token);
}

/** What the effects' conditions ask of a creature: of a character by its sheet and token, of anything else by its token. */
export function factsOf(token: Token | undefined, sheet: Sheet | null): CreatureFacts {
  const marks = Array.isArray(token?.conditions) ? token.conditions : [];
  if (sheet) {
    const hp = extractCharacterHp('FIFTH_EDITION', sheet);
    return {
      concentrating: !!sheet.concentratingOn,
      // Exhaustion is a level on the sheet, not one of its conditions.
      conditions: [...(sheet.conditions ?? []), ...((sheet.exhaustionLevel ?? 0) > 0 ? ['exhaustion'] : []), ...marks],
      ...(hp ? { hp: { current: hp.current, max: hp.max } } : {}),
    };
  }
  const creatureType = (token?.statBlock as { creatureType?: unknown } | null | undefined)?.creatureType;
  return {
    concentrating: marks.some((c) => sameCondition(c, MARK)),
    conditions: marks,
    ...(typeof creatureType === 'string' ? { creatureType } : {}),
    ...(token?.hp ? { hp: { current: token.hp.current, max: token.hp.max } } : {}),
  };
}

/** A change the effective sheet made to one field, as a card names it: by its items, with their total. */
export function originOf(changes: EffectChange[], field: string): CardModifier[] {
  const change = changes.find((c) => c.field === field);
  return change ? [{ label: [...new Set(change.sources.map((s) => s.itemName))].join(', '), value: change.to - change.from }] : [];
}

/** What items brought to a number that adds the best modifier of `abilities`: the items behind the one it now uses. */
export function abilityOrigin(held: HeldSheet | null, token: Token | undefined, abilities: FifthEditionAbilityName[], on: CardModifier['on']): CardModifier[] {
  if (!held?.active || abilities.length === 0) return [];
  const { sheet, changes } = effectiveOf(held, token);
  const best = (of: Sheet) => Math.max(...abilities.map((name) => sheetAbilityModifier(of, name)));
  const value = best(sheet) - best(held.data);
  if (value === 0) return [];
  const behind = abilities.filter((name) => sheetAbilityModifier(sheet, name) === best(sheet)).flatMap((name) => originOf(changes, `stats.${name}.modifier`));
  return [{ label: [...new Set(behind.map((m) => m.label))].join(', '), value, on }];
}

/** abilityOrigin for the spellcasting modifier. */
export function spellcastingOrigin(held: HeldSheet | null, token: Token | undefined, on: CardModifier['on']): CardModifier[] {
  const ability = spellcastingAbilityKey(held?.data.spellcasting?.ability) as FifthEditionAbilityName | null;
  return abilityOrigin(held, token, ability ? [ability] : [], on);
}

/** Puts modifiers on a target's entry. One an earlier roll of the same action already put there is not repeated. */
export function addModifiers(entry: ActionCardTarget, modifiers: CardModifier[]): void {
  if (modifiers.length === 0) return;
  const there = (entry.modifiers ?? []).map((m) => JSON.stringify(m));
  const added = modifiers.filter((m) => {
    const at = there.indexOf(JSON.stringify(m));
    if (at < 0) return true;
    // Two alike of one roll (two equal rings) are both kept: each matches one already there.
    there.splice(at, 1);
    return false;
  });
  if (added.length > 0) entry.modifiers = [...(entry.modifiers ?? []), ...added];
}

/**
 * A character's saving throw: its bonus, the mode that `modes` and its items'
 * advantages and disadvantages make together, and what its items brought.
 */
export function characterSave(
  held: HeldSheet,
  token: Token | undefined,
  saveAbility: Ability,
  modes: RollMode[],
  damageTypes: string[] = [],
): { bonus: number; mode: RollMode; modifiers: CardModifier[] } {
  const { sheet, changes } = effectiveOf(held, token);
  const ctx = { self: factsOf(token, held.data), saveAbility, damageTypes };
  const active = held.active ?? [];
  const itemModes = saveModifiers(active, ctx).modes;
  const mode = combineModes(...modes, ...itemModes.map((m) => m.value));
  // A bonus may hang on the mode, so it is asked for once the mode is known.
  const extra = saveModifiers(active, { ...ctx, rollMode: mode }).bonus;
  return {
    bonus: characterSaveBonus(sheet, saveAbility) + extra.reduce((sum, b) => sum + b.value, 0),
    mode,
    modifiers: [
      ...originOf(changes, `savingThrows.${ABILITY_NAMES[saveAbility]}.bonus`),
      ...extra.map((b) => ({ label: b.source.itemName, value: b.value })),
      ...itemModes.map((m) => ({ label: m.source.itemName, mode: m.value })),
    ],
  };
}

/** Changes the uses spent of an item's effect by `delta`, never below none; false when the entry has left the inventory. */
function changeEffectUses(held: HeldSheet, itemId: string, effectId: string, delta: number): boolean {
  const inventory = held.data.inventory ?? [];
  const index = inventory.findIndex((i) => i?.id === itemId);
  if (index < 0) return false;
  const { effectUses, ...entry } = inventory[index];
  const uses = { ...effectUses, [effectId]: Math.max(0, (effectUses?.[effectId] ?? 0) + delta) };
  if (uses[effectId] === 0) delete uses[effectId];
  held.data.inventory = inventory.map((i, n) => (n === index ? { ...entry, ...(Object.keys(uses).length > 0 ? { effectUses: uses } : {}) } : i));
  held.changed = true;
  return true;
}

/** Spends one use of an item's effect on the held sheet, recorded on `undo`. */
export function useEffect(held: HeldSheet, { itemId, effectId }: EffectSource, undo: UndoRecord): void {
  if (!changeEffectUses(held, itemId, effectId, 1)) return;
  undo.effectUses = [...(undo.effectUses ?? []), { characterId: held.character.id, itemId, effectId, amount: 1 }];
}

/** Gives back what useEffect spent, whatever the library says of the item now. */
export function giveBackEffect(held: HeldSheet | undefined, use: NonNullable<UndoRecord['effectUses']>[number]): void {
  if (held) changeEffectUses(held, use.itemId, use.effectId, -use.amount);
}

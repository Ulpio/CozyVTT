/**
 * What initiative means for characters, from their sheets as their library
 * items leave them.
 *
 * The sheets and the library are read for any number of characters at once:
 * rolling for a whole order costs one read of each, and none of the library
 * when nobody wears an item of it.
 */

import { prisma } from '../config/database';
import { sheetAsRead } from '../legacy/sheetConversion';
import { collectEffects } from '../rules/effects/collect';
import { effectiveSheet } from '../rules/effects/effectiveSheet';
import { checkExpression, sheetCheck, type CheckParts } from '../rules/effects/sheetChecks';
import { resolveCharacterInitiative, type InitiativeResolution } from '../utils/rules/initiative';
import logger from '../utils/logger';
import type { Token } from '../websocket/shared';
import type { Sheet } from './actionResolver/common';
import { factsOf, libraryFor, wornLibraryItems } from './actionResolver/itemEffects';

export interface InitiativeSheets {
  /** The campaign's characters among those asked for, by id. */
  characters: Map<string, { gameSystem: string | null; sheet: unknown }>;
  library: Awaited<ReturnType<typeof libraryFor>>;
}

/**
 * Reads what the initiative of these characters needs. Only characters of this
 * campaign: character ids are visible to every member of any shared campaign,
 * and anyone can be the GM of a campaign they create, so a token bound to
 * someone else's character must not read that sheet.
 */
export async function readInitiativeSheets(campaignId: string, characterIds: string[]): Promise<InitiativeSheets> {
  if (characterIds.length === 0) return { characters: new Map(), library: new Map() };
  const rows = await prisma.character.findMany({
    where: { id: { in: [...new Set(characterIds)] }, campaignId },
    select: { id: true, gameSystem: true, data: true },
  });
  // A sheet still in an older shape is read converted, nothing written.
  const characters = new Map(rows.map((c) => [c.id, { gameSystem: c.gameSystem, sheet: sheetAsRead(c.gameSystem, c.data) as unknown }]));
  const fifthEdition = [...characters.values()].filter((c) => c.gameSystem === 'FIFTH_EDITION').map((c) => c.sheet as Sheet);
  return { characters, library: await libraryFor(campaignId, fifthEdition) };
}

/**
 * The initiative of the token's character, with what its items brought to it, or null when it has none there or its
 * sheet says nothing. Its running states are not read: no state of the book touches initiative. A stored sheet the
 * items cannot be applied to (malformed attacks or conditions) is read without them, so that it holds up nobody's fight.
 */
export function characterInitiative({ characters, library }: InitiativeSheets, token: Token): (InitiativeResolution & { modifiers?: CheckParts['modifiers'] }) | null {
  const character = token.characterId ? characters.get(token.characterId) : undefined;
  if (!character) return null;
  const { gameSystem, sheet } = character;
  if (gameSystem !== 'FIFTH_EDITION' || !sheet) return resolveCharacterInitiative(gameSystem, sheet);
  const stored = sheet as Sheet;
  const active = collectEffects(wornLibraryItems(stored), library);
  // With no item in force the plain reading gives the same number, and takes a sheet whose lists are malformed.
  if (active.length === 0) return resolveCharacterInitiative(gameSystem, sheet);
  try {
    const self = factsOf(token, stored);
    // Initiative depends on nothing the armour changes.
    const { sheet: effective, changes } = effectiveSheet(stored, active, { body: undefined, shield: false }, self);
    const parts = sheetCheck(effective, active, [], { kind: 'initiative' }, 'normal', self, changes);
    if (!parts) return null;
    const expression = checkExpression(parts);
    return { kind: 'roll', expression, label: expression, modifiers: parts.modifiers };
  } catch (error) {
    logger.warn('initiative: a sheet was read without its items', { err: error, characterId: token.characterId });
    return resolveCharacterInitiative(gameSystem, sheet);
  }
}

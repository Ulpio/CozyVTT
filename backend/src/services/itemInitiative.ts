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
import { fifthEditionBackfilledInitiativeBonus, resolveCharacterInitiative, type InitiativeResolution } from '../utils/rules/initiative';
import type { Token } from '../websocket/shared';
import type { Sheet } from './actionResolver/common';
import { libraryFor, statsWithItems } from './actionResolver/itemEffects';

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

/** The initiative of the token's character, or null when it has none there or its sheet says nothing. */
export function characterInitiative({ characters, library }: InitiativeSheets, token: Token): InitiativeResolution | null {
  const character = token.characterId ? characters.get(token.characterId) : undefined;
  if (!character) return null;
  const { gameSystem, sheet } = character;
  if (gameSystem !== 'FIFTH_EDITION') return resolveCharacterInitiative(gameSystem, sheet);
  const raised = statsWithItems(sheet as Sheet, library, token);
  if (raised === sheet) return resolveCharacterInitiative(gameSystem, sheet);
  // A sheet that stores only the total has its other bonus read off it with
  // the Dexterity it was written for; read with the raised one, it would shrink
  // by as much as the item gives.
  const otherBonus = fifthEditionBackfilledInitiativeBonus(sheet);
  return resolveCharacterInitiative(gameSystem, otherBonus === null ? raised : { ...raised, initiativeBonus: otherBonus });
}

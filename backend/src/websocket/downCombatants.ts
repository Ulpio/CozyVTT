/** Which combatants have no turn coming: the creatures at 0 hit points that are nobody's character. */

import { prisma } from '../config/database';
import { extractCharacterHp } from '../utils/characterHp';
import { readTokens } from '../utils/prisma-json';
import type { CombatState } from './initiativeState';

/**
 * The combatants at 0 hit points as their tokens stand now, by tokenId. A
 * player's character keeps its turn there, for its death saves: any token of
 * type player, and any whose sheet belongs to someone who is not the GM. One
 * whose hit points are not tracked is never down.
 */
export async function downCombatants(campaignId: string, state: Pick<CombatState, 'combatants'>): Promise<Set<string>> {
  const order = new Set(state.combatants.map((c) => c.tokenId));
  if (order.size === 0) return order;
  const maps = await prisma.map.findMany({
    where: { campaignId, id: { in: [...new Set(state.combatants.map((c) => c.mapId))] } }, select: { tokens: true },
  });
  const creatures = maps.flatMap((m) => readTokens(m.tokens)).filter((t) => order.has(t.id) && t.type !== 'player');
  const ids = creatures.flatMap((t) => t.characterId ?? []);
  const sheets = new Map((ids.length === 0 ? [] : await prisma.character.findMany({
    where: { id: { in: ids }, campaignId }, select: { id: true, userId: true, gameSystem: true, data: true },
  })).map((c) => [c.id, c]));
  const gms = sheets.size === 0 ? [] : (await prisma.campaignMembership.findMany({ where: { campaignId, role: 'GM' }, select: { userId: true } })).map((m) => m.userId);
  return new Set(creatures.filter((t) => {
    const sheet = t.characterId ? sheets.get(t.characterId) : undefined;
    if (sheet && !gms.includes(sheet.userId)) return false;
    const hp = sheet ? extractCharacterHp(sheet.gameSystem, sheet.data as Record<string, unknown>) : t.hp;
    return !!hp && hp.max > 0 && hp.current <= 0;
  }).map((t) => t.id));
}

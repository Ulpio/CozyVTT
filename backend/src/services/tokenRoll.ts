/**
 * How a roll made for a token is told to the table: under what name, whether
 * it would give away who the token is, and whether some player is not sent
 * the token at all. For the tracker's initiative rolls and the checks asked
 * from a token; what a client says of the token is never used.
 */

import { prisma } from '../config/database';
import { filterTokensByRole, getSpiritVisibilityBatch } from '../utils/spirit-layer';
import type { Token } from '../websocket/shared';

/** What everyone but the roller is told of an obscured token's name. */
const UNKNOWN_CREATURE = 'criatura desconhecida';

/**
 * Whether every member who is not a GM is sent `token`, online or not: it
 * stands on the map the table is showing, and the role filter keeps it for
 * each of them (visible, on their plane). A roll for a token some player is
 * not sent is stored and sent as a secret roll.
 */
async function sentToEveryPlayer(campaignId: string, token: Token, mapId: string): Promise<boolean> {
  const [campaign, members] = await Promise.all([
    prisma.campaign.findUnique({ where: { id: campaignId }, select: { currentMapId: true } }),
    prisma.campaignMembership.findMany({ where: { campaignId, role: { not: 'GM' } }, select: { userId: true, role: true } }),
  ]);
  if (campaign?.currentMapId !== mapId) return false;
  const spiritVisibility = await getSpiritVisibilityBatch(campaignId, members.map((m) => m.userId));
  return members.every((m) => filterTokensByRole([token], m.role, spiritVisibility.get(m.userId) ?? false, m.userId).length > 0);
}

export interface TokenRollTelling {
  /** The name everyone but the roller is told, and the history keeps. */
  publicName: string;
  /**
   * An obscured token: its items are left out with its name, for they would
   * tell who it is. A token only renamed keeps them, since players are sent
   * which character it is bound to (tokenSentTo).
   */
  obscured: boolean;
  /** Some player is not sent the token: the roller and the GMs alone see the roll. */
  secret: boolean;
}

export async function tokenRollTelling(campaignId: string, token: Token, mapId: string): Promise<TokenRollTelling> {
  const obscured = token.obscured === true;
  return { publicName: obscured ? UNKNOWN_CREATURE : token.name, obscured, secret: !(await sentToEveryPlayer(campaignId, token, mapId)) };
}

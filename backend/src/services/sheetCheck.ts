/**
 * Checks rolled from a 5e sheet. The client says which check of which
 * character; the bonus, the mode and where each part came from are worked out
 * here, from the sheet as its items and running states leave it.
 */

import type { Server } from 'socket.io';
import type { z } from 'zod';
import { prisma } from '../config/database';
import type { Viewer } from '../rules/actions/actionCard';
import { checkExpression, sheetCheck, type CheckParts, type SheetCheck } from '../rules/effects/sheetChecks';
import type { RollMode } from '../rules/actions/types';
import { DiceParserError, parseDiceExpression, rollDice } from '../utils/dice-parser';
import { readTokens } from '../utils/prisma-json';
import { canActOnTokenPlane, filterTokensByRole, getSpiritVisibility } from '../utils/spirit-layer';
import type { CheckRollSchema } from '../validators/sheetCheck';
import type { AuthenticatedSocket } from '../websocket/auth';
import { breakdownOf, logRoll } from '../websocket/rollLog';
import type { Token } from '../websocket/shared';
import { refuse, type Refusal } from './actionResolver/common';
import { effectiveOf, factsOf, holdSheetsWithItems } from './actionResolver/itemEffects';
import { NO_CHARACTER } from './gmNotice';
import { tokenRollTelling } from './tokenRoll';

export const NOT_FIFTH_EDITION = 'Só fichas de D&D 5e rolam testes por aqui.';
export const NO_SUCH_CHECK = 'Essa ficha não tem esse teste.';
const unrollable = (name: string) => `A ficha de ${name} tem um bônus inválido ou grande demais para esse teste (o máximo é 9999).`;

/** One secret check may read 20 sheets, each waiting for an action that holds it. */
const READ_LIMITS = { timeout: 15_000, maxWait: 10_000 };

export interface CheckRequest {
  characterId: string;
  check: SheetCheck;
  mode: RollMode;
}

/** A check worked out and ready to roll. */
export interface PlannedCheck {
  characterId: string;
  characterName: string;
  expression: string;
  /** The mode rolled: the one asked for with those of the sheet, its items and its states. */
  mode: RollMode;
  modifiers: CheckParts['modifiers'];
}

/** Whether the dice take an expression. A sheet may store a bonus they refuse. */
function rolls(expression: string): boolean {
  try {
    return parseDiceExpression(expression);
  } catch (error) {
    if (error instanceof DiceParserError) return false;
    throw error;
  }
}

/** Whether a player controls this token and may act on its plane, as an action through it asks. */
async function controls(campaignId: string, { role, userId }: Viewer, token: Token): Promise<boolean> {
  return token.controlledBy === userId && canActOnTokenPlane(role, token, campaignId, userId);
}

/**
 * The token a check is asked from, as stored, or null when it is not this
 * character's in this campaign or the requester is not sent it as such: a
 * player is sent the tokens of the map on screen, on their plane, not hidden,
 * and an obscured one with its character only when they control it. Whether
 * they may roll for the character is planSheetChecks' to say.
 */
export async function askedToken(campaignId: string, { role, userId }: Viewer, characterId: string, { tokenId, mapId }: { tokenId: string; mapId: string }): Promise<Token | null> {
  const map = await prisma.map.findFirst({ where: { id: mapId, campaignId }, select: { tokens: true } });
  const token = map ? readTokens(map.tokens).find((t) => t.id === tokenId) : undefined;
  if (!token || token.characterId !== characterId) return null;
  if (role === 'GM') return token;
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { currentMapId: true } });
  if (campaign?.currentMapId !== mapId) return null;
  const [sent] = filterTokensByRole([token], role, await getSpiritVisibility(campaignId, userId), userId);
  return sent?.characterId === characterId ? token : null;
}

/**
 * Works out each check, or says why one cannot be rolled; nothing is rolled or
 * stored. The GM may roll for any character of the campaign, a player for
 * their own and for one whose token on the map on screen they control. One
 * they may not roll for is refused as if it were not there. `from` is the
 * token they are asked from, whose conditions then count (askedToken).
 */
export async function planSheetChecks(campaignId: string, requester: Viewer, requests: CheckRequest[], from?: Token): Promise<{ ok: true; planned: PlannedCheck[] } | Refusal> {
  const ids = [...new Set(requests.map((r) => r.characterId))];
  const [characters, campaign] = await Promise.all([
    // A character whose owner has left is not the campaign's (utils/characterCampaign.ts).
    prisma.character.findMany({
      where: { id: { in: ids }, campaignId, user: { campaignMemberships: { some: { campaignId } } } },
      select: { id: true, userId: true, gameSystem: true },
    }),
    prisma.campaign.findUnique({ where: { id: campaignId }, select: { currentMapId: true } }),
  ]);
  if (characters.length !== ids.length) return refuse(NO_CHARACTER);
  const map = campaign?.currentMapId ? await prisma.map.findUnique({ where: { id: campaign.currentMapId }, select: { tokens: true } }) : null;
  const onMap = map ? readTokens(map.tokens) : [];

  /** Whose conditions count for each character: the token the requester controls, else its first. */
  const tokens = new Map<string, Token | undefined>();
  for (const { id, userId } of characters) {
    const bound = onMap.filter((t) => t.characterId === id);
    let own: Token | undefined;
    for (const token of bound) if (!own && (await controls(campaignId, requester, token))) own = token;
    const allowed = requester.role === 'GM' || (requester.role === 'PLAYER' && (userId === requester.userId || own !== undefined));
    if (!allowed) return refuse(NO_CHARACTER);
    tokens.set(id, from ?? own ?? bound[0]);
  }
  if (characters.some((c) => c.gameSystem !== 'FIFTH_EDITION')) return refuse(NOT_FIFTH_EDITION);

  const held = await prisma.$transaction((tx) => holdSheetsWithItems(tx, ids), READ_LIMITS);
  const planned: PlannedCheck[] = [];
  for (const { characterId, check, mode } of requests) {
    const sheet = held.get(characterId);
    // It may have left the campaign while this waited for its row.
    if (!sheet || sheet.character.campaignId !== campaignId) return refuse(NO_CHARACTER);
    const token = tokens.get(characterId);
    const { sheet: effective, changes } = effectiveOf(sheet, token);
    const parts = sheetCheck(effective, sheet.active ?? [], sheet.states ?? [], check, mode, factsOf(token, sheet.data), changes);
    if (!parts) return refuse(NO_SUCH_CHECK);
    // The dice spells add to a saving throw (Bless).
    const dice = check.kind === 'save' ? sheet.boonDice ?? [] : [];
    const expression = checkExpression(parts) + dice.map((d) => `+1d${d.die}`).join('');
    if (!rolls(expression)) return refuse(unrollable(sheet.character.name));
    planned.push({ characterId, characterName: sheet.character.name, expression, mode: parts.mode, modifiers: [...parts.modifiers, ...dice.map((d) => ({ label: d.label, die: d.die }))] });
  }
  return { ok: true, planned };
}

/** The mode as the log names it after what was rolled, in the words of the roll pickers. */
const MODE_NAMES: Record<RollMode, string> = { normal: '', advantage: ' (Vantagem)', disadvantage: ' (Desvantagem)' };

/**
 * Rolls one check for whoever asked, stores it and sends it as `dice.roll`
 * does. Asked from a token, it is told as the tracker tells that token's
 * initiative (tokenRoll.ts): an obscured one is named, with where the bonus
 * came from, to the roller alone.
 */
export async function rollSheetCheck(
  io: Server,
  socket: AuthenticatedSocket,
  input: z.output<typeof CheckRollSchema>,
): Promise<{ ok: true; id: string; total: number } | Refusal> {
  const { campaignId, userId, role } = socket;
  if (!campaignId || !userId) return refuse('Você não está em uma campanha.');
  const requester: Viewer = { role: (role ?? 'SPECTATOR') as Viewer['role'], userId };
  const token = input.token && (await askedToken(campaignId, requester, input.characterId, input.token));
  if (token === null) return refuse(NO_CHARACTER);
  const plan = await planSheetChecks(campaignId, requester, [input], token);
  if (!plan.ok) return plan;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { displayName: true } });
  if (!user) return refuse('Usuário não encontrado.');
  const [{ expression, mode, modifiers, characterName }] = plan.planned;
  const rolled = rollDice(expression);
  const breakdown = breakdownOf(rolled, modifiers);
  const telling = token && input.token && (await tokenRollTelling(campaignId, token, input.token.mapId));
  const id = await logRoll(io, socket, campaignId, user.displayName, {
    expression,
    breakdown: telling?.obscured ? rolled : breakdown,
    characterName: telling?.publicName ?? characterName,
    purpose: input.purpose ? `${input.purpose}${MODE_NAMES[mode]}` : null,
    secret: input.secret || telling?.secret === true,
    ...(token && telling?.obscured ? { toRoller: { characterName: token.name, breakdown } } : {}),
  });
  return { ok: true, id, total: breakdown.total };
}

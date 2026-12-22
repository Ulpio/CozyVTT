// This file holds material under the ORC License, beside CozyVTT's own code under the AGPL-3.0.
// See GAME_CONTENT_NOTICES.md for the notice and credits.

// ============================================
// Initiative tracker handlers (GM-only controls; the order is sent to every
// member as they may see it, see sendInitiativeState).
// initiative.add / remove / set / roll / roll_missing / reorder / start / next / end /
// request_state
// ============================================

import { Server } from 'socket.io';
import { AuthenticatedSocket, type AuthenticatedFields } from '../auth';
import { prisma } from '../../config/database';
import { restoreAction } from '../../utils/turnEconomy';
import { rollDice, parseDiceExpression, DiceParserError } from '../../utils/dice-parser';
import {
  resolveStatBlockInitiative,
  DEFAULT_INITIATIVE_EXPRESSION,
} from '../../utils/rules/initiative';
import logger from '../../utils/logger';
import { readTokens, toJson } from '../../utils/prisma-json';
import { withMapsLocked } from '../../utils/mapTokens';
import { filterTokensByRole, getSpiritVisibilityBatch, tokensSentTo, type MapTokenSight } from '../../utils/spirit-layer';
import { canControlToken, canReadMap, canRollDice } from '../../services/permissions';
import {
  getState as getCombatState,
  setState as setCombatState,
  clearState as clearCombatState,
  sortCombatants,
  withoutCombatants,
  projectCombatState,
  beginTurn,
  nextTurn,
  withCombatLock,
  getVersion,
  startSend,
  latestSend,
  playerHasRolled,
  markPlayerRolled,
  type CombatantEntry,
  type CombatantSource,
  type CombatState,
  type HeldCombatState,
} from '../initiativeState';
import { breakdownOf } from '../rollLog';
import { bestEffort, campaignSockets, getSocketInstance, stillInCampaign } from '../utils';
import { PLAYER_NEXT_CEILING, stateRequestAllowed, withinCeiling } from '../shared';
import { characterInitiative, readInitiativeSheets, type InitiativeSheets } from '../../services/itemInitiative';
import { endAllStates } from '../../services/actionResolver/features';
import { turnStarted } from '../../services/actionResolver/triggered';
import { GM_ONLY } from '../../services/gmNotice';

/** The parts of a turn the GM can give back with combat.restore. */
const RESTORABLE = ['action', 'bonus', 'reaction', 'movement', 'attack', 'interaction'] as const;

/** What a send needs of a socket; a connected one and a fetched one both have it. */
type Recipient = Pick<AuthenticatedFields, 'userId' | 'role'> & {
  emit(event: 'initiative.state', state: CombatState): unknown;
  emit(event: 'dice.rolled' | 'dice.rolled.secret', roll: Record<string, unknown>): unknown;
};

/**
 * The sockets in the campaign that are sent `token` at all: every GM's, and
 * a player's when the token stands on the map the campaign is showing and the
 * role filter keeps it for them (visible, on their plane). The dice log entry for a token's roll goes to these and no one
 * else, so a hidden or off-plane combatant the tracker keeps from a player is
 * not announced to them by its roll.
 */
async function recipientsSentToken(
  io: Server,
  campaignId: string,
  token: ReturnType<typeof readTokens>[number],
  mapId: string
): Promise<Recipient[]> {
  const recipients = (await campaignSockets(io, campaignId)).map((s) => s as unknown as Recipient);
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { currentMapId: true } });
  // A token on a map the table is not showing is sent to no player at all.
  if (campaign?.currentMapId !== mapId) return stillInCampaign(recipients, campaignId).filter((r) => r.role === 'GM');
  const playerIds = recipients.filter((r) => r.role !== 'GM' && r.userId).map((r) => r.userId as string);
  const spiritVisibility = await getSpiritVisibilityBatch(campaignId, playerIds);
  return stillInCampaign(recipients, campaignId).filter((r) => {
    if (r.role === 'GM') return true;
    if (!r.userId) return false;
    return filterTokensByRole([token], r.role ?? 'PLAYER', spiritVisibility.get(r.userId) ?? false, r.userId).length > 0;
  });
}

/**
 * A player's or a spectator's copy of the table map's tokens, with a token's
 * character named only where the map sends them that token (tokensSentTo,
 * which the map's own copy asks too): on a lit map, one in their sight, and
 * on any other map, every one the role filter keeps. The order still lists
 * a combatant out of their sight, so its name and picture stay; its
 * character goes, so the order tells them no more than the map does.
 */
function tokensForOrder(map: MapTokenSight | undefined, role: string, spiritVisible: boolean, userId: string): CombatantSource[] {
  if (!map) return [];
  const forRole = filterTokensByRole(readTokens(map.tokens), role, spiritVisible, userId);
  const sent = new Set(tokensSentTo(map, role, spiritVisible, userId).map((t) => t.id));
  return forRole.map((t) => (sent.has(t.id) ? t : { ...t, characterId: null }));
}

/**
 * Send the order to the given sockets, or to every socket in the campaign,
 * each as they may see it. The combatants' tokens are read as they are now,
 * so a name, picture or hit points the GM changes follow the token, and a
 * player's copy goes through the same role filter as the map itself: a hidden
 * token's entry, one on a map the campaign is not showing, and hit points
 * behind a bar the GM keeps off, never reach them, nor the character of a
 * combatant the map does not send them (tokensForOrder). The stored state is the GM's view and is not changed.
 */
export async function sendInitiativeState(io: Server, campaignId: string, only?: Recipient[]): Promise<void> {
  const state = getCombatState(campaignId);
  const version = getVersion(campaignId);
  // A send to everyone is numbered; a reply to one socket takes the number
  // of the last send to everyone.
  const sendNumber = only ? latestSend(campaignId) : startSend(campaignId);
  // A change that lands while this send is still reading starts its own
  // send with the newer state or tokens; this one would arrive after it and
  // show the older, so it is dropped instead. Checked before every emit.
  const overtaken = () => getVersion(campaignId) !== version || latestSend(campaignId) !== sendNumber;
  const recipients: Recipient[] = only ?? (await campaignSockets(io, campaignId)).map((s) => s as unknown as Recipient);
  if (recipients.length === 0 || overtaken()) return;

  // Nothing in the order means nothing to look up: every client asks for
  // the state when it opens a campaign, and a reply that costs several
  // queries for an empty list was the most expensive request a member could
  // repeat.
  if (state.combatants.length === 0) {
    const nothing = new Map<string, CombatantSource>();
    for (const r of stillInCampaign(recipients, campaignId)) {
      r.emit('initiative.state', projectCombatState(state, nothing, r.role === 'GM'));
    }
    return;
  }

  const mapIds = [...new Set(state.combatants.map((c) => c.mapId))];
  const [maps, campaign] = await Promise.all([
    prisma.map.findMany({
      where: { id: { in: mapIds }, campaignId },
      select: { id: true, tokens: true, lightingEnabled: true, globalIllumination: true, wallSegments: true, lights: true, width: true, height: true, gridSize: true },
    }),
    prisma.campaign.findUnique({ where: { id: campaignId }, select: { currentMapId: true } }),
  ]);
  const tokens = maps.flatMap((m) => readTokens(m.tokens));
  // A player is sent the map the campaign is showing and no other, so the
  // order names for them only what stands on it. A combatant on a prepared
  // map, added there or moved there mid-fight, stays the GM's.
  const shown = maps.find((m) => m.id === campaign?.currentMapId);
  const playerIds = recipients.filter((r) => r.role !== 'GM' && r.userId).map((r) => r.userId as string);
  const spiritVisibility = await getSpiritVisibilityBatch(campaignId, playerIds);
  // What a combatant has spent goes only to the player who controls it: the
  // token is theirs, or its character is.
  const characterIds = [...new Set(tokens.filter((t) => state.combatants.some((c) => c.tokenId === t.id)).map((t) => t.characterId).filter((id): id is string => !!id))];
  const characterOwners = new Map<string, string>(
    playerIds.length > 0 && characterIds.length > 0
      ? (await prisma.character.findMany({ where: { id: { in: characterIds } }, select: { id: true, userId: true } })).map((c) => [c.id, c.userId])
      : []
  );
  if (overtaken()) return;
  const byId = (list: CombatantSource[]) => new Map(list.map((t) => [t.id, t]));

  const forGM = byId(tokens);
  const controllers = new Map(tokens.map((t) => [t.id, t.controlledBy ?? null]));
  for (const r of stillInCampaign(recipients, campaignId)) {
    if (r.role === 'GM') {
      r.emit('initiative.state', projectCombatState(state, forGM, true));
      continue;
    }
    if (!r.userId) continue;
    const forRole = tokensForOrder(shown, r.role ?? 'PLAYER', spiritVisibility.get(r.userId) ?? false, r.userId);
    const userId = r.userId;
    const controls = (tokenId: string) => {
      if ((r.role ?? 'PLAYER') !== 'PLAYER') return false;
      const token = forGM.get(tokenId);
      if (!token) return false;
      return controllers.get(tokenId) === userId || (!!token.characterId && characterOwners.get(token.characterId) === userId);
    };
    r.emit('initiative.state', projectCombatState(state, byId(forRole), false, controls));
  }
}

/**
 * Send the order again after something changed, and never let that fail the
 * change: the state or the token is already saved by the time this runs, so
 * a database blip here used to tell the GM "Não foi possível adicionar à iniciativa."
 * for an addition that had been made, and a retry was refused as a
 * duplicate. The next change, or a client's request on reconnect, catches
 * everyone up.
 */
export async function resendInitiativeState(io: Server, campaignId: string): Promise<void> {
  try {
    await sendInitiativeState(io, campaignId);
  } catch (error) {
    logger.warn('initiative.state fan-out failed; the change stands', { err: error, campaignId });
  }
}

/**
 * The same from a REST route, which has no socket server in hand. A member's
 * copy of the order depends on their plane, their role and each token, so
 * the routes that change any of those call this. Skipped while nothing is in
 * the order, unless told otherwise (a deletion that emptied it still has to
 * be sent).
 */
export async function resendInitiative(campaignId: string, options: { evenWhenEmpty?: boolean } = {}): Promise<void> {
  if (!options.evenWhenEmpty && getCombatState(campaignId).combatants.length === 0) return;
  let io: Server;
  try {
    io = getSocketInstance();
  } catch {
    return;
  }
  await resendInitiativeState(io, campaignId);
}

/**
 * Store a token's initiative on its map, in the list as it is under the map's
 * lock like every other write to a map's tokens. A token no longer on the
 * map is left alone, and the answer is false.
 */
async function setTokenInitiative(mapId: string, tokenId: string, value: number | null): Promise<boolean> {
  return withMapsLocked([mapId], async (tx) => {
    const fresh = await tx.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true } });
    const tokens = readTokens(fresh.tokens);
    const index = tokens.findIndex((t) => t.id === tokenId);
    if (index === -1) return false;
    tokens[index] = { ...tokens[index], initiative: value };
    await tx.map.update({ where: { id: mapId }, data: { tokens: toJson(tokens) } });
    return true;
  });
}

/**
 * Whether every member who is not a GM is sent `token`, online or not: it
 * stands on the map the table is showing, and the role filter keeps it for
 * each of them (visible, on their plane). A roll for a token some player is
 * not sent is stored and sent as a secret roll.
 */
async function sentToEveryPlayer(campaignId: string, token: ReturnType<typeof readTokens>[number], mapId: string): Promise<boolean> {
  const [campaign, members] = await Promise.all([
    prisma.campaign.findUnique({ where: { id: campaignId }, select: { currentMapId: true } }),
    prisma.campaignMembership.findMany({ where: { campaignId, role: { not: 'GM' } }, select: { userId: true, role: true } }),
  ]);
  if (campaign?.currentMapId !== mapId) return false;
  const spiritVisibility = await getSpiritVisibilityBatch(campaignId, members.map((m) => m.userId));
  return members.every((m) => filterTokensByRole([token], m.role, spiritVisibility.get(m.userId) ?? false, m.userId).length > 0);
}

/** The fight begun: round 1, on the first in the order (the highest initiative, unless the GM moved it). */
function startedFight(state: CombatState): HeldCombatState {
  return beginTurn({ ...state, active: true, round: 1, acted: [], turnsFired: undefined }, state.combatants[0].tokenId);
}

/** The campaigns whose missing initiatives are being rolled right now, and whether the fight starts after it. */
const rollingMissing = new Map<string, { start: boolean }>();

/**
 * Whether a player plays this combatant: they control its token, or own the
 * campaign character it is bound to. The same people are sent what it has
 * spent (sendInitiativeState), which is how their client knows it is theirs.
 */
async function playsCombatant(campaignId: string, tokenId: string, userId: string | undefined): Promise<boolean> {
  const entry = getCombatState(campaignId).combatants.find((c) => c.tokenId === tokenId);
  if (!entry || !userId) return false;
  const map = await prisma.map.findFirst({ where: { id: entry.mapId, campaignId }, select: { tokens: true } });
  const token = map ? readTokens(map.tokens).find((t) => t.id === tokenId) : undefined;
  if (!token) return false;
  if (canControlToken('PLAYER', token.controlledBy, userId)) return true;
  if (!token.characterId) return false;
  return (await prisma.character.count({ where: { id: token.characterId, campaignId, userId } })) > 0;
}

export function registerInitiativeHandlers(io: Server, socket: AuthenticatedSocket): void {
  /** Send the order to every member, each as they may see it, after a change. */
  async function broadcastInitiativeState(campaignId: string) {
    await resendInitiativeState(io, campaignId);
  }

  /**
   * Roll initiative for one token, whoever asked being allowed to: store it on
   * the token and in the order, and put the dice in the history and on the
   * table's screens. The order itself is sent by the caller. False when the
   * token is gone.
   */
  async function rollAndPlace({ campaignId, mapId, token, expression, wasInOrder, sheets }: {
    campaignId: string;
    mapId: string;
    token: ReturnType<typeof readTokens>[number];
    /** Used only for a combatant whose sheet or stat block says nothing. */
    expression?: string;
    wasInOrder: boolean;
    /** The characters' sheets when several roll together; one not among them is read here. */
    sheets?: InitiativeSheets;
  }): Promise<boolean> {
    const tokenId = token.id;
    // Work out what initiative actually means for this combatant.
    //
    // The server decides, not the client. It has to: this is the only side
    // holding the character sheet, and Horror d100 has no initiative roll
    // at all — combatants are ranked by Dexterity — which a client-supplied
    // dice expression cannot express. Deciding here also means the tracker's
    // die and the map menu produce the same number by construction rather
    // than by both remembering to compute it the same way.
    let resolution: ReturnType<typeof characterInitiative> = null;
    if (token.characterId) {
      const read = sheets?.characters.has(token.characterId) ? sheets : await readInitiativeSheets(campaignId, [token.characterId]);
      resolution = characterInitiative(read, token);
    }
    if (!resolution && token.statBlock) {
      const campaign = await prisma.campaign.findUnique({
        where: { id: campaignId },
        select: { gameSystem: true },
      });
      resolution = resolveStatBlockInitiative(campaign?.gameSystem ?? null, token.statBlock);
    }

    // Nothing system-specific applies (a flexible sheet, a bare NPC token).
    //
    // A client-supplied expression is honoured only for the GM, who can set
    // any initiative value by hand anyway so gains nothing by lying. A player
    // always gets the default: they may control a token with no sheet and no
    // stat block (a GM can assign one to them), and without this they could
    // send `1d20+9999` and hand themselves the top of the order.
    const fallbackExpression =
      socket.role === 'GM' && expression ? expression : DEFAULT_INITIATIVE_EXPRESSION;

    let rolledValue: number;
    let rollResult: ReturnType<typeof rollDice> | null = null;
    let usedExpression = '';
    let modifiers = resolution?.modifiers;

    if (resolution && resolution.kind === 'fixed') {
      // No dice. The value *is* the answer.
      rolledValue = resolution.value;
    } else {
      usedExpression = resolution ? resolution.expression : fallbackExpression;
      try {
        parseDiceExpression(usedExpression);
      } catch {
        // A derived expression that will not parse is a bug on our side, not
        // the caller's — fall back rather than failing the player's roll.
        logger.warn('initiative.roll derived an unparseable expression', {
          usedExpression, campaignId,
        });
        usedExpression = DEFAULT_INITIATIVE_EXPRESSION;
        // The plain d20 has none of them.
        modifiers = undefined;
      }
      rollResult = rollDice(usedExpression);
      rolledValue = rollResult.total;
    }

    // Persist to token, in the list as it is under the map's lock: the
    // copy fetched before the character lookups above is stale by now. A
    // token deleted meanwhile is not rolled for at all: the GM's roll used
    // to add it to the order anyway.
    if (!(await setTokenInitiative(mapId, tokenId, rolledValue))) return false;

    // Update in-memory state — add to combatants if not already present.
    // Only for a GM, and only a token that was not in the order when the
    // roll began: a player's roll is rejected above unless the token is
    // already a combatant, and a combatant that has left the order since
    // stays out.
    //
    // The order as it is now, not the copy read before the awaits above:
    // a concurrent roll re-sorts it, a remove shortens it, and the GM may
    // have ended the fight, which writing the old copy back would undo.
    const current = getCombatState(campaignId);
    const combatantIndex = current.combatants.findIndex((c) => c.tokenId === tokenId);
    if (combatantIndex !== -1) {
      current.combatants[combatantIndex].initiative = rolledValue;
      current.combatants = sortCombatants(current.combatants);
      setCombatState(campaignId, current);
    } else if (socket.role === 'GM' && !wasInOrder) {
      // The GM's roll adds a token that was not in the order when the roll
      // began. One that was, and is gone now, was removed meanwhile (or
      // the fight ended), and stays out.
      current.combatants.push({
        tokenId,
        mapId,
        name: token.name,
        imageUrl: token.imageUrl || '',
        initiative: rolledValue,
        hp: token.hp ?? null,
        type: token.type ?? 'npc',
        disposition: token.disposition ?? null,
        characterId: token.characterId ?? null,
      });
      current.combatants = sortCombatants(current.combatants);
      setCombatState(campaignId, current);
    }

    // Store the roll in the dice history and announce it, but only when dice
    // were actually thrown. A Horror d100 character's initiative is
    // simply their Dexterity, and a dice-log entry claiming otherwise would
    // be a lie. The value still reaches everyone through the initiative
    // broadcast below.
    const roll = rollResult;
    // The roll is stored and ordered by now: a failure to write its dice
    // log entry is logged, and the new order below still goes out.
    if (roll) await bestEffort('initiative.roll dice log', async () => {
      const user = await prisma.user.findUnique({ where: { id: socket.userId }, select: { displayName: true } });
      // The server names the token; a name the client sends is not used.
      // An obscured token is stored and sent under the placeholder, except
      // to the player who rolled for it, who knows it.
      // Its items are left out with its name: they would tell who it is.
      const full = breakdownOf(roll, modifiers);
      const shown = token.obscured === true ? roll : full;
      const publicName = token.obscured === true ? 'criatura desconhecida' : token.name;
      // A token some player is not sent makes a secret roll: the roller
      // and the GM see it, in the history too.
      const secret = !(await sentToEveryPlayer(campaignId, token, mapId));
      const stored = await prisma.diceRoll.create({
        data: {
          campaignId,
          userId: socket.userId!,
          expression: usedExpression,
          result: rolledValue,
          breakdown: toJson(shown),
          characterName: publicName,
          purpose: `Iniciativa de ${publicName}`,
          secret,
        },
      });
      const rollData = {
        id: stored.id,
        userId: socket.userId,
        userName: user?.displayName ?? 'GM',
        characterName: publicName,
        expression: usedExpression,
        result: rolledValue,
        breakdown: shown,
        purpose: `Iniciativa de ${publicName}`,
        timestamp: stored.rolledAt.toISOString(),
        secret,
      };
      const named = { ...rollData, breakdown: full, characterName: token.name, purpose: `Iniciativa de ${token.name}` };
      const recipients = await recipientsSentToken(io, campaignId, token, mapId);
      for (const r of recipients) {
        const isRoller = r.userId === socket.userId;
        if (secret && !isRoller && r.role !== 'GM') continue;
        if (secret && !isRoller) {
          r.emit('dice.rolled.secret', { ...rollData, originalRoller: socket.userId, isAuditView: true });
        } else {
          r.emit('dice.rolled', isRoller ? named : rollData);
        }
      }
    });

    logger.debug('initiative.roll', { rolled: !!rollResult, result: rolledValue, name: token.name, campaignId });
    return true;
  }

  /**
   * INITIATIVE.ADD — GM adds a token to the combatant list.
   */
  socket.on('initiative.add', async (data: { tokenId: string; mapId: string }) => {
    try {
      if (!socket.campaignId) { socket.emit('error', { message: 'Você não está em uma campanha.' }); return; }
      if (!withinCeiling(socket, 'initiative.add')) return;
      if (socket.role !== 'GM') { socket.emit('error', { message: GM_ONLY }); return; }

      const { tokenId, mapId } = data;
      if (!tokenId || !mapId) { socket.emit('error', { message: 'Informe o token e o mapa.' }); return; }

      const map = await prisma.map.findUnique({ where: { id: mapId } });
      if (!map || map.campaignId !== socket.campaignId) { socket.emit('error', { message: 'Mapa não encontrado.' }); return; }

      const tokens = readTokens(map.tokens);
      const token = tokens.find((t) => t.id === tokenId);
      if (!token) { socket.emit('error', { message: 'Token não encontrado.' }); return; }

      const state = getCombatState(socket.campaignId);

      // Idempotent — don't add duplicates
      if (state.combatants.some((c) => c.tokenId === tokenId)) {
        socket.emit('error', { message: 'Esse token já está na iniciativa.' });
        return;
      }

      const entry: CombatantEntry = {
        tokenId,
        mapId,
        name: token.name,
        imageUrl: token.imageUrl || '',
        // Always null, never `token.initiative`.
        //
        // A rolled value is persisted onto the map token, and ending combat
        // clears only the in-memory order — so the number outlives the fight it
        // was rolled for. Seeding from it meant a token joining a *new* fight
        // arrived carrying its result from the last one, already placed in the
        // order before anyone had rolled.
        //
        // Joining the order and having a place in it are separate steps: a
        // combatant sorts to the bottom as "—" until something rolls for it.
        initiative: null,
        hp: token.hp ?? null,
        type: token.type ?? 'npc',
        disposition: token.disposition ?? null,
        characterId: token.characterId ?? null,
      };

      state.combatants = sortCombatants([...state.combatants, entry]);
      setCombatState(socket.campaignId, state);
      await broadcastInitiativeState(socket.campaignId);
      logger.debug('initiative.add', { name: token.name, campaignId: socket.campaignId });
    } catch (error) {
      logger.error('initiative.add failed', { err: error });
      socket.emit('error', { message: 'Não foi possível adicionar à iniciativa.' });
    }
  });

  /**
   * INITIATIVE.REMOVE — GM removes a token from the combatant list.
   */
  socket.on('initiative.remove', async (data: { tokenId: string }) => {
    try {
      if (!socket.campaignId) { socket.emit('error', { message: 'Você não está em uma campanha.' }); return; }
      if (!withinCeiling(socket, 'initiative.remove')) return;
      if (socket.role !== 'GM') { socket.emit('error', { message: GM_ONLY }); return; }

      const { tokenId } = data;
      if (!tokenId) { socket.emit('error', { message: 'Informe o token.' }); return; }

      // The turn passes on, and an emptied order ends the fight, as when a
      // combatant's token is deleted (withoutCombatants).
      const campaignId = socket.campaignId;
      const before = getCombatState(campaignId);
      const next = withoutCombatants(before, (c) => c.tokenId === tokenId);
      if (next) setCombatState(campaignId, next);
      await broadcastInitiativeState(campaignId);
      if (next) await turnStarted(campaignId, before, next);
    } catch (error) {
      logger.error('initiative.remove failed', { err: error });
      socket.emit('error', { message: 'Não foi possível remover da iniciativa.' });
    }
  });

  /**
   * INITIATIVE.SET — GM manually sets a token's initiative value.
   */
  socket.on('initiative.set', async (data: { tokenId: string; mapId: string; value: number | null }) => {
    try {
      if (!socket.campaignId) { socket.emit('error', { message: 'Você não está em uma campanha.' }); return; }
      if (!withinCeiling(socket, 'initiative.set')) return;
      if (socket.role !== 'GM') { socket.emit('error', { message: GM_ONLY }); return; }

      const { tokenId, mapId, value } = data;
      if (!tokenId || !mapId) { socket.emit('error', { message: 'Informe o token e o mapa.' }); return; }
      if (value !== null && typeof value !== 'number') { socket.emit('error', { message: 'O valor precisa ser um número ou nulo.' }); return; }

      // Persist to DB token record
      const map = await prisma.map.findUnique({ where: { id: mapId } });
      if (!map || map.campaignId !== socket.campaignId) { socket.emit('error', { message: 'Mapa não encontrado.' }); return; }

      await setTokenInitiative(mapId, tokenId, value);

      // Update in-memory combat state
      const state = getCombatState(socket.campaignId);
      const combatantIndex = state.combatants.findIndex((c) => c.tokenId === tokenId);
      if (combatantIndex !== -1) {
        state.combatants[combatantIndex].initiative = value;
        state.combatants = sortCombatants(state.combatants);
        setCombatState(socket.campaignId, state);
      }

      await broadcastInitiativeState(socket.campaignId);
      logger.debug('initiative.set', { tokenId, value, campaignId: socket.campaignId });
    } catch (error) {
      logger.error('initiative.set failed', { err: error });
      socket.emit('error', { message: 'Não foi possível definir o valor da iniciativa.' });
    }
  });

  /**
   * INITIATIVE.ROLL — roll initiative for a token using a dice expression.
   *
   * The GM may roll for anything on the map. A player may roll only for a token
   * they control, and only once the GM has put that token into the initiative
   * order — rolling is how you take your turn in a fight you are already part
   * of, not a way to insert yourself into one. Everything else about initiative
   * (who is in it, the order, whose turn it is) stays GM-only.
   *
   * This check is the real boundary: the tracker and the map menu only decide
   * whether to *offer* the control, and neither is trustworthy on its own.
   */
  socket.on('initiative.roll', async (data: { tokenId: string; mapId: string; expression?: unknown; characterName?: string }) => {
    // `characterName` is what older clients sent along; the server names the token itself now.
    try {
      if (!socket.campaignId) { socket.emit('error', { message: 'Você não está em uma campanha.' }); return; }
      // The GM rolls for a whole encounter, so the GM's rolls have a ceiling
      // of their own. Everyone else's is a dice roll: it writes the map, tells
      // the table and re-sends the order, and is counted against the dice
      // ceiling before anything is checked, as dice.roll is, so a flood of
      // rolls that would be refused is held to it too.
      if (!withinCeiling(socket, socket.role === 'GM' ? 'initiative.roll' : 'dice.roll')) return;

      // A spectator may not roll, as with dice.roll, and is told so before
      // anything is read. The token check below refuses one too, for a role
      // that changes while this handler waits on the database.
      if (!canRollDice(socket.role)) {
        socket.emit('error', { message: 'Espectadores não rolam iniciativa.' });
        return;
      }

      const { tokenId, mapId, expression } = data;
      if (!tokenId || !mapId) { socket.emit('error', { message: 'Informe o token e o mapa.' }); return; }
      if (expression !== undefined && typeof expression !== 'string') {
        socket.emit('error', { message: 'Expressão inválida: use um texto, como 1d20+2.' });
        return;
      }

      // `expression` is now only a fallback for combatants the server cannot
      // work initiative out for itself — see the resolution below. Validate it
      // when one is sent, since it still reaches the dice roller in that case.
      if (expression !== undefined) {
        try { parseDiceExpression(expression); } catch (err) {
          if (err instanceof DiceParserError) { socket.emit('error', { message: `Expressão inválida: ${err.message}` }); return; }
          throw err;
        }
      }

      // Fetch token name from DB for logging, with the campaign's current map:
      // a prepared map is the GM's until they switch to it (canReadMap).
      const map = await prisma.map.findUnique({ where: { id: mapId }, include: { campaign: { select: { currentMapId: true } } } });
      if (!map || map.campaignId !== socket.campaignId || !canReadMap(socket.role, mapId, map.campaign.currentMapId)) {
        socket.emit('error', { message: 'Mapa não encontrado.' });
        return;
      }

      const tokens = readTokens(map.tokens);
      const tokenIndex = tokens.findIndex((t) => t.id === tokenId);
      if (tokenIndex === -1) { socket.emit('error', { message: 'Token não encontrado.' }); return; }

      const token = tokens[tokenIndex];
      const state = getCombatState(socket.campaignId);
      const existingIndex = state.combatants.findIndex((c) => c.tokenId === tokenId);

      // Authorize. `controlledBy` is the same ownership field that decides who
      // may move a token (see handlers/tokens.ts), so a player can roll for
      // exactly the tokens they can already move.
      if (socket.role !== 'GM') {
        // The same predicate that decides who may move the token: a spectator
        // never, even one `controlledBy` still names from before a demotion.
        if (!canControlToken(socket.role, token.controlledBy, socket.userId)) {
          socket.emit('error', {
            message: socket.role === 'SPECTATOR'
              ? 'Espectadores não rolam iniciativa.'
              : 'Você só pode rolar iniciativa do seu próprio token.',
          });
          return;
        }
        if (existingIndex === -1) {
          socket.emit('error', { message: 'Esse token ainda não está na ordem de iniciativa.' });
          return;
        }
        // Initiative is rolled to establish the order, not to renegotiate it
        // mid-fight: it could be sent again until a good number came up. A GM
        // can still re-roll anyone, which is a deliberate call.
        if (state.active) {
          socket.emit('error', { message: 'O combate já começou. Peça ao mestre para mudar a sua iniciativa.' });
          return;
        }
        // Once each time the token joins the order, recorded now so a second
        // roll sent at the same moment is refused too.
        if (playerHasRolled(socket.campaignId, tokenId)) {
          socket.emit('error', { message: 'Você já rolou iniciativa neste combate. Peça ao mestre para mudá-la.' });
          return;
        }
        markPlayerRolled(socket.campaignId, tokenId);
      }

      if (!(await rollAndPlace({ campaignId: socket.campaignId, mapId, token, expression, wasInOrder: existingIndex !== -1 }))) {
        if (socket.role !== 'GM') markPlayerRolled(socket.campaignId, tokenId, false);
        socket.emit('error', { message: 'Token não encontrado.' });
        return;
      }
      await broadcastInitiativeState(socket.campaignId);
    } catch (error) {
      logger.error('initiative.roll failed', { err: error });
      socket.emit('error', { message: 'Não foi possível rolar a iniciativa.' });
    }
  });

  /**
   * INITIATIVE.ROLL_MISSING — GM rolls for every combatant without a value, in
   * one request, and with `start` begins the fight once they all have one. Who
   * could not be rolled for is named to the GM, and the fight then waits.
   */
  socket.on('initiative.roll_missing', async (data: { start?: unknown } | null) => {
    try {
      if (!socket.campaignId) { socket.emit('error', { message: 'Você não está em uma campanha.' }); return; }
      if (!withinCeiling(socket, 'initiative.roll_missing')) return;
      if (socket.role !== 'GM') { socket.emit('error', { message: GM_ONLY }); return; }

      const campaignId = socket.campaignId;
      const start = data?.start === true;
      const state = getCombatState(campaignId);
      if (state.combatants.length === 0) { socket.emit('error', { message: 'Adicione combatentes antes de rolar a iniciativa.' }); return; }
      if (start && state.active) { socket.emit('error', { message: 'O combate já começou.' }); return; }
      // Asked again while the first is still rolling (a double click): that
      // roll goes on alone, and starts the fight if either asked for it.
      const running = rollingMissing.get(campaignId);
      if (running) { running.start ||= start; return; }

      const request = { start };
      rollingMissing.set(campaignId, request);
      const missing = state.combatants.filter((c) => c.initiative === null);
      try {
        // Read together for the whole order. Should that fail, each roll reads its own.
        const characterIds = missing.flatMap((c) => c.characterId ?? []);
        const sheets = await readInitiativeSheets(campaignId, characterIds).catch((error) => {
          logger.warn('initiative.roll_missing: the sheets were not read together', { err: error, campaignId });
          return undefined;
        });
        for (const { tokenId, mapId } of missing) {
          // Read again for each: a player may have rolled, or the GM removed it, meanwhile.
          if (getCombatState(campaignId).combatants.find((c) => c.tokenId === tokenId)?.initiative !== null) continue;
          // One that fails leaves the others to be rolled and sent.
          try {
            const map = await prisma.map.findFirst({ where: { id: mapId, campaignId }, select: { tokens: true } });
            const token = map ? readTokens(map.tokens).find((t) => t.id === tokenId) : undefined;
            if (token) await rollAndPlace({ campaignId, mapId, token, wasInOrder: true, sheets });
          } catch (error) {
            logger.warn('initiative.roll_missing: one combatant was not rolled', { err: error, tokenId, campaignId });
          }
        }
      } finally {
        rollingMissing.delete(campaignId);
      }

      const rolled = getCombatState(campaignId);
      const failed = rolled.combatants.filter((c) => c.initiative === null && missing.some((m) => m.tokenId === c.tokenId));
      const starts = request.start && !rolled.active && rolled.combatants.length > 0;
      const started = starts && failed.length === 0 ? startedFight(rolled) : null;
      if (started) setCombatState(campaignId, started);
      await broadcastInitiativeState(campaignId);
      if (started) await turnStarted(campaignId, rolled, started);
      if (failed.length > 0) {
        const names = failed.map((c) => c.name).join(', ');
        socket.emit('error', { message: `Não foi possível rolar a iniciativa de: ${names}.${starts ? ' O combate não começou.' : ''}` });
      }
    } catch (error) {
      logger.error('initiative.roll_missing failed', { err: error });
      socket.emit('error', { message: 'Não foi possível rolar a iniciativa.' });
    }
  });

  /**
   * INITIATIVE.REORDER — GM drags combatants into a custom order.
   */
  socket.on('initiative.reorder', async (data: { orderedTokenIds: string[] }) => {
    try {
      if (!socket.campaignId) { socket.emit('error', { message: 'Você não está em uma campanha.' }); return; }
      if (!withinCeiling(socket, 'initiative.reorder')) return;
      if (socket.role !== 'GM') { socket.emit('error', { message: GM_ONLY }); return; }

      const { orderedTokenIds } = data;
      if (!Array.isArray(orderedTokenIds)) { socket.emit('error', { message: 'A ordem dos tokens precisa ser uma lista.' }); return; }

      const state = getCombatState(socket.campaignId);
      const combatantMap = new Map(state.combatants.map((c) => [c.tokenId, c]));
      const reordered: CombatantEntry[] = [];
      for (const id of orderedTokenIds) {
        const c = combatantMap.get(id);
        if (c) reordered.push(c);
      }
      // Keep any combatants not in the orderedTokenIds at the end
      for (const c of state.combatants) {
        if (!reordered.includes(c)) reordered.push(c);
      }
      state.combatants = reordered;
      setCombatState(socket.campaignId, state);
      await broadcastInitiativeState(socket.campaignId);
    } catch (error) {
      logger.error('initiative.reorder failed', { err: error });
      socket.emit('error', { message: 'Não foi possível reordenar a iniciativa.' });
    }
  });

  /**
   * INITIATIVE.START — GM begins combat (round 1, first combatant active).
   * A fight that is running is not started again: that would lose its round.
   */
  socket.on('initiative.start', async () => {
    try {
      if (!socket.campaignId) { socket.emit('error', { message: 'Você não está em uma campanha.' }); return; }
      if (!withinCeiling(socket, 'initiative.start')) return;
      if (socket.role !== 'GM') { socket.emit('error', { message: GM_ONLY }); return; }

      const state = getCombatState(socket.campaignId);
      if (state.active) { socket.emit('error', { message: 'O combate já começou.' }); return; }
      if (state.combatants.length === 0) { socket.emit('error', { message: 'Adicione combatentes antes de iniciar o combate.' }); return; }

      const started = startedFight(state);
      setCombatState(socket.campaignId, started);
      await broadcastInitiativeState(socket.campaignId);
      await turnStarted(socket.campaignId, state, started);
      logger.info('initiative.start', { campaignId: socket.campaignId, first: state.combatants[0].name });
    } catch (error) {
      logger.error('initiative.start failed', { err: error });
      socket.emit('error', { message: 'Não foi possível iniciar o combate.' });
    }
  });

  /**
   * INITIATIVE.NEXT — ends the current turn: the GM any, a player their own
   * combatant's. The client says which turn it advances from; one that is over
   * already (the second click of a double click) is ignored. A GM's client
   * that says none always advances; a player's has to say it.
   */
  socket.on('initiative.next', async (from?: { round?: unknown; currentTokenId?: unknown } | null) => {
    try {
      if (!socket.campaignId) { socket.emit('error', { message: 'Você não está em uma campanha.' }); return; }
      if (!withinCeiling(socket, 'initiative.next', null, socket.role === 'GM' ? undefined : PLAYER_NEXT_CEILING)) return;
      const campaignId = socket.campaignId;
      /** The fight, while the turn the client ends is still the current one. */
      const fightAtThatTurn = () => {
        const state = getCombatState(campaignId);
        if (!state.active || state.combatants.length === 0) { socket.emit('error', { message: 'Não há combate em andamento.' }); return null; }
        const over = (from?.round !== undefined && from.round !== state.round)
          || (from?.currentTokenId !== undefined && from.currentTokenId !== state.currentTokenId);
        return over ? null : state;
      };
      if (socket.role !== 'GM') {
        if (socket.role !== 'PLAYER') { socket.emit('error', { message: GM_ONLY }); return; }
        if (typeof from?.round !== 'number' || typeof from.currentTokenId !== 'string') {
          socket.emit('error', { message: 'Informe o turno que termina.' });
          return;
        }
        if (!fightAtThatTurn()) return;
        if (!(await playsCombatant(campaignId, from.currentTokenId, socket.userId))) {
          socket.emit('error', { message: 'Não é a sua vez.' });
          return;
        }
      }

      // Read again after the wait above: from here to the write nothing else runs.
      const state = fightAtThatTurn();
      if (!state) return;

      const moved = nextTurn(state);
      setCombatState(campaignId, moved);
      await broadcastInitiativeState(campaignId);
      await turnStarted(campaignId, state, moved);
      logger.debug('initiative.next', { round: moved.round, current: moved.currentTokenId, campaignId });
    } catch (error) {
      logger.error('initiative.next failed', { err: error });
      socket.emit('error', { message: 'Não foi possível avançar a iniciativa.' });
    }
  });

  /**
   * INITIATIVE.END — GM ends combat and clears all state.
   */
  socket.on('initiative.end', async () => {
    try {
      if (!socket.campaignId) { socket.emit('error', { message: 'Você não está em uma campanha.' }); return; }
      if (!withinCeiling(socket, 'initiative.end')) return;
      if (socket.role !== 'GM') { socket.emit('error', { message: GM_ONLY }); return; }

      clearCombatState(socket.campaignId);
      await broadcastInitiativeState(socket.campaignId);
      // Every state a feature started (Rage) ends with the fight; the fight is over whatever happens here.
      await bestEffort('initiative.end: ending running states', () => endAllStates(socket.campaignId!, socket.userId ?? ''));
      logger.info('initiative.end', { campaignId: socket.campaignId });
    } catch (error) {
      logger.error('initiative.end failed', { err: error });
      socket.emit('error', { message: 'Não foi possível encerrar o combate.' });
    }
  });

  /**
   * COMBAT.RESTORE — GM gives a combatant back part of what it spent this turn.
   */
  socket.on('combat.restore', async (data: { tokenId: string; what: string }) => {
    try {
      if (!socket.campaignId) { socket.emit('error', { message: 'Você não está em uma campanha.' }); return; }
      if (!withinCeiling(socket, 'combat.restore')) return;
      if (socket.role !== 'GM') { socket.emit('error', { message: GM_ONLY }); return; }

      const { tokenId, what } = data ?? ({} as { tokenId?: string; what?: string });
      if (typeof tokenId !== 'string' || !tokenId) { socket.emit('error', { message: 'Informe o token.' }); return; }
      if (!(RESTORABLE as readonly unknown[]).includes(what)) { socket.emit('error', { message: 'Parte desconhecida para restaurar.' }); return; }

      const campaignId = socket.campaignId;
      const restored = await withCombatLock(campaignId, (state) => {
        const spent = state.spend[tokenId];
        if (!spent) return false;
        switch (what as (typeof RESTORABLE)[number]) {
          // The action given back is the Attack action too.
          case 'action': restoreAction(spent); break;
          case 'bonus': spent.bonus = false; break;
          case 'reaction': spent.reaction = false; break;
          case 'movement': spent.movedFeet = 0; spent.dashes = 0; spent.overBudgetWarned = false; break;
          case 'attack': spent.attacksLeft += 1; break;
          // The weapons drawn or stowed this turn: the next one is free again.
          case 'interaction': spent.objectInteractions = 0; break;
        }
        setCombatState(campaignId, state);
        return true;
      });
      if (!restored) { socket.emit('error', { message: 'Esse token não está na iniciativa.' }); return; }
      await broadcastInitiativeState(campaignId);
    } catch (error) {
      logger.error('combat.restore failed', { err: error });
      socket.emit('error', { message: 'Não foi possível restaurar.' });
    }
  });

  /**
   * INITIATIVE.REQUEST_STATE — Client requests current state on (re)connect.
   */
  socket.on('initiative.request_state', async () => {
    try {
      if (!socket.campaignId) return;
      if (!stateRequestAllowed(socket, 'initiative.request_state')) return;
      await sendInitiativeState(io, socket.campaignId, [socket as unknown as Recipient]);
    } catch (error) {
      logger.error('initiative.request_state failed', { err: error });
    }
  });
}

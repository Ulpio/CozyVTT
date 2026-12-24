/**
 * The spells in force on their caster (the sheet's `activeSpells`): put there
 * by their cast, ended by their time, the fight, a rest, a new cast of the same
 * spell or the caster, and taken back by the GM's undo.
 */

import { randomUUID } from 'crypto';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../config/database';
import { ROUNDS_IN_A_MINUTE, type ActiveSpell } from '../../rules/actions/activeSpells';
import type { ActionCard, UndoRecord, Viewer } from '../../rules/actions/actionCard';
import type { ResolvedActionSpec } from '../../rules/actions/catalogue';
import { heldForAFight } from '../../rules/effects/spellBoons';
import { withMapsLocked } from '../../utils/mapTokens';
import { readTokens, toJson } from '../../utils/prisma-json';
import type { ActionRequest, ResolveOutcome } from '../actionResolver';
import {
  CANNOT_RESOLVE,
  NOT_YOUR_TOKEN,
  SPELL_ENDED,
  actingPlayer,
  afterCommit,
  announce,
  chatAction,
  chatName,
  controllersOf,
  holdSheets,
  inMapLock,
  mapTokensTx,
  maskFor,
  refuse,
  rolesIn,
  unnamedFor,
  writeSheets,
  writeTokens,
  type Actor,
  type HeldSheet,
  type Sheet,
} from './common';
import { endConcentration } from './concentration';
import type { TurnAt } from './economy';

/** One cast takes the place of another: of the same spell, and on the same creature when it helps one. */
const sameSpell = (a: ActiveSpell, b: ActiveSpell): boolean => a.actionId === b.actionId && a.onto === b.onto;

const spellsOf = (sheet: HeldSheet): ActiveSpell[] => (Array.isArray(sheet.data.activeSpells) ? sheet.data.activeSpells : []);

function setSpells(sheet: HeldSheet, spells: ActiveSpell[]): void {
  sheet.data.activeSpells = spells;
  sheet.changed = true;
}

/** Whether this cast is still in force on the caster's sheet. */
export const stillInForce = (sheet: HeldSheet | null, castId: string): boolean => !!sheet && spellsOf(sheet).some((s) => s.id === castId);

/** Puts a spell that goes on once cast in force on its caster, in place of an earlier cast of it. `at` is the turn it is cast in, none outside a fight. */
export function startSpell(spec: ResolvedActionSpec, sheet: HeldSheet | null, slotLevel: number | undefined, at: TurnAt | undefined, undo: UndoRecord): void {
  if (!spec.lasts || !sheet) return;
  const { id: actionId, name } = spec.option;
  putInForce(sheet, {
    id: randomUUID().slice(0, 13),
    actionId,
    name,
    ...(slotLevel !== undefined ? { slotLevel } : {}),
    lasts: spec.lasts,
    ...(at ? { endsRound: at.round + ROUNDS_IN_A_MINUTE } : {}),
  }, undo);
}

/** Puts this cast on its caster's sheet, in place of the one it renews. */
export function putInForce(sheet: HeldSheet, added: ActiveSpell, undo: UndoRecord): void {
  const removed = spellsOf(sheet).find((s) => sameSpell(s, added));
  // As many as the sheet keeps: the oldest goes first.
  setSpells(sheet, [...spellsOf(sheet).filter((s) => s !== removed), added].slice(-20));
  undo.spell = { characterId: sheet.character.id, added, ...(removed ? { removed } : {}) };
}

/** The spell a cast had taken the place of, or, when that one's cast was undone since, what it had replaced itself. */
async function standing(tx: Prisma.TransactionClient, campaignId: string, spell: ActiveSpell | undefined): Promise<ActiveSpell | undefined> {
  let current = spell;
  for (let i = 0; current && i < 20; i += 1) {
    const row = await tx.message.findFirst({
      where: { campaignId, type: 'CHARACTER_ACTION', metadata: { path: ['undo', 'spell', 'added', 'id'], equals: current.id } },
      select: { metadata: true },
    });
    const card = row?.metadata as unknown as ActionCard | undefined;
    if (!card?.undoneAt) return current;
    current = card.undo.spell?.removed;
  }
  return current;
}

/** Takes back what a card did to its caster's spells in force. One that has ended since by itself brings nothing back. */
export async function takeBackSpell(tx: Prisma.TransactionClient, campaignId: string, { spell }: UndoRecord, held: Map<string, HeldSheet>): Promise<void> {
  const sheet = spell && held.get(spell.characterId);
  if (!spell || !sheet) return;
  const { added, removed } = spell;
  if (added && !stillInForce(sheet, added.id)) return;
  const others = spellsOf(sheet).filter((s) => s.id !== added?.id);
  const back = await standing(tx, campaignId, removed);
  setSpells(sheet, back && !others.some((s) => sameSpell(s, back)) ? [...others, back] : others);
}

/** The caster ends a spell of its own, for nothing, at any time. */
export async function endSpell(campaignId: string, requester: Viewer, req: ActionRequest, actor: Actor, spec: ResolvedActionSpec): Promise<ResolveOutcome> {
  if (!actor.character || req.targetTokenIds !== undefined || req.targetTokenId !== undefined) return refuse(CANNOT_RESOLVE);
  const { id: characterId } = actor.character;
  const roles = await rolesIn(campaignId);
  const { mapId } = req;
  const outcome = await withMapsLocked([mapId], async (tx) => {
    const map = await tx.map.findUniqueOrThrow({ where: { id: mapId } });
    const token = readTokens(map.tokens).find((t) => t?.id === req.actorTokenId);
    if (!token) return refuse(NOT_YOUR_TOKEN);
    const held = await holdSheets(tx, [characterId]);
    const sheet = held.get(characterId);
    const removed = sheet && spellsOf(sheet).find((s) => s.id === spec.endsSpell);
    const concentrating = sheet?.data.concentratingOn;
    if (!sheet || (!removed && concentrating?.castId !== spec.endsSpell)) return refuse(SPELL_ENDED);
    const edits = await mapTokensTx(tx, mapId);
    const undo: UndoRecord = { mapId, hp: [], ...(removed ? { spell: { characterId, removed } } : {}) };
    if (removed) setSpells(sheet, spellsOf(sheet).filter((s) => s !== removed));
    else endConcentration(token.id, sheet, edits, undo);
    const actionName = `${removed?.name ?? concentrating!.name}: fim`;
    const card: ActionCard = {
      kind: 'action',
      actor: { tokenId: token.id, name: token.name },
      actionName,
      ...unnamedFor(token, actionName, controllersOf(token, actor.character, roles)),
      mode: 'normal',
      targets: [],
      undo,
    };
    const mask = maskFor(token);
    if (mask) card.actor.maskedName = mask;
    const player = actingPlayer(token, actor.character, roles);
    if (player) card.actor.userId = player;
    await writeTokens(tx, mapId, edits);
    const written = await writeSheets(tx, held);
    const message = await tx.message.create({
      data: { campaignId, userId: requester.userId, type: 'CHARACTER_ACTION', content: `${chatName(token.name, mask)}: ${chatAction(card)}`, metadata: toJson(card) },
      select: { id: true },
    });
    return { ok: true as const, messageId: message.id, card, after: afterCommit(written, held, edits.changedTokenIds, mapId, edits.elsewhere) };
  });
  if (!outcome.ok) return outcome;
  await announce(campaignId, requester, outcome.after);
  return { ok: true, messageId: outcome.messageId, card: outcome.card };
}

type Held = Sheet['concentratingOn'];

/** Ends the spells `over` picks on these characters, and the concentrations `overHeld` does, told to the table. */
async function endSpells(
  campaignId: string,
  where: Prisma.CharacterWhereInput,
  over: (spell: ActiveSpell) => boolean,
  overHeld: (on: Held) => boolean,
  byUserId: string,
): Promise<void> {
  const rows = await prisma.character.findMany({ where: { campaignId, gameSystem: 'FIFTH_EDITION', ...where }, select: { id: true, data: true } });
  const ids = rows.filter(({ data }) => {
    const sheet = data as unknown as Sheet | null;
    return (sheet?.activeSpells ?? []).some(over) || overHeld(sheet?.concentratingOn);
  }).map((c) => c.id);
  if (ids.length === 0) return;
  const mapId = (await prisma.campaign.findUnique({ where: { id: campaignId }, select: { currentMapId: true } }))?.currentMapId ?? undefined;
  const after = await inMapLock(mapId, async (tx) => {
    const held = await holdSheets(tx, ids);
    const edits = await mapTokensTx(tx, mapId);
    for (const sheet of held.values()) {
      if (spellsOf(sheet).some(over)) setSpells(sheet, spellsOf(sheet).filter((s) => !over(s)));
      // No card tells this end, so nothing keeps what would undo it.
      if (overHeld(sheet.data.concentratingOn)) endConcentration('', sheet, edits, { mapId, hp: [] });
    }
    await writeTokens(tx, mapId, edits);
    return afterCommit(await writeSheets(tx, held), held, edits.changedTokenIds, mapId, edits.elsewhere);
  });
  await announce(campaignId, { role: 'GM', userId: byUserId }, after);
}

/** The fight is over: so is every spell that lasts no longer than one. */
export const endFightSpells = (campaignId: string, byUserId = ''): Promise<void> => endSpells(campaignId, {}, (s) => s.lasts !== 'rest', heldForAFight, byUserId);

/** A character's turn starts in this round: its spells whose time is up end. */
export const endSpellsOfTurn = (campaignId: string, characterId: string, round: number): Promise<void> =>
  endSpells(
    campaignId,
    { id: characterId },
    (s) => s.lasts === 'turn' || (s.endsRound !== undefined && s.endsRound <= round),
    (on) => on?.endsRound !== undefined && on.endsRound <= round,
    '',
  );

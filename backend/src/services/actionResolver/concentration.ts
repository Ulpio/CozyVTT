/**
 * The end of a creature's concentration (0 hit points, a failed save) and its
 * return when the damage behind it is undone.
 *
 * A character's concentration is its sheet's `concentratingOn`. A token may
 * also carry the Concentrating mark, which someone at the table put there; it
 * goes with the concentration and comes back with it. A creature with no
 * sheet has the mark alone.
 */

import type { Prisma } from '@prisma/client';
import { prisma } from '../../config/database';
import { withMapsLocked } from '../../utils/mapTokens';
import { readTokens } from '../../utils/prisma-json';
import { extractCharacterHp } from '../../utils/characterHp';
import type { ActionCard, UndoRecord, Viewer } from '../../rules/actions/actionCard';
import type { Sheet, HeldSheet, TokenEdits } from './common';
import { getState } from '../../websocket/initiativeState';
import logger from '../../utils/logger';
import { announce, mapTokensTx, sameJson, setCondition, writeTokens } from './common';

/** The mark as the token editor writes it (frontend/src/utils/conditions.ts). */
export const MARK = 'Concentrating';

/** A 5e sheet with no concentration left when it is at 0 hit points; any other sheet as it is. */
export function sheetAtZero(gameSystem: string | null, data: unknown): unknown {
  if (gameSystem !== 'FIFTH_EDITION' || !(data as { concentratingOn?: unknown } | null)?.concentratingOn) return data;
  const hp = extractCharacterHp(gameSystem, data as Record<string, unknown>);
  return hp && hp.current <= 0 ? { ...(data as object), concentratingOn: null } : data;
}

/** A token's conditions without the Concentrating mark. */
export const withoutMark = (conditions: string[]): string[] => conditions.filter((c) => c !== MARK);

const isMarked = (token: TokenEdits['tokens'][number] | undefined): boolean =>
  Array.isArray(token?.conditions) && token.conditions.includes(MARK);

/** Ends the concentration of the creature behind a token, on its sheet and its tokens of the map, recorded on `undo`. */
export function endConcentration(tokenId: string, sheet: HeldSheet | null, edits: TokenEdits, undo: UndoRecord): void {
  const before = sheet?.data.concentratingOn ?? null;
  const marked = edits.tokens
    .filter((t) => isMarked(t) && (t.id === tokenId || (sheet !== null && t.characterId === sheet.character.id)))
    .map((t) => t.id);
  if (!before && marked.length === 0) return;
  if (sheet && before) {
    sheet.data.concentratingOn = null;
    sheet.changed = true;
  }
  for (const id of marked) setCondition(edits, id, MARK, false);
  const ended: NonNullable<UndoRecord['concentrationEnded']>[number] = { tokenId, before, marked, at: new Date().toISOString() };
  if (sheet) {
    ended.characterId = sheet.character.id;
    (edits.ended ??= []).push(ended);
  }
  undo.concentrationEnded = [...(undo.concentrationEnded ?? []), ended];
}

/** Concentrating marks, or another condition when `name` says so, to put on or take off on one other map, by token id. */
export interface MarksElsewhere {
  mapId: string;
  tokenIds: string[];
  name?: string;
  on: boolean;
}

/**
 * Notes, on the records of the concentrations and states a change to `mapId`
 * ended, the characters' marked tokens on the campaign's other maps, and leaves them on
 * `edits` to be cleared after the commit. Those maps are only read here: their
 * locks are never taken while this one's is held.
 */
export async function findMarksElsewhere(tx: Prisma.TransactionClient, mapId: string, edits: TokenEdits): Promise<void> {
  const { campaignId } = await tx.map.findUniqueOrThrow({ where: { id: mapId }, select: { campaignId: true } });
  const maps = await tx.map.findMany({ where: { campaignId, id: { not: mapId } }, select: { id: true, tokens: true } });
  const records = [...(edits.ended ?? []).map((ended) => ({ ended, name: MARK })), ...(edits.endedStates ?? []).map((ended) => ({ ended, name: ended.stateName }))];
  for (const { ended, name } of records) {
    const wears = (t: TokenEdits['tokens'][number] | undefined) => t?.characterId === ended.characterId && Array.isArray(t?.conditions) && t.conditions.includes(name);
    const elsewhere = maps
      .map((map) => ({ mapId: map.id, tokenIds: readTokens(map.tokens).filter(wears).map((t) => t.id) }))
      .filter((m) => m.tokenIds.length > 0);
    if (elsewhere.length === 0) continue;
    ended.elsewhere = elsewhere;
    (edits.elsewhere ??= []).push(...elsewhere.map((m) => ({ ...m, name, on: false })));
  }
  delete edits.ended;
  delete edits.endedStates;
}

/** Puts on or takes off the marks a committed change left to other maps, each under its own lock. A failure leaves the change standing. */
export async function setMarksElsewhere(campaignId: string, by: Viewer, marks: MarksElsewhere[]): Promise<void> {
  for (const { mapId, tokenIds, on, name = MARK } of marks) {
    try {
      const changed = await withMapsLocked([mapId], async (tx) => {
        const edits = await mapTokensTx(tx, mapId);
        for (const id of tokenIds) setCondition(edits, id, name, on);
        await writeTokens(tx, mapId, edits);
        return edits.changedTokenIds;
      });
      await announce(campaignId, by, { characters: [], hpCharacterIds: new Set(), tokenIds: changed, mapId });
    } catch (err) {
      logger.warn('Token condition not changed on another map; the change stands', { err, mapId, name });
    }
  }
}

/**
 * What a character that was concentrating on `on` at a moment may go back to:
 * `on`, unless the cast that took it up has been undone since, and then what
 * that cast had replaced, followed the same way. Null when nothing is left. A
 * concentration no card took up (typed on the sheet) stands. One counted in the
 * rounds of a fight does not come back once they, or the fight, are over.
 */
export async function standingConcentration(tx: Prisma.TransactionClient, characterId: string, campaignId: string, on: unknown, until: Date): Promise<unknown> {
  const { endsRound } = (on ?? {}) as { endsRound?: number };
  const fight = getState(campaignId);
  if (!on || (endsRound !== undefined && (!fight.active || fight.round >= endsRound))) return null;
  const rows = await tx.message.findMany({
    where: { campaignId, type: 'CHARACTER_ACTION', createdAt: { lt: until }, metadata: { path: ['undo', 'concentration', 'characterId'], equals: characterId } },
    orderBy: { createdAt: 'desc' },
    take: 100,
    select: { metadata: true, createdAt: true },
  });
  for (const row of rows) {
    const card = row.metadata as unknown as ActionCard;
    const taken = card.undo.concentration!;
    if (!sameJson(taken.after ?? null, on)) continue;
    if (!card.undoneAt) return on;
    if (!taken.before) return null;
    return standingConcentration(tx, characterId, campaignId, taken.before, row.createdAt);
  }
  return on;
}

/**
 * Gives back the concentrations a card ended on the tokens `include` lets
 * through. Run it once the hit points are back: a creature that has taken up
 * another concentration since, or is at 0 hit points still, is left alone, and
 * a spell whose cast was undone in the meantime does not come back.
 */
export async function restoreConcentration(
  tx: Prisma.TransactionClient,
  campaignId: string,
  undo: UndoRecord,
  held: Map<string, HeldSheet>,
  edits: TokenEdits,
  include: (tokenId: string) => boolean,
): Promise<void> {
  for (const { tokenId, characterId, before, marked, at, elsewhere } of undo.concentrationEnded ?? []) {
    if (!include(tokenId)) continue;
    if (characterId) {
      const sheet = held.get(characterId);
      const hp = sheet ? extractCharacterHp(sheet.character.gameSystem, sheet.data as Record<string, unknown>) : null;
      if (!sheet || sheet.data.concentratingOn || (hp && hp.current <= 0)) continue;
      if (before) {
        const back = await standingConcentration(tx, characterId, campaignId, before, at ? new Date(at) : new Date());
        if (!back) continue;
        sheet.data.concentratingOn = back as Sheet['concentratingOn'];
        sheet.changed = true;
      }
    } else {
      const hp = edits.tokens.find((t) => t?.id === tokenId)?.hp;
      if (hp && hp.current <= 0) continue;
    }
    for (const id of marked) setCondition(edits, id, MARK, true);
    if (elsewhere) (edits.elsewhere ??= []).push(...elsewhere.map((m) => ({ ...m, on: true })));
  }
}

/** Takes the mark off every token of a character in the campaign, for a change of hit points made outside an action. */
export async function clearConcentrationMarks(campaignId: string, characterId: string, userId: string): Promise<void> {
  const wears = (t: TokenEdits['tokens'][number] | undefined) => t?.characterId === characterId && isMarked(t);
  const maps = await prisma.map.findMany({ where: { campaignId }, select: { id: true, tokens: true } });
  const by: Viewer = { role: 'GM', userId };
  for (const map of maps) {
    if (!readTokens(map.tokens).some(wears)) continue;
    const tokenIds = await withMapsLocked([map.id], async (tx) => {
      const edits = await mapTokensTx(tx, map.id);
      for (const token of edits.tokens.filter(wears)) setCondition(edits, token.id, MARK, false);
      await writeTokens(tx, map.id, edits);
      return edits.changedTokenIds;
    });
    await announce(campaignId, by, { characters: [], hpCharacterIds: new Set(), tokenIds, mapId: map.id });
  }
}

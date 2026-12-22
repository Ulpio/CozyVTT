/**
 * The end of a creature's concentration (0 hit points, a failed save) and its
 * return when the damage behind it is undone.
 *
 * A character's concentration is its sheet's `concentratingOn`. A token may
 * also carry the Concentrating mark, which someone at the table put there; it
 * goes with the concentration and comes back with it. A creature with no
 * sheet has the mark alone.
 */

import { prisma } from '../../config/database';
import { withMapsLocked } from '../../utils/mapTokens';
import { readTokens } from '../../utils/prisma-json';
import { extractCharacterHp } from '../../utils/characterHp';
import type { UndoRecord, Viewer } from '../../rules/actions/actionCard';
import type { Sheet, HeldSheet, TokenEdits } from './common';
import { announce, mapTokensTx, writeTokens } from './common';
import { setCondition } from './features';

/** The mark as the token editor writes it (frontend/src/utils/conditions.ts). */
const MARK = 'Concentrating';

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
  const ended: NonNullable<UndoRecord['concentrationEnded']>[number] = { tokenId, before, marked };
  if (sheet) ended.characterId = sheet.character.id;
  undo.concentrationEnded = [...(undo.concentrationEnded ?? []), ended];
}

/**
 * Gives back the concentrations a card ended on the tokens `include` lets
 * through. Run it once the hit points are back: a creature that has taken up
 * another concentration since, or is at 0 hit points still, is left alone.
 */
export function restoreConcentration(undo: UndoRecord, held: Map<string, HeldSheet>, edits: TokenEdits, include: (tokenId: string) => boolean): void {
  for (const { tokenId, characterId, before, marked } of undo.concentrationEnded ?? []) {
    if (!include(tokenId)) continue;
    if (characterId) {
      const sheet = held.get(characterId);
      const hp = sheet ? extractCharacterHp(sheet.character.gameSystem, sheet.data as Record<string, unknown>) : null;
      if (!sheet || sheet.data.concentratingOn || (hp && hp.current <= 0)) continue;
      if (before) {
        sheet.data.concentratingOn = before as Sheet['concentratingOn'];
        sheet.changed = true;
      }
    } else {
      const hp = edits.tokens.find((t) => t?.id === tokenId)?.hp;
      if (hp && hp.current <= 0) continue;
    }
    for (const id of marked) setCondition(edits, id, MARK, true);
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

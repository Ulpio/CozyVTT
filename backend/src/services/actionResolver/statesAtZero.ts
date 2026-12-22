/**
 * A state that ends when its character falls to 0 hit points (Rage: it falls
 * unconscious), and its return when the damage behind it is undone.
 *
 * A state is the sheet's `activeStates` and a condition on the character's
 * tokens; both go together and come back together, on every map of the
 * campaign. Changes of hit points outside an action end it too
 * (endStatesAtZero in features.ts), with nothing to undo.
 */

import type { Prisma } from '@prisma/client';
import { extractCharacterHp } from '../../utils/characterHp';
import type { ActionCard, UndoRecord } from '../../rules/actions/actionCard';
import { stateNameOf } from '../../rules/actions/features';
import { setCondition, type HeldSheet, type TokenEdits } from './common';

/** Adds a feature id to a sheet's running states, or takes it out. */
export function setActiveState(sheet: HeldSheet, featureId: string, on: boolean): void {
  const now = Array.isArray(sheet.data.activeStates) ? sheet.data.activeStates : [];
  if (now.includes(featureId) === on) return;
  sheet.data.activeStates = on ? [...now, featureId] : now.filter((id) => id !== featureId);
  sheet.changed = true;
}

/** Whether a sheet that keeps hit points is at 0. */
export function atZero(sheet: Pick<HeldSheet, 'character' | 'data'>): boolean {
  const hp = extractCharacterHp(sheet.character.gameSystem, sheet.data as Record<string, unknown>);
  return !!hp && hp.current <= 0;
}

/** Ends the running states of a character that has just fallen to 0 and that say they end there, recorded on `undo`. */
export function endStatesFallen(tokenId: string, sheet: HeldSheet, edits: TokenEdits, undo: UndoRecord): void {
  for (const feature of sheet.endAtZero ?? []) {
    if (!(sheet.data.activeStates ?? []).includes(feature.id)) continue;
    const stateName = stateNameOf(feature);
    const marked = edits.tokens
      .filter((t) => (t?.id === tokenId || t?.characterId === sheet.character.id) && Array.isArray(t.conditions) && t.conditions.includes(stateName))
      .map((t) => t.id);
    setActiveState(sheet, feature.id, false);
    // What it gives stops with it, for the rest of this action.
    if (sheet.states) sheet.states = sheet.states.filter((s) => s.id !== feature.id);
    for (const id of marked) setCondition(edits, id, stateName, false);
    const ended: NonNullable<UndoRecord['statesEnded']>[number] = { tokenId, characterId: sheet.character.id, featureId: feature.id, stateName, marked, at: new Date().toISOString() };
    (edits.endedStates ??= []).push(ended);
    undo.statesEnded = [...(undo.statesEnded ?? []), ended];
  }
}

/** Whether the card that started a state, as it ran at a moment, stands: one undone since leaves nothing to come back. */
async function startStands(tx: Prisma.TransactionClient, campaignId: string, featureId: string, characterId: string, until: Date): Promise<boolean> {
  const started = await tx.message.findFirst({
    where: {
      campaignId, type: 'CHARACTER_ACTION', createdAt: { lt: until },
      AND: [
        { metadata: { path: ['undo', 'state', 'characterId'], equals: characterId } },
        { metadata: { path: ['undo', 'state', 'featureId'], equals: featureId } },
        { metadata: { path: ['undo', 'state', 'started'], equals: true } },
      ],
    },
    orderBy: { createdAt: 'desc' },
    select: { metadata: true },
  });
  return !(started?.metadata as unknown as ActionCard | undefined)?.undoneAt;
}

/**
 * Gives back the states a card ended on the tokens `include` lets through.
 * Run it once the hit points are back: a character still at 0, or whose state
 * runs again already, is left alone.
 */
export async function restoreStates(
  tx: Prisma.TransactionClient,
  campaignId: string,
  undo: UndoRecord,
  held: Map<string, HeldSheet>,
  edits: TokenEdits,
  include: (tokenId: string) => boolean,
): Promise<void> {
  for (const { tokenId, characterId, featureId, stateName, marked, at, elsewhere } of undo.statesEnded ?? []) {
    const sheet = held.get(characterId);
    if (!include(tokenId) || !sheet || atZero(sheet) || (sheet.data.activeStates ?? []).includes(featureId)) continue;
    if (!(await startStands(tx, campaignId, featureId, characterId, new Date(at)))) continue;
    setActiveState(sheet, featureId, true);
    for (const id of marked) setCondition(edits, id, stateName, true);
    if (elsewhere) (edits.elsewhere ??= []).push(...elsewhere.map((m) => ({ ...m, name: stateName, on: true })));
  }
}

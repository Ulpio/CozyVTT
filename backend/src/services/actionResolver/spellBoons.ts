/**
 * The spells of rules/effects/spellBoons.ts in the resolver: putting a cast on
 * its targets, and reading which are still held for whoever rolls or is
 * attacked.
 */

import { randomUUID } from 'crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from '../../config/database';
import type { ActionCard, ActionCardTarget, CardModifier, UndoRecord } from '../../rules/actions/actionCard';
import { ROUNDS_IN_A_MINUTE } from '../../rules/actions/activeSpells';
import type { ResolvedActionSpec } from '../../rules/actions/catalogue';
import type { Rng } from '../../rules/actions/types';
import { acEffect, armourGiven, castsInForce, heldCasts, heldForAFight, spellBoon, type BoonDie } from '../../rules/effects/spellBoons';
import type { ActiveEffect } from '../../rules/effects/types';
import { armourWorn } from '../inventory';
import { putInForce } from './activeSpells';
import { chatName, spellRef, type HeldSheet, type Sheet } from './common';
import type { TurnAt } from './economy';

type Db = PrismaClient | Prisma.TransactionClient;

export const IN_ARMOUR = 'Quem veste armadura não recebe essa magia.';

/** As many casts as a sheet keeps (the schema's limit); the oldest goes first. */
const MOST_KEPT = 20;

export interface Boons {
  /** What they add to the armour class. */
  active: ActiveEffect[];
  /** The dice they add to attack rolls and saves. */
  dice: BoonDie[];
}

/** What the spells still held give a character; no query for one no such spell was cast on. */
export async function boonsOn(campaignId: string, sheet: Sheet, db: Db = prisma): Promise<Boons> {
  const on = Array.isArray(sheet?.spellEffects) ? sheet.spellEffects : [];
  if (on.length === 0) return { active: [], dice: [] };
  const casters = await db.character.findMany({ where: { campaignId, id: { in: [...new Set(on.map((c) => c.casterId))] } }, select: { id: true, data: true } });
  const held = new Map(casters.map((c) => [c.id, heldCasts(c.data as unknown as Sheet)]));
  const casts = castsInForce(on, (c) => held.get(c.casterId)?.has(c.castId) === true);
  const armour = casts.some((c) => spellBoon(c.slug)!.unarmoured !== undefined)
    ? await armourWorn(campaignId, Array.isArray(sheet.inventory) ? sheet.inventory : [], db)
    : { body: undefined, shield: false };
  const boons: Boons = { active: [], dice: [] };
  for (const cast of casts) {
    const boon = spellBoon(cast.slug)!;
    const ac = armourGiven(boon, sheet, armour);
    if (ac !== 0) boons.active.push(acEffect(cast, ac));
    if (boon.die !== undefined) boons.dice.push({ label: cast.name, die: boon.die });
  }
  return boons;
}

/** Why the spell does nothing for one of these, asked before anything is spent. */
export async function boonRefusal(campaignId: string, spec: ResolvedActionSpec, targets: (HeldSheet | null)[], db: Db): Promise<string | undefined> {
  if (spec.boon?.unarmoured === undefined) return undefined;
  for (const sheet of targets) {
    if (sheet && (await armourWorn(campaignId, sheet.data.inventory ?? [], db)).body !== undefined) return IN_ARMOUR;
  }
  return undefined;
}

/**
 * Puts the cast on its targets. One with no sheet has nowhere to keep it, and
 * a spell that lasts until the caster's next turn has no turn to end at outside
 * a fight (`at`): the card leaves those to the table.
 */
export function giveBoon(
  spec: ResolvedActionSpec,
  caster: HeldSheet | null,
  targets: { entry: ActionCardTarget; sheet: HeldSheet | null }[],
  slotLevel: number | undefined,
  at: TurnAt | undefined,
  card: ActionCard,
  undo: UndoRecord,
): void {
  const boon = spec.boon!;
  card.spellEffect = {
    ...(boon.ac !== undefined ? { ac: boon.ac } : {}),
    ...(boon.unarmoured !== undefined ? { unarmoured: boon.unarmoured } : {}),
    ...(boon.die !== undefined ? { die: boon.die } : {}),
    until: boon.lasts,
  };
  // The undo keeps this same concentration, its round with it.
  const held = boon.lasts === 'concentration' ? caster?.data.concentratingOn : undefined;
  if (held && at && heldForAFight(held)) held.endsRound = at.round + ROUNDS_IN_A_MINUTE;
  const tracked = caster !== null && (boon.lasts !== 'turn' || at !== undefined);
  const reached = tracked ? targets.filter((t) => t.sheet) : [];
  for (const { entry, sheet } of targets) entry.boon = tracked && sheet ? 'given' : 'table';
  if (!caster || reached.length === 0) return;

  let castId = held?.castId;
  if (boon.lasts !== 'concentration') {
    castId = randomUUID().slice(0, 13);
    const { sheet: onto, entry } = reached[0];
    const other = onto!.character.id !== caster.character.id;
    putInForce(caster, {
      id: castId,
      actionId: spec.option.id,
      name: other ? `${spec.option.name} (${chatName(entry.name, entry.maskedName)})`.slice(0, 200) : spec.option.name,
      ...(slotLevel !== undefined ? { slotLevel } : {}),
      lasts: boon.lasts,
      onto: onto!.character.id,
    }, undo);
  }
  const slug = spellRef(spec.option.id)?.slug;
  if (!castId || !slug) return;
  for (const { sheet } of reached) {
    const cast = { castId, casterId: caster.character.id, slug, name: spec.option.name };
    sheet!.data.spellEffects = [...(sheet!.data.spellEffects ?? []), cast].slice(-MOST_KEPT);
    sheet!.changed = true;
  }
}

/** Rolls the dice spells add to an attack roll or a save, each as a line of the card. */
export const rollBoonDice = (held: Pick<HeldSheet, 'boonDice'> | null | undefined, rng: Rng): { label: string; value: number }[] =>
  (held?.boonDice ?? []).map(({ label, die }) => ({ label, value: rng(die) }));

export const sumOf = (modifiers: Pick<CardModifier, 'value'>[]): number => modifiers.reduce((sum, m) => sum + (m.value ?? 0), 0);

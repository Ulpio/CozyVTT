/**
 * What a `check.roll` over the socket may carry, and a typed roll of
 * `gm.secretCheck`: which check of which character, never its numbers.
 */

import { z } from 'zod';
import { ABILITIES } from '../utils/itemEffects';
import { MAX_ROLL_CHARACTER_NAME_LENGTH, MAX_ROLL_PURPOSE_LENGTH } from './diceLimits';
import { FIFTH_EDITION_CUSTOM_SKILL_NAME_MAX } from './game-systems/sheetLimits';

const INVALID = 'O teste pedido é inválido.';
const ability = z.enum(ABILITIES);

export const SheetCheckSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('ability'), ability }),
  z.object({ kind: z.literal('save'), ability }),
  // Longer than any of the book's keys.
  z.object({ kind: z.literal('skill'), skill: z.string().min(1).max(40) }),
  z.object({ kind: z.literal('customSkill'), name: z.string().min(1).max(FIFTH_EDITION_CUSTOM_SKILL_NAME_MAX), ability }),
  z.object({ kind: z.literal('initiative') }),
]);

export const CheckRollSchema = z.object({
  characterId: z.string().min(1),
  check: SheetCheckSchema,
  mode: z.enum(['normal', 'advantage', 'disadvantage']).default('normal'),
  secret: z.boolean().default(false),
  /** The name to file the roll under in place of the character's, for a token that may not be named in front of everyone. */
  publicName: z.string().min(1).max(MAX_ROLL_CHARACTER_NAME_LENGTH).optional(),
  purpose: z.string().max(MAX_ROLL_PURPOSE_LENGTH, { error: `O nome da rolagem pode ter até ${MAX_ROLL_PURPOSE_LENGTH} caracteres.` }).nullish(),
});

/** A typed roll of gm.secretCheck, always secret; the GM's panel may name the character itself. */
export const SecretCheckSchema = CheckRollSchema.omit({ secret: true, publicName: true }).extend({
  characterName: z.string().max(MAX_ROLL_CHARACTER_NAME_LENGTH).nullish(),
});

/** Why a request was refused, in words for the player. */
export function checkRefusal(error: z.ZodError): string {
  return error.issues.find((issue) => issue.code === 'too_big' && issue.path[0] === 'purpose')?.message ?? INVALID;
}

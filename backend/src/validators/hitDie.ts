/** What `character.hitdice.spend` may carry: whose pool, which one, and how the roll is told. */

import { z } from 'zod';
import { CheckRollSchema } from './sheetCheck';

export const HitDieSpendSchema = CheckRollSchema.pick({ characterId: true, token: true, secret: true, purpose: true }).extend({
  index: z.number().int().min(0),
});

/**
 * Where a roll's bonus and advantage came from, in one line:
 * "+2 (Botas do Batedor), vantagem (Fúria)". Empty when the roll names
 * nothing, as an old one or one whose origins this viewer was not sent. The
 * list comes from a JSON column, so what does not read as an origin is left out.
 */

import type { TFunction } from 'i18next';
import { modifierLines } from '@/components/campaign/actionCardText';

export function rollOrigins(t: TFunction, modifiers: unknown): string {
  if (!Array.isArray(modifiers)) return '';
  const named = modifiers.flatMap((entry: unknown) => {
    const { label, value, mode, die } = (entry ?? {}) as Record<string, unknown>;
    const brought = {
      ...(typeof value === 'number' ? { value } : {}),
      ...(typeof die === 'number' ? { die } : {}),
      ...(mode === 'advantage' || mode === 'disadvantage' ? { mode } as const : {}),
    };
    return typeof label === 'string' && Object.keys(brought).length > 0 ? [{ label, ...brought }] : [];
  });
  return modifierLines(t, named).join(', ');
}

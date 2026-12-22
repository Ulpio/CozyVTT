/**
 * Where a roll's bonus and advantage came from, on the roll in the panel, the
 * secret roll's popup (the same card) and the compact log. A roll that names
 * nothing, an old one or one whose origins this viewer was not sent, looks as
 * it did before there were any.
 */

import { it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import { createElement } from 'react';
import { inPortuguese } from '@/test/inPortuguese';
import DiceResult from '../DiceResult';
import type { DiceRolledEvent } from '@/types';

vi.mock('framer-motion', () => ({
  useReducedMotionConfig: () => false,
  motion: new Proxy({}, {
    get: () => ({ children, className }: { children?: unknown; className?: string }) => createElement('div', { className }, children as never),
  }),
}));

const roll = (modifiers?: unknown): DiceRolledEvent => ({
  id: 'r1', userId: 'u1', userName: 'Mara', characterName: 'Bramble', expression: '2d20kh1+7', result: 20,
  purpose: 'Teste de Furtividade', timestamp: '2026-01-01T12:00:00.000Z', secret: false,
  breakdown: {
    expression: '2d20kh1+7', formula: '13 + 7', total: 20,
    rolls: [{ type: 'dice', notation: '2d20kh1', count: 2, sides: 20, results: [13, 4], kept: [13], total: 13 }, { type: 'modifier', value: 7 }],
    ...(modifiers === undefined ? {} : { modifiers }),
  },
}) as DiceRolledEvent;
const draw = (modifiers: unknown, dense: boolean) => render(<DiceResult roll={roll(modifiers)} isCurrentUser dense={dense} />).container;

const FROM = [{ label: 'Botas do Batedor', value: 2 }, { label: 'Anel', value: -1 }, { label: 'Fúria', mode: 'advantage' }, { label: 'Cota', mode: 'disadvantage' }];

it.each([false, true])('names each item and state with what it brought (compact: %s)', async (dense) => {
  await inPortuguese(() => {
    expect(draw(FROM, dense)).toHaveTextContent('+2 (Botas do Batedor), -1 (Anel), vantagem (Fúria), desvantagem (Cota)');
  });
});

it.each([false, true])('draws a roll that names nothing exactly as one with no origins (compact: %s)', (dense) => {
  const old = draw(undefined, dense).innerHTML;
  expect(old).not.toContain('data-origins');
  for (const nothing of [[], null, 'x', [{ value: 2 }], [null], [{ label: 'Anel' }]]) expect(draw(nothing, dense).innerHTML).toBe(old);
});

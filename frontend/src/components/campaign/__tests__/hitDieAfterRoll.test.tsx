/**
 * A hit die is spent by one request to the server.
 *
 * Spending one used to be a dice roll followed by a decrement, which healed
 * nothing. The server now rolls, heals and takes the die off the pool, so
 * every place that spends one asks for just that, naming the pool.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, renderHook, screen, fireEvent } from '@testing-library/react';
import CharacterRollPicker from '../CharacterRollPicker';
import { useTableRoll } from '@/hooks/useTableRoll';
import type socketClient from '@/services/socket';
import type { Character, CharacterData, GameSystem } from '@/types';

const showToast = vi.hoisted(() => vi.fn());
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast }) }));

const corvel: Character = {
  id: 'char-2',
  userId: 'bob',
  campaignId: 'camp-1',
  gameSystem: 'FIFTH_EDITION' as GameSystem,
  name: 'Corvel',
  data: {
    characterName: 'Corvel',
    stats: {
      strength: { score: 16, modifier: 3 }, dexterity: { score: 12, modifier: 1 }, constitution: { score: 14, modifier: 2 },
      intelligence: { score: 10, modifier: 0 }, wisdom: { score: 10, modifier: 0 }, charisma: { score: 8, modifier: -1 },
    },
    hitDice: [{ class: 'Fighter', die: '1d10', total: '5d10', remaining: 3 }],
  } as unknown as CharacterData,
  tokenImageUrl: null,
  createdAt: '',
  updatedAt: '',
};

const spend = { check: { kind: 'hitDie', index: 0 }, mode: 'normal' };

it('names the pool from a roll window, with the token it was opened from', () => {
  const onRoll = vi.fn();
  render(<CharacterRollPicker character={corvel} token={{ tokenId: 't1', mapId: 'm1' }} onRoll={onRoll} onClose={() => undefined} anchorX={0} anchorY={0} />);
  fireEvent.click(screen.getByRole('button', { name: /Fighter 1d10/ }));
  expect(onRoll.mock.calls).toEqual([['1d10+2', 'Spend a Hit Die (Fighter)', 'Corvel', { characterId: 'char-2', ...spend, token: { tokenId: 't1', mapId: 'm1' } }]]);
});

it('names the pool from the 5E sheet', async () => {
  const { FifthEditionCharacterView } = await import('@/components/character-sheets/fifth-edition/FifthEditionCharacterView');
  const onRoll = vi.fn();
  render(<FifthEditionCharacterView character={corvel} onRoll={onRoll} />);
  fireEvent.click(screen.getByRole('tab', { name: /Combat/ }));
  fireEvent.click(screen.getByTitle('Spend one hit die: roll 1d10+2 and regain that many hit points'));
  expect(onRoll.mock.calls).toEqual([['1d10+2', 'Spend a Hit Die (Fighter)', spend]]);
});

describe('at the table', () => {
  const rollDice = vi.fn();
  const rollCheck = vi.fn();
  const spendHitDie = vi.fn();
  const table = { rollDice, rollCheck, spendHitDie } as unknown as typeof socketClient;
  const ask = { check: { characterId: 'char-2', check: { kind: 'hitDie' as const, index: 1 }, mode: 'normal' as const, token: { tokenId: 't1', mapId: 'm1' } }, purpose: 'Spend a Hit Die' };

  beforeEach(() => { for (const f of [rollDice, rollCheck, spendHitDie, showToast]) f.mockReset(); });

  it('sends the one request, and no roll beside it', async () => {
    spendHitDie.mockResolvedValue({ ok: true, id: 'roll-1' });
    const onMade = vi.fn();
    const { result } = renderHook(() => useTableRoll(table));
    expect(await result.current({ ...ask, secret: true }, onMade)).toBe(true);
    expect(spendHitDie.mock.calls).toEqual([[{ characterId: 'char-2', index: 1, token: { tokenId: 't1', mapId: 'm1' }, purpose: 'Spend a Hit Die', secret: true }]]);
    expect(onMade).toHaveBeenCalledWith('roll-1');
    expect(rollDice).not.toHaveBeenCalled();
    expect(rollCheck).not.toHaveBeenCalled();
  });

  it('says why it was refused', async () => {
    spendHitDie.mockResolvedValue({ ok: false, error: 'Dados de vida só são gastos fora do combate.' });
    const { result } = renderHook(() => useTableRoll(table));
    expect(await result.current(ask)).toBe(false);
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining('Dados de vida só são gastos fora do combate.'), 'error');
  });
});

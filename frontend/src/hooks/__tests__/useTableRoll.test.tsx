/**
 * A roll made from a sheet, a roll picker or the map's menus says when it is
 * refused.
 *
 * These sent the roll and forgot it: refused (too many rolls, no connection),
 * nothing happened where it was made, and the Dice panel, which caught every
 * error on the socket, showed the reason in a tab that might not be open.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { inPortuguese } from '@/test/inPortuguese';
import type { CharacterCheck, DiceRollAck, DiceRollEvent } from '@/types';

const showToast = vi.fn();
const rollDice = vi.fn<(roll: DiceRollEvent) => Promise<DiceRollAck>>();
let socket: { rollDice: typeof rollDice } | null = { rollDice };

vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast }) }));

import { tableRollOf, useTableRoll } from '../useTableRoll';

beforeEach(() => {
  showToast.mockReset();
  rollDice.mockReset();
  socket = { rollDice };
});

it('makes the roll and says nothing more when it is made', async () => {
  rollDice.mockResolvedValueOnce({ ok: true, id: 'r-1' });
  const { result } = renderHook(() => useTableRoll(socket as never));

  let made: boolean | undefined;
  await act(async () => { made = await result.current({ expression: '1d20+5', purpose: 'Athletics', characterName: 'Corvel' }); });

  expect(made).toBe(true);
  expect(rollDice).toHaveBeenCalledWith({ expression: '1d20+5', purpose: 'Athletics', characterName: 'Corvel' });
  expect(showToast).not.toHaveBeenCalled();
});

it('says why when the roll is refused', async () => {
  rollDice.mockResolvedValueOnce({ ok: false, error: 'Rate limit exceeded. Wait a moment.' });
  const { result } = renderHook(() => useTableRoll(socket as never));

  let made: boolean | undefined;
  await act(async () => { made = await result.current({ expression: '1d20' }); });

  expect(made).toBe(false);
  expect(showToast).toHaveBeenCalledWith('Roll not made: Rate limit exceeded. Wait a moment.', 'error');
});

it('says so when there is no table to roll on', async () => {
  socket = null;
  const { result } = renderHook(() => useTableRoll(socket as never));

  let made: boolean | undefined;
  await act(async () => { made = await result.current({ expression: '1d20' }); });

  expect(made).toBe(false);
  expect(showToast).toHaveBeenCalledWith('Roll not made: Not connected to server', 'error');
});

// The server rolls by the same parser and would refuse it with the same
// reason, so it is not sent: v1.5.4 sent it and showed the server's answer.
it('sends nothing the dice cannot roll, and says why as the server would', async () => {
  // What the server answers such a roll.
  rollDice.mockResolvedValueOnce({ ok: false, error: 'Invalid dice expression: Missing an operator between "1d8" and "slashing"' });
  const { result } = renderHook(() => useTableRoll(socket as never));

  let made: boolean | undefined;
  await act(async () => { made = await result.current({ expression: '1d8 slashing', purpose: 'Longsword Damage' }); });

  expect(made).toBe(false);
  expect(rollDice).not.toHaveBeenCalled();
  expect(showToast).toHaveBeenCalledWith('Roll not made: Invalid dice expression: Missing an operator between "1d8" and "slashing"', 'error');
});

describe('a check of a 5e sheet', () => {
  const rollCheck = vi.fn();
  const check = { characterId: 'c1', check: { kind: 'skill', skill: 'stealth' }, mode: 'advantage' } as const;
  const make = async (roll: { check: CharacterCheck; secret?: boolean }, onMade?: (id: string) => void) => {
    const { result } = renderHook(() => useTableRoll(socket && { rollDice, rollCheck } as never));
    let made: boolean | undefined;
    await act(async () => { made = await result.current({ purpose: 'Stealth Check', ...roll }, onMade); });
    return made;
  };
  beforeEach(() => { rollCheck.mockReset().mockResolvedValue({ ok: true, id: 'r-9' }); });

  it('carries no expression or name of its own, so none is dropped unseen', () => {
    const roll = tableRollOf('2d20kh1+7', 'Stealth Check', 'Corvel', check);
    expect(roll).toEqual({ check, purpose: 'Stealth Check' });
    expect(tableRollOf('1d8+3', 'Damage', 'Corvel')).toEqual({ expression: '1d8+3', purpose: 'Damage', characterName: 'Corvel' });
  });

  it('is asked of the server by name, with no expression', async () => {
    const onMade = vi.fn();
    expect(await make({ check, secret: true }, onMade)).toBe(true);
    expect(rollCheck).toHaveBeenCalledWith({ ...check, purpose: 'Stealth Check', secret: true });
    expect(rollCheck.mock.calls[0][0]).not.toHaveProperty('expression');
    expect(rollDice).not.toHaveBeenCalled();
    expect(onMade).toHaveBeenCalledWith('r-9');
  });

  it('says why when it is refused, and when there is no table', async () => {
    rollCheck.mockResolvedValueOnce({ ok: false, error: 'Personagem não encontrado.' });
    expect(await make({ check })).toBe(false);
    expect(showToast).toHaveBeenLastCalledWith('Roll not made: Personagem não encontrado.', 'error');
    // The same words whether the token is gone, hidden or another's: the server does not say which.
    const token = { tokenId: 't1', mapId: 'm1' };
    rollCheck.mockResolvedValueOnce({ ok: false, error: 'Personagem não encontrado.' });
    expect(await make({ check: { ...check, token } })).toBe(false);
    expect(showToast).toHaveBeenLastCalledWith('Roll not made: That token is no longer there. Close the sheet and open it again.', 'error');
    await inPortuguese(async () => {
      rollCheck.mockResolvedValueOnce({ ok: false, error: 'Personagem não encontrado.' });
      await make({ check: { ...check, token } });
      expect(showToast).toHaveBeenLastCalledWith('Rolagem não feita: Esse token não está mais lá. Feche a ficha e abra de novo.', 'error');
    });
    // Any other refusal keeps its own words.
    rollCheck.mockResolvedValueOnce({ ok: false, error: 'Essa ficha não tem esse teste.' });
    await make({ check: { ...check, token } });
    expect(showToast).toHaveBeenLastCalledWith('Roll not made: Essa ficha não tem esse teste.', 'error');
    socket = null;
    expect(await make({ check })).toBe(false);
    expect(showToast).toHaveBeenLastCalledWith('Roll not made: Not connected to server', 'error');
  });
});

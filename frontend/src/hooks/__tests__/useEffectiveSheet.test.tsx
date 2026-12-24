/** A helping spell on the sheet (Bless, Mage Armor): its caster's sheet says whether it still holds, so its changes are asked about too. */
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Character } from '@/types';

const getEffectiveSheet = vi.fn();
vi.mock('@/services/api', () => ({ api: { getEffectiveSheet: (id: string) => getEffectiveSheet(id) } }));
const h = vi.hoisted(() => ({ handlers: new Map<string, Set<(d: unknown) => void>>() }));
const socket = {
  on: (e: string, fn: (d: unknown) => void) => { (h.handlers.get(e) ?? h.handlers.set(e, new Set()).get(e)!).add(fn); },
  off: (e: string, fn: (d: unknown) => void) => { h.handlers.get(e)?.delete(fn); },
};
vi.mock('@/contexts/WebSocketContext', () => ({ useOptionalWebSocket: () => ({ socket, joinedEpoch: 1 }) }));

import { useEffectiveSheet } from '../useEffectiveSheet';

const fighter = (data: object) => ({ id: 'fighter', campaignId: 'camp', updatedAt: '1', data: { armorClass: 17, inventory: [], ...data } }) as unknown as Character;
const on = [{ castId: 'x', casterId: 'cleric', slug: 'escudo-da-fe', name: 'Shield of Faith' }];
const changed = { changes: [{ field: 'armorClass', from: 17, to: 19, sources: [] }] };
const updated = (characterId: string) => act(() => { for (const fn of h.handlers.get('character.updated') ?? []) fn({ characterId }); });

beforeEach(() => {
  getEffectiveSheet.mockReset();
  h.handlers.clear();
});

describe('useEffectiveSheet and the spells on a sheet', () => {
  it('asks for a sheet a spell was cast on, and again when its caster changes', async () => {
    getEffectiveSheet.mockResolvedValue(changed);
    const { result } = renderHook((c: Character) => useEffectiveSheet(c), { initialProps: fighter({ spellEffects: on }) });
    await waitFor(() => expect(result.current('armorClass', 17)?.to).toBe(19));
    updated('someone-else');
    expect(getEffectiveSheet).toHaveBeenCalledTimes(1);
    getEffectiveSheet.mockResolvedValue({ changes: [] });
    updated('cleric');
    await waitFor(() => expect(result.current('armorClass', 17)).toBeUndefined());
  });

  it('asks nothing for a sheet with neither', () => {
    renderHook(() => useEffectiveSheet(fighter({})));
    expect(getEffectiveSheet).not.toHaveBeenCalled();
  });
});

/**
 * What waits on this user, kept in step with who they are at the table: a
 * change of role or of campaign starts it over. The lists here are made up:
 * that the server lists the last GM's questions to the new one, and no longer
 * to the last, is tested in backend/src/websocket/__tests__/itemTriggers.e2e.test.ts
 * ("the GM's seat handed over").
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const h = vi.hoisted(() => ({ role: 'PLAYER', epoch: 1, pending: vi.fn(), socket: { onChatMessage: () => undefined, onChatMessageUpdated: () => undefined, off: () => undefined } }));
vi.mock('@/services/actions.service', () => ({ actionsService: { pendingSaves: () => h.pending() } }));
vi.mock('@/contexts/CampaignContext', () => ({ useCampaign: () => ({ userRole: h.role, campaign: { id: 'camp-1' } }) }));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ joinedEpoch: h.epoch, socket: h.socket }) }));

import { usePendingSaveSync } from '../usePendingSaveSync';
import { useEffectPromptStore } from '@/stores/effectPromptStore';
import { usePendingSaveStore } from '@/stores/pendingSaveStore';

const effect = { id: 'e', when: { on: 'turnStart' }, if: [], do: { do: 'heal', amount: '5', temporary: false }, limit: { kind: 'oncePerTurn' } };
const asks = (messageId: string) => ({ messageId, card: { kind: 'action', targets: [], prompts: [{ id: 'p', characterId: 'c1', itemName: 'Ring', status: 'open', effect }] } });
const saves = (messageId: string) => ({ messageId, card: { kind: 'action', targets: [{ tokenId: 't', yourSave: true, save: { ability: 'dex', dc: 15, status: 'pending' } }] } });
const held = () => ({ questions: useEffectPromptStore.getState().entries.map((e) => e.messageId), saves: usePendingSaveStore.getState().entries.map((e) => e.messageId) });
const settle = () => act(async () => {});

beforeEach(() => {
  Object.assign(h, { role: 'PLAYER', epoch: 1 });
  h.pending.mockReset().mockResolvedValue([]);
  useEffectPromptStore.getState().clear();
  usePendingSaveStore.getState().clear();
});

describe('usePendingSaveSync', () => {
  it('a GM who hands the table over loses the GM\'s questions, and gets the saves waiting on them as a player', async () => {
    h.role = 'GM';
    h.pending.mockResolvedValue([asks('gm-only')]);
    const { rerender } = renderHook(() => usePendingSaveSync());
    await settle();
    expect(held()).toEqual({ questions: ['gm-only'], saves: [] });
    let answer: (listed: unknown) => void = () => undefined;
    h.pending.mockReturnValue(new Promise((r) => { answer = r; }));
    h.role = 'PLAYER';
    rerender();
    expect(held().questions).toEqual([]);
    await act(async () => { answer([saves('theirs')]); });
    expect(held()).toEqual({ questions: [], saves: ['theirs'] });
  });

  it('a player who takes the table over asks again, takes what the server lists the GM, and loses the saves of a player', async () => {
    h.pending.mockResolvedValue([saves('mine')]);
    const { rerender } = renderHook(() => usePendingSaveSync());
    await settle();
    expect(held()).toEqual({ questions: [], saves: ['mine'] });
    h.pending.mockResolvedValue([asks('gm-only')]);
    h.role = 'GM';
    rerender();
    await settle();
    expect(h.pending).toHaveBeenCalledTimes(2);
    expect(held()).toEqual({ questions: ['gm-only'], saves: [] });
  });

  it('a list asked for in the former role is not taken', async () => {
    let late: (listed: unknown) => void = () => undefined;
    h.role = 'GM';
    h.pending.mockReturnValueOnce(new Promise((r) => { late = r; }));
    const { rerender } = renderHook(() => usePendingSaveSync());
    h.role = 'PLAYER';
    rerender();
    await settle();
    await act(async () => { late([asks('gm-only'), saves('old')]); });
    expect(held()).toEqual({ questions: [], saves: [] });
  });

  it('leaving for another campaign clears at once, before its list arrives', async () => {
    h.pending.mockResolvedValue([asks('a'), saves('b')]);
    const { rerender } = renderHook(() => usePendingSaveSync());
    await settle();
    // The connection counts its joins from zero for another campaign (WebSocketContext).
    h.epoch = 0;
    rerender();
    expect(held()).toEqual({ questions: [], saves: [] });
  });

  it('a reconnection keeps what is shown until the list arrives', async () => {
    h.pending.mockResolvedValue([asks('a')]);
    const { rerender } = renderHook(() => usePendingSaveSync());
    await settle();
    h.pending.mockReturnValue(new Promise(() => undefined));
    h.epoch = 2;
    rerender();
    expect(held().questions).toEqual(['a']);
  });
});

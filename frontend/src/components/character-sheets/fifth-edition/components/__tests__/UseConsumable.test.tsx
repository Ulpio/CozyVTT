/** "Usar" on a consumable in the backpack: there at an open table, absent anywhere else, off with its reason, and it makes its character the bar's. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { useGameStore } from '@/stores/gameStore';
import { useActionStore } from '@/stores/actionStore';
import { token } from '@/components/campaign/actionBar/__tests__/barHarness';
import type { ActionOption } from '@/types/actions';
import type { CharacterHpInfo } from '@/utils/characterHp';

const h = vi.hoisted(() => ({
  table: null as null | Record<string, unknown>,
  socket: { on: () => undefined, off: () => undefined } as unknown,
  list: vi.fn(),
  resolve: vi.fn(),
  kind: 'consumable',
  epoch: 1,
}));
vi.mock('@/contexts/CampaignContext', () => ({ useOptionalCampaign: () => h.table, useCampaign: () => h.table }));
vi.mock('@/contexts/WebSocketContext', () => ({ useOptionalWebSocket: () => (h.socket ? { socket: h.socket, joinedEpoch: h.epoch } : null) }));
vi.mock('@/services/actions.service', () => ({ actionsService: { list: (...a: unknown[]) => h.list(...a), resolve: (...a: unknown[]) => h.resolve(...a) } }));
vi.mock('@/services/api', () => {
  const effects = [{ id: 'h', when: { on: 'use', cost: 'action' }, if: [], do: { do: 'heal', amount: '5', temporary: false }, limit: { kind: 'always' } }];
  const api = { getCampaignItem: async (_c: string, id: string) => ({ item: { id, kind: h.kind, rarity: 'common', name: 'Poção', effects, archivedAt: null } }) };
  return { api, default: api };
});

import { InventoryPanel } from '../InventoryPanel';
import { resetCampaignItemsCache } from '@/hooks/useCampaignItems';

const potion: ActionOption = { id: 'item-use:p:action', name: 'Poção', group: 'items', resolution: 'item', cost: 'action', reach: { kind: 'touch' }, effects: [] };
const onUse = vi.fn();
const show = async (canAct = true, hp?: CharacterHpInfo) => {
  render(<InventoryPanel characterId="c1" campaignId="camp-1" canAct={canAct} hp={hp} onUse={onUse} inventory={[{ id: 'p', name: 'Poção', quantity: 2, campaignItemId: 'ci' }]} />);
  fireEvent.click(screen.getByRole('button', { name: 'Poção' }));
  await screen.findByText('comum');
  await act(async () => {});
};
const button = () => screen.queryByRole('button', { name: /^Usar/ });

beforeEach(async () => {
  resetCampaignItemsCache();
  onUse.mockReset();
  h.kind = 'consumable';
  h.socket = { on: () => undefined, off: () => undefined };
  h.table = { userRole: 'PLAYER', campaign: { id: 'camp-1', gameSystem: 'FIFTH_EDITION' }, currentMap: { id: 'map-1' } };
  h.list.mockReset().mockResolvedValue({ options: [potion] });
  h.resolve.mockReset().mockResolvedValue({ ok: true });
  window.localStorage.clear();
  act(() => {
    useActionStore.setState({ pending: null, healAsk: null });
    useGameStore.getState().clearGameState();
    useGameStore.getState().setTokens([token({ id: 't0', characterId: 'c0' }), token({ id: 't1', characterId: 'c1' })], 'map-1');
  });
  await i18n.changeLanguage('pt-BR');
});
afterEach(async () => { await i18n.changeLanguage('en'); });

describe('using a consumable from the backpack', () => {
  it('picks it for its own character, who becomes the bar\'s, and leaves the sheet', async () => {
    await show();
    expect(h.list).toHaveBeenCalledWith('map-1', 't1');
    fireEvent.click(button()!);
    expect(useActionStore.getState().pending).toMatchObject({ actorTokenId: 't1', option: { id: 'item-use:p:action' } });
    expect(window.localStorage.getItem('cozyvtt-action-bar-actor:camp-1')).toBe('t1');
    expect(onUse).toHaveBeenCalledTimes(1);
  });

  describe('a healing spell of its own, cast on oneself', () => {
    const cure: ActionOption = { id: 'item-spell:p:s', name: 'Curar', group: 'items', resolution: 'heal', cost: 'action', reach: { kind: 'self' }, source: { itemId: 'p', itemName: 'Poção' } };
    beforeEach(() => { h.list.mockResolvedValue({ options: [cure] }); });
    const cast = () => act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Conjurar Curar' })); });

    it('asks first at full hit points, and is sent only on a yes', async () => {
      await show(true, { current: 20, max: 20, temp: 0 });
      await cast();
      expect(h.resolve).not.toHaveBeenCalled();
      expect(useActionStore.getState().healAsk).toMatchObject({ why: 'full' });
      expect(onUse).toHaveBeenCalledTimes(1);
      await act(async () => { useActionStore.getState().healAsk!.go(); });
      expect(h.resolve).toHaveBeenCalledTimes(1);
    });

    it('goes by the hit points of the table where they are newer than the sheet', async () => {
      act(() => useGameStore.getState().setCharacterHp('c1', { current: 20, max: 20, temp: 0 }));
      await show(true, { current: 3, max: 20, temp: 0 });
      await cast();
      expect(h.resolve).not.toHaveBeenCalled();
    });

    it('is sent at once to someone hurt', async () => {
      await show(true, { current: 3, max: 20, temp: 0 });
      await cast();
      expect(h.resolve).toHaveBeenCalledTimes(1);
    });
  });

  it('is offered once the connection comes back, when the first list was lost', async () => {
    h.list.mockResolvedValue(null);
    await show();
    expect(button()).toBeNull();
    h.list.mockResolvedValue({ options: [potion] });
    h.epoch += 1;
    act(() => { useGameStore.getState().setTokens([token({ id: 't1', characterId: 'c1' })], 'map-1'); });
    expect(await screen.findByRole('button', { name: /^Usar/ })).toBeEnabled();
  });

  it('selects the token for the GM', async () => {
    h.table = { ...h.table, userRole: 'GM' };
    await show();
    fireEvent.click(button()!);
    expect(useGameStore.getState().selectedTokenId).toBe('t1');
    expect(useActionStore.getState().pending?.actorTokenId).toBe('t1');
  });

  it.each([
    ['outside a table', () => { h.table = null; }],
    ['with no connection', () => { h.socket = null; }],
    ['at the table of another campaign', () => { h.table = { ...h.table, campaign: { id: 'other', gameSystem: 'FIFTH_EDITION' } }; }],
    ['for a spectator', () => { h.table = { ...h.table, userRole: 'SPECTATOR' }; }],
    ['on an item that is not a consumable', () => { h.kind = 'other'; }],
  ])('is absent %s', async (_where, set) => {
    set();
    await show();
    expect(button()).toBeNull();
    expect(h.list).not.toHaveBeenCalled();
  });

  it('is absent for who may not act for the character', async () => {
    await show(false);
    expect(button()).toBeNull();
  });

  it('is off, saying why, with no token on the map', async () => {
    act(() => useGameStore.getState().setTokens([token({ id: 't0', characterId: 'c0' })], 'map-1'));
    await show();
    fireEvent.click(button()!);
    expect(await screen.findByText('O personagem não está neste mapa.')).toBeInTheDocument();
    expect(useActionStore.getState().pending).toBeNull();
    expect(onUse).not.toHaveBeenCalled();
  });

  it('is off, saying why, when it cannot be used now', async () => {
    h.list.mockResolvedValue({ options: [{ ...potion, unavailable: 'quantity' }] });
    await show();
    fireEvent.click(button()!);
    expect(await screen.findByText('Esse item acabou.')).toBeInTheDocument();
    expect(onUse).not.toHaveBeenCalled();
  });

  it('offers each cost it can be used at, and the spell it grants', async () => {
    h.list.mockResolvedValue({ options: [potion, { ...potion, id: 'item-use:p:bonus', cost: 'bonus' }, { ...potion, id: 'item-spell:p:s', name: 'Névoa', source: { itemId: 'p', itemName: 'Poção' } }, { ...potion, id: 'item-use:other:action' }] });
    await show();
    expect(screen.getByRole('button', { name: 'Usar (ação)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Usar (ação bônus)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Conjurar Névoa' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Usar/ })).toHaveLength(2);
  });
});

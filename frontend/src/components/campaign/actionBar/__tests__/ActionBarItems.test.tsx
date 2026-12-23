/** The items the bar can use: each with its sentence, what is left of it and why it is off, picked like any action. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import i18n from '@/i18n';
import { useGameStore } from '@/stores/gameStore';
import { useActionStore } from '@/stores/actionStore';
import { resetCampaignItemsCache } from '@/hooks/useCampaignItems';
import type { ActionOption } from '@/types/actions';
import type { EffectAction, EffectLimit, ItemEffect } from '@/utils/itemEffects';
import { h, token, longsword, combatTurn } from './barHarness';

vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({
    userRole: h.role,
    campaign: { id: 'camp-1', gameSystem: h.gameSystem, detailLevel: h.detailLevel, characters: h.characters },
    currentMap: { id: 'map-1' },
  }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: h.userId } }) }));
const sentAction = vi.hoisted(() => vi.fn());
vi.mock('@/services/actions.service', () => ({
  actionsService: {
    list: (...a: unknown[]) => h.list(...a),
    resolve: (...a: unknown[]) => sentAction(...a),
    recharge: (...a: unknown[]) => h.recharge(...a),
    rechargeReset: (...a: unknown[]) => h.rechargeReset(...a),
  },
}));
vi.mock('@/services/api', () => ({ api: { getCharacter: (id: string) => h.getCharacter(id), getEffectiveSheet: (id: string) => h.getEffectiveSheet(id), getCampaignItem: (c: string, id: string) => h.getCampaignItem(c, id) } }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: () => undefined }) }));
// What leaves for the server: `h.roll` a dice.roll, `sentCheck` a check.roll.
const sentCheck = vi.hoisted(() => vi.fn());
vi.mock('@/services/socket', () => ({
  default: {
    rollDice: (...a: unknown[]) => h.roll(...a),
    rollCheck: (...a: unknown[]) => sentCheck(...a),
    equipItem: (...a: unknown[]) => h.equip(...a),
    on: (e: string, fn: (d: unknown) => void) => { (h.handlers.get(e) ?? h.handlers.set(e, new Set()).get(e)!).add(fn); },
    off: (e: string, fn: (d: unknown) => void) => { h.handlers.get(e)?.delete(fn); },
  },
}));

import ActionBar from '../ActionBar';

const three: EffectLimit = { kind: 'charges', max: 3, recharge: 'long' };
const effect = (id: string, action: EffectAction, limit: EffectLimit = { kind: 'always' }): ItemEffect => ({ id, when: { on: 'use', cost: 'action' }, if: [], do: action, limit });
const heal = effect('h', { do: 'heal', amount: '2d4+2', temporary: false });
const zap = effect('z', { do: 'extraDamage', dice: '1d6', damageType: 'fire' }, three);
const mist = effect('m', { do: 'grantSpell', spell: { bookId: 'b', slug: 'nevoa', name: 'Névoa' }, chargeCost: 2 }, three);

const itemUse = (entry: string, name: string, effects: { effect: ItemEffect; usesLeft: number | null }[], over: Partial<ActionOption> = {}): ActionOption => ({
  id: `item-use:${entry}:action`, name, group: 'items', resolution: 'item', cost: 'action',
  effects: effects.map((e) => ({ key: `item:${entry}:${e.effect.id}`, ...e })), ...over,
});
const potion = itemUse('potion', 'Poção', [{ effect: heal, usesLeft: null }], { reach: { kind: 'touch' } });
const wand = itemUse('wand', 'Varinha', [{ effect: zap, usesLeft: 2 }], { reach: { kind: 'feet', normal: 60 } });
const lamp = itemUse('lamp', 'Lampião', [{ effect: effect('n', { do: 'note', text: 'Ilumina a sala.' }), usesLeft: null }]);
const fog: ActionOption = {
  id: 'item-spell:staff:m', name: 'Névoa', group: 'items', resolution: 'cast', cost: 'bonus', concentration: true, chargeCost: 2, reach: { kind: 'feet', normal: 60 },
  source: { itemId: 'staff', itemName: 'Cajado' }, effects: [{ key: 'item:staff:m', effect: mist, usesLeft: 3 }],
};

const KINDS: Record<string, string> = { potion: 'consumable', wand: 'other', lamp: 'other', staff: 'staff' };
const inventory = [
  { id: 'sword', name: 'Longsword' }, { id: 'potion', name: 'Poção', quantity: 3, campaignItemId: 'ci-potion' }, { id: 'wand', name: 'Varinha', campaignItemId: 'ci-wand' },
  { id: 'lamp', name: 'Lampião', campaignItemId: 'ci-lamp' }, { id: 'staff', name: 'Cajado', slot: 'main', campaignItemId: 'ci-staff' }, { id: 'rope', name: 'Corda' },
];

beforeEach(async () => {
  resetCampaignItemsCache();
  Object.assign(h, { role: 'PLAYER', gameSystem: 'FIFTH_EDITION', userId: 'u1', combat: undefined, detailLevel: 'FAITHFUL' });
  h.characters = [{ id: 'c-fighter', userId: 'u1', name: 'Brienne' }];
  h.sheets = { 'c-fighter': { id: 'c-fighter', gameSystem: 'FIFTH_EDITION', name: 'Brienne', updatedAt: '1', data: { armorClass: 18, hp: { current: 40, maximum: 44, temporary: 0 }, inventory } } };
  h.options = { 'tok-fighter': [longsword, potion, wand, lamp, fog] };
  h.list.mockImplementation(async (_map: string, actor: string) => ({ options: h.options[actor] ?? [], ...(h.combat ? { combat: h.combat } : {}) }));
  h.getCharacter.mockImplementation(async (id: string) => ({ character: h.sheets[id] }));
  h.getCampaignItem.mockImplementation(async (_c: string, id: string) => ({ item: { id, kind: KINDS[id.slice(3)], effects: [], archivedAt: null } }));
  sentAction.mockReset().mockResolvedValue({ ok: true });
  window.localStorage.clear();
  act(() => {
    useActionStore.setState({ pending: null, mode: 'normal', concentrationConfirm: null, lastError: null, healAsk: null });
    useGameStore.getState().clearGameState();
    useGameStore.getState().setTokens([token({ id: 'tok-fighter', characterId: 'c-fighter', name: 'Brienne', type: 'PC' as never })], 'map-1');
  });
  await i18n.changeLanguage('pt-BR');
});
afterEach(async () => { await i18n.changeLanguage('en'); });

const open = async () => {
  render(<ActionBar />);
  await screen.findByRole('button', { name: /Longsword/ });
  fireEvent.click(screen.getByRole('button', { name: 'Itens' }));
  return screen.findByRole('group', { name: 'Itens' });
};
const row = (panel: HTMLElement, name: RegExp) => within(panel).getByRole('button', { name }).closest('li')!;

describe('the items the bar can use', () => {
  it('writes what each does, and what is left of it', async () => {
    const panel = await open();
    expect(row(panel, /Poção/)).toHaveTextContent('recupera 2d4+2 PV');
    await waitFor(() => expect(row(panel, /Poção/)).toHaveTextContent('Quantidade: 3'));
    expect(row(panel, /Varinha/)).toHaveTextContent('Cargas: 2/3');
    expect(row(panel, /Varinha/)).toHaveTextContent('18 m');
    expect(row(panel, /Lampião/)).toHaveTextContent('Ilumina a sala.');
    expect(row(panel, /Lampião/)).not.toHaveTextContent('Cargas');
  });

  it('offers a spell of an item by the spell and the item, with its cost', async () => {
    const panel = await open();
    const mistRow = row(panel, /Névoa/);
    expect(mistRow).toHaveTextContent('Névoa · Cajado');
    expect(mistRow).toHaveTextContent('Ação bônus · 18 m · Concentração');
    expect(mistRow).toHaveTextContent('Cargas: 3/3');
  });

  it('keeps an item that can be used out of the list of those with no action', async () => {
    const panel = await open();
    fireEvent.click(within(panel).getByRole('button', { name: 'Sem ação (1)' }));
    expect(within(panel).getByText('Corda')).toBeInTheDocument();
  });

  it.each([['equip', 'Equipe o item antes de usar.'], ['attune', 'Sintonize o item antes de usar.'], ['charges', 'Sem usos restantes.'], ['quantity', 'Esse item acabou.'], ['conditions', 'As condições do item não valem agora.']] as const)(
    'one that cannot be used now (%s) is off and says why, in the row and on a tap', async (unavailable, text) => {
      h.options['tok-fighter'] = [longsword, { ...wand, unavailable }];
      const panel = await open();
      const button = within(panel).getByRole('button', { name: /Varinha/ });
      expect(button).toHaveAttribute('aria-disabled', 'true');
      expect(row(panel, /Varinha/)).toHaveTextContent(text);
      fireEvent.click(button);
      expect(screen.getAllByText(text).length).toBeGreaterThan(1);
      expect(useActionStore.getState().pending).toBeNull();
    });

  it('with too few charges for the spell, says how many it needs beside those left', async () => {
    h.options['tok-fighter'] = [longsword, { ...fog, unavailable: 'charges', effects: [{ ...fog.effects![0], usesLeft: 1 }] }];
    const panel = await open();
    expect(row(panel, /Névoa/)).toHaveTextContent('Cargas: 1/3');
    expect(row(panel, /Névoa/)).toHaveTextContent('Precisa de 2 cargas.');
    expect(row(panel, /Névoa/)).not.toHaveTextContent('Sem usos restantes');
  });

  it('is off when the turn has no action left', async () => {
    h.combat = combatTurn({ spend: { action: true } });
    const panel = await open();
    expect(within(panel).getByRole('button', { name: /Poção/ })).toHaveAttribute('aria-disabled', 'true');
    expect(within(panel).getByRole('button', { name: /Névoa/ })).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('waits for the target of one that has a reach, and sends one aimed at nobody', async () => {
    let panel = await open();
    fireEvent.click(within(panel).getByRole('button', { name: /Poção/ }));
    expect(useActionStore.getState().pending?.option.id).toBe('item-use:potion:action');
    expect(sentAction).not.toHaveBeenCalled();
    act(() => useActionStore.getState().cancel());
    fireEvent.click(screen.getByRole('button', { name: 'Itens' }));
    panel = await screen.findByRole('group', { name: 'Itens' });
    await act(async () => { fireEvent.click(within(panel).getByRole('button', { name: /Lampião/ })); });
    expect(sentAction).toHaveBeenCalledTimes(1);
    expect(sentAction.mock.calls[0][0]).toMatchObject({ actionId: 'item-use:lamp:action' });
  });

  it('casts a spell of an item with no slot', async () => {
    const panel = await open();
    await act(async () => { fireEvent.click(within(panel).getByRole('button', { name: /Névoa/ })); });
    expect(sentAction).toHaveBeenCalledTimes(1);
    expect(sentAction.mock.calls[0][0]).toMatchObject({ actionId: 'item-spell:staff:m' });
    expect(sentAction.mock.calls[0][0]).not.toHaveProperty('slotLevel');
  });
});

it('writes once the charges the effects of an item share', async () => {
  const shared: EffectLimit = { kind: 'charges', max: 10, recharge: 'long', shared: true };
  const [a, b] = [{ ...zap, id: 'a', limit: shared }, { ...heal, id: 'b', limit: shared }];
  h.options['tok-fighter'] = [longsword, itemUse('wand', 'Varinha', [{ effect: a, usesLeft: 4 }, { effect: b, usesLeft: 4 }], { reach: { kind: 'feet', normal: 60 } })];
  const panel = await open();
  expect(row(panel, /Varinha/).textContent!.match(/Cargas do item: 4\/10/g)).toHaveLength(1);
});

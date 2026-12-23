/**
 * A library item on the player's sheet: its icon, rarity, effect sentences and
 * charges come from the campaign library; attunement and the new body slots
 * are sent to the server like any equip.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

const h = vi.hoisted(() => ({
  getCampaignItem: vi.fn(),
  socket: { equipItem: vi.fn(), openPack: vi.fn(), recoverAmmo: vi.fn(), attuneItem: vi.fn(), on: vi.fn(), off: vi.fn() },
}));

vi.mock('@/contexts/WebSocketContext', () => ({
  useOptionalWebSocket: () => ({ socket: h.socket }),
}));
vi.mock('@/services/api', () => {
  const api = { getCampaignItem: (...a: unknown[]) => h.getCampaignItem(...a) };
  return { api, default: api };
});

import i18n from '@/i18n';
import { InventoryPanel } from '../InventoryPanel';
import { resetCampaignItemsCache } from '@/hooks/useCampaignItems';
import type { CampaignItem } from '@/types/campaignItems';
import type { FifthEditionInventoryItem } from '@/types/game-systems';

const libraryItem = (over: Partial<CampaignItem>): CampaignItem => ({
  id: 'ci', campaignId: 'camp-1', name: 'Item', description: '', kind: 'other', rarity: 'common', requiresAttunement: false,
  icon: null, weight: null, value: null, baseWeaponRef: null, baseArmorRef: null, effects: [], archivedAt: null,
  createdAt: '', updatedAt: '', ...over,
});

const STAFF = libraryItem({
  id: 'ci-staff', name: 'Cajado do Trovão', kind: 'staff', rarity: 'rare', requiresAttunement: true, icon: 'local:cajado.png',
  effects: [
    { id: 'fx-bolt', when: { on: 'use', cost: 'action' }, if: [], do: { do: 'note', text: 'Dispara um raio.' }, limit: { kind: 'charges', max: 3, recharge: 'long' } },
    { id: 'fx-ac', when: { on: 'always' }, if: [], do: { do: 'bonus', to: 'ac', amount: 1 }, limit: { kind: 'always' } },
  ],
});
const RING = libraryItem({ id: 'ci-ring', name: 'Anel de Proteção', kind: 'ring', rarity: 'uncommon', icon: 'lucide:Gem' });

const entry = (over: Partial<FifthEditionInventoryItem>): FifthEditionInventoryItem => ({ id: 'e', name: 'Item', quantity: 1, ...over });

const library: Record<string, CampaignItem> = { [STAFF.id]: STAFF, [RING.id]: RING };

function show(inventory: FifthEditionInventoryItem[]) {
  render(<InventoryPanel characterId="char-1" campaignId="camp-1" inventory={inventory} detailLevel="FAITHFUL" canAct />);
}

beforeEach(async () => {
  resetCampaignItemsCache();
  Object.values(h.socket).forEach((fn) => fn.mockReset().mockResolvedValue({ ok: true }));
  h.getCampaignItem.mockReset().mockImplementation(async (_campaignId: string, id: string) => {
    const item = library[id];
    if (!item) throw Object.assign(new Error('Not found'), { response: { status: 404, data: { error: 'Item não encontrado.' } } });
    return { item };
  });
  await i18n.changeLanguage('pt-BR');
});
afterEach(async () => {
  await i18n.changeLanguage('en');
});

describe('a library item on the sheet', () => {
  it('shows its icon, its rarity and each effect sentence', async () => {
    show([entry({ id: 'staff', name: 'Cajado do Trovão', campaignItemId: 'ci-staff', requiresAttunement: true })]);
    const tile = screen.getByRole('button', { name: 'Cajado do Trovão' });
    await waitFor(() => expect(tile.querySelector('img')?.getAttribute('src')).toBe('/icons/local/cajado.png'));
    fireEvent.click(tile);
    expect(screen.getByText('raro')).toBeInTheDocument();
    expect(screen.getByText('Dispara um raio.')).toBeInTheDocument();
    expect(screen.getByText('Sempre: +1 de CA.')).toBeInTheDocument();
    expect(h.getCampaignItem).toHaveBeenCalledWith('camp-1', 'ci-staff');
  });

  it('draws a lucide icon chosen in the library', async () => {
    show([entry({ id: 'ring', name: 'Anel de Proteção', campaignItemId: 'ci-ring' })]);
    const tile = screen.getByRole('button', { name: 'Anel de Proteção' });
    await waitFor(() => expect(tile.querySelector('svg.lucide-gem')).not.toBeNull());
  });

  it('fetches each library item once', async () => {
    show([
      entry({ id: 'r1', name: 'Anel de Proteção', campaignItemId: 'ci-ring' }),
      entry({ id: 'r2', name: 'Anel de Proteção', campaignItemId: 'ci-ring' }),
    ]);
    await waitFor(() => expect(h.getCampaignItem).toHaveBeenCalled());
    expect(h.getCampaignItem).toHaveBeenCalledTimes(1);
  });

  it('shows the charges left', async () => {
    show([entry({ id: 'staff', name: 'Cajado do Trovão', campaignItemId: 'ci-staff', requiresAttunement: true, effectUses: { 'fx-bolt': 1 } })]);
    fireEvent.click(screen.getByRole('button', { name: 'Cajado do Trovão' }));
    expect(await screen.findByText(/2\/3/)).toBeInTheDocument();
  });

  it('attunes an item that needs it and shows the server’s refusal', async () => {
    h.socket.attuneItem.mockResolvedValue({ ok: false, error: 'Você já está sintonizado com três itens.' });
    show([entry({ id: 'staff', name: 'Cajado do Trovão', campaignItemId: 'ci-staff', requiresAttunement: true })]);
    fireEvent.click(screen.getByRole('button', { name: 'Cajado do Trovão' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Sintonizar' }));
    expect(h.socket.attuneItem).toHaveBeenCalledWith({ characterId: 'char-1', itemId: 'staff', attuned: true });
    expect(await screen.findByRole('alert')).toHaveTextContent('Você já está sintonizado com três itens.');
  });

  it('ends attunement', async () => {
    show([entry({ id: 'staff', name: 'Cajado do Trovão', campaignItemId: 'ci-staff', requiresAttunement: true, attuned: true })]);
    fireEvent.click(screen.getByRole('button', { name: 'Cajado do Trovão, sintonizado' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Desfazer sintonia' }));
    expect(h.socket.attuneItem).toHaveBeenCalledWith({ characterId: 'char-1', itemId: 'staff', attuned: false });
  });

  it('offers no attune toggle for an item that does not need it', async () => {
    show([entry({ id: 'ring', name: 'Anel de Proteção', campaignItemId: 'ci-ring' })]);
    fireEvent.click(screen.getByRole('button', { name: 'Anel de Proteção' }));
    await screen.findByText('incomum');
    expect(screen.queryByRole('button', { name: 'Sintonizar' })).toBeNull();
  });

  it('follows the library, not the copy, on whether a library item needs attunement', async () => {
    // Given when the ring needed it; the GM has since removed the requirement.
    show([entry({ id: 'ring', name: 'Anel de Proteção', campaignItemId: 'ci-ring', requiresAttunement: true })]);
    fireEvent.click(screen.getByRole('button', { name: 'Anel de Proteção' }));
    await screen.findByText('incomum');
    expect(screen.queryByRole('button', { name: 'Sintonizar' })).toBeNull();
  });

  it('still offers to end attunement on an attuned copy the library no longer requires it for', async () => {
    show([entry({ id: 'ring', name: 'Anel de Proteção', campaignItemId: 'ci-ring', requiresAttunement: true, attuned: true })]);
    fireEvent.click(await screen.findByRole('button', { name: 'Anel de Proteção' }));
    await screen.findByText('incomum');
    expect(screen.getByRole('button', { name: 'Desfazer sintonia' })).toBeInTheDocument();
  });

  it('offers exactly the slots of its kind and equips in one', async () => {
    show([entry({ id: 'ring', name: 'Anel de Proteção', campaignItemId: 'ci-ring' })]);
    fireEvent.click(screen.getByRole('button', { name: 'Anel de Proteção' }));
    await screen.findByRole('button', { name: 'Equipar no Anel 1' });
    const actions = screen.getByRole('group', { name: 'Ações do item' });
    expect(within(actions).getAllByRole('button').map((b) => b.textContent)).toEqual(['Equipar no Anel 1', 'Equipar no Anel 2']);
    fireEvent.click(screen.getByRole('button', { name: 'Equipar no Anel 2' }));
    expect(h.socket.equipItem).toHaveBeenCalledWith({ characterId: 'char-1', itemId: 'ring', slot: 'ring2' });
  });

  it('labels every body slot', async () => {
    const kinds: Array<[CampaignItem['kind'], string[]]> = [
      ['helmet', ['Equipar na cabeça']], ['amulet', ['Equipar no pescoço']], ['cloak', ['Equipar como capa']], ['gloves', ['Equipar nas mãos']],
      ['boots', ['Equipar nos pés']], ['belt', ['Equipar na cintura']], ['ring', ['Equipar no Anel 1', 'Equipar no Anel 2']],
    ];
    for (const [kind] of kinds) library[`ci-${kind}`] = libraryItem({ id: `ci-${kind}`, name: `Item ${kind}`, kind });
    show(kinds.map(([kind]) => entry({ id: kind, name: `Item ${kind}`, campaignItemId: `ci-${kind}` })));
    for (const [kind, labels] of kinds) {
      fireEvent.click(screen.getByRole('button', { name: `Item ${kind}` }));
      await screen.findByRole('button', { name: labels[0] });
      const actions = screen.getByRole('group', { name: 'Ações do item' });
      expect(within(actions).getAllByRole('button').map((b) => b.textContent)).toEqual(labels);
      fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
    }
  });

  it('shows a worn item in its body slot, not in the backpack', async () => {
    show([entry({ id: 'ring', name: 'Anel de Proteção', campaignItemId: 'ci-ring', slot: 'ring1', equipped: true })]);
    expect(within(screen.getByRole('group', { name: 'Anel 1' })).getByText('Anel de Proteção')).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Mochila' })).queryByRole('button', { name: 'Anel de Proteção' })).toBeNull();
  });

  it('shows the stored name and no effects when the item left the library', async () => {
    library['ci-old'] = libraryItem({ id: 'ci-old', name: 'Novo nome', archivedAt: '2026-12-01T00:00:00.000Z', effects: STAFF.effects });
    show([
      entry({ id: 'gone', name: 'Amuleto Perdido', campaignItemId: 'ci-missing' }),
      entry({ id: 'old', name: 'Cajado Antigo', campaignItemId: 'ci-old' }),
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Amuleto Perdido' }));
    expect(await screen.findByText('Item removido da biblioteca')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cajado Antigo' }));
    expect(await screen.findByText('Item removido da biblioteca')).toBeInTheDocument();
    expect(screen.getAllByText(/Cajado Antigo/)).toHaveLength(2);
    expect(screen.queryByText('Novo nome')).toBeNull();
    expect(screen.queryByText('Dispara um raio.')).toBeNull();
  });

  it('renders a plain item when the sheet is shown outside a campaign', () => {
    render(<InventoryPanel characterId="char-1" inventory={[entry({ id: 'ring', name: 'Anel de Proteção', campaignItemId: 'ci-ring' })]} canAct />);
    fireEvent.click(screen.getByRole('button', { name: 'Anel de Proteção' }));
    expect(h.getCampaignItem).not.toHaveBeenCalled();
    expect(screen.queryByText('Item removido da biblioteca')).toBeNull();
  });
});

describe('a compendium magic item on the sheet', () => {
  const magic = (id: string, name: string, slug: string, over: Partial<FifthEditionInventoryItem> = {}) =>
    entry({ id, name, compendiumRef: { bookId: 'dmg', slug }, ...over });

  it('offers a ring its two fingers and attunement, and shows the body slots', () => {
    show([magic('ring', 'Anel de Evasão', 'anel-de-evasao', { requiresAttunement: true })]);
    expect(screen.getByRole('group', { name: 'Anel 1' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Anel de Evasão' }));
    const actions = screen.getByRole('group', { name: 'Ações do item' });
    expect(within(actions).getAllByRole('button').map((b) => b.textContent)).toEqual(['Equipar no Anel 1', 'Equipar no Anel 2', 'Sintonizar']);
    fireEvent.click(within(actions).getByRole('button', { name: 'Equipar no Anel 1' }));
    expect(h.socket.equipItem).toHaveBeenCalledWith({ characterId: 'char-1', itemId: 'ring', slot: 'ring1' });
  });

  it('offers no slot to one whose name says none, and no body slots for it', () => {
    show([magic('stone', 'Pedra da Boa Sorte', 'pedra-da-boa-sorte', { requiresAttunement: true })]);
    expect(screen.queryByRole('group', { name: 'Anel 1' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Pedra da Boa Sorte' }));
    const actions = screen.getByRole('group', { name: 'Ações do item' });
    expect(within(actions).getAllByRole('button').map((b) => b.textContent)).toEqual(['Sintonizar']);
  });
});

const loose = { id: 'staff', name: 'Cajado do Trovão', campaignItemId: 'ci-staff', requiresAttunement: true };

describe('attunement on the sheet', () => {
  it('after equipping an item that needs it, says so and keeps the item open to attune', async () => {
    show([entry(loose)]);
    fireEvent.click(screen.getByRole('button', { name: 'Cajado do Trovão' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Equipar na mão principal' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Este item só funciona por inteiro depois de sintonizar.');
    expect(screen.getByRole('button', { name: 'Sintonizar' })).toBeInTheDocument();
  });

  it('says it when the item was dragged to the slot too', async () => {
    show([entry(loose)]);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cajado do Trovão' }).querySelector('img')).not.toBeNull());
    fireEvent.drop(screen.getByRole('group', { name: 'Mão principal' }), { dataTransfer: { getData: () => 'staff' } });
    expect(await screen.findByRole('status')).toHaveTextContent('depois de sintonizar');
    expect(screen.getByRole('button', { name: 'Sintonizar' })).toBeInTheDocument();
  });

  it('says nothing of it for an item attuned already, or one that is put away', async () => {
    show([entry({ ...loose, attuned: true })]);
    fireEvent.click(screen.getByRole('button', { name: 'Cajado do Trovão, sintonizado' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Equipar na mão principal' }));
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Ações do item' })).toBeNull());
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('marks what is attuned, and what is worn and still needs it', async () => {
    show([
      entry({ ...loose, attuned: true }),
      entry({ id: 'own', name: 'Amuleto caseiro', requiresAttunement: true, slot: 'neck', equipped: true }),
      entry({ id: 'ring', name: 'Anel de Proteção', campaignItemId: 'ci-ring', slot: 'ring1', equipped: true }),
      entry({ id: 'rope', name: 'Corda' }),
    ]);
    await waitFor(() => expect(screen.getAllByText('Sintonizado')).toHaveLength(1));
    expect(within(screen.getByRole('group', { name: 'Mochila' })).getByText('Sintonizado')).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Pescoço' })).getByText('Falta sintonizar')).toBeInTheDocument();
    expect(screen.getAllByText('Falta sintonizar')).toHaveLength(1);
  });
});

describe('what the sheet says of an item before it is asked', () => {
  it('says in the backpack that an item needs attunement', async () => {
    show([entry(loose), entry({ id: 'rope', name: 'Corda' })]);
    const inBackpack = within(screen.getByRole('group', { name: 'Mochila' }));
    expect(await inBackpack.findAllByText('Exige sintonização')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Cajado do Trovão' }));
    expect(screen.getByText('Este item só funciona por inteiro depois de sintonizar.')).toBeInTheDocument();
  });

  it('says where an equipped item is used, once it can be', async () => {
    const where = 'Para usar no mapa: barra de ações, em Itens.';
    show([entry({ ...loose, slot: 'main', equipped: true, attuned: true }), entry({ id: 'ring', name: 'Anel de Proteção', campaignItemId: 'ci-ring', slot: 'ring1', equipped: true })]);
    fireEvent.click(within(screen.getByRole('group', { name: 'Mão principal' })).getByRole('button'));
    expect(await screen.findByText(where)).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('group', { name: 'Anel 1' })).getByRole('button'));
    expect(screen.queryByText(where)).toBeNull();
  });

  it('does not send anyone to the bar for an item still to be attuned to', async () => {
    show([entry({ ...loose, slot: 'main', equipped: true })]);
    fireEvent.click(within(screen.getByRole('group', { name: 'Mão principal' })).getByRole('button'));
    expect(await screen.findByText('Dispara um raio.')).toBeInTheDocument();
    expect(screen.queryByText(/barra de ações/)).toBeNull();
  });
});

describe('the count of attuned items', () => {
  it('leaves out a copy the library no longer requires attunement for', async () => {
    show([
      entry({ id: 'ring', name: 'Anel de Proteção', campaignItemId: 'ci-ring', requiresAttunement: true, attuned: true }),
      entry({ id: 'staff', name: 'Cajado do Trovão', campaignItemId: 'ci-staff', requiresAttunement: true, attuned: true }),
      entry({ id: 'own', name: 'Amuleto caseiro', requiresAttunement: true, attuned: true }),
    ]);
    expect(await screen.findByText('Espaços de sintonia: 2 de 3')).toBeInTheDocument();
  });

  it('follows an edit of the library the next time the sheet opens', async () => {
    const RELIC = libraryItem({ id: 'ci-relic', name: 'Relíquia', kind: 'amulet', requiresAttunement: true });
    library['ci-relic'] = RELIC;
    const sheet = [entry({ id: 'relic', name: 'Relíquia', campaignItemId: 'ci-relic', requiresAttunement: true, attuned: true })];
    const { unmount } = render(<InventoryPanel characterId="char-1" campaignId="camp-1" inventory={sheet} canAct />);
    await waitFor(() => expect(h.getCampaignItem).toHaveBeenCalledTimes(1));
    expect(screen.getByText('Espaços de sintonia: 1 de 3')).toBeInTheDocument();
    unmount();
    library['ci-relic'] = { ...RELIC, requiresAttunement: false };
    show(sheet);
    await waitFor(() => expect(screen.queryByText(/Espaços de sintonia/)).toBeNull());
  });
});

it('shows once the charges the effects of an item share', async () => {
  const limit = { kind: 'charges', max: 10, recharge: 'long', shared: true } as const;
  library['ci-ten'] = libraryItem({ id: 'ci-ten', name: 'Cajado', kind: 'staff', effects: [{ ...STAFF.effects[0], id: 'a', limit }, { ...STAFF.effects[0], id: 'b', limit }] });
  show([entry({ id: 'ten', name: 'Cajado', campaignItemId: 'ci-ten', effectUses: { '*': 4, a: 2 } })]);
  fireEvent.click(screen.getByRole('button', { name: 'Cajado' }));
  expect(await screen.findByText('Cargas do item: 6/10')).toBeInTheDocument();
  expect(screen.queryByText(/^Cargas: /)).not.toBeInTheDocument();
});

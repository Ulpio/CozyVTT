/**
 * The GM's item library: the campaign's items, searched by name, duplicated
 * and archived (after a confirmation) from their row.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from '@/i18n';
import type { CampaignItem } from '@/types/campaignItems';
import ItemLibrary from '../ItemLibrary';

const api = vi.hoisted(() => ({
  listCampaignItems: vi.fn(),
  duplicateCampaignItem: vi.fn(),
  archiveCampaignItem: vi.fn(),
  createCampaignItem: vi.fn(),
  updateCampaignItem: vi.fn(),
  searchCompendium: vi.fn(),
}));
vi.mock('@/services/api', () => ({ api, default: api }));
const { showToast } = vi.hoisted(() => ({ showToast: vi.fn() }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast }) }));

const item = (over: Partial<CampaignItem> = {}): CampaignItem => ({
  id: 'item-1',
  campaignId: 'campaign-1',
  name: 'Lâmina da Vigília',
  description: '',
  kind: 'weapon',
  rarity: 'rare',
  requiresAttunement: false,
  icon: null,
  weight: null,
  value: null,
  baseWeaponRef: { bookId: 'phb', slug: 'espada-longa' },
  baseArmorRef: null,
  effects: [],
  archivedAt: null,
  createdAt: '2026-12-20T00:00:00.000Z',
  updatedAt: '2026-12-20T00:00:00.000Z',
  ...over,
});

beforeEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('pt-BR');
  api.listCampaignItems.mockResolvedValue({ items: [item(), item({ id: 'item-2', name: 'Anel do Sereno', kind: 'ring', rarity: 'uncommon', baseWeaponRef: null })] });
  api.duplicateCampaignItem.mockResolvedValue({ item: item({ id: 'item-3', name: 'Lâmina da Vigília (cópia)' }) });
  api.archiveCampaignItem.mockResolvedValue(undefined);
  api.searchCompendium.mockResolvedValue({ items: [], total: 0 });
  api.updateCampaignItem.mockImplementation(async (_c: string, _i: string, input: object) => ({ item: { ...item(), ...input } }));
});

afterEach(async () => {
  await i18n.changeLanguage('en');
});

const onClose = vi.fn();
const open = () => render(<ItemLibrary isOpen onClose={onClose} campaignId="campaign-1" />);
const rowOf = (name: string) => screen.getByRole('listitem', { name });

describe('ItemLibrary', () => {
  it('lists the campaign items', async () => {
    open();
    expect(await screen.findByText('Lâmina da Vigília')).toBeInTheDocument();
    expect(screen.getByText('Anel do Sereno')).toBeInTheDocument();
    expect(api.listCampaignItems).toHaveBeenCalledWith('campaign-1', {});
    expect(within(rowOf('Anel do Sereno')).getByText('anel · incomum')).toBeInTheDocument();
  });

  it('searches by name as the GM types', async () => {
    open();
    await screen.findByText('Lâmina da Vigília');
    await userEvent.type(screen.getByRole('searchbox', { name: 'Buscar itens' }), 'anel');
    await waitFor(() => expect(api.listCampaignItems).toHaveBeenLastCalledWith('campaign-1', { q: 'anel' }));
  });

  it('duplicates an item', async () => {
    open();
    await screen.findByText('Lâmina da Vigília');
    await userEvent.click(within(rowOf('Lâmina da Vigília')).getByRole('button', { name: 'Duplicar' }));
    await waitFor(() => expect(api.duplicateCampaignItem).toHaveBeenCalledWith('campaign-1', 'item-1'));
    expect(await screen.findByText('Lâmina da Vigília (cópia)')).toBeInTheDocument();
    expect(showToast).toHaveBeenCalledWith('Item duplicado: Lâmina da Vigília (cópia)', 'success');
  });

  it('asks before archiving, then archives', async () => {
    open();
    await screen.findByText('Lâmina da Vigília');
    await userEvent.click(within(rowOf('Lâmina da Vigília')).getByRole('button', { name: 'Arquivar' }));

    const dialog = await screen.findByRole('dialog', { name: 'Arquivar item' });
    expect(dialog).toHaveTextContent('Lâmina da Vigília');
    expect(api.archiveCampaignItem).not.toHaveBeenCalled();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Arquivar' }));
    await waitFor(() => expect(api.archiveCampaignItem).toHaveBeenCalledWith('campaign-1', 'item-1'));
    await waitFor(() => expect(screen.queryByText('Lâmina da Vigília')).not.toBeInTheDocument());
    expect(showToast).toHaveBeenCalledWith('Item arquivado: Lâmina da Vigília', 'success');
  });

  it('shows long names whole, with the kind on its own line', async () => {
    const name = 'Amuleto da Última Sentinela das Montanhas do Norte Esquecido';
    api.listCampaignItems.mockResolvedValue({ items: [item({ name })] });
    open();
    const shown = await screen.findByText(name);
    expect(shown.className).not.toMatch(/truncate/);
    expect(shown.nextElementSibling).toHaveTextContent('arma · raro');
  });
});

describe('leaving the item editor', () => {
  const asking = () => screen.queryByRole('dialog', { name: 'Descartar as mudanças?' });
  async function edit(change = true) {
    const user = userEvent.setup();
    open();
    await screen.findByText('Lâmina da Vigília');
    await user.click(within(rowOf('Lâmina da Vigília')).getByRole('button', { name: 'Editar' }));
    if (change) await user.type(screen.getByLabelText('Nome'), '!');
    return user;
  }

  it('asks from Cancel, the X, the backdrop and Escape, and keeps the changes on a no', async () => {
    const user = await edit();
    const ways = [
      () => user.click(screen.getByRole('button', { name: 'Cancelar' })),
      () => user.click(screen.getByTitle('Fechar')),
      () => user.click(screen.getByTestId('slide-over-backdrop')),
      () => user.keyboard('{Escape}'),
    ];
    for (const leave of ways) {
      await leave();
      const dialog = await screen.findByRole('dialog', { name: 'Descartar as mudanças?' });
      await user.click(within(dialog).getByRole('button', { name: 'Continuar editando' }));
      await waitFor(() => expect(asking()).not.toBeInTheDocument());
      expect(screen.getByLabelText('Nome')).toHaveValue('Lâmina da Vigília!');
    }
    expect(onClose).not.toHaveBeenCalled();
  });

  it('discards on a yes: Cancel goes to the list, the X closes the library', async () => {
    const user = await edit();
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    await user.click(await screen.findByRole('button', { name: 'Descartar' }));
    expect(await screen.findByRole('searchbox', { name: 'Buscar itens' })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await waitFor(() => expect(asking()).not.toBeInTheDocument());

    await user.click(within(rowOf('Lâmina da Vigília')).getByRole('button', { name: 'Editar' }));
    await user.type(screen.getByLabelText('Nome'), '!');
    await user.click(screen.getByTitle('Fechar'));
    await user.click(await screen.findByRole('button', { name: 'Descartar' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not ask while nothing changed', async () => {
    const user = await edit(false);
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(asking()).not.toBeInTheDocument();
    expect(await screen.findByRole('searchbox', { name: 'Buscar itens' })).toBeInTheDocument();
  });

  it('says the item is saved', async () => {
    const user = await edit();
    await user.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('Item salvo: Lâmina da Vigília!', 'success'));
    expect(await screen.findByText('Lâmina da Vigília!')).toBeInTheDocument();
  });
});

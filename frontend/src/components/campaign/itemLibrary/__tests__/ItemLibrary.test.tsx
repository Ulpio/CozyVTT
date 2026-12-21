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
});

afterEach(async () => {
  await i18n.changeLanguage('en');
});

const open = () => render(<ItemLibrary isOpen onClose={() => {}} campaignId="campaign-1" />);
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
  });
});

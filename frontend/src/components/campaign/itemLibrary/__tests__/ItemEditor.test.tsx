/**
 * The item editor: the item's fields at the top, its effects built from
 * menus in four parts (Quando · Se · Faz · Limite), each with its sentence.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from '@/i18n';
import ItemEditor from '../ItemEditor';

const api = vi.hoisted(() => ({
  createCampaignItem: vi.fn(),
  updateCampaignItem: vi.fn(),
  searchCompendium: vi.fn(),
}));
vi.mock('@/services/api', () => ({ api, default: api }));

/** The flagship item, as the validator's test in the backend writes it. */
const FLAGSHIP = {
  name: 'Lâmina da Vigília',
  kind: 'weapon',
  rarity: 'rare',
  requiresAttunement: false,
  baseWeaponRef: { bookId: 'phb', slug: 'espada-longa' },
  effects: [
    {
      id: 'e1',
      when: { on: 'hit', scope: 'thisWeapon' },
      if: [{ is: 'targetConcentrating' }],
      do: { do: 'bonus', to: 'damage', amount: 2 },
      limit: { kind: 'always' },
    },
  ],
};

beforeEach(async () => {
  vi.clearAllMocks();
  vi.spyOn(crypto, 'randomUUID').mockReturnValue('e1' as ReturnType<typeof crypto.randomUUID>);
  await i18n.changeLanguage('pt-BR');
  api.searchCompendium.mockResolvedValue({
    items: [{ id: 'phb:espada-longa', bookId: 'phb', type: 'weapon', slug: 'espada-longa', name: 'Espada Longa', nameEn: 'Longsword' }],
    total: 1,
  });
  api.createCampaignItem.mockImplementation(async (_c: string, input: object) => ({ item: { id: 'new', ...input } }));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

const onSaved = vi.fn();
const editor = () => render(<ItemEditor campaignId="campaign-1" item={null} onSaved={onSaved} onCancel={() => {}} />);

async function buildFlagship() {
  const user = userEvent.setup();
  editor();
  await user.type(screen.getByLabelText('Nome'), 'Lâmina da Vigília');
  await user.selectOptions(screen.getByLabelText('Tipo'), 'weapon');
  await user.selectOptions(screen.getByLabelText('Raridade'), 'rare');

  await user.type(screen.getByRole('searchbox', { name: 'Arma base' }), 'espada');
  await user.click(await screen.findByRole('button', { name: /Espada Longa/ }));

  await user.click(screen.getByRole('button', { name: '+ efeito' }));
  const row = screen.getByRole('group', { name: 'Efeito 1' });
  await user.selectOptions(within(row).getByLabelText('Quando'), 'hit');
  await user.selectOptions(within(row).getByLabelText('Recorte'), 'thisWeapon');
  await user.click(within(row).getByRole('button', { name: '+ condição' }));
  await user.selectOptions(within(row).getByLabelText('Se'), 'targetConcentrating');
  await user.selectOptions(within(row).getByLabelText('Faz'), 'bonus');
  await user.selectOptions(within(row).getByLabelText('Bônus em'), 'damage');
  const amount = within(row).getByLabelText('Valor');
  await user.clear(amount);
  await user.type(amount, '2');
  await user.selectOptions(within(row).getByLabelText('Limite'), 'always');
  return { user, row };
}

describe('ItemEditor', () => {
  it('saves the flagship item built through the menus', async () => {
    const { user } = await buildFlagship();
    await user.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(api.createCampaignItem).toHaveBeenCalledTimes(1));
    expect(api.createCampaignItem).toHaveBeenCalledWith('campaign-1', FLAGSHIP);
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it('writes the sentence under the row', async () => {
    const { row } = await buildFlagship();
    expect(within(row).getByText('Ao acertar com esta arma, se o alvo estiver concentrando: +2 de dano.')).toBeInTheDocument();
  });

  it('asks for a base weapon only for a weapon', async () => {
    const user = userEvent.setup();
    editor();
    expect(screen.queryByRole('searchbox', { name: 'Arma base' })).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Tipo'), 'weapon');
    expect(screen.getByRole('searchbox', { name: 'Arma base' })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Tipo'), 'armor');
    expect(screen.queryByRole('searchbox', { name: 'Arma base' })).not.toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Armadura base' })).toBeInTheDocument();
  });

  it('cannot save without a name', async () => {
    const user = userEvent.setup();
    editor();
    expect(screen.getByRole('button', { name: 'Salvar' })).toBeDisabled();
    await user.type(screen.getByLabelText('Nome'), '   ');
    expect(screen.getByRole('button', { name: 'Salvar' })).toBeDisabled();
    await user.type(screen.getByLabelText('Nome'), 'Anel');
    expect(screen.getByRole('button', { name: 'Salvar' })).toBeEnabled();
  });

  it('adds an effect on a page without crypto.randomUUID (plain HTTP on a home network)', async () => {
    vi.restoreAllMocks();
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) });
    try {
      const user = userEvent.setup();
      editor();
      await user.click(screen.getByRole('button', { name: '+ efeito' }));
      expect(screen.getByRole('group', { name: 'Efeito 1' })).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("shows the server's message when it refuses the item", async () => {
    api.createCampaignItem.mockRejectedValue({ response: { status: 400, data: { error: 'Validation Error', message: 'Item inválido.' } } });
    const user = userEvent.setup();
    editor();
    await user.type(screen.getByLabelText('Nome'), 'Anel');
    await user.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Item inválido.');
    expect(onSaved).not.toHaveBeenCalled();
  });
});

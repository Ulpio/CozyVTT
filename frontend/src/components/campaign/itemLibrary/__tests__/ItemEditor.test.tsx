/**
 * The item editor: the item's fields at the top, its effects built from
 * menus in four parts (Quando · Se · Faz · Limite), each with its sentence.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from '@/i18n';
import type { CampaignItem } from '@/types/campaignItems';
import { InventoryPanel } from '@/components/character-sheets/fifth-edition/components/InventoryPanel';
import ItemEditor from '../ItemEditor';

const api = vi.hoisted(() => ({
  createCampaignItem: vi.fn(),
  updateCampaignItem: vi.fn(),
  searchCompendium: vi.fn(),
  getCampaignItem: vi.fn(),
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
const onDirtyChange = vi.fn();
const editor = (item: CampaignItem | null = null, showWeight = true) =>
  render(<ItemEditor campaignId="campaign-1" item={item} showWeight={showWeight} onSaved={onSaved} onCancel={() => {}} onDirtyChange={onDirtyChange} />);

const stored = (over: Partial<CampaignItem> = {}): CampaignItem => ({
  id: 'item-1', campaignId: 'campaign-1', name: 'Lâmina da Vigília', description: '', kind: 'weapon', rarity: 'rare',
  requiresAttunement: false, icon: null, weight: null, value: null, baseWeaponRef: { bookId: 'phb', slug: 'espada-longa' }, baseArmorRef: null,
  effects: [], archivedAt: null, createdAt: '2026-12-20T00:00:00.000Z', updatedAt: '2026-12-20T00:00:00.000Z', ...over,
});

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

  it('says why it cannot be saved, at the field and by the button', async () => {
    const user = userEvent.setup();
    editor();
    const save = screen.getByRole('button', { name: 'Salvar' });
    expect(save).toHaveAccessibleDescription(/Dê um nome ao item/);
    await user.type(screen.getByLabelText('Nome'), 'Anel');
    await user.type(screen.getByLabelText('Peso (kg)'), 'muito');
    expect(save).toHaveAccessibleDescription(/O peso precisa ser um número/);
    await user.clear(screen.getByLabelText('Peso (kg)'));
    expect(save).not.toHaveAccessibleDescription();

    await user.click(screen.getByRole('button', { name: '+ efeito' }));
    const row = screen.getByRole('group', { name: 'Efeito 1' });
    await user.selectOptions(within(row).getByLabelText('Faz'), 'extraDamage');
    const dice = within(row).getByLabelText('Dados');
    await user.clear(dice);
    await user.type(dice, '1d7');
    expect(dice).toBeInvalid();
    expect(dice).toHaveAccessibleDescription(/1d6 ou 2d8\+1/);
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription(/Efeito 1: .*dados/);
    await user.clear(dice);
    await user.type(dice, '2d6+1');
    expect(dice).toBeValid();
    expect(save).toBeEnabled();
  });

  it('tells when there is something to lose, and when it is undone', async () => {
    const user = userEvent.setup();
    editor(stored());
    await screen.findByText('Escolhida: Espada Longa');
    expect(onDirtyChange).not.toHaveBeenCalledWith(true);
    await user.type(screen.getByLabelText('Nome'), '!');
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    await user.type(screen.getByLabelText('Nome'), '{Backspace}');
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  });

  it("shows the base weapon's name, and a readable one when the books no longer have it", async () => {
    const first = editor(stored());
    expect(await screen.findByText('Escolhida: Espada Longa')).toBeInTheDocument();
    expect(api.searchCompendium).toHaveBeenCalledWith(expect.objectContaining({ q: 'espada longa', type: 'weapon', campaignId: 'campaign-1' }));
    first.unmount();
    api.searchCompendium.mockResolvedValue({ items: [], total: 0 });
    editor(stored({ baseWeaponRef: { bookId: 'phb', slug: 'arco-longo' } }));
    expect(await screen.findByText('Escolhida: Arco longo')).toBeInTheDocument();
    expect(screen.queryByText(/phb/)).not.toBeInTheDocument();
  });

  it('takes distances in metres, beside their unit, and keeps whole squares in feet', async () => {
    const user = userEvent.setup();
    editor(stored({
      effects: [{ id: 'a', when: { on: 'hit', scope: 'thisWeapon' }, if: [{ is: 'targetWithin', feet: 30 }], do: { do: 'bonus', to: 'damage', amount: 1 }, limit: { kind: 'always' } },
        { id: 'b', when: { on: 'always' }, if: [], do: { do: 'speed', amount: 10 }, limit: { kind: 'always' } }],
    }));
    const within1 = within(screen.getByRole('group', { name: 'Efeito 1' })).getByLabelText('Distância');
    expect(within1).toHaveValue(9);
    expect(within1).toHaveAccessibleDescription('m');
    const speed = within(screen.getByRole('group', { name: 'Efeito 2' })).getByLabelText('Valor');
    expect(speed).toHaveValue(3);
    // 4 m is no whole number of squares: the nearest is 4,5 m, three of them.
    fireEvent.change(speed, { target: { value: '4' } });
    fireEvent.blur(speed);
    expect(speed).toHaveValue(4.5);
    expect(within(screen.getByRole('group', { name: 'Efeito 2' })).getByText('Sempre: +4,5 m de deslocamento.')).toBeInTheDocument();
    fireEvent.change(speed, { target: { value: '90' } });
    expect(screen.getByText('De -18 a 36.')).toBeInTheDocument();
    fireEvent.change(speed, { target: { value: '4.5' } });
    await user.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(api.updateCampaignItem).toHaveBeenCalled());
    expect(JSON.stringify(api.updateCampaignItem.mock.calls)).toContain('"amount":15');
  });

  it('does not offer pairs that never apply', async () => {
    const user = userEvent.setup();
    editor();
    await user.click(screen.getByRole('button', { name: '+ efeito' }));
    const row = screen.getByRole('group', { name: 'Efeito 1' });
    const values = (label: string) => within(within(row).getByLabelText(label)).getAllByRole('option').map((o) => o.getAttribute('value'));

    await user.selectOptions(within(row).getByLabelText('Limite'), 'charges');
    // A resistance is always in force: the limit goes back to "Sempre", the only one left.
    await user.selectOptions(within(row).getByLabelText('Faz'), 'damageDefense');
    expect(within(row).getByLabelText('Limite')).toHaveValue('always');
    expect(values('Limite')).toEqual(['always']);
    expect(within(row).getByText(/Combinações que nunca valem não aparecem nos menus\./)).toBeInTheDocument();

    await user.selectOptions(within(row).getByLabelText('Faz'), 'extraDamage');
    await user.selectOptions(within(row).getByLabelText('Quando'), 'castSpell');
    expect(values('Faz')).not.toContain('applyCondition');
  });

  it('has every moment under "Quando", and changes "Faz" to one that happens then', async () => {
    const user = userEvent.setup();
    editor();
    await user.click(screen.getByRole('button', { name: '+ efeito' }));
    const row = screen.getByRole('group', { name: 'Efeito 1' });
    const when = within(row).getByLabelText('Quando');
    expect(within(when).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Sempre (enquanto equipado)', 'Ao atacar', 'Ao acertar', 'Ao acertar um crítico', 'Ao conjurar uma magia', 'Ao fazer uma salvaguarda',
      'Ao receber dano', 'Ao derrubar um inimigo', 'No início do seu turno', 'Ao terminar um descanso', 'Ao usar',
    ]);
    expect(within(row).queryByRole('status')).toBeNull();

    await user.selectOptions(when, 'use');
    expect(within(row).getByLabelText('Faz')).toHaveValue('extraDamage');
    expect(within(row).getByRole('status')).toHaveTextContent('"Faz" mudou de "Bônus: dano" para "Dano extra"');
    expect(within(row).queryByRole('note')).toBeNull();

    // Back at a moment that takes it, what the GM had chosen comes back.
    await user.selectOptions(when, 'hit');
    expect(within(row).getByLabelText('Faz')).toHaveValue('bonus');
    expect(within(row).queryByRole('status')).toBeNull();

    // A choice made by hand ends the notice.
    await user.selectOptions(when, 'takeDamage');
    await user.selectOptions(within(row).getByLabelText('Faz'), 'heal');
    expect(within(row).queryByRole('status')).toBeNull();
    expect(within(row).getByText('Ao receber dano: recupera 1d4 PV.')).toBeInTheDocument();
  });

  it('says that a limit was dropped, and brings it back with what it limits', async () => {
    const user = userEvent.setup();
    editor(stored({ kind: 'ring', effects: [{ id: 'e1', when: { on: 'use', cost: 'action' }, if: [], do: { do: 'heal', amount: '1d4', temporary: false }, limit: { kind: 'charges', max: 5, recharge: 'short' } }] }));
    const row = screen.getByRole('group', { name: 'Efeito 1' });
    const when = within(row).getByLabelText('Quando');
    await user.selectOptions(when, 'save');
    expect(within(row).getByLabelText('Limite')).toHaveValue('always');
    expect(within(row).getByRole('status')).toHaveTextContent('O limite mudou para "Sempre"');

    await user.selectOptions(when, 'use');
    expect(within(row).getByText(/recupera 1d4 PV \(5 cargas, recarrega no descanso curto\)/)).toBeInTheDocument();
    expect(within(row).queryByRole('status')).toBeNull();

    // The same when "Faz" is what takes no limit.
    await user.selectOptions(when, 'always');
    await user.selectOptions(within(row).getByLabelText('Faz'), 'speed');
    expect(within(row).getByRole('status')).toHaveTextContent('O limite mudou para "Sempre"');
    await user.selectOptions(within(row).getByLabelText('Faz'), 'heal');
    expect(within(row).getByLabelText('Limite')).toHaveValue('charges');
    expect(within(row).getByLabelText('Cargas')).toHaveValue(5);
    expect(within(row).queryByRole('status')).toBeNull();
  });

  it('says that healing at "Sempre" comes with each hit', async () => {
    const user = userEvent.setup();
    editor();
    await user.selectOptions(screen.getByLabelText('Tipo'), 'ring');
    await user.click(screen.getByRole('button', { name: '+ efeito' }));
    await user.selectOptions(screen.getByLabelText('Faz'), 'heal');
    const warning = /só cura quando um ataque de quem usa acerta/;
    expect(screen.getByText(warning)).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Quando'), 'turnStart');
    expect(screen.queryByText(warning)).toBeNull();
  });

  it('takes the weight in kg and stores pounds, as the books and the backpack convert them', async () => {
    const user = userEvent.setup();
    const first = editor(stored({ weight: 3 }));
    const weight = screen.getByLabelText('Peso (kg)');
    expect(weight).toHaveValue('1,5');
    await user.clear(weight);
    await user.type(weight, '2,25');
    await user.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(api.updateCampaignItem).toHaveBeenCalledWith('campaign-1', 'item-1', expect.objectContaining({ weight: 4.5 })));
    first.unmount();
    await i18n.changeLanguage('en');
    editor(stored({ weight: 3 }));
    expect(screen.getByLabelText('Weight (lb)')).toHaveValue('3');
  });

  it('opens an item with such a pair, warns on that effect and lets it be saved', async () => {
    editor(stored({
      effects: [
        { id: 'a', when: { on: 'always' }, if: [], do: { do: 'bonus', to: 'ac', amount: 1 }, limit: { kind: 'charges', max: 3, recharge: 'long' } },
        { id: 'b', when: { on: 'always' }, if: [], do: { do: 'bonus', to: 'ac', amount: 1 }, limit: { kind: 'always' } },
      ],
    }));
    const bad = screen.getByRole('group', { name: 'Efeito 1' });
    expect(within(bad).getByRole('note')).toHaveTextContent(/nunca vale/);
    expect(within(bad).getByLabelText('Limite')).toHaveValue('charges');
    expect(within(screen.getByRole('group', { name: 'Efeito 2' })).queryByRole('note')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Salvar' })).toBeEnabled();
    await screen.findByText('Escolhida: Espada Longa');
  });

  it('says how far a use reaches when the effect gives no distance', async () => {
    const use = { on: 'use', cost: 'action' } as const;
    const free = { kind: 'always' } as const;
    editor(stored({
      kind: 'ring', baseWeaponRef: null,
      effects: [
        { id: 'a', when: use, if: [], do: { do: 'extraDamage', dice: '1d6', damageType: 'fire' }, limit: free },
        { id: 'b', when: use, if: [{ is: 'targetWithin', feet: 30 }], do: { do: 'applyCondition', condition: 'prone' }, limit: free },
        { id: 'c', when: use, if: [], do: { do: 'heal', amount: '5', temporary: false }, limit: free },
        { id: 'd', when: use, if: [], do: { do: 'note', text: 'Brilha.' }, limit: free },
      ],
    }));
    const row = (n: number) => within(screen.getByRole('group', { name: `Efeito ${n}` }));
    expect(row(1).getByText(/Alcance: uma criatura a até 18 m/)).toBeInTheDocument();
    expect(row(2).getByText(/Alcance: uma criatura a até 9 m/)).toBeInTheDocument();
    expect(row(3).getByText(/quem usa ou uma criatura a até 1,5 m/)).toBeInTheDocument();
    expect(row(4).queryByText(/Alcance/)).toBeNull();
  });

  it('warns when the kind of item can never set the effect off, and that a consumable counts no charges', async () => {
    const user = userEvent.setup();
    editor(stored({
      kind: 'ring', baseWeaponRef: null,
      effects: [
        { id: 'a', when: { on: 'turnStart' }, if: [], do: { do: 'heal', amount: '5', temporary: false }, limit: { kind: 'always' } },
        { id: 'b', when: { on: 'use', cost: 'action' }, if: [], do: { do: 'heal', amount: '5', temporary: false }, limit: { kind: 'charges', max: 3, recharge: 'long' } },
      ],
    }));
    expect(screen.queryByRole('note')).toBeNull();
    await user.selectOptions(screen.getByLabelText('Tipo'), 'consumable');
    expect(within(screen.getByRole('group', { name: 'Efeito 1' })).getByRole('note')).toHaveTextContent(/nunca vale neste tipo de item/);
    expect(within(screen.getByRole('group', { name: 'Efeito 2' })).getByText(/cada uso gasta um da mochila/)).toBeInTheDocument();
  });

  it('finds an icon by its name and says which one is chosen', async () => {
    const user = userEvent.setup();
    editor();
    const icons = screen.getByRole('group', { name: 'Ícone' });
    await user.type(within(icons).getByRole('searchbox', { name: 'Buscar ícone' }), 'escu');
    expect(within(icons).getByRole('button', { name: 'Escudo' })).toBeInTheDocument();
    expect(within(icons).queryByRole('button', { name: 'Espada' })).not.toBeInTheDocument();
    await user.click(within(icons).getByRole('button', { name: 'Escudo' }));
    expect(within(icons).getByRole('button', { name: 'Escudo' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(icons).getByText('Escolhido: Escudo')).toBeInTheDocument();
  });
});

it('calls the other creature who dealt the damage on damage taken, and the target at any other moment', async () => {
  const user = userEvent.setup();
  editor(stored({
    kind: 'ring', baseWeaponRef: null,
    effects: [{ id: 'a', when: { on: 'takeDamage' }, if: [{ is: 'targetWithin', feet: 5 }], do: { do: 'applyCondition', condition: 'poisoned' }, limit: { kind: 'always' } }],
  }));
  const row = within(screen.getByRole('group', { name: 'Efeito 1' }));
  const chosen = (label: string) => (row.getByLabelText(label) as HTMLSelectElement).selectedOptions[0].textContent;
  const offered = (label: string) => within(row.getByLabelText(label)).getAllByRole('option').map((o) => o.textContent);
  expect([chosen('Se'), chosen('Faz')]).toEqual(['Quem causou o dano está a até uma distância', 'Aplicar uma condição em quem causou o dano']);
  expect(offered('Faz')).toContain('Causar dano a quem causou o dano');
  expect([...offered('Se'), ...offered('Faz')].join()).not.toMatch(/alvo/);

  await user.selectOptions(row.getByLabelText('Quando'), 'hit');
  expect([chosen('Se'), chosen('Faz')]).toEqual(['O alvo está a até uma distância', 'Aplicar uma condição no alvo']);
  expect(offered('Faz')).toContain('Dano extra');
  expect(row.queryByText(/quem causou o dano/i)).not.toBeInTheDocument();
});

describe('the preview of what the player will see', () => {
  const preview = () => within(screen.getByRole('region', { name: 'Como o jogador vai vê-lo' }));

  it('follows the fields and the effects as they are written, and leaves the description out', async () => {
    const { user } = await buildFlagship();
    expect(preview().getByText(/Lâmina da Vigília/)).toBeInTheDocument();
    expect(preview().getByText('raro')).toBeInTheDocument();
    expect(preview().getByText('Ao acertar com esta arma, se o alvo estiver concentrando: +2 de dano.')).toBeInTheDocument();

    await user.clear(screen.getByLabelText('Nome'));
    expect(preview().getByText(/Item sem nome/)).toBeInTheDocument();
    expect(preview().queryByText(/Peso/)).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Peso (kg)'), '1,5');
    expect(preview().getByText('Peso: 1,5 kg')).toBeInTheDocument();
    expect(preview().queryByText(/sintonizar/)).not.toBeInTheDocument();
    await user.click(screen.getByLabelText('Exige sintonização'));
    expect(preview().getByText(/sintonizar/)).toBeInTheDocument();
    await user.type(screen.getByLabelText('Descrição'), 'Segredo do mestre');
    expect(preview().queryByText('Segredo do mestre')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Descrição')).toHaveAccessibleDescription(/não aparece na ficha do jogador/);

    await user.selectOptions(within(screen.getByRole('group', { name: 'Efeito 1' })).getByLabelText('Limite'), 'charges');
    expect(preview().getByText('Cargas: 3/3')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remover efeito' }));
    expect(preview().queryByRole('listitem')).not.toBeInTheDocument();
  });

  it.each(['FAITHFUL', 'FLEXIBLE'] as const)('reads as the inventory of a campaign of level %s does', async (detailLevel) => {
    const effects: CampaignItem['effects'] = [
      { id: 'a', when: { on: 'takeDamage' }, if: [], do: { do: 'heal', amount: '2', temporary: false }, limit: { kind: 'charges', max: 2, recharge: 'long' } },
    ];
    const it = stored({ kind: 'ring', baseWeaponRef: null, name: 'Anel do Sereno', weight: 2, requiresAttunement: true, effects });
    const shown = editor(it, detailLevel === 'FAITHFUL');
    const written = screen.getByRole('region', { name: 'Como o jogador vai vê-lo' }).lastElementChild!.textContent;
    expect(/Peso/.test(written!)).toBe(detailLevel === 'FAITHFUL');
    shown.unmount();
    api.getCampaignItem.mockResolvedValue({ item: it });
    const user = userEvent.setup();
    const { container } = render(
      <InventoryPanel characterId="c" campaignId="campaign-1" detailLevel={detailLevel} inventory={[{ id: 'r', name: 'Anel do Sereno', quantity: 1, weight: 2, requiresAttunement: true, campaignItemId: 'item-1' }]} />,
    );
    await user.click(screen.getByRole('button', { name: 'Anel do Sereno' }));
    await screen.findByText('raro');
    expect(container.textContent!.replace('Fechar', '')).toContain(written!);
  });

  it('stays in view with the save beside a long form, on a wide screen', () => {
    editor();
    const column = screen.getByRole('region', { name: 'Como o jogador vai vê-lo' }).parentElement!;
    expect(column).toHaveClass('lg:sticky');
    expect(column).toContainElement(screen.getByRole('button', { name: 'Salvar' }));
  });
});

describe('charges the effects of an item share', () => {
  it('are of one size for every effect that spends them', async () => {
    const user = userEvent.setup();
    let n = 0;
    vi.spyOn(crypto, 'randomUUID').mockImplementation(() => `id-${++n}` as ReturnType<typeof crypto.randomUUID>);
    editor(stored({ kind: 'ring', baseWeaponRef: null }));
    await user.click(screen.getByRole('button', { name: '+ efeito' }));
    await user.click(screen.getByRole('button', { name: '+ efeito' }));
    expect(screen.queryByRole('group', { name: 'Cargas do item' })).not.toBeInTheDocument();
    const row = (i: number) => within(screen.getByRole('group', { name: `Efeito ${i}` }));
    await user.selectOptions(row(1).getByLabelText('Limite'), 'Cargas');
    expect(row(1).getByText(/só deste efeito/)).toBeInTheDocument();
    await user.selectOptions(row(1).getByLabelText('Limite'), 'Cargas do item');
    const pool = within(screen.getByRole('group', { name: 'Cargas do item' }));
    expect(pool.getByText(/gastam daqui/)).toBeInTheDocument();
    fireEvent.change(pool.getByLabelText('Cargas'), { target: { value: '10' } });
    await user.selectOptions(pool.getByLabelText('Recarga'), 'short');
    await user.selectOptions(row(2).getByLabelText('Limite'), 'Cargas do item');
    // Another part changed afterwards keeps the size as it is now.
    fireEvent.change(row(1).getByLabelText('Valor'), { target: { value: '2' } });
    expect(row(1).queryByLabelText('Cargas')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(api.updateCampaignItem).toHaveBeenCalled());
    const limit = { kind: 'charges', max: 10, recharge: 'short', shared: true };
    expect(api.updateCampaignItem.mock.calls[0][2].effects.map((e: { limit: unknown }) => e.limit)).toEqual([limit, limit]);
  });
});

it('takes a base weapon on a staff, and warns on "with this weapon" where the item has no attack', async () => {
  const user = userEvent.setup();
  const effects: CampaignItem['effects'] = [{ id: 'a', when: { on: 'hit', scope: 'thisWeapon' }, if: [], do: { do: 'bonus', to: 'damage', amount: 1 }, limit: { kind: 'always' } }];
  editor(stored({ kind: 'staff', baseWeaponRef: null, effects }));
  const warning = () => within(screen.getByRole('group', { name: 'Efeito 1' })).queryByRole('note');
  expect(warning()).toHaveTextContent('Escolha a arma base');
  expect(warning()).toHaveTextContent('"com qualquer arma"');
  await user.type(screen.getByRole('searchbox', { name: 'Arma base' }), 'espada');
  await user.click(await screen.findByRole('button', { name: /Espada Longa/ }));
  expect(warning()).toBeNull();
  await user.selectOptions(screen.getByLabelText('Tipo'), 'gloves');
  expect(warning()).toHaveTextContent('"com qualquer arma"');
  expect(warning()).not.toHaveTextContent('Escolha a arma base');
  await user.selectOptions(screen.getByLabelText('Tipo'), 'staff');
  await user.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() => expect(api.updateCampaignItem).toHaveBeenCalledWith('campaign-1', 'item-1', expect.objectContaining({ kind: 'staff', baseWeaponRef: { bookId: 'phb', slug: 'espada-longa' } })));
});

it('warns on a condition that what the effect does never knows', async () => {
  const at = (id: string, doing: CampaignItem['effects'][number]['do'], is: CampaignItem['effects'][number]['if'][number]) =>
    ({ id, when: { on: 'always' as const }, if: [is], do: doing, limit: { kind: 'always' as const } });
  editor(stored({
    kind: 'ring', baseWeaponRef: null,
    effects: [
      at('a', { do: 'bonus', to: 'save', amount: 1 }, { is: 'targetCreatureType', creatureType: 'undead' }),
      at('b', { do: 'rollMode', mode: 'advantage', on: 'attack' }, { is: 'rollMode', mode: 'disadvantage' }),
    ],
  }));
  expect(within(screen.getByRole('group', { name: 'Efeito 1' })).getByRole('note')).toHaveTextContent(/nunca vale.*Tire a condição/);
  expect(within(screen.getByRole('group', { name: 'Efeito 2' })).getByRole('note')).toHaveTextContent(/não pode depender/);
});

it('offers unarmed, thrown and ranged weapon, and says which scopes take spells too', () => {
  editor(stored({ effects: [{ id: 'a', when: { on: 'hit', scope: 'any' }, if: [], do: { do: 'bonus', to: 'damage', amount: 1 }, limit: { kind: 'always' } }] }));
  expect(within(screen.getByLabelText('Recorte')).getAllByRole('option').map((o) => o.textContent)).toEqual([
    'com esta arma', 'com qualquer arma', 'corpo a corpo (magias incluídas)', 'à distância (magias incluídas)', 'com arma à distância', 'com arma arremessada', 'desarmado', 'ataque com magia', 'qualquer ataque',
  ]);
});

describe('what the editor says plainly of an effect', () => {
  type Effect = CampaignItem['effects'][number];
  const effect = (over: Partial<Effect>): Effect => ({ id: 'a', when: { on: 'always' }, if: [], do: { do: 'note', text: 'x' }, limit: { kind: 'always' }, ...over });
  const row = (over: Partial<Effect>) => {
    const { unmount } = editor(stored({ kind: 'ring', baseWeaponRef: null, effects: [effect(over)] }));
    const text = screen.getByRole('group', { name: 'Efeito 1' }).textContent;
    unmount();
    return text;
  };

  it('the dice of a critical are doubled, as they roll', () => {
    const dice = (d: string) => row({ when: { on: 'crit', scope: 'any' }, do: { do: 'extraDamage', dice: d, damageType: 'fire' } });
    expect(dice('1d6')).toContain('O crítico também dobra estes dados: 1d6 rola 2d6.');
    expect(dice('2d8+3')).toContain('2d8+3 rola 4d8+3.');
    expect(dice('1d')).not.toContain('dobra estes dados');
    expect(row({ when: { on: 'hit', scope: 'any' }, do: { do: 'extraDamage', dice: '1d6', damageType: 'fire' } })).not.toContain('dobra estes dados');
  });

  it('nobody counts the rounds of a condition', () => {
    const poisoned = { do: 'applyCondition', condition: 'poisoned' } as const;
    const when = { on: 'hit', scope: 'any' } as const;
    expect(row({ when, do: { ...poisoned, rounds: 2 } })).toContain('A mesa não conta as rodadas: tire a condição do token quando elas acabarem.');
    expect(row({ when, do: poisoned })).not.toContain('não conta as rodadas');
  });

  it('Constitution does not change the maximum hit points by itself', () => {
    const ability = (key: 'con' | 'str', mode: 'set' | 'add') => row({ when: { on: 'always' }, do: { do: 'ability', ability: key, mode, value: 2 } });
    for (const mode of ['set', 'add'] as const) expect(ability('con', mode)).toContain('Os PV máximos não mudam sozinhos: ajuste-os na ficha.');
    expect(ability('str', 'add')).not.toContain('PV máximos');
  });

  it('a short rest is not a long one', () => {
    const heal = { do: 'heal', amount: '1', temporary: false } as const;
    expect(row({ when: { on: 'rest', rest: 'short' }, do: heal })).toContain('Não acontece ao terminar um descanso longo.');
    expect(row({ when: { on: 'rest', rest: 'long' }, do: heal })).not.toContain('Não acontece ao terminar');
  });

  it('a character has no creature type', () => {
    const undead = { is: 'targetCreatureType', creatureType: 'undead' } as const;
    const hit = { when: { on: 'hit', scope: 'any' }, do: { do: 'bonus', to: 'damage', amount: 1 } } as const;
    expect(row({ ...hit, if: [undead] })).toContain('Personagens com ficha não têm tipo de criatura');
    expect(row(hit)).not.toContain('Personagens com ficha');
  });
});

describe('the school of a spell cast', () => {
  const casts = (school?: string): CampaignItem['effects'] =>
    [{ id: 'a', when: { on: 'castSpell', ...(school ? { school } : {}) }, if: [], do: { do: 'bonus', to: 'damage', amount: 1 }, limit: { kind: 'always' } }];
  const school = () => screen.getByLabelText<HTMLSelectElement>('Escola');

  it('is chosen among the eight, or any', async () => {
    const user = userEvent.setup();
    editor(stored({ kind: 'ring', baseWeaponRef: null, effects: casts() }));
    expect(within(school()).getAllByRole('option').map((o) => o.textContent)).toEqual([
      '(qualquer)', 'abjuração', 'adivinhação', 'conjuração', 'encantamento', 'evocação', 'ilusão', 'necromancia', 'transmutação',
    ]);
    await user.selectOptions(school(), 'evocação');
    expect(screen.getAllByText('Ao conjurar uma magia de evocação: +1 de dano.').length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(api.updateCampaignItem.mock.calls[0][2].effects[0].when).toEqual({ on: 'castSpell', school: 'evocation' }));
  });

  it('keeps an older one: known by its Portuguese name, or as written with a warning', async () => {
    const user = userEvent.setup();
    const first = editor(stored({ kind: 'ring', baseWeaponRef: null, effects: casts('Ilusão') }));
    expect(school().selectedOptions[0]).toHaveTextContent('ilusão');
    expect(screen.queryByRole('note')).toBeNull();
    first.unmount();
    editor(stored({ kind: 'ring', baseWeaponRef: null, effects: casts('Evocasão') }));
    expect(school().selectedOptions[0]).toHaveTextContent('Evocasão');
    expect(screen.getByRole('note')).toHaveTextContent(/Escolha uma escola do menu/);
    expect(screen.getByRole('button', { name: 'Salvar' })).toBeEnabled();
    await user.selectOptions(school(), '(qualquer)');
    expect(screen.queryByRole('note')).toBeNull();
  });
});

it('calls the other creature who attacks you in the menu of an armour class bonus', async () => {
  const user = userEvent.setup();
  editor(stored({
    kind: 'ring', baseWeaponRef: null,
    effects: [{ id: 'a', when: { on: 'always' }, if: [{ is: 'targetWithin', feet: 5 }], do: { do: 'bonus', to: 'ac', amount: 1 }, limit: { kind: 'always' } }],
  }));
  const offered = () => within(screen.getByLabelText('Se')).getAllByRole('option').map((o) => o.textContent).join('|');
  expect(screen.getByLabelText<HTMLSelectElement>('Se').selectedOptions[0]).toHaveTextContent('Quem ataca você está a até uma distância');
  expect(offered()).not.toMatch(/alvo/);
  await user.selectOptions(screen.getByLabelText('Bônus em'), 'damage');
  expect(offered()).toMatch(/O alvo está a até uma distância/);
  expect(offered()).not.toMatch(/ataca você/);
});

it.each([
  ['a spell bonus on weapon attacks', { when: { on: 'attack', scope: 'unarmed' }, do: { do: 'bonus', to: 'spellAttack', amount: 1 } }, /só vale em ataques com magia/],
  ['conditions that exclude each other', { when: { on: 'hit', scope: 'any' }, if: [{ is: 'selfHp', band: 'full' }, { is: 'selfHp', band: 'zero' }], do: { do: 'bonus', to: 'damage', amount: 1 } }, /duas condições do "Se"/],
  ['a defence that asks for another damage', { when: { on: 'always' }, if: [{ is: 'damageType', damageType: 'cold' }], do: { do: 'damageDefense', defense: 'resistance', damageType: 'fire' } }, /outro tipo de dano/],
] as const)('says why it never applies: %s', (_name, over, why) => {
  editor(stored({ kind: 'ring', baseWeaponRef: null, effects: [{ id: 'a', if: [], limit: { kind: 'always' }, ...structuredClone(over) } as CampaignItem['effects'][number]] }));
  expect(screen.getByRole('note')).toHaveTextContent(why);
});

it('names the attack of the sheet that counts as unarmed', async () => {
  const user = userEvent.setup();
  editor(stored({ kind: 'gloves', baseWeaponRef: null, effects: [{ id: 'a', when: { on: 'hit', scope: 'any' }, if: [], do: { do: 'bonus', to: 'damage', amount: 1 }, limit: { kind: 'always' } }] }));
  expect(screen.queryByText(/se chamar "Ataque Desarmado"/)).toBeNull();
  await user.selectOptions(screen.getByLabelText('Recorte'), 'unarmed');
  expect(screen.getByText(/se chamar "Ataque Desarmado"/)).toBeInTheDocument();
});

it('says all that spends the charges of the item', () => {
  editor(stored({ kind: 'ring', baseWeaponRef: null, effects: [{ id: 'a', when: { on: 'hit', scope: 'any' }, if: [], do: { do: 'bonus', to: 'damage', amount: 1 }, limit: { kind: 'charges', max: 5, recharge: 'long', shared: true } }] }));
  const hint = screen.getByText(/gastam daqui/);
  expect(hint).toHaveTextContent('cada efeito marcado num ataque');
  expect(hint).toHaveTextContent('cada pergunta respondida com sim');
});

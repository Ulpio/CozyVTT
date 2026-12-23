/**
 * The GM's item library: the campaign's items, searched by name, duplicated
 * and archived (after a confirmation) from their row.
 */

import { describe, it, expect, vi, beforeEach, afterEach, onTestFinished } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from '@/i18n';
import type { CampaignItem } from '@/types/campaignItems';
import ItemLibrary from '../ItemLibrary';

const api = vi.hoisted(() => ({
  listCampaignItems: vi.fn(),
  duplicateCampaignItem: vi.fn(),
  archiveCampaignItem: vi.fn(),
  restoreCampaignItem: vi.fn(),
  createCampaignItem: vi.fn(),
  updateCampaignItem: vi.fn(),
  searchCompendium: vi.fn(),
}));
vi.mock('@/services/api', () => ({ api, default: api }));
const { showToast, giveItem, level } = vi.hoisted(() => ({ showToast: vi.fn(), giveItem: vi.fn(), level: { now: 'FAITHFUL' } }));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket: { giveItem } }) }));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({
    campaign: {
      id: 'campaign-1',
      detailLevel: level.now,
      characters: [
        { id: 'c2', name: 'Zilda', gameSystem: 'FIFTH_EDITION' },
        { id: 'c1', name: 'Átila', gameSystem: 'FIFTH_EDITION' },
        { id: 'c3', name: 'De outro sistema', gameSystem: 'HORROR_D100' },
      ],
    },
  }),
}));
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

  it("lists by the Portuguese alphabet, whatever order they came in, and writes each item's effects", async () => {
    const heal = (id: string, amount: string) => ({ id, when: { on: 'turnStart' as const }, if: [], do: { do: 'heal' as const, amount, temporary: false }, limit: { kind: 'always' as const } });
    api.listCampaignItems.mockResolvedValue({ items: [item({ id: 'a', name: 'Luvas', effects: [heal('1', '1'), heal('2', '2'), heal('3', '3'), heal('4', '4')] }), item({ id: 'b', name: 'Medalha' }), item({ id: 'c', name: 'Lâmina' }), item({ id: 'd', name: 'Mão' })] });
    open();
    await screen.findByText('Luvas');
    expect(screen.getAllByRole('listitem').map((li) => li.getAttribute('aria-label'))).toEqual(['Lâmina', 'Luvas', 'Mão', 'Medalha']);
    const luvas = within(rowOf('Luvas'));
    expect(luvas.getByText('No início do seu turno: recupera 1 PV.')).toBeInTheDocument();
    expect(luvas.getByText('No início do seu turno: recupera 2 PV.')).toBeInTheDocument();
    expect(luvas.queryByText(/recupera 3 PV/)).toBeNull();
    expect(luvas.getByText('e mais 2 efeitos')).toBeInTheDocument();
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

  it('says the item is saved, and shows it in the list', async () => {
    const shown: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) { shown.push(this); };
    onTestFinished(() => { delete (Element.prototype as Partial<Element>).scrollIntoView; });
    const user = await edit();
    await user.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('Item salvo: Lâmina da Vigília!', 'success'));
    expect(await screen.findByText('Lâmina da Vigília!')).toBeInTheDocument();
    expect(shown[shown.length - 1]).toBe(rowOf('Lâmina da Vigília!'));
    expect(rowOf('Lâmina da Vigília!').className).toMatch(/bg-brand/);
    expect(rowOf('Anel do Sereno').className).not.toMatch(/bg-brand/);
    expect(rowOf('Lâmina da Vigília!')).toHaveFocus();
  });

  it('leaves the focus in the search that finds the saved item again', async () => {
    const user = await edit();
    await user.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(rowOf('Lâmina da Vigília!')).toHaveFocus());
    const search = screen.getByRole('searchbox', { name: 'Buscar itens' });
    api.listCampaignItems.mockResolvedValueOnce({ items: [] });
    await user.type(search, 'x');
    await waitFor(() => expect(screen.queryByRole('listitem')).not.toBeInTheDocument());
    await user.clear(search);
    await screen.findByText('Lâmina da Vigília');
    expect(search).toHaveFocus();
  });
});

describe('giving and restoring', () => {
  it('gives an item to a character from its row, and shows a refusal', async () => {
    const user = userEvent.setup();
    open();
    await screen.findByText('Lâmina da Vigília');
    await user.click(within(rowOf('Lâmina da Vigília')).getByRole('button', { name: 'Dar a um personagem' }));
    const dialog = await screen.findByRole('dialog', { name: 'Dar Lâmina da Vigília' });
    const who = within(dialog).getByLabelText('Personagem');
    expect(within(who).getAllByRole('option').map((o) => o.textContent)).toEqual(['Escolha um personagem', 'Átila', 'Zilda']);
    const give = within(dialog).getByRole('button', { name: 'Dar' });
    expect(give).toBeDisabled();
    await user.selectOptions(who, 'c1');
    const quantity = within(dialog).getByLabelText('Quantidade');
    await user.clear(quantity);
    expect(give).toBeDisabled();
    await user.type(quantity, '2');

    giveItem.mockResolvedValueOnce({ ok: false, error: 'A mochila está cheia.' });
    await user.click(give);
    expect(giveItem).toHaveBeenCalledWith({ characterId: 'c1', campaignItemId: 'item-1', quantity: 2 });
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('A mochila está cheia.');

    giveItem.mockResolvedValueOnce({ ok: true, noticeSent: true });
    await user.click(give);
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('Item entregue a Átila', 'success'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Dar Lâmina da Vigília' })).not.toBeInTheDocument());
  });

  it('shows the archived items and restores one', async () => {
    const user = userEvent.setup();
    const old = item({ id: 'item-9', name: 'Elmo Antigo', archivedAt: '2026-12-21T00:00:00.000Z' });
    api.listCampaignItems.mockImplementation(async (_c: string, p: { archived?: boolean }) => ({ items: p.archived ? [old] : [item()] }));
    api.restoreCampaignItem.mockResolvedValue({ item: { ...old, archivedAt: null } });
    open();
    await screen.findByText('Lâmina da Vigília');
    await user.click(screen.getByRole('button', { name: 'Arquivados' }));
    await screen.findByText('Elmo Antigo');
    expect(screen.queryByText('Lâmina da Vigília')).not.toBeInTheDocument();
    expect(within(rowOf('Elmo Antigo')).queryByRole('button', { name: 'Editar' })).not.toBeInTheDocument();
    await user.click(within(rowOf('Elmo Antigo')).getByRole('button', { name: 'Restaurar' }));
    expect(api.restoreCampaignItem).toHaveBeenCalledWith('campaign-1', 'item-9');
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('Item restaurado: Elmo Antigo', 'success'));
    expect(screen.queryByText('Elmo Antigo')).not.toBeInTheDocument();
    expect(screen.getByText('Nenhum item arquivado.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Arquivados' }));
    expect(await screen.findByText('Lâmina da Vigília')).toBeInTheDocument();
  });
});

it('stays on the editor while its save is on the way', async () => {
  const user = userEvent.setup();
  let answer: (v: unknown) => void = () => {};
  api.updateCampaignItem.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
  open();
  await screen.findByText('Lâmina da Vigília');
  await user.click(within(rowOf('Lâmina da Vigília')).getByRole('button', { name: 'Editar' }));
  await user.type(screen.getByLabelText('Nome'), '!');
  await user.click(screen.getByRole('button', { name: 'Salvar' }));
  expect(screen.getByRole('button', { name: 'Cancelar' })).toBeDisabled();
  await user.click(screen.getByTitle('Fechar'));
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog', { name: 'Descartar as mudanças?' })).not.toBeInTheDocument();
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Nome')).toBeInTheDocument();
  answer({ item: item({ name: 'Lâmina da Vigília!' }) });
  expect(await screen.findByText('Lâmina da Vigília!')).toBeInTheDocument();
});

it('on a wide screen has the search, the filters and the buttons on one row', async () => {
  open();
  await screen.findByText('Lâmina da Vigília');
  // The controls are as wide as the row unless told otherwise.
  for (const name of ['Filtrar por tipo', 'Filtrar por raridade']) expect(screen.getByLabelText(name)).toHaveClass('lg:w-auto', 'lg:flex-none');
  const bar = screen.getByLabelText('Filtrar por tipo').parentElement!;
  for (const name of ['Arquivados', 'Exemplos', '+ Novo item']) expect(bar).toContainElement(screen.getByRole('button', { name }));
  expect(bar).toContainElement(screen.getByRole('searchbox'));
});

it('on a wide screen gives the list a wider panel, with the actions of an item on one line', async () => {
  open();
  await screen.findByText('Lâmina da Vigília');
  expect(screen.getByRole('dialog', { name: 'Biblioteca de itens' })).toHaveClass('max-w-md', 'lg:max-w-5xl');
  const actions = within(rowOf('Lâmina da Vigília')).getByRole('button', { name: 'Arquivar' }).parentElement!;
  expect(within(actions).getAllByRole('button')).toHaveLength(4);
  expect(actions).toHaveClass('lg:flex-nowrap');
});

describe('filtering by type and rarity', () => {
  /** Answers as the server does: every condition asked for has to hold. */
  const serve = (all: CampaignItem[]) => api.listCampaignItems.mockImplementation(
    async (_c: string, p: { q?: string; kind?: string; rarity?: string; archived?: boolean }) => ({
      items: all.filter((i) => (i.archivedAt !== null) === !!p.archived && (!p.kind || i.kind === p.kind) && (!p.rarity || i.rarity === p.rarity) && (!p.q || i.name.toLowerCase().includes(p.q.toLowerCase()))),
    }),
  );
  const names = () => screen.queryAllByRole('listitem').map((li) => li.getAttribute('aria-label'));
  const kindFilter = () => screen.getByLabelText('Filtrar por tipo');
  const rarityFilter = () => screen.getByLabelText('Filtrar por raridade');
  const reset = () => screen.queryByRole('button', { name: 'Limpar busca e filtros' });

  beforeEach(() => {
    serve([
      item({ id: 'a', name: 'Anel do Sereno', kind: 'ring', rarity: 'uncommon' }),
      item({ id: 'b', name: 'Anel Raro', kind: 'ring', rarity: 'rare' }),
      item({ id: 'c', name: 'Capa Rara', kind: 'cloak', rarity: 'rare' }),
      item({ id: 'd', name: 'Anel Velho', kind: 'ring', rarity: 'rare', archivedAt: '2026-12-21T00:00:00.000Z' }),
    ]);
  });

  it('works together with the search and the archived list, counts what is left, and resets', async () => {
    const user = userEvent.setup();
    open();
    await waitFor(() => expect(names()).toHaveLength(3));
    expect(reset()).not.toBeInTheDocument();

    await user.selectOptions(kindFilter(), 'ring');
    await waitFor(() => expect(names()).toEqual(['Anel do Sereno', 'Anel Raro']));
    expect(screen.getByRole('status')).toHaveTextContent('2 itens encontrados');
    await user.selectOptions(rarityFilter(), 'rare');
    await waitFor(() => expect(names()).toEqual(['Anel Raro']));
    expect(screen.getByRole('status')).toHaveTextContent('1 item encontrado');
    await user.type(screen.getByRole('searchbox', { name: 'Buscar itens' }), 'anel');
    await waitFor(() => expect(api.listCampaignItems).toHaveBeenLastCalledWith('campaign-1', { q: 'anel', kind: 'ring', rarity: 'rare' }));

    await user.click(screen.getByRole('button', { name: 'Arquivados' }));
    await waitFor(() => expect(names()).toEqual(['Anel Velho']));
    expect(api.listCampaignItems).toHaveBeenLastCalledWith('campaign-1', { q: 'anel', kind: 'ring', rarity: 'rare', archived: true });

    await user.click(reset()!);
    await waitFor(() => expect(api.listCampaignItems).toHaveBeenLastCalledWith('campaign-1', { archived: true }));
    expect(screen.getByRole('searchbox', { name: 'Buscar itens' })).toHaveValue('');
    expect(screen.getByRole('searchbox', { name: 'Buscar itens' })).toHaveFocus();
    expect([kindFilter(), rarityFilter()].map((f) => (f as HTMLSelectElement).value)).toEqual(['', '']);
    expect(reset()).not.toBeInTheDocument();
  });

  it('says what nothing fits, and takes the filters off from there', async () => {
    const user = userEvent.setup();
    open();
    await waitFor(() => expect(names()).toHaveLength(3));
    await user.selectOptions(kindFilter(), 'belt');
    expect(await screen.findByText('Nenhum item da biblioteca com tipo “cinto”.')).toBeInTheDocument();
    await user.selectOptions(rarityFilter(), 'legendary');
    expect(await screen.findByText('Nenhum item da biblioteca com tipo “cinto” e raridade “lendário”.')).toBeInTheDocument();
    await user.type(screen.getByRole('searchbox', { name: 'Buscar itens' }), 'sol');
    expect(await screen.findByText('Nenhum item da biblioteca com “sol” no nome, tipo “cinto” e raridade “lendário”.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Arquivados' }));
    expect(await screen.findByText('Nenhum item arquivado com “sol” no nome, tipo “cinto” e raridade “lendário”.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Arquivados' }));
    await user.click(reset()!);
    await waitFor(() => expect(names()).toHaveLength(3));
  });

  it('does not let a search still waiting undo a filter, nor an older answer replace a newer one', async () => {
    const user = userEvent.setup();
    open();
    await waitFor(() => expect(names()).toHaveLength(3));
    await user.type(screen.getByRole('searchbox', { name: 'Buscar itens' }), 'capa');
    await user.selectOptions(rarityFilter(), 'rare');
    await waitFor(() => expect(names()).toEqual(['Capa Rara']));
    expect(api.listCampaignItems).toHaveBeenLastCalledWith('campaign-1', { q: 'capa', rarity: 'rare' });
  });
});

describe('the example items', () => {
  const SPELL = { id: 'livro:misseis-magicos', bookId: 'livro', type: 'spell', slug: 'misseis-magicos', name: 'Mísseis Mágicos', nameEn: 'Magic Missile' };
  const WAND = 'Varinha das Vespas Teimosas';
  const stored: CampaignItem[] = [];

  beforeEach(() => {
    stored.length = 0;
    api.listCampaignItems.mockImplementation(async (_c: string, p: { q?: string; archived?: boolean }) => ({ items: p.q || p.archived ? [] : [...stored] }));
    api.createCampaignItem.mockImplementation(async (_c: string, input: Partial<CampaignItem>) => {
      const made = item({ ...input, id: `made-${stored.length}` });
      stored.push(made);
      return { item: made };
    });
    api.searchCompendium.mockResolvedValue({ items: [SPELL], total: 1 });
  });

  async function openExamples() {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole('button', { name: 'Ver exemplos prontos' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Exemplos' })).toHaveFocus());
    return user;
  }

  it('open from the empty library, each with its sentences, and one is copied as a normal item', async () => {
    const user = await openExamples();
    expect(screen.getAllByRole('listitem', { name: /./ })).toHaveLength(8);
    const row = within(rowOf('Luvas do Fio Cortado'));
    expect(row.getByText('Ao acertar, se o alvo estiver concentrando: +1d6 de dano psíquico.')).toBeInTheDocument();
    await user.click(row.getByRole('button', { name: 'Copiar para a biblioteca' }));

    expect(api.createCampaignItem).toHaveBeenCalledWith('campaign-1', expect.objectContaining({ name: 'Luvas do Fio Cortado', kind: 'gloves', requiresAttunement: true }));
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1));
    const copy = rowOf('Luvas do Fio Cortado');
    expect(copy.className).toMatch(/bg-brand/);
    expect(copy).toHaveFocus();
    expect(within(copy).getByRole('button', { name: 'Editar' })).toBeInTheDocument();
    expect(showToast).toHaveBeenCalledWith('Copiado para a biblioteca: Luvas do Fio Cortado', 'success');
  });

  it('open from the button too, and a copy is shown whatever was searched', async () => {
    stored.push(item());
    const user = userEvent.setup();
    open();
    await screen.findByText('Lâmina da Vigília');
    await user.type(screen.getByRole('searchbox', { name: 'Buscar itens' }), 'zzz');
    await waitFor(() => expect(screen.queryByText('Lâmina da Vigília')).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Exemplos' }));
    await user.click(within(rowOf('Cinto da Colheita Tardia')).getByRole('button', { name: 'Copiar para a biblioteca' }));
    await waitFor(() => expect(rowOf('Cinto da Colheita Tardia')).toHaveFocus());
    expect(rowOf('Lâmina da Vigília')).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Buscar itens' })).toHaveValue('');
  });

  it('go back to the list and to the button that opened them', async () => {
    stored.push(item());
    const user = userEvent.setup();
    open();
    await screen.findByText('Lâmina da Vigília');
    await user.click(screen.getByRole('button', { name: 'Exemplos' }));
    await user.click(screen.getByRole('button', { name: 'Voltar à biblioteca' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Exemplos' })).toHaveFocus());
    expect(rowOf('Lâmina da Vigília')).toBeInTheDocument();
  });

  it("casts the spell of the campaign's books", async () => {
    const user = await openExamples();
    expect(api.searchCompendium).toHaveBeenCalledWith(expect.objectContaining({ type: 'spell', campaignId: 'campaign-1', slugs: 'misseis-magicos,magic-missile' }));
    const copy = within(rowOf(WAND)).getByRole('button', { name: 'Copiar para a biblioteca' });
    await waitFor(() => expect(copy).toBeEnabled());
    await user.click(copy);
    const { effects } = api.createCampaignItem.mock.calls[0][1] as CampaignItem;
    expect(effects[0].do).toMatchObject({ do: 'grantSpell', spell: { bookId: 'livro', slug: 'misseis-magicos', name: 'Mísseis Mágicos' } });
  });

  it('say when the books do not have the spell, and let the GM choose another in the editor', async () => {
    api.searchCompendium.mockResolvedValue({ items: [], total: 0 });
    const user = await openExamples();
    const row = within(rowOf(WAND));
    expect(await row.findByText('Os livros desta campanha não têm a magia Mísseis Mágicos. Escolha outra para usar este exemplo.')).toBeInTheDocument();
    expect(row.queryByRole('button', { name: 'Copiar para a biblioteca' })).not.toBeInTheDocument();
    await user.click(row.getByRole('button', { name: 'Escolher outra magia' }));
    expect(screen.getByLabelText('Nome')).toHaveValue(WAND);
    expect(screen.getByRole('button', { name: 'Salvar' })).toHaveAccessibleDescription(/escolha a magia/);
    // Nothing of the GM's to lose yet: back to the examples with no question.
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(rowOf(WAND)).toBeInTheDocument();
    expect(api.createCampaignItem).not.toHaveBeenCalled();
  });

  it('say when the books could not be read, and try again', async () => {
    api.searchCompendium.mockRejectedValueOnce(new Error('offline'));
    const user = await openExamples();
    const row = within(rowOf(WAND));
    expect(await row.findByText('Não foi possível procurar a magia Mísseis Mágicos nos livros.')).toBeInTheDocument();
    await user.click(row.getByRole('button', { name: 'Tentar de novo' }));
    await waitFor(() => expect(row.getByRole('button', { name: 'Copiar para a biblioteca' })).toBeEnabled());
  });

  it('are copied once by a press repeated while the copy is on its way', async () => {
    let answer: (v: unknown) => void = () => {};
    api.createCampaignItem.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    await openExamples();
    const button = within(rowOf('Cinto da Colheita Tardia')).getByRole('button', { name: 'Copiar para a biblioteca' });
    // Both before the page draws the button off, as a double click can.
    act(() => { button.click(); button.click(); });
    act(() => button.click());
    expect(api.createCampaignItem).toHaveBeenCalledTimes(1);
    answer({ item: item({ id: 'made', name: 'Cinto da Colheita Tardia' }) });
    await waitFor(() => expect(rowOf('Cinto da Colheita Tardia')).toHaveFocus());
    expect(api.createCampaignItem).toHaveBeenCalledTimes(1);
  });

  it('stay open with the reason when a copy fails', async () => {
    api.createCampaignItem.mockRejectedValue(new Error('offline'));
    const user = await openExamples();
    await user.click(within(rowOf('Cinto da Colheita Tardia')).getByRole('button', { name: 'Copiar para a biblioteca' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível concluir. Tente de novo.');
    expect(rowOf('Cinto da Colheita Tardia')).toBeInTheDocument();
  });
});

describe('an item just made, and the list still on its way', () => {
  const CLOAK = 'Cinto da Colheita Tardia';
  const later = <T,>() => {
    let resolve!: (value: T) => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  };
  type List = { items: CampaignItem[] };
  const copyExample = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('button', { name: 'Exemplos' }));
    await user.click(within(rowOf(CLOAK)).getByRole('button', { name: 'Copiar para a biblioteca' }));
  };

  beforeEach(() => {
    api.createCampaignItem.mockImplementation(async (_c: string, input: Partial<CampaignItem>) => ({ item: item({ ...input, id: 'made' }) }));
  });

  it('is not undone by an older answer: the list is asked for again, with the item in it meanwhile', async () => {
    const user = userEvent.setup();
    const [first, again] = [later<List>(), later<List>()];
    api.listCampaignItems.mockReturnValueOnce(first.promise).mockReturnValueOnce(again.promise);
    open();
    await copyExample(user);
    await waitFor(() => expect(rowOf(CLOAK)).toHaveFocus());
    expect(api.listCampaignItems).toHaveBeenCalledTimes(2);
    first.resolve({ items: [item()] });
    await first.promise;
    await waitFor(() => expect(rowOf(CLOAK)).toBeInTheDocument());
    again.resolve({ items: [item(), item({ id: 'made', name: CLOAK })] });
    expect(await screen.findByText('Lâmina da Vigília')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(rowOf(CLOAK)).toHaveFocus();
  });

  it('stays when the list cannot be read again after a copy with a filter on', async () => {
    const user = userEvent.setup();
    open();
    await screen.findByText('Lâmina da Vigília');
    api.listCampaignItems.mockResolvedValueOnce({ items: [] });
    await user.selectOptions(screen.getByLabelText('Filtrar por tipo'), 'cloak');
    await waitFor(() => expect(screen.queryByText('Lâmina da Vigília')).not.toBeInTheDocument());
    api.listCampaignItems.mockRejectedValueOnce(new Error('offline'));
    await copyExample(user);
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível carregar os itens.');
    expect(rowOf(CLOAK)).toBeInTheDocument();
    expect(screen.queryByText(/Nenhum item/)).not.toBeInTheDocument();
  });

  it('is asked for again after a save and a duplicate too, and is kept though the filter leaves it out', async () => {
    const user = userEvent.setup();
    open();
    await screen.findByText('Lâmina da Vigília');
    await user.click(within(rowOf('Lâmina da Vigília')).getByRole('button', { name: 'Duplicar' }));
    await screen.findByText('Lâmina da Vigília (cópia)');
    await waitFor(() => expect(api.listCampaignItems).toHaveBeenCalledTimes(2));
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    api.listCampaignItems.mockResolvedValue({ items: [item()] });
    await user.selectOptions(screen.getByLabelText('Filtrar por tipo'), 'weapon');
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1));
    await user.click(within(rowOf('Lâmina da Vigília')).getByRole('button', { name: 'Editar' }));
    await user.selectOptions(screen.getByLabelText('Tipo'), 'ring');
    api.listCampaignItems.mockResolvedValue({ items: [] });
    await user.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(api.listCampaignItems).toHaveBeenCalledTimes(4));
    expect(api.listCampaignItems).toHaveBeenLastCalledWith('campaign-1', { kind: 'weapon' });
    await waitFor(() => expect(rowOf('Lâmina da Vigília')).toHaveFocus());
  });

  it('leaves out an item archived while it was on its way, and shows it among the archived', async () => {
    const user = userEvent.setup();
    const [blade, ring] = [item(), item({ id: 'ring', name: 'Anel do Sereno' })];
    const again = later<List>();
    api.listCampaignItems.mockResolvedValueOnce({ items: [blade, ring] }).mockReturnValueOnce(again.promise);
    open();
    await screen.findByText('Lâmina da Vigília');
    await user.click(within(rowOf('Anel do Sereno')).getByRole('button', { name: 'Duplicar' }));
    await screen.findByText(/cópia/);
    await user.click(within(rowOf('Lâmina da Vigília')).getByRole('button', { name: 'Arquivar' }));
    await user.click(within(screen.getByRole('dialog', { name: /Arquivar/ })).getByRole('button', { name: 'Arquivar' }));
    await waitFor(() => expect(screen.queryByText('Lâmina da Vigília')).not.toBeInTheDocument());
    again.resolve({ items: [blade, ring] });
    await waitFor(() => expect(within(screen.getByRole('heading', { name: 'Biblioteca de itens' }).parentElement!).getByText(/itens/, { selector: 'span' })).toBeInTheDocument());
    expect(screen.queryByText('Lâmina da Vigília')).not.toBeInTheDocument();
    expect(screen.getByText('Anel do Sereno')).toBeInTheDocument();
    api.listCampaignItems.mockResolvedValue({ items: [blade] });
    await user.click(screen.getByRole('button', { name: 'Arquivados' }));
    expect(await screen.findByText('Lâmina da Vigília')).toBeInTheDocument();
  });

  it('asks again for the archived items when one is archived after they were asked for', async () => {
    const user = userEvent.setup();
    const done = later<unknown>();
    api.archiveCampaignItem.mockReturnValueOnce(done.promise);
    open();
    await screen.findByText('Lâmina da Vigília');
    await user.click(within(rowOf('Lâmina da Vigília')).getByRole('button', { name: 'Arquivar' }));
    await user.click(within(screen.getByRole('dialog', { name: /Arquivar/ })).getByRole('button', { name: 'Arquivar' }));
    api.listCampaignItems.mockResolvedValue({ items: [] });
    await user.click(screen.getByRole('button', { name: 'Arquivados' }));
    await screen.findByText(/Nenhum item/);
    api.listCampaignItems.mockResolvedValue({ items: [item()] });
    done.resolve({});
    expect(await screen.findByText('Lâmina da Vigília')).toBeInTheDocument();
  });

  it('does not put a duplicate among the archived items shown since', async () => {
    const user = userEvent.setup();
    const copy = later<{ item: CampaignItem }>();
    api.duplicateCampaignItem.mockReturnValueOnce(copy.promise);
    open();
    await screen.findByText('Lâmina da Vigília');
    await user.click(within(rowOf('Lâmina da Vigília')).getByRole('button', { name: 'Duplicar' }));
    api.listCampaignItems.mockResolvedValue({ items: [] });
    await user.click(screen.getByRole('button', { name: 'Arquivados' }));
    copy.resolve({ item: item({ id: 'item-3', name: 'Lâmina da Vigília (cópia)' }) });
    await waitFor(() => expect(showToast).toHaveBeenCalled());
    expect(screen.queryByText('Lâmina da Vigília (cópia)')).not.toBeInTheDocument();
  });
});

it.each([['FAITHFUL', true], ['FLEXIBLE', false]] as const)('previews the weight of an item as a campaign of level %s shows it', async (detailLevel, shows) => {
  level.now = detailLevel;
  onTestFinished(() => { level.now = 'FAITHFUL'; });
  api.listCampaignItems.mockResolvedValue({ items: [item({ weight: 2 })] });
  const user = userEvent.setup();
  open();
  await user.click(within(await screen.findByRole('listitem', { name: 'Lâmina da Vigília' })).getByRole('button', { name: 'Editar' }));
  const preview = within(screen.getByRole('region', { name: 'Como o jogador vai vê-lo' }));
  expect(preview.queryAllByText(/^Peso/)).toHaveLength(shows ? 1 : 0);
});

describe('how many items there are', () => {
  const header = () => screen.getByRole('heading', { name: 'Biblioteca de itens' }).parentElement!;

  it('is not said by the filtered list while the editor or the examples are open', async () => {
    const user = userEvent.setup();
    open();
    await waitFor(() => expect(header()).toHaveTextContent('2 itens'));
    api.listCampaignItems.mockResolvedValue({ items: [item()] });
    await user.selectOptions(screen.getByLabelText('Filtrar por tipo'), 'weapon');
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: 'Exemplos' }));
    expect(header()).not.toHaveTextContent(/\d/);
    await user.click(screen.getByRole('button', { name: 'Voltar à biblioteca' }));
    await user.click(screen.getByRole('button', { name: 'Editar' }));
    expect(header()).not.toHaveTextContent(/\d/);
  });

  it('is not said of the older list when a filter could not be asked for', async () => {
    const user = userEvent.setup();
    open();
    await screen.findByText('Lâmina da Vigília');
    api.listCampaignItems.mockRejectedValueOnce(new Error('offline'));
    await user.selectOptions(screen.getByLabelText('Filtrar por tipo'), 'cloak');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });
});

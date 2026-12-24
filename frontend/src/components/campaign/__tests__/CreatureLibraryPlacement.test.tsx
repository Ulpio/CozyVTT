/**
 * How a creature is placed from the library: hidden or in view, with its hit
 * points shown or not, and several at once, each on a square of its own.
 */

import { it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CreateTokenRequest, CreatureTemplate } from '@/types';
import { useGameStore } from '@/stores/gameStore';

vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ campaign: { id: 'campaign-1', gameSystem: null }, currentMap: null, viewedMap: { id: 'map-1', width: 20, height: 20 } }),
}));
vi.mock('@/components/assets/AssetPicker', () => ({ default: () => null }));

const api = vi.hoisted(() => ({
  listCreatures: vi.fn(),
  getSeedStatus: vi.fn(),
  listCreatureFavorites: vi.fn(),
  getCompendiumBooks: vi.fn(),
  addToken: vi.fn(),
}));
vi.mock('@/services/api', () => ({ api, default: api }));

import CreatureLibrary from '../CreatureLibrary';

const goblin = {
  id: 'c1', name: 'Goblin', source: 'custom', challengeRating: '1/4', imageUrl: null, gameSystem: null,
  statBlock: { ac: 15, hpMax: 7, speed: '9 m', abilities: { str: 8, dex: 14, con: 10, int: 10, wis: 8, cha: 8 } },
  size: { width: 1, height: 1 }, disposition: 'hostile', displayMode: 'pog', campaignId: 'campaign-1',
} as unknown as CreatureTemplate;

const sent = () => api.addToken.mock.calls.map((call) => call[2] as CreateTokenRequest);
/** The server's answer: the token as it was asked for. */
const stored = (_campaign: string, _map: string, request: CreateTokenRequest) =>
  Promise.resolve({ token: { layer: 'token', ...request, id: `t${api.addToken.mock.calls.length}` } });

const open = async () => {
  const view = render(<CreatureLibrary isOpen onClose={() => {}} />);
  await userEvent.click(await screen.findByRole('button', { name: /Goblin/, expanded: false }));
  return view;
};
const place = () => userEvent.click(screen.getByRole('button', { name: 'Place on Map' }));
const hidden = () => screen.getByRole('checkbox', { name: 'Hidden from players' });
const showHp = () => screen.getByRole('checkbox', { name: 'Show HP to players' });
const quantity = () => screen.getByRole('combobox', { name: 'How many' });

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  api.listCreatures.mockResolvedValue({ creatures: [goblin], total: 1 });
  api.getSeedStatus.mockResolvedValue({ srdCount: 0 });
  api.listCreatureFavorites.mockResolvedValue({ favoriteIds: [], creatures: [] });
  api.getCompendiumBooks.mockResolvedValue([]);
  api.addToken.mockImplementation(stored);
  act(() => { useGameStore.getState().setTokens([], 'map-1'); });
});

it('places one creature in view with its hit points, unless told otherwise', async () => {
  await open();
  expect(hidden()).not.toBeChecked();
  expect(showHp()).toBeChecked();
  await place();
  await waitFor(() => expect(sent()).toHaveLength(1));
  expect(sent()[0]).toMatchObject({ visible: true, showHpBar: true });
});

it('places it hidden and without its hit points, and remembers both the next time it opens', async () => {
  const { unmount } = await open();
  await userEvent.click(hidden());
  await userEvent.click(showHp());
  await place();
  await waitFor(() => expect(sent()).toHaveLength(1));
  expect(sent()[0]).toMatchObject({ visible: false, showHpBar: false });
  unmount();
  await open();
  expect(hidden()).toBeChecked();
  expect(showHp()).not.toBeChecked();
});

it('places several one after the other, numbered, each on a square of its own, and goes back to one', async () => {
  await open();
  await userEvent.selectOptions(quantity(), '4');
  await place();
  await waitFor(() => expect(sent()).toHaveLength(4));
  expect(sent().map((r) => r.name)).toEqual(['Goblin', 'Goblin 2', 'Goblin 3', 'Goblin 4']);
  expect(new Set(sent().map((r) => `${r.position.x},${r.position.y}`)).size).toBe(4);
  await waitFor(() => expect(quantity()).toHaveValue('1'));
  expect(useGameStore.getState().tokenOrder).toHaveLength(4);
});

it('keeps them apart when the GM goes to another map before the last is placed', async () => {
  await open();
  api.addToken.mockImplementation((...args: Parameters<typeof stored>) => {
    act(() => { useGameStore.getState().setTokens([], 'map-2'); });
    return stored(...args);
  });
  await userEvent.selectOptions(quantity(), '3');
  await place();
  await waitFor(() => expect(sent()).toHaveLength(3));
  expect(sent().map((r) => r.name)).toEqual(['Goblin', 'Goblin 2', 'Goblin 3']);
  expect(new Set(sent().map((r) => `${r.position.x},${r.position.y}`)).size).toBe(3);
});

it('says how many got in when some did not, and why', async () => {
  await open();
  api.addToken.mockImplementation((...args: Parameters<typeof stored>) => (api.addToken.mock.calls.length > 2
    ? Promise.reject({ isAxiosError: true, response: { status: 400, data: { message: 'The map is full.' } } })
    : stored(...args)));
  await userEvent.selectOptions(quantity(), '4');
  await place();
  expect(await screen.findByText('2 of 4 placed on the map. The map is full.')).toBeInTheDocument();
});

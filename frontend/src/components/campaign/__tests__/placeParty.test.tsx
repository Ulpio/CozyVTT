/**
 * "Place the party": the characters of the players who are not on the map on
 * screen, each on a square of its own, from the Party panel and from the note
 * that stands where the GM's bar would.
 */

import { it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { CreateTokenRequest, Token } from '@/types';
import { useGameStore } from '@/stores/gameStore';

const h = vi.hoisted(() => ({ role: 'GM', showToast: vi.fn(), addToken: vi.fn(), getCampaignCharacters: vi.fn() }));
const character = (id: string, name: string, userId: string) => ({ id, name, userId, tokenImageUrl: null, gameSystem: 'FIFTH_EDITION' });
const campaign = {
  id: 'c1', gameSystem: 'FIFTH_EDITION',
  memberships: [{ userId: 'gm', role: 'GM' }, { userId: 'ana', role: 'PLAYER' }, { userId: 'rui', role: 'PLAYER' }],
  characters: [character('bri', 'Brienne', 'ana'), character('mer', 'Merlo', 'rui'), character('duke', 'The Duke', 'gm')],
};
const map = { id: 'map-1', width: 20, height: 20 };
vi.mock('@/contexts/CampaignContext', () => ({ useCampaign: () => ({ campaign, currentMap: map, viewedMap: map, userRole: h.role }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: h.role === 'GM' ? 'gm' : 'ana' } }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: h.showToast }) }));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket: { on: vi.fn(), off: vi.fn() } }) }));
vi.mock('@/services/api', () => {
  const api = { addToken: h.addToken, getCampaignCharacters: h.getCampaignCharacters };
  return { api, default: api };
});

import MissingBarNote from '../actionBar/MissingBarNote';
import CampaignRoster from '../CampaignRoster';

const sent = () => h.addToken.mock.calls.map((call) => call[2] as CreateTokenRequest);
const button = () => screen.queryByRole('button', { name: 'Place the party' });
const onMap = (characterId: string) => ({
  id: `tok-${characterId}`, characterId, name: characterId, type: 'player', layer: 'token', position: { x: 10, y: 10 }, size: { width: 1, height: 1 },
}) as unknown as Token;
const tokens = (...list: Token[]) => act(() => { useGameStore.getState().setTokens(list, 'map-1'); });

beforeEach(() => {
  vi.clearAllMocks();
  h.role = 'GM';
  h.addToken.mockImplementation((_c: string, _m: string, request: CreateTokenRequest) => Promise.resolve({ token: { ...request, id: `new-${request.characterId}` } }));
  h.getCampaignCharacters.mockResolvedValue({ roster: [] });
  tokens();
  act(() => { useGameStore.getState().closeMissingBarNote(null); });
});

it('puts every player character on the map from the note, on squares of their own, and not the GM\'s', async () => {
  render(<MissingBarNote />);
  fireEvent.click(button()!);
  await waitFor(() => expect(h.showToast).toHaveBeenCalledWith('The party is on the map.', 'success'));
  expect(sent().map((r) => r.characterId)).toEqual(['bri', 'mer']);
  expect(sent().every((r) => r.type === 'player')).toBe(true);
  expect(sent()[0].position).not.toEqual(sent()[1].position);
  expect(screen.queryByRole('note')).toBeNull();
});

it('is in the Party panel while someone is missing, and places only them', async () => {
  tokens(onMap('bri'));
  render(<CampaignRoster />);
  fireEvent.click(button()!);
  await waitFor(() => expect(sent()).toHaveLength(1));
  expect(sent()[0].characterId).toBe('mer');
  expect(sent()[0].position).not.toEqual({ x: 10, y: 10 });
  await waitFor(() => expect(button()).toBeNull());
});

it('is not offered to a player, or before the tokens of the map have come', async () => {
  h.role = 'PLAYER';
  const { unmount } = render(<CampaignRoster />);
  await screen.findByText(/No members/);
  expect(button()).toBeNull();
  unmount();
  h.role = 'GM';
  act(() => { useGameStore.getState().setTokens([], 'another'); });
  render(<CampaignRoster />);
  await screen.findByText(/No members/);
  expect(button()).toBeNull();
});

it('says how many got in when one did not', async () => {
  h.addToken.mockRejectedValueOnce({ isAxiosError: true, response: { status: 400, data: { message: 'The map is full.' } } });
  render(<MissingBarNote />);
  fireEvent.click(button()!);
  await waitFor(() => expect(h.showToast).toHaveBeenCalledWith('1 of 2 characters placed. The map is full.', 'error'));
});

it('places nobody twice when both buttons are pressed', async () => {
  let arrive = () => {};
  h.addToken.mockImplementation((_c: string, _m: string, request: CreateTokenRequest) => new Promise((resolve) => {
    arrive = () => resolve({ token: { ...request, id: `new-${request.characterId}` } });
  }));
  render(<><MissingBarNote /><CampaignRoster /></>);
  const [first, second] = screen.getAllByRole('button', { name: 'Place the party' });
  fireEvent.click(first);
  expect(second).toBeDisabled();
  fireEvent.click(second);
  await act(async () => arrive());
  await act(async () => arrive());
  await waitFor(() => expect(h.showToast).toHaveBeenCalledTimes(1));
  expect(sent().map((r) => r.characterId)).toEqual(['bri', 'mer']);
});

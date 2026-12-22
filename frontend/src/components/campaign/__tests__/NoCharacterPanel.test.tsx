/**
 * A player with no character in the campaign is told so over the map, and
 * creates one there or brings one of their own.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Character } from '@/types';

const { page, showToast, storeCharacterInList, assignCharacterToCampaign, characters } = vi.hoisted(() => ({
  page: {
    userRole: 'PLAYER',
    refreshCampaign: vi.fn(() => Promise.resolve()),
    campaign: { id: 'camp-1', name: 'The Old Mill', gameSystem: 'FIFTH_EDITION', characters: [] as { id: string; userId: string }[] },
  },
  showToast: vi.fn(),
  storeCharacterInList: vi.fn(),
  assignCharacterToCampaign: vi.fn(),
  characters: { data: [] as unknown[], isPending: false, error: null as unknown, refetch: vi.fn() },
}));
vi.mock('@/contexts/CampaignContext', () => ({ useCampaign: () => page }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' } }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast }) }));
vi.mock('@/hooks/queries', () => ({ useCharactersQuery: () => characters, storeCharacterInList }));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({}) }));
vi.mock('@/services/api', () => {
  const client = { assignCharacterToCampaign: (...a: unknown[]) => assignCharacterToCampaign(...a) };
  return { api: client, default: client };
});

const made = { id: 'char-1', name: 'Aldra', campaignId: 'camp-1' } as Character;
vi.mock('@/components/character/NewCharacterModal', () => ({
  default: ({ campaign, onSuccess, onClose }: { campaign?: { id: string }; onSuccess: (c: Character, failure?: { templateFailed: true; reason?: string }) => void; onClose: () => void }) => (
    <>
      <button onClick={() => { onSuccess(made); onClose(); }}>stub create in {campaign?.id}</button>
      <button onClick={() => { onSuccess(made, { templateFailed: true, reason: 'That name is taken' }); onClose(); }}>stub publish fails</button>
    </>
  ),
}));
vi.mock('@/components/character/CharacterSheetViewerModal', () => ({
  default: ({ character }: { character: Character }) => <p>Sheet of {character.name}</p>,
}));

import NoCharacterPanel from '../NoCharacterPanel';

const panel = () => screen.queryByRole('region', { name: 'You have no character in this campaign yet' });

beforeEach(() => {
  vi.clearAllMocks();
  page.userRole = 'PLAYER';
  page.campaign = { ...page.campaign, characters: [{ id: 'other', userId: 'someone' }] };
  characters.data = [
    { id: 'a', name: 'Brom', gameSystem: 'FIFTH_EDITION', campaignId: null, tokenImageUrl: null },
    { id: 'b', name: 'Oracle', gameSystem: 'FANTASY_D20', campaignId: null, tokenImageUrl: null },
    { id: 'c', name: 'Taken', gameSystem: 'FIFTH_EDITION', campaignId: 'elsewhere', tokenImageUrl: null },
  ];
});

describe('NoCharacterPanel', () => {
  it('shows to a player without a character, and to nobody else', () => {
    const view = render(<NoCharacterPanel />);
    expect(panel()).toBeInTheDocument();
    page.userRole = 'SPECTATOR';
    view.rerender(<NoCharacterPanel />);
    expect(panel()).not.toBeInTheDocument();
    page.userRole = 'GM';
    view.rerender(<NoCharacterPanel />);
    expect(panel()).not.toBeInTheDocument();
    page.userRole = 'PLAYER';
    page.campaign = { ...page.campaign, characters: [{ id: 'mine', userId: 'me' }] };
    view.rerender(<NoCharacterPanel />);
    expect(panel()).not.toBeInTheDocument();
  });

  it("creates a character in this campaign, then offers its sheet though the panel is gone", async () => {
    const view = render(<NoCharacterPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Create a character' }));
    fireEvent.click(await screen.findByRole('button', { name: 'stub create in camp-1' }));
    expect(page.refreshCampaign).toHaveBeenCalled();
    expect(storeCharacterInList).toHaveBeenCalled();

    page.campaign = { ...page.campaign, characters: [{ id: 'char-1', userId: 'me' }] };
    view.rerender(<NoCharacterPanel />);
    expect(panel()).not.toBeInTheDocument();
    const next = screen.getByRole('dialog', { name: 'Aldra is ready' });
    expect(within(next).getByRole('button', { name: 'Back to the table' })).toBeInTheDocument();
    fireEvent.click(within(next).getByRole('button', { name: 'Open the sheet' }));
    expect(screen.getByText('Sheet of Aldra')).toBeInTheDocument();
  });

  it('brings one of the free characters of the same system', async () => {
    assignCharacterToCampaign.mockResolvedValue({ character: { id: 'a', name: 'Brom', campaignId: 'camp-1' } });
    render(<NoCharacterPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Bring one of mine' }));
    const dialog = screen.getByRole('dialog', { name: 'Bring a character' });
    expect(within(dialog).queryByText('Oracle')).not.toBeInTheDocument();
    expect(within(dialog).queryByText('Taken')).not.toBeInTheDocument();
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Bring Brom' })); });
    expect(assignCharacterToCampaign).toHaveBeenCalledWith('a', 'camp-1');
    expect(showToast).toHaveBeenCalledWith('Brom joined the campaign', 'success');
    expect(page.refreshCampaign).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Bring a character' })).not.toBeInTheDocument());
  });

  it('says so when there is none to bring, and why one could not come', async () => {
    assignCharacterToCampaign.mockRejectedValue({ response: { status: 403, data: { message: 'Not yours' } } });
    const view = render(<NoCharacterPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Bring one of mine' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Bring Brom' })); });
    expect(screen.getByRole('alert')).toHaveTextContent('Not yours');
    characters.data = [];
    view.rerender(<NoCharacterPanel />);
    expect(screen.getByText(/No free character of this campaign's system/)).toBeInTheDocument();
  });

  it('says so when the character was made and its template was not published', async () => {
    render(<NoCharacterPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Create a character' }));
    fireEvent.click(await screen.findByRole('button', { name: 'stub publish fails' }));
    expect(showToast).toHaveBeenCalledWith(expect.stringMatching(/Aldra was created, but it was not published as a template: That name is taken\./), 'warning');
    expect(screen.getByRole('dialog', { name: 'Aldra is ready' })).toBeInTheDocument();
  });
});

/**
 * A roll from a sheet opened on a token is filed under the name the whole
 * table may see. Opened from a hidden, spirit-plane or obscured token, the
 * dice log named the character anyway, while Roll... on the same menu said
 * "Unknown creature".
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { Character, CampaignMembership } from '@/types';
import CharacterSheetViewerModal from '../CharacterSheetViewerModal';

const rollDice = vi.fn().mockResolvedValue({ ok: true, id: 'r' });
const rollCheck = vi.fn().mockResolvedValue({ ok: true, id: 'r' });

vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: () => undefined }) }));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'dm', platformRole: 'USER' } }),
}));
vi.mock('@/contexts/WebSocketContext', () => ({
  useOptionalWebSocket: () => ({ socket: { rollDice, rollCheck, emitHitDiceSpend: vi.fn(), on: vi.fn(), off: vi.fn() } }),
}));
vi.mock('@/services/api', () => ({
  api: { getUser: vi.fn().mockResolvedValue({ user: { displayName: 'Owner' } }) },
}));
vi.mock('../../character-sheets/fifth-edition/FifthEditionCharacterView', () => ({
  FifthEditionCharacterView: ({ onRoll }: { onRoll?: (expression: string, purpose: string, asked?: unknown) => void }) => (
    <>
      <button type="button" onClick={() => onRoll?.('1d20+3', 'Stealth')}>Stealth</button>
      <button type="button" onClick={() => onRoll?.('2d20kh1+3', 'Sneak', { check: { kind: 'skill', skill: 'stealth' }, mode: 'advantage' })}>Sneak</button>
    </>
  ),
}));

const character = {
  id: 'char-1', userId: 'owner', name: 'Shadow Assassin', gameSystem: 'FIFTH_EDITION', data: {}, campaignId: 'camp-1',
} as unknown as Character;
const membership = { userId: 'dm', campaignId: 'camp-1', role: 'GM', characterIds: [] } as unknown as CampaignMembership;

describe('CharacterSheetViewerModal rolls', () => {
  it('names the character when no public name is given', () => {
    rollDice.mockClear();
    render(<CharacterSheetViewerModal character={character} campaignId="camp-1" membership={membership} onClose={() => {}} />);
    fireEvent.click(screen.getByText('Stealth'));
    expect(rollDice).toHaveBeenCalledWith(expect.objectContaining({ characterName: 'Shadow Assassin' }));
  });

  it('files the roll under the public name it was opened with', () => {
    rollDice.mockClear();
    render(
      <CharacterSheetViewerModal
        character={character}
        campaignId="camp-1"
        membership={membership}
        publicName="Unknown creature"
        onClose={() => {}}
      />
    );
    fireEvent.click(screen.getByText('Stealth'));
    expect(rollDice).toHaveBeenCalledWith(expect.objectContaining({ characterName: 'Unknown creature' }));
  });

  it('asks the server for a check of this character, naming the token it was opened from and never a name', () => {
    const open = (over: object) => render(<CharacterSheetViewerModal character={character} campaignId="camp-1" membership={membership} onClose={() => {}} {...over} />);
    rollDice.mockClear();
    const first = open({});
    fireEvent.click(screen.getByText('Sneak'));
    expect(rollCheck).toHaveBeenLastCalledWith({ characterId: 'char-1', check: { kind: 'skill', skill: 'stealth' }, mode: 'advantage', purpose: 'Sneak' });
    first.unmount();
    open({ publicName: 'Unknown creature', token: { tokenId: 'tok-1', mapId: 'map-1' }, secretRolls: true });
    fireEvent.click(screen.getByText('Sneak'));
    expect(rollCheck).toHaveBeenLastCalledWith({ characterId: 'char-1', check: { kind: 'skill', skill: 'stealth' }, mode: 'advantage', purpose: 'Sneak', token: { tokenId: 'tok-1', mapId: 'map-1' }, secret: true });
    expect(rollCheck.mock.lastCall![0]).not.toHaveProperty('publicName');
    expect(rollDice).not.toHaveBeenCalled();
  });
});

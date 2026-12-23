import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import RestControls from '../RestControls';
import { claimOwnRest } from '../ownRests';
import ActorSummary from '../ActorSummary';
import { useGameStore } from '@/stores/gameStore';
import { token } from './barHarness';

const takeRest = vi.hoisted(() => vi.fn());
const emitHitDiceSpend = vi.hoisted(() => vi.fn());
const rollDice = vi.hoisted(() => vi.fn());
const showToast = vi.hoisted(() => vi.fn());

vi.mock('@/contexts/WebSocketContext', () => ({
  useOptionalWebSocket: () => ({ socket: { takeRest, emitHitDiceSpend, rollDice } }),
}));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast }) }));

const combat = (active: boolean) => useGameStore.getState().setCombatState({ active, round: 1, currentTokenId: null, combatants: [], spend: {} });

beforeEach(() => {
  takeRest.mockReset().mockResolvedValue({ ok: true });
  emitHitDiceSpend.mockReset();
  rollDice.mockReset().mockResolvedValue({ ok: true, id: 'r1' });
  showToast.mockReset();
  combat(false);
});

describe('RestControls', () => {
  it('asks before a long rest, and says when it is done', async () => {
    render(<RestControls characterId="c1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Long rest' }));
    expect(takeRest).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Take the long rest' }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('Long rest done.', 'success'));
    await waitFor(() => expect(takeRest).toHaveBeenCalledWith({ characterIds: ['c1'], kind: 'long' }));
  });

  it('takes no long rest when the question is cancelled', async () => {
    render(<RestControls characterId="c1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Long rest' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(takeRest).not.toHaveBeenCalled();
  });

  it('explains the hit dice in the short rest, and says when it is done', async () => {
    render(<RestControls characterId="c1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Short rest' }));
    expect(await screen.findByText(/^Spend hit dice to recover hit points/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Take the short rest' }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('Short rest done.', 'success'));
  });

  it('claims the card of the rest it took, so no toast says it twice', async () => {
    takeRest.mockResolvedValue({ ok: true, messageId: 'rest-1' });
    render(<RestControls characterId="c1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Long rest' }));
    fireEvent.click(screen.getByRole('button', { name: 'Take the long rest' }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('Long rest done.', 'success'));
    expect(claimOwnRest('rest-1')).toBe(true);
    expect(claimOwnRest('rest-2')).toBe(false);
  });

  it('is off, with the refusal as its text, while a fight is on', () => {
    combat(true);
    render(<RestControls characterId="c1" />);
    for (const name of ['Short rest', 'Long rest']) {
      const button = screen.getByRole('button', { name });
      expect(button).toHaveAttribute('aria-disabled', 'true');
      expect(button).toHaveAttribute('title', 'You cannot rest during a fight.');
      fireEvent.click(button);
      expect(screen.getByRole('tooltip')).toHaveTextContent('You cannot rest during a fight.');
      expect(screen.queryByRole('dialog')).toBeNull();
      fireEvent.blur(button);
    }
  });

  it('says why when the server refuses', async () => {
    takeRest.mockResolvedValue({ ok: false, error: 'Não dá para descansar durante o combate.' });
    render(<RestControls characterId="c1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Long rest' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Take the long rest' }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('You cannot rest during a fight.', 'error'));
  });

  const hitDice = [{ class: 'Fighter', die: 'd10', maximum: 3, remaining: 2 }, { class: 'Rogue', die: 'd8', maximum: 1, remaining: 0 }];

  it('sends the hit dice chosen with the short rest, for the server to roll, and rolls none itself', async () => {
    render(<RestControls characterId="c1" hitDice={hitDice} con={2} />);
    fireEvent.click(screen.getByRole('button', { name: 'Short rest' }));
    const spend = screen.getAllByRole('button', { name: /^Spend/ });
    expect(spend).toHaveLength(1);
    fireEvent.click(spend[0]);
    fireEvent.click(spend[0]);
    expect(screen.getByText('spending 2')).toBeInTheDocument();
    expect(spend[0]).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep one Fighter' }));
    expect(screen.getByText('spending 1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Take the short rest' }));
    await waitFor(() => expect(takeRest).toHaveBeenCalledWith({ characterIds: ['c1'], kind: 'short', hitDice: [{ characterId: 'c1', index: 0, count: 1 }] }));
    expect(rollDice).not.toHaveBeenCalled();
    expect(emitHitDiceSpend).not.toHaveBeenCalled();
  });

  it('sends none when none was chosen, and forgets the choice when closed', async () => {
    render(<RestControls characterId="c1" hitDice={hitDice} con={2} />);
    fireEvent.click(screen.getByRole('button', { name: 'Short rest' }));
    fireEvent.click(screen.getByRole('button', { name: /^Spend/ }));
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Short rest' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Take the short rest' }));
    await waitFor(() => expect(takeRest).toHaveBeenCalledWith({ characterIds: ['c1'], kind: 'short' }));
  });
});

describe('ActorSummary', () => {
  it('leaves an open rest, and the dice chosen in it, behind when the bar goes to another character', () => {
    const hitDice = [{ class: 'Fighter', die: 'd10', maximum: 3, remaining: 2 }];
    const summary = (id: string) => <ActorSummary token={token({ id })} hp={null} ac={null} restFor={{ characterId: `c-${id}`, hitDice, con: 2 }} />;
    const { rerender } = render(summary('ana'));
    fireEvent.click(screen.getByRole('button', { name: 'Short rest' }));
    fireEvent.click(screen.getByRole('button', { name: /^Spend/ }));
    rerender(summary('beto'));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Short rest' }));
    expect(screen.queryByText('spending 1')).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Long rest' }));
    expect(screen.getByRole('button', { name: 'Take the long rest' })).toBeInTheDocument();
    rerender(summary('ana'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(takeRest).not.toHaveBeenCalled();
  });

  it('carries the rest buttons of the actor', () => {
    render(<ActorSummary token={token({ id: 't' })} hp={null} ac={null} restFor={{ characterId: 'c1' }} />);
    expect(screen.getByRole('button', { name: 'Short rest' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Long rest' })).toBeInTheDocument();
  });

  it('has none for a creature', () => {
    render(<ActorSummary token={token({ id: 't' })} hp={null} ac={null} />);
    expect(screen.queryByRole('button', { name: 'Long rest' })).toBeNull();
  });

  it('shows the initial of a token with no picture, and no empty image', () => {
    const { container } = render(<ActorSummary token={token({ id: 't', name: 'brienne' })} hp={null} ac={null} />);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('B')).toHaveAttribute('aria-hidden', 'true');
  });

  it('does the same on the portraits to switch by, which keep their names', () => {
    const two = [token({ id: 'a', name: 'Ana' }), token({ id: 'b', name: 'Beto', imageUrl: '/b.png' })];
    const { container } = render(<ActorSummary token={two[0]} hp={null} ac={null} candidates={two} />);
    expect(screen.getByRole('button', { name: 'Ana' })).toHaveTextContent('A');
    expect(container.querySelectorAll('img')).toHaveLength(1);
  });
});

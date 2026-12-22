import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import TurnStrip from '../TurnStrip';
import { combatTurn } from './barHarness';

vi.mock('../../EndTurnButton', () => ({ default: () => <button type="button">End turn</button> }));

describe('TurnStrip', () => {
  it('shows what is left of the movement, in metres', () => {
    render(<TurnStrip combat={combatTurn({ spend: { movedFeet: 15 } }) as never} />);
    expect(screen.getByText('Movement: 4,5 of 9 m')).toBeInTheDocument();
  });

  it('shows whose turn it is', () => {
    const { rerender } = render(<TurnStrip combat={combatTurn() as never} />);
    expect(screen.getByText('Your turn')).toBeInTheDocument();
    rerender(<TurnStrip combat={combatTurn({ yourTurn: false }) as never} />);
    expect(screen.getByText('Not your turn')).toBeInTheDocument();
  });

  it('offers to end the turn while it is the actor\'s', () => {
    const { rerender } = render(<TurnStrip combat={combatTurn() as never} />);
    expect(screen.getByRole('button', { name: 'End turn' })).toBeInTheDocument();
    rerender(<TurnStrip combat={combatTurn({ yourTurn: false }) as never} />);
    expect(screen.queryByRole('button', { name: 'End turn' })).toBeNull();
  });

  it('fills a pip for what is still free', () => {
    render(<TurnStrip combat={combatTurn({ spend: { action: true } }) as never} />);
    expect(screen.getByLabelText('Action: used')).toBeInTheDocument();
    expect(screen.getByLabelText('Bonus: free')).toBeInTheDocument();
    expect(screen.getByLabelText('Reaction: free')).toBeInTheDocument();
  });

  it('counts the attacks of the Attack action while some are left', () => {
    const { rerender } = render(<TurnStrip combat={combatTurn({ attacksPerAction: 2, spend: { action: true, attackActionTaken: true, attacksLeft: 1 } }) as never} />);
    expect(screen.getByText('Attack 2 of 2')).toBeInTheDocument();
    rerender(<TurnStrip combat={combatTurn({ attacksPerAction: 2, spend: { action: true, attackActionTaken: true, attacksLeft: 0 } }) as never} />);
    expect(screen.queryByText(/^Attack \d/)).toBeNull();
    rerender(<TurnStrip combat={combatTurn({ attacksPerAction: 2 }) as never} />);
    expect(screen.queryByText(/^Attack \d/)).toBeNull();
  });
});

describe('TurnStrip for a monster', () => {
  it('says Multiattack instead of counting to a hundred', () => {
    render(<TurnStrip multiattack combat={combatTurn({ attacksPerAction: 100, spend: { action: true, attackActionTaken: true, attacksLeft: 99 } }) as never} />);
    expect(screen.getByText('Multiattack')).toBeInTheDocument();
    expect(screen.queryByText(/^Attack \d/)).toBeNull();
  });

  it('says neither for a creature with no Multiattack', () => {
    render(<TurnStrip combat={combatTurn({ attacksPerAction: 100, spend: { action: true, attackActionTaken: true, attacksLeft: 99 } }) as never} />);
    expect(screen.queryByText('Multiattack')).toBeNull();
    expect(screen.queryByText(/^Attack \d/)).toBeNull();
  });
});

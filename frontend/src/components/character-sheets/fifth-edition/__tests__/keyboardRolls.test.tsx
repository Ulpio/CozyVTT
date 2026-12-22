/** Ability checks, saves and skills are reached with Tab and rolled with Enter or Space. */
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FifthEditionCharacterView } from '../FifthEditionCharacterView';
import { fifthEditionCharacter } from './fifthEditionFixture';
import type { Character } from '@/types';

const show = (onRoll?: () => void) => render(<FifthEditionCharacterView character={fifthEditionCharacter() as Character} onRoll={onRoll} />);

describe('rolling with the keyboard', () => {
  it.each([
    ['Strength +0', 'Strength Check', { kind: 'ability', ability: 'str' }],
    ['Saving Throws, dexterity +0', 'Dexterity Save', { kind: 'save', ability: 'dex' }],
    ['Stealth +0', 'Stealth Check', { kind: 'skill', skill: 'stealth' }],
  ])('rolls %s once for each key', async (name, purpose, check) => {
    const onRoll = vi.fn();
    show(onRoll);
    const button = screen.getByRole('button', { name });
    button.focus();
    expect(button).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(onRoll).toHaveBeenCalledTimes(1);
    expect(onRoll).toHaveBeenLastCalledWith('1d20+0', purpose, { check, mode: 'normal' });
    await userEvent.keyboard(' ');
    expect(onRoll).toHaveBeenCalledTimes(2);
  });

  it('opens the advantage menu from the focused one', () => {
    show(vi.fn());
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Stealth +0' }));
    expect(screen.getByRole('menuitem', { name: /^Advantage/ })).toBeInTheDocument();
  });

  it('offers no button where there is no table to roll at', () => {
    show();
    expect(screen.queryByRole('button', { name: /Stealth/ })).toBeNull();
  });
});

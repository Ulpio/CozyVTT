/**
 * The spell menu's question of which circle to cast at: beside the spell
 * pressed, with the keyboard on it, and skipped only where there is one
 * circle and a target still to choose. And what each spell says of itself.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { ActionOption } from '@/types/actions';
import type { SlotsByCircle } from '../SpellMenu';
import SpellMenu from '../SpellMenu';
import { magicMissile } from './barHarness';
import { PICTURE_GROUND } from '../../itemLibrary/IconPicker';
import { loadLocalItemIcons, resetLocalItemIcons } from '@/utils/localItemIcons';

const cureWounds: ActionOption = { id: 'spell:cure', name: 'Cure Wounds', group: 'spell', resolution: 'heal', cost: 'action', spellLevel: 1, reach: { kind: 'touch' } };
const healingWord: ActionOption = { id: 'spell:word', name: 'Healing Word', group: 'spell', resolution: 'heal', cost: 'bonus', spellLevel: 1, reach: { kind: 'feet', normal: 60 } };
const shield: ActionOption = { id: 'spell:shield', name: 'Shield', group: 'spell', resolution: 'cast', cost: 'reaction', spellLevel: 1, reach: { kind: 'self' } };
const bless: ActionOption = {
  id: 'spell:bless', name: 'Bless', group: 'spell', resolution: 'cast', cost: 'action', spellLevel: 1, concentration: true, reach: { kind: 'feet', normal: 30 },
};

const slots = (free: Record<string, [free: number, total: number]>) =>
  Object.fromEntries(Object.entries(free).map(([k, [left, total]]) => [k, { total, expended: total - left }])) as SlotsByCircle;
const twoCircles = slots({ 1: [2, 4], 2: [1, 2] });
const oneCircle = slots({ 1: [2, 2] });

const scrollIntoView = vi.fn();
const original = Element.prototype.scrollIntoView;
beforeEach(() => { scrollIntoView.mockReset(); Element.prototype.scrollIntoView = scrollIntoView; });
afterEach(() => { Element.prototype.scrollIntoView = original; });

const question = (name: string) => screen.queryByRole('group', { name: `Cast ${name} at` });

describe('which circle to cast at', () => {
  it('is asked right after the spell pressed, before the spells that follow it, in view and with the keyboard on it', () => {
    render(<SpellMenu spells={[cureWounds, healingWord, bless]} slots={twoCircles} onCast={vi.fn()} />);
    const pressed = screen.getByRole('button', { name: /^Healing Word/ });
    fireEvent.click(pressed);

    const group = question('Healing Word')!;
    expect(pressed.nextElementSibling).toBe(group);
    expect(scrollIntoView.mock.contexts).toContain(group);
    expect(within(group).getByRole('button', { name: /Circle 1/ })).toHaveFocus();
  });

  it('closes on Esc, giving the keyboard back to the spell, and the press goes no further', () => {
    const beyond = vi.fn();
    document.addEventListener('keydown', beyond);
    render(<SpellMenu spells={[cureWounds]} slots={twoCircles} onCast={vi.fn()} />);
    const pressed = screen.getByRole('button', { name: /^Cure Wounds/ });
    fireEvent.click(pressed);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(question('Cure Wounds')).toBeNull();
    expect(pressed).toHaveFocus();
    expect(beyond).not.toHaveBeenCalled();
    document.removeEventListener('keydown', beyond);
  });

  it('closes when the same spell is pressed again', () => {
    render(<SpellMenu spells={[cureWounds]} slots={twoCircles} onCast={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /^Cure Wounds/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Cure Wounds/ }));
    expect(question('Cure Wounds')).toBeNull();
  });

  it('is skipped with one circle to cast at and a target still to choose', () => {
    const onCast = vi.fn();
    render(<SpellMenu spells={[cureWounds]} slots={oneCircle} onCast={onCast} />);
    fireEvent.click(screen.getByRole('button', { name: /^Cure Wounds/ }));
    expect(onCast).toHaveBeenCalledWith(cureWounds, 1);
  });

  it('is asked even with one circle where the spell resolves at once, so a slip spends no slot', () => {
    const onCast = vi.fn();
    render(<SpellMenu spells={[shield, magicMissile]} slots={oneCircle} onCast={onCast} />);
    for (const name of ['Shield', 'Magic Missile']) {
      fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${name}`) }));
      expect(question(name)).not.toBeNull();
    }
    expect(onCast).not.toHaveBeenCalled();
  });

  it('is not answered by the Enter still held from choosing the spell', () => {
    render(<SpellMenu spells={[shield]} slots={oneCircle} onCast={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /^Shield/ }));
    // fireEvent answers false when the default, the press, was prevented.
    expect(fireEvent.keyDown(document.activeElement!, { key: 'Enter', repeat: true })).toBe(false);
    expect(fireEvent.keyDown(document.activeElement!, { key: 'Enter' })).toBe(true);
  });

  it('is not answered by the second click of a double click, nor by a tap that lands as it opens', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const onCast = vi.fn();
    render(<SpellMenu spells={[cureWounds]} slots={twoCircles} onCast={onCast} />);
    fireEvent.click(screen.getByRole('button', { name: /^Cure Wounds/ }), { detail: 1 });
    const circle = within(question('Cure Wounds')!).getByRole('button', { name: /Circle 1/ });
    now.mockReturnValue(1150);
    fireEvent.click(circle, { detail: 1 });
    now.mockReturnValue(3000);
    fireEvent.click(circle, { detail: 2 });
    expect(onCast).not.toHaveBeenCalled();
    expect(question('Cure Wounds')).not.toBeNull();
    fireEvent.click(circle, { detail: 1 });
    expect(onCast).toHaveBeenCalledWith(cureWounds, 1);
    now.mockRestore();
  });

  it('stays open under a double click on the spell', () => {
    render(<SpellMenu spells={[cureWounds]} slots={twoCircles} onCast={vi.fn()} />);
    const pressed = screen.getByRole('button', { name: /^Cure Wounds/ });
    fireEvent.click(pressed, { detail: 1 });
    fireEvent.click(pressed, { detail: 2 });
    expect(question('Cure Wounds')).not.toBeNull();
  });
});

describe('what a spell says of itself', () => {
  it('gives the range, the bonus action or reaction, and concentration', () => {
    render(<SpellMenu spells={[cureWounds, healingWord, shield, bless]} slots={twoCircles} onCast={vi.fn()} />);
    expect(screen.getByRole('button', { name: /^Healing Word/ })).toHaveTextContent('Bonus action · 18 m');
    expect(screen.getByRole('button', { name: /^Shield/ })).toHaveTextContent('Reaction · Self');
    expect(screen.getByRole('button', { name: /^Bless/ })).toHaveTextContent('9 m · Concentration');
    expect(screen.getByRole('button', { name: /^Cure Wounds/ })).toHaveTextContent('Touch');
  });

  it('says nothing the option does not carry', () => {
    render(<SpellMenu spells={[magicMissile]} slots={twoCircles} onCast={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Magic Missile' })).toBeInTheDocument();
  });
});

describe("the table's own spell pictures", () => {
  afterEach(() => resetLocalItemIcons());
  const ball: ActionOption = { id: 'spell:book-test/bola-inventada', name: 'Invented Ball', group: 'spell', resolution: 'save', cost: 'action', damageType: 'fogo', school: 'evocação' };
  const button = () => screen.getByRole('button', { name: /^Invented Ball/ });
  /** The map arriving; the icons on screen already asked for one and found none. */
  const load = (map: Record<string, string>) => act(() => {
    resetLocalItemIcons();
    return loadLocalItemIcons(vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(map) }));
  });
  const src = () => button().querySelector('img')?.getAttribute('src');

  it('shows the picture of the spell on a dark tile, the one of its damage if that fails, then the built-in icon', async () => {
    render(<SpellMenu spells={[ball]} slots={undefined} onCast={vi.fn()} />);
    const name = button().textContent;
    expect(button().querySelector('svg')).not.toBeNull();
    await load({ 'spell:bola-inventada': 'ball.png', 'spell-damage:fogo': 'flames.png' });

    expect(src()).toBe('/icons/local/ball.png');
    expect(button().querySelector('svg')).toBeNull();
    const tile = button().querySelector('img')!.parentElement!;
    expect(tile).toHaveAttribute('aria-hidden', 'true');
    expect(tile).toHaveClass(PICTURE_GROUND);
    expect(button().textContent).toBe(name);

    fireEvent.error(button().querySelector('img')!);
    expect(src()).toBe('/icons/local/flames.png');
    fireEvent.error(button().querySelector('img')!);
    expect(src()).toBeUndefined();
    expect(button().querySelector('svg')).not.toBeNull();
  });

  it('keeps the built-in icon when the folder has no picture for the spell', async () => {
    render(<SpellMenu spells={[ball]} slots={undefined} onCast={vi.fn()} />);
    const before = button().innerHTML;
    await load({ 'bola-inventada': 'toy.png', 'spell:outra': 'other.png' });
    expect(button().innerHTML).toBe(before);
  });
});

const again: ActionOption = {
  id: 'spell-again:abc', name: 'Spiritual Weapon', group: 'spell', resolution: 'attack', cost: 'bonus', spellLevel: 2, again: { slotLevel: 3 },
};
const ending: ActionOption = { id: 'spell-end:abc', name: 'Spiritual Weapon', group: 'spell', resolution: 'cast', cost: 'none', reach: { kind: 'self' }, active: true };

describe('a spell in force', () => {
  it('is listed first, its attack sent at once with no circle asked and no slot needed, and can be ended', () => {
    const onCast = vi.fn();
    render(<SpellMenu spells={[cureWounds, again, ending]} slots={slots({ 1: [0, 4] })} onCast={onCast} />);
    const section = screen.getByRole('heading', { name: 'In force' }).closest('section')!;
    expect(screen.getAllByRole('heading')[0]).toHaveTextContent('In force');
    const attack = within(section).getByRole('button', { name: /^Spiritual Weapon.*no slot.*circle 3/i });
    expect(attack).toBeEnabled();
    fireEvent.click(attack);
    expect(onCast).toHaveBeenCalledWith(again);
    fireEvent.click(within(section).getByRole('button', { name: 'End Spiritual Weapon' }));
    expect(onCast).toHaveBeenLastCalledWith(ending);
    // Nor among the circles, as a spell to cast.
    expect(screen.queryByRole('heading', { name: /Circle 2/ })).toBeNull();
  });

  it('keeps the turn’s refusal on its attack', () => {
    render(<SpellMenu spells={[again]} slots={undefined} onCast={vi.fn()} gate={() => 'Bonus action used'} />);
    expect(screen.getByRole('button', { name: /^Spiritual Weapon/ })).toHaveAttribute('aria-disabled', 'true');
  });
});

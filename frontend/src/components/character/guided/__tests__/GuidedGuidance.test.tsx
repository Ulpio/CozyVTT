/**
 * What the wizard says on the way: the subrace right under the race, what is
 * missing while Next is held, points left unspent, the class choices step
 * left out when it has nothing to choose, and the entries in alphabetical order.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { CompendiumSearch } from '@/types';
import { CREATION_DATA } from '@/utils/guidedCreation/__tests__/fixtures/creationData';
import GuidedCreationModal from '../GuidedCreationModal';
import { compendiumPage } from './creationApiMock';

const searchCompendium = vi.fn();
const getAbilityRoll = vi.fn();
vi.mock('@/services/api', () => {
  const client = {
    searchCompendium: (...a: unknown[]) => searchCompendium(...a),
    getAbilityRoll: (...a: unknown[]) => getAbilityRoll(...a),
    rollAbilities: vi.fn(),
  };
  return { api: client, default: client };
});

const scrolled = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  searchCompendium.mockImplementation((p: CompendiumSearch) => compendiumPage(p));
  getAbilityRoll.mockResolvedValue(null);
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element) { scrolled(this.textContent); };
});
afterEach(() => { delete (Element.prototype as Partial<Element>).scrollIntoView; });

const next = () => screen.getByRole('button', { name: 'Next' });
const pick = (name: string | RegExp) => fireEvent.click(screen.getByRole('radio', { name }));
const steps = () => within(screen.getByRole('navigation')).getAllByRole('button').map((b) => b.textContent!.replace(/^\d+\. /, ''));

async function open() {
  render(<GuidedCreationModal isOpen onClose={() => {}} onCreated={() => {}} />);
  await screen.findByRole('radio', { name: 'Humano' });
}

async function toAbilities(cls = 'Guerreiro') {
  await open();
  pick('Humano');
  fireEvent.click(next());
  pick(cls);
  fireEvent.click(next());
  fireEvent.click(screen.getAllByRole('radio')[0]);
  fireEvent.click(next());
  pick('Soldado');
  fireEvent.click(next());
  expect(screen.getByRole('heading', { name: 'Ability scores' })).toBeInTheDocument();
}

describe('what the guided creation says on the way', () => {
  it('puts the subrace right under the race and scrolls to it', async () => {
    await open();
    pick('Anão');
    const subrace = screen.getByRole('group', { name: 'Subrace' });
    const traits = screen.getAllByText(/Anão traço/)[0];
    expect(subrace.compareDocumentPosition(traits) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(scrolled).toHaveBeenCalledTimes(1);
    expect(scrolled.mock.calls[0][0]).toContain('Anão da Colina');
  });

  it('says what is missing while Next is held', async () => {
    await open();
    expect(next()).toBeDisabled();
    expect(next()).toHaveAccessibleDescription('Choose a race to go on.');
    pick('Anão');
    expect(next()).toHaveAccessibleDescription('Choose a subrace to go on.');
    pick('Anão da Colina');
    expect(next()).toBeEnabled();
    expect(next()).not.toHaveAccessibleDescription();
    fireEvent.click(next());
    expect(next()).toHaveAccessibleDescription('Choose a class to go on.');
    pick('Guerreiro');
    fireEvent.click(next());
    expect(next()).toHaveAccessibleDescription('Choose a subclass to go on.');
    pick('Sub campeao');
    fireEvent.click(next());
    expect(next()).toHaveAccessibleDescription('Choose a background to go on.');
  });

  it('asks before moving on with points unspent, and goes on once told to', async () => {
    await toAbilities();
    fireEvent.click(next());
    const asking = screen.getByRole('dialog', { name: 'Unspent points' });
    expect(asking).toHaveTextContent('27');
    fireEvent.click(within(asking).getByRole('button', { name: 'Go back and spend' }));
    expect(screen.getByRole('heading', { name: 'Ability scores' })).toBeInTheDocument();

    fireEvent.click(next());
    fireEvent.click(screen.getByRole('button', { name: 'Go on anyway' }));
    expect(screen.getByRole('heading', { name: 'Skills, languages and tools' })).toBeInTheDocument();
    // Counts what is left to pick.
    expect(next()).toHaveAccessibleDescription(/Still to choose: .*Skills \(2\)/);

  });

  it('asks on every way past the ability scores, a jump from an earlier step included', async () => {
    await toAbilities();
    const jump = (name: string) => fireEvent.click(within(screen.getByRole('navigation')).getByRole('button', { name }));
    const gone = () => waitFor(() => expect(screen.queryByRole('dialog', { name: 'Unspent points' })).not.toBeInTheDocument());
    // Going back does not ask; jumping over the scores does.
    jump('Race');
    expect(screen.queryByRole('dialog', { name: 'Unspent points' })).not.toBeInTheDocument();
    jump('Skills, languages and tools');
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Unspent points' })).getByRole('button', { name: 'Go back and spend' }));
    expect(screen.getByRole('heading', { name: 'Ability scores' })).toBeInTheDocument();
    await gone();

    fireEvent.click(next());
    fireEvent.click(screen.getByRole('button', { name: 'Go on anyway' }));
    await gone();
    jump('Race');
    jump('Skills, languages and tools');
    expect(screen.getByRole('dialog', { name: 'Unspent points' })).toBeInTheDocument();
  });

  it('does not offer a score the points left cannot pay, and still shows its cost', async () => {
    await toAbilities();
    const select = (name: RegExp) => screen.getByRole('combobox', { name });
    const closed = (name: RegExp) => within(select(name)).getAllByRole('option').filter((o) => (o as HTMLOptionElement).disabled).map((o) => o.textContent);
    for (const name of [/Strength/, /Dexterity/]) fireEvent.change(select(name), { target: { value: '15' } });
    expect(closed(/Constitution/)).toEqual([]);
    fireEvent.change(select(/Constitution/), { target: { value: '12' } });
    // 27 - 9 - 9 - 4 = 5 left.
    expect(closed(/Wisdom/)).toEqual(['15 (9 pts)', '14 (7 pts)']);
    // What it already paid counts for the score itself: 4 + 5 = 9.
    expect(closed(/Constitution/)).toEqual([]);
    // Its own width, not the column's, or the cost is cut on a phone.
    expect(select(/Wisdom/)).toHaveClass('w-auto');
  });

  it('shows what each score costs in point buy, and only there', async () => {
    await toAbilities();
    const strength = screen.getByRole('combobox', { name: /Strength/ });
    expect(within(strength).getAllByRole('option').map((o) => o.textContent)).toEqual([
      '15 (9 pts)', '14 (7 pts)', '13 (5 pts)', '12 (4 pts)', '11 (3 pts)', '10 (2 pts)', '9 (1 pt)', '8 (0 pts)',
    ]);
    pick('Standard array');
    expect(within(strength).getAllByRole('option').map((o) => o.textContent)).toEqual(['15', '14', '13', '12', '10', '8']);
  });

  it('shows what a caster casts with, where the scores are set', async () => {
    await toAbilities('Mago');
    expect(screen.getByText('Mago casts with Intelligence.')).toBeInTheDocument();
  });

  it('leaves the class choices out for a class with none, and keeps them for one with some', async () => {
    await toAbilities('Mago');
    expect(steps()).not.toContain('Class choices');
    fireEvent.click(within(screen.getByRole('navigation')).getByRole('button', { name: 'Class' }));
    pick('Guerreiro');
    expect(steps()).toContain('Class choices');
  });

  it('lists the entries by name, accents and all', async () => {
    searchCompendium.mockImplementation((p: CompendiumSearch) =>
      compendiumPage(p, { ...CREATION_DATA, races: [...CREATION_DATA.races].reverse() }));
    await open();
    const names = screen.getAllByRole('radio').map((r) => r.closest('label')!.textContent!);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'pt-BR')));
    expect(names).not.toEqual(CREATION_DATA.races.map((r) => r.name).reverse());
  });
});

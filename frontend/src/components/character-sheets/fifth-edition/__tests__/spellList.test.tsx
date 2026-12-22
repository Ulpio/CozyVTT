/** The sheet's spells: range and casting time on each row, its text on a tap, from the compendium. */
import { it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';

const h = vi.hoisted(() => ({ search: vi.fn() }));
vi.mock('@/services/api', () => {
  const api = { searchCompendium: h.search };
  return { api, default: api };
});

import { FifthEditionCharacterView } from '../FifthEditionCharacterView';
import { fifthEditionCharacter } from './fifthEditionFixture';
import type { Character } from '@/types';

const ref = (slug: string) => ({ bookId: 'phb', slug });
const entry = (slug: string, name: string, castingTime: string, range: string) => ({
  id: slug, bookId: 'phb', type: 'spell', slug, name, text: `Texto de ${name}.`,
  data: { level: 1, school: 'evocação', castingTime, range, duration: 'Instantânea', components: { v: true, s: true, m: true, material: 'um cristal' } },
});
const caster = () => fifthEditionCharacter({
  spellcasting: {
    ability: 'Wisdom',
    cantrips: ['Luz'],
    cantripRefs: [{ name: 'Luz', compendiumRef: ref('luz') }],
    spells: [
      { name: 'Palavra Curativa', level: 1, prepared: true, compendiumRef: ref('palavra-curativa') },
      { name: 'Feita em casa', level: 1, prepared: true },
    ],
  },
}) as Character;

beforeEach(() => {
  h.search.mockReset().mockResolvedValue({ items: [entry('luz', 'Luz', '1 ação', 'Toque'), entry('palavra-curativa', 'Palavra Curativa', '1 ação bônus', '18 metros')], total: 2 });
});
const open = () => {
  render(<FifthEditionCharacterView character={caster()} />);
  fireEvent.click(screen.getByRole('tab', { name: /Spells/ }));
};

it('asks for just the spells on the sheet', async () => {
  open();
  await screen.findByText('1 ação bônus · 18 metros');
  expect(h.search).toHaveBeenCalledWith(expect.objectContaining({ type: 'spell', slugs: 'luz,palavra-curativa', full: true }));
  expect(screen.getByText('1 ação · Toque')).toBeInTheDocument();
});

it('opens and closes the text of a spell', async () => {
  open();
  await screen.findByText('1 ação bônus · 18 metros');
  const row = screen.getByRole('button', { name: /Palavra Curativa/ });
  expect(row).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByText('Texto de Palavra Curativa.')).toBeNull();
  fireEvent.click(row);
  expect(row).toHaveAttribute('aria-expanded', 'true');
  const text = document.getElementById(row.getAttribute('aria-controls')!)!;
  expect(within(text).getByText('Texto de Palavra Curativa.')).toBeInTheDocument();
  expect(text).toHaveTextContent('Duration: Instantânea');
  expect(text).toHaveTextContent('V, S, M (um cristal)');
  fireEvent.click(row);
  expect(screen.queryByText('Texto de Palavra Curativa.')).toBeNull();
});

it('still lists the names when there is no text, or it does not load', async () => {
  h.search.mockRejectedValue(new Error('down'));
  open();
  await vi.waitFor(() => expect(h.search).toHaveBeenCalled());
  for (const name of ['Luz', 'Palavra Curativa', 'Feita em casa']) expect(screen.getByText(name)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Feita em casa/ })).toBeNull();
});

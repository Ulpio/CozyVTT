/** The sheet's spells: range and casting time on each row, its text on a tap, from the compendium. */
import { createElement } from 'react';
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';

const h = vi.hoisted(() => ({ search: vi.fn() }));
vi.mock('@/services/api', () => {
  const api = { searchCompendium: h.search };
  return { api, default: api };
});

import { FifthEditionCharacterView } from '../FifthEditionCharacterView';
import { fifthEditionCharacter } from './fifthEditionFixture';
import type { Character } from '@/types';
import { SCHOOL_ICONS } from '@/utils/actionIcons';
import { loadLocalItemIcons, resetLocalItemIcons } from '@/utils/localItemIcons';
import { PICTURE_GROUND } from '../../../campaign/itemLibrary/IconPicker';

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
      { name: 'Escudo Guardado', level: 1, prepared: false, compendiumRef: ref('escudo-guardado') },
    ],
  },
}) as Character;

beforeEach(() => {
  h.search.mockReset().mockResolvedValue({ items: [entry('luz', 'Luz', '1 ação', 'Toque'), entry('palavra-curativa', 'Palavra Curativa', '1 ação bônus', '18 metros'), entry('escudo-guardado', 'Escudo Guardado', '1 reação', 'Pessoal')], total: 3 });
});
afterEach(() => resetLocalItemIcons());
const open = () => {
  render(<FifthEditionCharacterView character={caster()} />);
  fireEvent.click(screen.getByRole('tab', { name: /Spells/ }));
};

it('asks for just the spells on the sheet', async () => {
  open();
  await screen.findByText('1 ação bônus · 18 metros');
  expect(h.search).toHaveBeenCalledWith(expect.objectContaining({ type: 'spell', slugs: 'escudo-guardado,luz,palavra-curativa', full: true }));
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

/** The row of a spell: its button, or the plain row of one with no entry. */
const rowOf = (name: string) => screen.getByText(name).closest<HTMLElement>('[data-spell-row]')!;
const pictureOf = (name: string) => rowOf(name).querySelector<HTMLElement>('[data-spell-icon]')!;
/** The map arriving; the icons on screen already asked for one and found none. */
const load = (map: Record<string, string>) => act(() => {
  resetLocalItemIcons();
  return loadLocalItemIcons(vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(map) }));
});

it('draws each spell with the icon the bar gives it, and one with no entry as before', async () => {
  open();
  await screen.findByText('1 ação bônus · 18 metros');
  const { container } = render(createElement(SCHOOL_ICONS['evocação']));
  const drawn = (el: Element) => el.querySelector('svg')!.innerHTML;
  expect(drawn(pictureOf('Luz'))).toBe(drawn(container));
  expect(drawn(pictureOf('Palavra Curativa'))).toBe(drawn(container));
  expect(pictureOf('Feita em casa').querySelector('.lucide-book-open')).not.toBeNull();
});

it("draws the table's own pictures on a dark tile, without changing the name of the row", async () => {
  open();
  await screen.findByText('1 ação bônus · 18 metros');
  const name = rowOf('Palavra Curativa').textContent;
  await load({ 'spell:palavra-curativa': 'word.png', 'spell:luz': 'light.png' });
  const img = pictureOf('Palavra Curativa').querySelector('img')!;
  expect(img).toHaveAttribute('src', '/icons/local/word.png');
  expect(img.parentElement).toHaveClass(PICTURE_GROUND);
  expect(img.closest('[aria-hidden="true"]')).not.toBeNull();
  expect(pictureOf('Luz').querySelector('img')).toHaveAttribute('src', '/icons/local/light.png');
  expect(rowOf('Palavra Curativa').textContent).toBe(name);
  expect(pictureOf('Feita em casa').querySelector('img')).toBeNull();
});

it('marks the prepared spells beside their name, whatever their picture', async () => {
  open();
  await screen.findByText('1 ação bônus · 18 metros');
  const marked = (name: string) => rowOf(name).querySelector('[data-prepared]') !== null;
  await load({ 'spell:palavra-curativa': 'word.png', 'spell:escudo-guardado': 'shield.png' });
  expect(['Palavra Curativa', 'Feita em casa', 'Escudo Guardado', 'Luz'].map(marked)).toEqual([true, true, false, false]);
});

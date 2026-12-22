/**
 * The features list of a sheet made in the guided creation: class features
 * first, and none of the race text that only served to make the character.
 * What is stored is not touched.
 */
import { it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const h = vi.hoisted(() => ({ search: vi.fn() }));
vi.mock('@/services/api', () => {
  const api = { searchCompendium: h.search };
  return { api, default: api };
});

import { FifthEditionCharacterView } from '../FifthEditionCharacterView';
import { fifthEditionCharacter } from './fifthEditionFixture';
import type { Character } from '@/types';

const f = (name: string, description = `Texto de ${name}.`) => ({ name, description });
const STORED = [
  f('Aumento no Valor de Habilidade'), f('Idade'), f('Tendência'), f('Visão no Escuro'), f('Sub-raça', 'Você deve escolher uma dessas sub-raças.'),
  f('Aumento no Valor de Habilidade'), f('Tenacidade Anã'), f('Conjuração'), f('Incremento no Valor de Habilidade'), f('Abrigo dos Fiéis'),
];
const origin = { race: { bookId: 'phb', slug: 'anao' }, subrace: { bookId: 'phb', slug: 'anao-da-colina' }, background: { bookId: 'phb', slug: 'acolito' } };

beforeEach(() => {
  const data: Record<string, unknown> = {
    race: { traits: [f('Visão no Escuro')] }, subrace: { traits: [f('Tenacidade Anã')] }, background: { feature: f('Abrigo dos Fiéis') },
  };
  h.search.mockReset().mockImplementation(async (p: { type: string; slugs: string }) => ({ items: [{ bookId: 'phb', slug: p.slugs, name: p.type, text: '', data: data[p.type] }], total: 1 }));
});
const names = () => screen.getAllByText(/^Texto de|sub-raças/).map((p) => p.previousElementSibling?.textContent);
const show = (over: Record<string, unknown>) => {
  const character = fifthEditionCharacter({ featuresAndTraits: STORED, ...over }) as Character;
  render(<FifthEditionCharacterView character={character} />);
  fireEvent.click(screen.getByRole('tab', { name: /Features/ }));
  return character;
};

it('puts the class first and leaves the creation rules out, on the screen only', async () => {
  const character = show({ origin });
  await vi.waitFor(() => expect(names()).toEqual(['Conjuração', 'Incremento no Valor de Habilidade', 'Visão no Escuro', 'Tenacidade Anã', 'Abrigo dos Fiéis']));
  expect((character.data as { featuresAndTraits: unknown }).featuresAndTraits).toEqual(STORED);
});

it('leaves a sheet written by hand as it is', () => {
  show({});
  expect(names()).toEqual(STORED.map((s) => s.name));
  expect(h.search).not.toHaveBeenCalled();
});

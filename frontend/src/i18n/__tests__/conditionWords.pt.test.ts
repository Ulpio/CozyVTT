/** A condition has one word in Portuguese: on the sheet, on a token and in what an item says. */
import { it, expect } from 'vitest';
import ptBR from '../locales/pt-BR';

it('calls a restrained creature "impedido" everywhere', () => {
  expect(ptBR.items.condition.restrained).toBe('impedido');
  const said = JSON.stringify(ptBR);
  expect(said).toContain('Impedido');
  expect(said.match(/\bcontid[oa]s?\b/gi)).toBeNull();
});

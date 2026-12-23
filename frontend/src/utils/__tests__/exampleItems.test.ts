/**
 * The example items a GM may copy into the library: each is an item the server
 * takes (backend/src/services/__tests__/exampleItems.e2e.test.ts checks them
 * against its schema and plays them), whose every effect can happen.
 */

import { describe, it, expect } from 'vitest';
import i18n from '@/i18n';
import { inPortuguese } from '@/test/inPortuguese';
import { effectProblem } from '@/components/campaign/itemLibrary/effectProblem';
import { neverApplies } from '@/components/campaign/itemLibrary/neverApplies';
import { EXAMPLE_ITEMS, exampleInput } from '../exampleItems';

const t = i18n.t.bind(i18n);
const spell = { bookId: 'livro', slug: 'misseis-magicos', name: 'Mísseis Mágicos' };
const inputs = () => EXAMPLE_ITEMS.map((example) => exampleInput(example, t, example.spellSlugs ? spell : null));

describe('the example items', () => {
  it('are eight, with a name and a description of their own in each language', async () => {
    const read = () => inputs().map(({ name, description }) => ({ name, description }));
    const [english, portuguese] = [read(), await inPortuguese(read)];
    expect(english).toHaveLength(8);
    for (const list of [english, portuguese]) {
      expect(new Set(list.map((i) => i.name)).size).toBe(8);
      for (const { name, description } of list) {
        expect(name).not.toMatch(/items\.examples|^.{60}/);
        expect(description).toMatch(/\w/);
        expect(description).not.toMatch(/items\.examples/);
      }
    }
    portuguese.forEach((item, index) => expect(item.name).not.toBe(english[index].name));
  });

  it.each(EXAMPLE_ITEMS.map((example) => [example.key, example] as const))('%s: every effect can be saved and can happen', (_key, example) => {
    const { effects, kind } = exampleInput(example, t, example.spellSlugs ? spell : null);
    expect(effects.length).toBeGreaterThan(0);
    for (const effect of effects) expect([effectProblem(effect), neverApplies(effect, kind)]).toEqual([null, null]);
  });

  it('cover the patterns of the design', () => {
    const effects = inputs().flatMap((i) => i.effects);
    const has = (...wanted: object[]) => wanted.forEach((shape) => expect(effects).toContainEqual(expect.objectContaining(shape)));
    has(
      { if: [{ is: 'targetConcentrating' }], do: expect.objectContaining({ do: 'extraDamage' }) },
      { do: expect.objectContaining({ do: 'damageDefense', defense: 'resistance' }) },
      { do: expect.objectContaining({ do: 'conditionImmunity' }) },
      { do: expect.objectContaining({ do: 'grantSpell', spell }), limit: expect.objectContaining({ kind: 'charges' }) },
      { when: { on: 'kill' } },
      { do: expect.objectContaining({ do: 'ability', mode: 'set' }) },
      { when: { on: 'turnStart' }, do: expect.objectContaining({ do: 'heal', temporary: true }) },
      { do: expect.objectContaining({ do: 'critRange' }) },
      { when: expect.objectContaining({ on: 'hit' }), do: expect.objectContaining({ do: 'applyCondition', save: expect.anything() }) },
    );
  });
});

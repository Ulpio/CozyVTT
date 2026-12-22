/**
 * A race's tool "of your choice" is asked in the creation. The book's data
 * has it as a line of the race's proficiencies ("uma ferramenta de artesão à
 * escolha: ..."), which went to the sheet as written and was never asked.
 */

import { describe, it, expect } from 'vitest';
import { CREATION_DATA } from './fixtures/creationData';
import { buildSheet, type CreationData } from '../buildSheet';
import { choiceStates, pruneChoices } from '../collectEffects';
import { toolPickOf } from '../toolRules';
import type { CreationChoices } from '../types';

const LINE = 'uma ferramenta de artesão à escolha: ferramentas de ferreiro, suprimentos de cervejeiro ou ferramentas de pedreiro';
const TOOLS = [
  ['ferramentas-de-ferreiro', 'Ferramentas de ferreiro'],
  ['ferramentas-de-pedreiro', 'Ferramentas de pedreiro'],
  ['suprimentos-de-cervejeiro', 'Suprimentos de cervejeiro'],
  ['ferramentas-de-pintor', 'Ferramentas de pintor'],
].map(([slug, name]) => ({ bookId: 'phb', slug, name, data: {} }));
const data: CreationData = {
  ...CREATION_DATA,
  tools: [...CREATION_DATA.tools.filter((t) => !TOOLS.some((x) => x.slug === t.slug)), ...TOOLS] as CreationData['tools'],
  races: CREATION_DATA.races.map((r) =>
    r.slug === 'anao' ? { ...r, data: { ...r.data, proficiencies: ['machado de batalha', LINE] } } : r),
};
const dwarf = (tool?: string): CreationChoices => ({
  raceSlug: 'anao',
  subraceSlug: 'anao-da-colina',
  classSlug: 'guerreiro',
  subclassSlug: 'campeao',
  backgroundSlug: 'acolito',
  method: 'STANDARD_ARRAY',
  baseScores: { str: 15, con: 14, dex: 13, wis: 12, cha: 10, int: 8 },
  racialChoices: {},
  skillPicks: [],
  expertisePicks: [],
  languagePicks: [],
  toolPicks: [],
  optionPicks: tool ? { 'race:toolChoice:0': [tool] } : {},
  equipmentPicks: [],
  anyOfPicks: {},
  cantripSlugs: [],
  spellSlugs: [],
  details: { name: 'Thora' },
});

describe('toolPickOf', () => {
  const tools = data.tools;
  it('reads the tools the line lists', () => {
    expect(toolPickOf(LINE, tools)).toEqual({
      type: 'toolChoice', count: 1, from: ['ferramentas-de-ferreiro', 'suprimentos-de-cervejeiro', 'ferramentas-de-pedreiro'],
    });
  });
  it('reads a whole group, and how many', () => {
    expect(toolPickOf('dois instrumentos musicais à sua escolha', tools)).toEqual({ type: 'toolChoice', count: 2, category: 'instrument' });
    expect(toolPickOf('um kit de jogo, à sua escolha', tools)).toEqual({ type: 'toolChoice', count: 1, category: 'gamingSet' });
  });
  it('leaves any other line alone', () => {
    for (const line of ['ferramentas de engenhoqueiro', 'machado de batalha', 'perception', 'Um idioma à sua escolha', 'uma arma à escolha: adaga']) {
      expect(toolPickOf(line, tools), line).toBeUndefined();
    }
  });
});

it('owes the dwarf one of the three', () => {
  const owed = choiceStates(dwarf(), data).find((s) => s.id === 'race:toolChoice:0');
  expect(owed).toMatchObject({ count: 1, picks: [], scope: 'race' });
  expect(owed?.options?.map((o) => o.id).sort()).toEqual(['ferramentas-de-ferreiro', 'ferramentas-de-pedreiro', 'suprimentos-de-cervejeiro']);
  // One that is not in the line does not count, nor stay.
  expect(pruneChoices(dwarf('ferramentas-de-pintor'), data).optionPicks['race:toolChoice:0'] ?? []).toEqual([]);
});

it('writes the pick on the sheet, and not the line that asked for it', () => {
  const toolsOf = (choices: CreationChoices) => (buildSheet(choices, data).proficiencies as { tools?: string }).tools ?? '';
  const tools = toolsOf(dwarf('ferramentas-de-pedreiro'));
  expect(tools).toMatch(/Ferramentas de pedreiro/);
  expect(tools).not.toMatch(/escolha/);
  expect(toolsOf(dwarf())).not.toMatch(/escolha/);
});

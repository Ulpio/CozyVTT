/**
 * Who is up next. Each combatant acts once in a round whatever happens to the
 * order meanwhile: one moved above the current turn before acting is next, and
 * one moved below it after acting does not act again.
 */

import { nextTurn, sortCombatants, withoutCombatants, projectCombatState, setState, getState, clearState, type CombatantEntry, type CombatState } from '../initiativeState';

const entry = (tokenId: string, initiative: number | null): CombatantEntry =>
  ({ tokenId, mapId: 'm', name: tokenId, imageUrl: '', initiative, hp: null, type: 'npc', disposition: null, characterId: null });
/** A stored state, as setState completes it. */
const stored = (currentTokenId: string, combatants: CombatantEntry[], round = 1): CombatState => {
  setState('turn-order', { active: true, round, currentTokenId, combatants });
  return getState('turn-order');
};
const rolled = (state: CombatState, values: Record<string, number>): CombatState =>
  ({ ...state, combatants: sortCombatants(state.combatants.map((c) => ({ ...c, initiative: values[c.tokenId] ?? c.initiative }))) });
/** The turns that follow, as round:combatant. */
const turnsFrom = (state: CombatState, count: number): string[] => {
  const seen: string[] = [];
  let s = state;
  for (let i = 0; i < count; i += 1) { s = nextTurn(s); seen.push(`${s.round}:${s.currentTokenId}`); }
  return seen;
};

afterAll(() => clearState('turn-order'));

describe('nextTurn', () => {
  it('walks the order and opens a round at the top', () => {
    expect(turnsFrom(stored('a', [entry('a', 9), entry('b', 5), entry('c', 1)]), 4)).toEqual(['1:b', '1:c', '2:a', '2:b']);
  });

  it('gives a turn in this round to whoever rolls above the current combatant after the start', () => {
    const state = rolled(stored('bru', [entry('bru', null), entry('gob', null), entry('orc', null)]), { gob: 19, bru: 7, orc: 3 });
    expect(state.currentTokenId).toBe('bru');
    expect(turnsFrom(state, 4)).toEqual(['1:gob', '1:orc', '2:gob', '2:bru']);
  });

  it('gives no second turn to one who has acted and falls below the current combatant', () => {
    const state = rolled(nextTurn(stored('a', [entry('a', 20), entry('b', 10), entry('c', 5)])), { a: 1 });
    expect(turnsFrom(state, 2)).toEqual(['1:c', '2:b']);
  });

  it('reads a fight stored before this was kept as having acted down to the current one', () => {
    expect(stored('b', [entry('a', 9), entry('b', 5), entry('c', 1)]).acted).toEqual(['a', 'b']);
  });
});

describe('removing the acting combatant', () => {
  it('passes the turn to one above it who has not acted, before opening a round', () => {
    const state = rolled(stored('bru', [entry('bru', null), entry('gob', null)]), { gob: 19, bru: 7 });
    expect(withoutCombatants(state, (c) => c.tokenId === 'bru')).toMatchObject({ round: 1, currentTokenId: 'gob' });
  });
});

describe('what a player is told of who has acted', () => {
  it('names only the combatants they are sent', () => {
    const state = stored('b', [entry('hidden', 9), entry('b', 5)]);
    const seen = projectCombatState(state, new Map([['b', { id: 'b', name: 'b', imageUrl: '' }]]), false);
    expect(seen.acted).toEqual(['b']);
  });
});

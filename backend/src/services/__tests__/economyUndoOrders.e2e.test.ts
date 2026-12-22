/**
 * What a turn still allows after its cards are undone, in every order. A
 * fighter with two attacks per Attack action spends its turn through
 * checkAndSpend and has it given back through giveBack, as the resolver does.
 * After each undo the turn must allow exactly what fits beside the cards that
 * stand: the actions granted, less those the other actions and the standing
 * attacks take. Requires PostgreSQL at DATABASE_URL.
 */

import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { checkAndSpend, giveBack, withoutCardSpend, type EconomyUndo } from '../actionResolver/economy';
import { beginTurn, clearState, flushCombatWrites, freshSpend, getState, setState } from '../../websocket/initiativeState';
import { restoreAction, type TurnSpend } from '../../utils/turnEconomy';
import type { ActionOption } from '../../rules/actions/catalogue';
import type { Token } from '../../websocket/shared';

const PER_ACTION = 2;
const HERO = 'hero';
type Kind = 'attack' | 'dodge' | 'surge';
interface Card { kind: Kind; economy: EconomyUndo }

let gmId: string;
let campaignId: string;

const OPTIONS: Record<Kind, ActionOption> = {
  attack: { id: 'attack:0', name: 'Espada', group: 'attack', resolution: 'attack', cost: 'attack', meleeWeapon: true } as ActionOption,
  dodge: { id: 'common:dodge', name: 'Esquivar', group: 'common', resolution: 'post', cost: 'action' } as ActionOption,
  surge: { id: 'feature:surge', name: 'Surto', group: 'feature', resolution: 'post', cost: 'none' } as ActionOption,
};
const spend = () => getState(campaignId).spend[HERO];
function setSpend(value: TurnSpend) {
  const state = getState(campaignId);
  setState(campaignId, { ...state, spend: { ...state.spend, [HERO]: value } });
}
function startTurn() {
  setState(campaignId, beginTurn({
    active: true, round: 1, currentTokenId: null,
    combatants: [{ tokenId: HERO, mapId: 'm', name: HERO, imageUrl: '', initiative: 10, hp: null, type: 'player', disposition: null, characterId: null }],
  }, HERO));
}
const tryTo = (kind: Kind) => checkAndSpend(campaignId, { id: HERO } as Token, OPTIONS[kind], { attacksPerAction: PER_ACTION, grantExtraAction: kind === 'surge' });
async function take(kind: Kind): Promise<Card> {
  const out = await tryTo(kind);
  if (!out.ok || !out.economy) throw new Error(`${kind} refused`);
  return { kind, economy: out.economy };
}
const undo = (card: Card) => giveBack(card.economy, { extraAction: card.kind === 'surge' });

/** How many more of `kind` the turn allows; the turn is left as it was. */
async function allowed(kind: Kind): Promise<number> {
  const before = structuredClone(spend());
  let n = 0;
  while ((await tryTo(kind)).ok) n += 1;
  setSpend(before);
  return n;
}
/** What fits beside the cards that stand. */
function fits(standing: Card[], granted = 1) {
  const count = (kind: Kind) => standing.filter((c) => c.kind === kind).length;
  const forAttacks = granted + count('surge') - count('dodge');
  return {
    attack: Math.max(0, forAttacks * PER_ACTION - count('attack')),
    dodge: Math.max(0, forAttacks - Math.ceil(count('attack') / PER_ACTION)),
  };
}
const still = async () => ({ attack: await allowed('attack'), dodge: await allowed('dodge') });

function orders(n: number): number[][] {
  if (n === 0) return [[]];
  return orders(n - 1).flatMap((order) => Array.from({ length: n }, (_, i) => [...order.slice(0, i), n - 1, ...order.slice(i)]));
}

beforeAll(async () => {
  gmId = (await createTestUser({ displayName: 'Undo orders GM' })).id;
  campaignId = (await createTestCampaign(gmId, { name: 'Undo orders', gameSystem: 'FIFTH_EDITION' })).id;
});
beforeEach(startTurn);
afterAll(async () => {
  clearState(campaignId);
  await flushCombatWrites();
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId]);
  await prisma.$disconnect();
});

const TURNS: Record<string, Kind[]> = {
  'two attacks, surge, two attacks': ['attack', 'attack', 'surge', 'attack', 'attack'],
  'two attacks, surge, dodge': ['attack', 'attack', 'surge', 'dodge'],
  'one attack, surge, dodge': ['attack', 'surge', 'dodge'],
  'dodge, surge, two attacks': ['dodge', 'surge', 'attack', 'attack'],
  'surge first, then two attacks and a dodge': ['surge', 'attack', 'attack', 'dodge'],
  'surge, dodge, dodge': ['surge', 'dodge', 'dodge'],
};

describe.each(Object.entries(TURNS))('undoing %s', (_name, kinds) => {
  it('allows just what fits beside what stands, after each undo of every order', async () => {
    const wrong: string[] = [];
    for (const order of orders(kinds.length)) {
      startTurn();
      const cards: Card[] = [];
      for (const kind of kinds) cards.push(await take(kind));
      const standing = [...cards];
      const done: string[] = [];
      for (const i of order) {
        await undo(cards[i]);
        standing.splice(standing.indexOf(cards[i]), 1);
        done.push(`${kinds[i]}#${i}`);
        const [is, should] = [JSON.stringify(await still()), JSON.stringify(fits(standing))];
        if (is !== should) wrong.push(`${done.join(', ')}: ${is}, should be ${should}`);
      }
      if (JSON.stringify(spend()) !== JSON.stringify(freshSpend())) expect(spend()).toEqual(freshSpend());
    }
    expect(wrong).toEqual([]);
  }, 60000);
});

it('goes on right when attacks are made again between the undos', async () => {
  const cards = [await take('attack'), await take('attack'), await take('surge'), await take('attack'), await take('attack')];
  await undo(cards[0]);
  await undo(cards[3]);
  cards.push(await take('attack'), await take('attack'));
  for (const i of [2, 5, 1, 6, 4]) {
    await undo(cards[i]);
    cards[i].kind = 'undone' as Kind;
    expect(await still()).toEqual(fits(cards.filter((c, k) => ![0, 3].includes(k) && (c.kind as string) !== 'undone')));
  }
  expect(spend()).toEqual(freshSpend());
});

it('keeps an attack the GM gave on top', async () => {
  const cards = [await take('attack'), await take('attack')];
  setSpend({ ...spend(), attacksLeft: spend().attacksLeft + 1 });
  await undo(cards[0]);
  expect(await allowed('attack')).toBe(2);
});

it('leaves the action the GM gave back when a surge spent before it is undone', async () => {
  const cards = [await take('attack'), await take('attack'), await take('surge'), await take('attack'), await take('attack')];
  await undo(cards[2]);
  const state = structuredClone(spend());
  restoreAction(state);
  setSpend(state);
  expect(await allowed('attack')).toBe(2);
  for (const i of [3, 4, 0, 1]) await undo(cards[i]);
  expect(await allowed('attack')).toBe(2);
});

describe('spending stored before', () => {
  const old = (over: Partial<TurnSpend>): TurnSpend => ({ ...freshSpend(), action: true, attacksLeft: 0, ...over });
  it('gives back a card and a turn from before attacks were counted', () => {
    const now = old({ attackActionTaken: true, attacksLeft: 1 });
    expect(withoutCardSpend(now, { as: 'attack', tookAction: { attacksLeft: 1, attackActionTaken: false } })).toEqual(freshSpend());
    expect(withoutCardSpend(old({ attackActionTaken: true }), { as: 'attack' })).toMatchObject({ action: true, attacksLeft: 1 });
    expect(withoutCardSpend(old({ attackActionTaken: true, extraActions: 0 }), { as: 'action', extraAction: true, tookAction: { attacksLeft: 1, attackActionTaken: true } }))
      .toMatchObject({ action: true, extraActions: 1, attacksLeft: 1 });
    expect(withoutCardSpend(old({}), { as: 'action', tookAction: { attacksLeft: 1, attackActionTaken: false } })).toEqual(freshSpend());
  });
});

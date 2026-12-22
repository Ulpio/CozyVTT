import type { EffectAction, EffectCondition, EffectLimit, EffectTrigger } from '../../../utils/itemEffects';
import { triggeredBy, type Moment } from '../triggers';
import type { ActiveEffect, CreatureFacts, MomentContext } from '../types';

const heal: EffectAction = { do: 'heal', amount: '5', temporary: false };
const thorns: EffectAction = { do: 'extraDamage', dice: '1d4', damageType: 'piercing' };
const poison: EffectAction = { do: 'applyCondition', condition: 'poisoned' };
const note: EffectAction = { do: 'note', text: 'Brilha' };
const creature = (over: Partial<CreatureFacts> = {}): CreatureFacts => ({ concentrating: false, conditions: [], ...over });

const active = (id: string, when: EffectTrigger, action: EffectAction, over: { if?: EffectCondition[]; limit?: EffectLimit; usesLeft?: number | null } = {}): ActiveEffect => ({
  source: { itemId: 'ring', itemName: 'Anel', effectId: id },
  effect: { id, when, if: over.if ?? [], do: action, limit: over.limit ?? { kind: 'always' } },
  usesLeft: over.usesLeft ?? null,
});
const hurt = (over: Partial<Extract<Moment, { on: 'takeDamage' }>> = {}): Moment => ({ on: 'takeDamage', damageTypes: ['fogo'], amount: 6, ...over });
const ids = (found: { now: ActiveEffect[]; ask: ActiveEffect[] }) => ({ now: found.now.map((a) => a.source.effectId), ask: found.ask.map((a) => a.source.effectId) });
const fired = (effects: ActiveEffect[], moment: Moment, ctx: Partial<MomentContext> = {}) => ids(triggeredBy(effects, moment, { self: creature(), target: creature(), ...ctx }));

describe('triggeredBy', () => {
  it('gives the effects of that moment alone, a rest by its kind', () => {
    const all = [
      active('dmg', { on: 'takeDamage' }, heal), active('kill', { on: 'kill' }, heal), active('turn', { on: 'turnStart' }, heal),
      active('short', { on: 'rest', rest: 'short' }, heal), active('long', { on: 'rest', rest: 'long' }, heal),
      active('hit', { on: 'hit', scope: 'any' }, heal), active('use', { on: 'use', cost: 'action' }, heal), active('always', { on: 'always' }, note),
    ];
    expect(fired(all, hurt())).toEqual({ now: ['dmg'], ask: [] });
    expect(fired(all, { on: 'kill' })).toEqual({ now: ['kill'], ask: [] });
    expect(fired(all, { on: 'turnStart' })).toEqual({ now: ['turn'], ask: [] });
    expect(fired(all, { on: 'rest', rest: 'short' })).toEqual({ now: ['short'], ask: [] });
    expect(fired(all, { on: 'rest', rest: 'long' })).toEqual({ now: ['long'], ask: [] });
  });

  it('fires alone only what has no limit, asks for the rest, and leaves out what has no uses left', () => {
    const when: EffectTrigger = { on: 'turnStart' };
    const charges: EffectLimit = { kind: 'charges', max: 3, recharge: 'long' };
    expect(fired([
      active('free', when, heal),
      active('charge', when, heal, { limit: charges, usesLeft: 2 }),
      active('empty', when, heal, { limit: charges, usesLeft: 0 }),
      active('turn', when, heal, { limit: { kind: 'oncePerTurn' } }),
      active('rest', when, heal, { limit: { kind: 'oncePerRest', rest: 'long' }, usesLeft: 1 }),
    ], when as Moment)).toEqual({ now: ['free'], ask: ['charge', 'turn', 'rest'] });
  });

  it('asks the damage taken for its type, in either language, and never answers to none taken', () => {
    const fire = active('fire', { on: 'takeDamage' }, heal, { if: [{ is: 'damageType', damageType: 'fire' }] });
    expect(fired([fire], hurt())).toEqual({ now: ['fire'], ask: [] });
    expect(fired([fire], hurt({ damageTypes: ['frio'] }))).toEqual({ now: [], ask: [] });
    expect(fired([fire], hurt({ damageTypes: [] }))).toEqual({ now: [], ask: [] });
    expect(fired([fire], hurt({ amount: 0 }))).toEqual({ now: [], ask: [] });
  });

  it('strikes back only on damage taken, and only when it is known who dealt it', () => {
    const on = (when: EffectTrigger) => [active('thorns', when, thorns), active('poison', when, poison), active('note', when, note), active('heal', when, heal)];
    expect(fired(on({ on: 'takeDamage' }), hurt())).toEqual({ now: ['thorns', 'poison', 'note', 'heal'], ask: [] });
    expect(fired(on({ on: 'takeDamage' }), hurt(), { target: undefined })).toEqual({ now: ['note', 'heal'], ask: [] });
    expect(fired(on({ on: 'kill' }), { on: 'kill' })).toEqual({ now: ['note', 'heal'], ask: [] });
    expect(fired(on({ on: 'turnStart' }), { on: 'turnStart' })).toEqual({ now: ['note', 'heal'], ask: [] });
  });

  it('asks its conditions of the wearer and of the other creature', () => {
    const undead = active('undead', { on: 'kill' }, heal, { if: [{ is: 'targetCreatureType', creatureType: 'undead' }] });
    const low = active('low', { on: 'kill' }, heal, { if: [{ is: 'selfHp', band: 'belowHalf' }] });
    expect(fired([undead, low], { on: 'kill' }, { target: creature({ creatureType: 'Morto-vivo Médio' }) })).toEqual({ now: ['undead'], ask: [] });
    expect(fired([undead, low], { on: 'kill' }, { self: creature({ hp: { current: 4, max: 20 } }) })).toEqual({ now: ['low'], ask: [] });
  });

  it('never gives what does nothing at a moment of its own: a bonus, a granted spell', () => {
    const spell: EffectAction = { do: 'grantSpell', spell: { bookId: 'b', slug: 's', name: 'S' }, chargeCost: 1 };
    expect(fired([active('spell', { on: 'takeDamage' }, spell), active('speed', { on: 'turnStart' }, { do: 'speed', amount: 10 })], hurt())).toEqual({ now: [], ask: [] });
  });
});

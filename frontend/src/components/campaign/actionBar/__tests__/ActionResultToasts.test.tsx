/**
 * An action's result, said in a toast while the chat is not on screen: from
 * the card this reader was sent, never more than it holds, and not twice.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render } from '@testing-library/react';
import { useGameStore } from '@/stores/gameStore';

const showToast = vi.hoisted(() => vi.fn());
const handlers = new Map<string, (data: unknown) => void>();
const socket = {
  onChatMessage: (fn: (d: unknown) => void) => { handlers.set('chat.message', fn); },
  onChatMessageUpdated: (fn: (d: unknown) => void) => { handlers.set('chat.message.updated', fn); },
  off: vi.fn(),
};
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' } }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast }) }));

import ActionResultToasts from '../ActionResultToasts';
import { expectOwnRest } from '../ownRests';

const target = (over: object) => ({ tokenId: 'g', name: 'Goblin', isCharacter: false, ...over });
const card = (targets: object[], over: object = {}) => ({ kind: 'action', actor: { tokenId: 'a', name: 'Mara' }, actionName: 'Mace', mode: 'normal', targets, ...over });
const attack = (hit: boolean, critical = false) => ({ d20s: [10], natural: 10, total: 14, hit, critical });
const arrive = (metadata: unknown, over: object = {}) => act(() => handlers.get('chat.message')!({ id: 'm1', userId: 'me', type: 'CHARACTER_ACTION', metadata, ...over }));
const change = (metadata: unknown) => act(() => handlers.get('chat.message.updated')!({ id: 'm1', metadata }));
const said = () => showToast.mock.calls.map((c) => c[0]);

beforeEach(() => {
  showToast.mockReset();
  act(() => { useGameStore.getState().setSessionTab('dice'); useGameStore.getState().setSessionShown(true); });
  render(<ActionResultToasts />);
});

describe('the result of an action while the chat is not open', () => {
  it('says a hit with its damage, a critical and a miss', () => {
    arrive(card([target({ attack: attack(true), damage: [{ total: 5, type: 'slashing', breakdown: '' }] })]));
    arrive(card([target({ attack: attack(true, true), damage: [{ total: 9, type: 'slashing', breakdown: '' }] })]));
    arrive(card([target({ attack: attack(false) })]));
    expect(said()).toEqual([
      'Mara → Goblin · Mace: Hit, 5 slashing',
      'Mara → Goblin · Mace: Critical!, 9 slashing',
      'Mara → Goblin · Mace: Miss',
    ]);
  });

  it('says a healing, and names each target where there are several', () => {
    arrive(card([target({ healing: 4 })]));
    arrive(card([target({ save: { status: 'rolled', success: false, ability: 'dex', dc: 13 }, damage: [{ total: 8, type: 'fire', breakdown: '' }] }), target({ tokenId: 'o', name: 'Orc', save: { status: 'rolled', success: true, ability: 'dex', dc: 13 } })]));
    expect(said()[0]).toBe('Mara → Goblin · Mace: Heals 4');
    expect(said()[1]).toBe('Mara → Goblin, Orc · Mace: Goblin: failed, 8 fire; Orc: saved');
  });

  it("keeps a masked name masked, and says nothing of what only a GM's card holds", () => {
    arrive(card([{ tokenId: 'x', maskedName: 'something', isCharacter: false, attack: attack(true), damage: [{ total: 3, breakdown: '' }], ac: 15, hpAfter: 2, hpMax: 9 }]));
    expect(said()).toEqual(['Mara → Something · Mace: Hit, 3']);
  });

  it('says a save card waits, then its result once, when the last save is rolled', () => {
    const pending = target({ save: { status: 'pending', ability: 'dex', dc: 13 } });
    arrive(card([pending], { pendingSaves: 1 }));
    expect(said()).toEqual(['Mara → Goblin · Mace: Waiting for 1 save']);
    const rolled = card([target({ save: { status: 'rolled', success: false, ability: 'dex', dc: 13 }, damage: [{ total: 8, type: 'fire', breakdown: '' }] })], { pendingSaves: 0 });
    change(rolled);
    change(rolled);
    expect(said().slice(1)).toEqual(['Mara → Goblin · Mace: failed, 8 fire']);
  });

  it('says nothing while the chat is open, nor for a message that is no action', () => {
    arrive(undefined);
    arrive({ kind: 'concentration' });
    act(() => { useGameStore.getState().setSessionTab('chat'); });
    arrive(card([target({ attack: attack(true) })]));
    expect(showToast).not.toHaveBeenCalled();
  });

  it('says it with the chat open on older messages, where the card lands out of sight', () => {
    act(() => { useGameStore.getState().setSessionTab('chat'); useGameStore.getState().setChatFollowing(false); });
    arrive(card([target({ attack: attack(true) })]));
    expect(showToast).toHaveBeenCalledTimes(1);
    act(() => { useGameStore.getState().setChatFollowing(true); });
  });

  it("says it with the Chat tab chosen but its panel closed", () => {
    act(() => { useGameStore.getState().setSessionTab('chat'); useGameStore.getState().setSessionShown(false); });
    arrive(card([target({ attack: attack(false) })]));
    expect(showToast).toHaveBeenCalledTimes(1);
  });

  it('leaves an undone target out, and says nothing when none is left', () => {
    const waiting = (tokenId: string, name: string, over: object = {}) => target({ tokenId, name, save: { status: 'pending', ability: 'dex', dc: 13 }, ...over });
    const undoneAt = '2026-01-01T00:00:00Z';
    arrive(card([waiting('g', 'Goblin')], { pendingSaves: 1 }));
    showToast.mockReset();
    change(card([waiting('g', 'Goblin', { undoneAt })], { pendingSaves: 0 }));
    expect(showToast).not.toHaveBeenCalled();

    arrive(card([waiting('g', 'Goblin'), waiting('o', 'Orc')], { pendingSaves: 2 }));
    showToast.mockReset();
    change(card([target({ save: { status: 'rolled', success: true, ability: 'dex', dc: 13 } }), waiting('o', 'Orc', { undoneAt })], { pendingSaves: 0 }));
    expect(said()).toEqual(['Mara → Goblin · Mace: saved']);
  });

  it('leaves a rest to the rest buttons where they took it, whichever of the card and the answer comes first', () => {
    const rest = card([], { actionName: 'Descanso longo' });
    const first = expectOwnRest();
    arrive(rest, { id: 'r1' });
    first('r1');
    const second = expectOwnRest();
    second('r2');
    arrive(rest, { id: 'r2' });
    expect(showToast).not.toHaveBeenCalled();
    // A refused rest leaves nothing expected; the initiative panel's party rest is said.
    expectOwnRest()(undefined);
    arrive(rest, { id: 'r3' });
    arrive(rest, { id: 'r4', userId: 'other' });
    expect(said()).toEqual(['Mara · Descanso longo', 'Mara · Descanso longo']);
  });
});

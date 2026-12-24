import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({ resolve: vi.fn() }));
vi.mock('@/services/actions.service', () => ({ actionsService: { resolve: h.resolve, list: vi.fn(), undo: vi.fn(), concentration: vi.fn() } }));

import { useActionStore, targetsNeeded, sentWhenPicked, waitsForTarget, PICK_EVERY_RAY } from '../actionStore';
import { useGameStore } from '../gameStore';
import type { ActionOption } from '@/types/actions';

const sword: ActionOption = { id: 'weapon:sword', name: 'Sword', group: 'attack', resolution: 'attack', cost: 'action', reach: { kind: 'feet', normal: 5 }, grips: ['one', 'two'] };
const light: ActionOption = { id: 'spell:light', name: 'Light', group: 'spell', resolution: 'cast', cost: 'action', reach: { kind: 'self' } };

beforeEach(() => {
  h.resolve.mockReset().mockResolvedValue({ ok: true, messageId: 'm1' });
  useActionStore.setState({ pending: null, mode: 'normal', concentrationConfirm: null, lastError: null });
  useGameStore.setState({ tokensMapId: 'map-1' } as never);
});

describe('actionStore', () => {
  it('begin then cancel clears pending', () => {
    useActionStore.getState().begin({ actorTokenId: 'a', option: sword });
    expect(useActionStore.getState().pending?.option.id).toBe('weapon:sword');
    useActionStore.getState().cancel();
    expect(useActionStore.getState().pending).toBeNull();
  });

  it('resolvePending sends exactly the allowed keys and clears pending', async () => {
    useActionStore.getState().begin({ actorTokenId: 'a', option: sword, slotLevel: 2, grip: 'two' });
    useActionStore.getState().setMode('advantage');
    const result = await useActionStore.getState().resolvePending('t1');
    expect(h.resolve).toHaveBeenCalledWith({
      mapId: 'map-1', actorTokenId: 'a', actionId: 'weapon:sword', targetTokenId: 't1', mode: 'advantage', slotLevel: 2, grip: 'two',
    });
    expect(result.ok).toBe(true);
    expect(useActionStore.getState().pending).toBeNull();
  });

  it('a self action resolves at once on begin, with no target', async () => {
    useActionStore.getState().begin({ actorTokenId: 'a', option: light });
    await vi.waitFor(() => expect(h.resolve).toHaveBeenCalledTimes(1));
    expect(h.resolve.mock.calls[0][0].targetTokenId).toBeUndefined();
    expect(useActionStore.getState().pending).toBeNull();
  });

  it('a refusal is recorded for the toast and pending clears', async () => {
    h.resolve.mockResolvedValue({ ok: false, error: 'Out of range' });
    useActionStore.getState().begin({ actorTokenId: 'a', option: sword });
    const r = await useActionStore.getState().resolvePending('t1');
    expect(r).toEqual({ ok: false, error: 'Out of range', code: undefined });
    expect(useActionStore.getState().pending).not.toBeNull();
    expect(useActionStore.getState().lastError?.message).toBe('Out of range');
  });

  it('needs-concentration-confirm keeps the request pending-confirm, and confirm resends with replaceConcentration', async () => {
    h.resolve.mockResolvedValueOnce({ ok: false, error: 'Concentrating', code: 'needs-concentration-confirm' });
    useActionStore.getState().begin({ actorTokenId: 'a', option: sword });
    await useActionStore.getState().resolvePending('t1');
    const confirm = useActionStore.getState().concentrationConfirm;
    expect(confirm?.targetTokenId).toBe('t1');
    expect(useActionStore.getState().lastError).toBeNull();

    h.resolve.mockResolvedValueOnce({ ok: true, messageId: 'm2' });
    await useActionStore.getState().confirmConcentration();
    expect(h.resolve).toHaveBeenLastCalledWith(expect.objectContaining({ replaceConcentration: true, targetTokenId: 't1', actionId: 'weapon:sword' }));
    expect(useActionStore.getState().concentrationConfirm).toBeNull();
  });

  it('cancel clears a concentration confirm', async () => {
    h.resolve.mockResolvedValueOnce({ ok: false, error: 'x', code: 'needs-concentration-confirm' });
    useActionStore.getState().begin({ actorTokenId: 'a', option: sword });
    await useActionStore.getState().resolvePending('t1');
    useActionStore.getState().cancel();
    expect(useActionStore.getState().concentrationConfirm).toBeNull();
  });
});

const scorchingRay: ActionOption = {
  id: 'spell:scorching-ray', name: 'Scorching Ray', group: 'spell', resolution: 'attack', cost: 'action', spellLevel: 2,
  reach: { kind: 'feet', normal: 120 }, targeting: { kind: 'multi', count: 3, perSlot: 1, distinct: false },
};
const holdPerson: ActionOption = {
  id: 'spell:hold-person', name: 'Hold Person', group: 'spell', resolution: 'save', cost: 'action', spellLevel: 2, saveAbility: 'wis',
  reach: { kind: 'feet', normal: 60 }, targeting: { kind: 'multi', count: 1, perSlot: 1, distinct: true },
};
const burningHands: ActionOption = {
  id: 'spell:burning-hands', name: 'Burning Hands', group: 'spell', resolution: 'save', cost: 'action', spellLevel: 1, saveAbility: 'dex',
  reach: { kind: 'self' }, targeting: { kind: 'area', area: { shape: 'cone', sizeFt: 15 }, origin: 'self' },
};
const fireball: ActionOption = {
  id: 'spell:fireball', name: 'Fireball', group: 'spell', resolution: 'save', cost: 'action', spellLevel: 3, saveAbility: 'dex',
  reach: { kind: 'feet', normal: 150 }, targeting: { kind: 'area', area: { shape: 'sphere', sizeFt: 20 }, origin: 'point', rangeFeet: 150 },
};

describe('actionStore: several targets', () => {
  it('a Scorching Ray at slot 3 needs 4 picks and sends them, a repeat included', async () => {
    const store = useActionStore.getState();
    store.begin({ actorTokenId: 'a', option: scorchingRay, slotLevel: 3 });
    expect(targetsNeeded(useActionStore.getState().pending!)).toBe(4);
    for (const id of ['t1', 't2', 't1']) store.pickTarget(id);
    expect(h.resolve).not.toHaveBeenCalled();

    const early = await store.confirmPending();
    expect(early.ok).toBe(false);
    expect(h.resolve).not.toHaveBeenCalled();
    expect(useActionStore.getState().lastError?.message).toBe(PICK_EVERY_RAY);

    store.pickTarget('t3');
    store.pickTarget('t4'); // a fifth ray is not there to aim
    expect(useActionStore.getState().pending?.picked).toEqual(['t1', 't2', 't1', 't3']);
    const sent = await store.confirmPending();
    expect(sent.ok).toBe(true);
    expect(h.resolve).toHaveBeenCalledWith({
      mapId: 'map-1', actorTokenId: 'a', actionId: 'spell:scorching-ray', targetTokenIds: ['t1', 't2', 't1', 't3'], mode: 'normal', slotLevel: 3,
    });
    expect(useActionStore.getState().pending).toBeNull();
  });

  it('Hold Person picks different creatures: a second click on one takes it off', async () => {
    const store = useActionStore.getState();
    store.begin({ actorTokenId: 'a', option: holdPerson, slotLevel: 4 });
    expect(targetsNeeded(useActionStore.getState().pending!)).toBe(3);
    store.pickTarget('t1');
    store.pickTarget('t2');
    store.pickTarget('t1');
    expect(useActionStore.getState().pending?.picked).toEqual(['t2']);
    await store.confirmPending();
    expect(h.resolve.mock.calls[0][0].targetTokenIds).toEqual(['t2']);
  });

  it('a multi pick sends one to the count, never none', async () => {
    const store = useActionStore.getState();
    store.begin({ actorTokenId: 'a', option: holdPerson, slotLevel: 2 });
    expect((await store.confirmPending()).ok).toBe(false);
    expect(h.resolve).not.toHaveBeenCalled();
  });

  it('the last pick can be taken back', () => {
    const store = useActionStore.getState();
    store.begin({ actorTokenId: 'a', option: scorchingRay, slotLevel: 2 });
    store.pickTarget('t1');
    store.pickTarget('t2');
    store.unpickLast();
    expect(useActionStore.getState().pending?.picked).toEqual(['t1']);
  });
});

describe('actionStore: areas', () => {
  it('a self area waits to be aimed instead of resolving at once', () => {
    useActionStore.getState().begin({ actorTokenId: 'a', option: burningHands, slotLevel: 1 });
    expect(h.resolve).not.toHaveBeenCalled();
    expect(useActionStore.getState().pending?.area).toBeNull();
  });

  it('a cone from the caster sends where it is aimed and no target ids', async () => {
    const store = useActionStore.getState();
    store.begin({ actorTokenId: 'a', option: burningHands, slotLevel: 1 });
    await store.placeArea({ x: 300, y: 125 });
    expect(h.resolve).toHaveBeenCalledWith({
      mapId: 'map-1', actorTokenId: 'a', actionId: 'spell:burning-hands', area: { anchor: { x: 300, y: 125 }, aim: { x: 300, y: 125 } }, mode: 'normal', slotLevel: 1,
    });
  });

  it('a sphere at a point is aimed (a tap), then confirmed', async () => {
    const store = useActionStore.getState();
    store.begin({ actorTokenId: 'a', option: fireball, slotLevel: 3 });
    expect((await store.confirmPending()).ok).toBe(false); // nothing aimed yet
    store.setAreaAim({ x: 510, y: 520 });
    expect(useActionStore.getState().pending?.area).toEqual({ anchor: { x: 510, y: 520 } });
    expect(h.resolve).not.toHaveBeenCalled();
    await store.confirmPending();
    const request = h.resolve.mock.calls[0][0];
    expect(request.area).toEqual({ anchor: { x: 510, y: 520 } });
    expect(request.targetTokenIds).toBeUndefined();
    expect(request.targetTokenId).toBeUndefined();
  });

  it('a refused area keeps the aim, to try another spot', async () => {
    h.resolve.mockResolvedValue({ ok: false, error: 'Out of range' });
    const store = useActionStore.getState();
    store.begin({ actorTokenId: 'a', option: burningHands, slotLevel: 1 });
    await store.placeArea({ x: 300, y: 125 });
    expect(useActionStore.getState().pending?.option.id).toBe('spell:burning-hands');
  });
});

describe('actionStore: an area around the caster', () => {
  const aura: ActionOption = {
    id: 'spell:aura', name: 'Aura', group: 'spell', resolution: 'save', cost: 'action', spellLevel: 1, saveAbility: 'con',
    reach: { kind: 'self' }, targeting: { kind: 'area', area: { shape: 'sphere', sizeFt: 10 }, origin: 'self' },
  };

  it('is aimed from the start, so confirming sends it at once', async () => {
    const store = useActionStore.getState();
    store.begin({ actorTokenId: 'a', option: aura, slotLevel: 1 });
    expect(h.resolve).not.toHaveBeenCalled();
    expect(useActionStore.getState().pending?.area).not.toBeNull();
    expect((await store.confirmPending()).ok).toBe(true);
    expect(h.resolve.mock.calls[0][0].area).toBeDefined();
  });
});

describe('actionStore: riders and amounts', () => {
  it('sends the riders and the amount it was begun with, and nothing when there are none', async () => {
    useActionStore.getState().begin({ actorTokenId: 'a', option: sword, riders: [{ featureId: 'f1' }, { featureId: 'f2', slotLevel: 2 }] });
    await useActionStore.getState().resolvePending('t1');
    expect(h.resolve.mock.calls[0][0].riders).toEqual([{ featureId: 'f1' }, { featureId: 'f2', slotLevel: 2 }]);
    h.resolve.mockClear();
    useActionStore.getState().begin({ actorTokenId: 'a', option: sword });
    await useActionStore.getState().resolvePending('t1');
    expect(h.resolve.mock.calls[0][0]).not.toHaveProperty('riders');
  });

  it('setRider turns a rider on or off while the pick waits', () => {
    useActionStore.getState().begin({ actorTokenId: 'a', option: sword });
    useActionStore.getState().setRider({ featureId: 'f1' }, true);
    useActionStore.getState().setRider({ featureId: 'f2', slotLevel: 3 }, true);
    useActionStore.getState().setRider({ featureId: 'f1' }, false);
    expect(useActionStore.getState().pending?.riders).toEqual([{ featureId: 'f2', slotLevel: 3 }]);
  });

  it('a feature with no reach resolves at once; a chosen amount rides along', async () => {
    const feature: ActionOption = { id: 'feature:b/x/y', name: 'Y', group: 'feature', resolution: 'feature', cost: 'bonus' };
    useActionStore.getState().begin({ actorTokenId: 'a', option: feature, amount: 3 });
    await vi.waitFor(() => expect(h.resolve).toHaveBeenCalledTimes(1));
    expect(h.resolve.mock.calls[0][0]).toMatchObject({ actionId: 'feature:b/x/y', amount: 3 });
  });

  it('asks to end a state that runs, and only then', async () => {
    const rage: ActionOption = { id: 'feature:b/x/rage', name: 'Rage', group: 'feature', resolution: 'feature', cost: 'bonus' };
    useActionStore.getState().begin({ actorTokenId: 'a', option: rage });
    await vi.waitFor(() => expect(h.resolve).toHaveBeenCalledTimes(1));
    expect(h.resolve.mock.calls[0][0]).not.toHaveProperty('end');
    useActionStore.getState().begin({ actorTokenId: 'a', option: { ...rage, active: true } });
    await vi.waitFor(() => expect(h.resolve).toHaveBeenCalledTimes(2));
    expect(h.resolve.mock.calls[1][0]).toMatchObject({ actionId: 'feature:b/x/rage', end: true });
  });

  it('unarmed strikes take one target per strike, repeats allowed', async () => {
    const flurry: ActionOption = { id: 'feature:b/m/f', name: 'Flurry', group: 'feature', resolution: 'feature', cost: 'bonus', reach: { kind: 'touch' }, targeting: { kind: 'multi', count: 2, distinct: false } };
    useActionStore.getState().begin({ actorTokenId: 'a', option: flurry });
    useActionStore.getState().pickTarget('t1');
    useActionStore.getState().pickTarget('t1');
    await useActionStore.getState().confirmPending();
    expect(h.resolve.mock.calls[0][0].targetTokenIds).toEqual(['t1', 't1']);
  });

  it('an item that is aimed at nobody is sent as it is picked; one with a reach waits for its target', async () => {
    const lamp: ActionOption = { id: 'item-use:l:action', name: 'Lamp', group: 'items', resolution: 'item', cost: 'action' };
    expect(waitsForTarget(lamp)).toBe(false);
    useActionStore.getState().begin({ actorTokenId: 'a', option: lamp });
    await vi.waitFor(() => expect(h.resolve).toHaveBeenCalledTimes(1));
    expect(h.resolve.mock.calls[0][0]).toMatchObject({ actionId: 'item-use:l:action' });
    expect(h.resolve.mock.calls[0][0]).not.toHaveProperty('targetTokenId');

    const potion: ActionOption = { ...lamp, id: 'item-use:p:action', reach: { kind: 'touch' } };
    expect(waitsForTarget(potion)).toBe(true);
    useActionStore.getState().begin({ actorTokenId: 'a', option: potion });
    expect(useActionStore.getState().pending?.option.id).toBe('item-use:p:action');
    expect(h.resolve).toHaveBeenCalledTimes(1);
  });
});

describe('actionStore: a pick made while a request is out', () => {
  const surge: ActionOption = { id: 'feature:surge', name: 'Surge', group: 'feature', resolution: 'feature', cost: 'none' };
  const store = () => useActionStore.getState();
  /** The sword sent, with its answer to be given. */
  function swordOut() {
    let answer = (_: unknown) => undefined as void;
    h.resolve.mockReturnValueOnce(new Promise((r) => { answer = r; }));
    store().begin({ actorTokenId: 'a1', option: sword });
    const sent = store().resolvePending('g1');
    return { sent, answer };
  }

  it.each([
    ['succeeds', { ok: true }],
    ['is refused', { ok: false, error: 'Out of range' }],
    ['asks about concentration', { ok: false, code: 'needs-concentration-confirm' }],
  ])('stays when the first %s', async (_, ack) => {
    const { sent, answer } = swordOut();
    store().begin({ actorTokenId: 'a1', option: { ...sword, id: 'weapon:axe' } });
    answer(ack);
    await sent;
    expect(store().pending?.option.id).toBe('weapon:axe');
  });

  it('is still cleared when only its choices changed on the way', async () => {
    const { sent, answer } = swordOut();
    store().setItemEffect('flame', true);
    answer({ ok: true });
    await sent;
    expect(store().pending).toBeNull();
  });

  it('is refused aloud, and let go, when it would be sent as it is picked', async () => {
    const { sent, answer } = swordOut();
    store().begin({ actorTokenId: 'a1', option: surge });
    expect(store().lastError?.message).toBe('Busy');
    expect(store().pending).toBeNull();
    expect(h.resolve).toHaveBeenCalledTimes(1);
    answer({ ok: true });
    await sent;
  });

  it('says nothing of the second press of a double click', async () => {
    const { sent, answer } = swordOut();
    await store().resolvePending('g1');
    expect(store().lastError).toBeNull();
    answer({ ok: true });
    await sent;

    let done = (_: unknown) => undefined as void;
    h.resolve.mockReturnValueOnce(new Promise((r) => { done = r; }));
    store().begin({ actorTokenId: 'a1', option: surge });
    store().begin({ actorTokenId: 'a1', option: surge });
    expect(store().lastError).toBeNull();
    expect(store().pending).toBeNull();
    done({ ok: true });
    await new Promise((r) => setTimeout(r, 0));
    expect(h.resolve).toHaveBeenCalledTimes(2);
  });

  it('is left alone by the answer to an earlier concentration question', async () => {
    h.resolve.mockResolvedValueOnce({ ok: false, code: 'needs-concentration-confirm' });
    store().begin({ actorTokenId: 'a1', option: sword });
    await store().resolvePending('g1');
    let answer = (_: unknown) => undefined as void;
    h.resolve.mockReturnValueOnce(new Promise((r) => { answer = r; }));
    const sent = store().confirmConcentration();
    store().begin({ actorTokenId: 'a1', option: sword });
    answer({ ok: true });
    await sent;
    expect(store().pending?.option.id).toBe(sword.id);
  });
});

describe('a spell cast on someone, with nothing to roll', () => {
  const faith: ActionOption = { id: 'spell:faith', name: 'Shield of Faith', group: 'spell', resolution: 'cast', cost: 'bonus', reach: { kind: 'feet', normal: 60 }, targeting: { kind: 'single' } };

  it('waits for its target, unlike one that names none', () => {
    expect(sentWhenPicked(faith)).toBe(false);
    expect(waitsForTarget(faith)).toBe(true);
    expect(sentWhenPicked({ ...faith, targeting: undefined })).toBe(true);
  });
});

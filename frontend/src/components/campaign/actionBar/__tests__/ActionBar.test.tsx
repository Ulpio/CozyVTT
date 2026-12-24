/**
 * The action bar: whose it is, what it offers, and what pressing a button
 * does. The server is stood in for by `h.options` (what it lists per actor).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useGameStore } from '@/stores/gameStore';
import { useActionStore } from '@/stores/actionStore';
import { inPortuguese } from '@/test/inPortuguese';
import { MAP_FOCUS_ID } from '@/utils/focusMap';
import { h, token, longsword, fireBolt, magicMissile, scimitar, shortbow, fireBreath, rage, healingWord, sneakAttack, divineSmite, combatTurn } from './barHarness';

vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({
    userRole: h.role,
    campaign: { id: 'camp-1', gameSystem: h.gameSystem, detailLevel: h.detailLevel, characters: h.characters },
    currentMap: { id: 'map-1' },
  }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: h.userId } }) }));
vi.mock('@/services/actions.service', () => ({
  actionsService: {
    list: (...a: unknown[]) => h.list(...a),
    resolve: vi.fn(async () => ({ ok: true })),
    recharge: (...a: unknown[]) => h.recharge(...a),
    rechargeReset: (...a: unknown[]) => h.rechargeReset(...a),
  },
}));
vi.mock('@/services/api', () => ({ api: { getCharacter: (id: string) => h.getCharacter(id), getEffectiveSheet: (id: string) => h.getEffectiveSheet(id), getCampaignItem: (c: string, id: string) => h.getCampaignItem(c, id) } }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: () => undefined }) }));
// What leaves for the server: `h.roll` a dice.roll, `sentCheck` a check.roll.
const sentCheck = vi.hoisted(() => vi.fn());
vi.mock('@/services/socket', () => ({
  default: {
    rollDice: (...a: unknown[]) => h.roll(...a),
    rollCheck: (...a: unknown[]) => sentCheck(...a),
    equipItem: (...a: unknown[]) => h.equip(...a),
    on: (e: string, fn: (d: unknown) => void) => { (h.handlers.get(e) ?? h.handlers.set(e, new Set()).get(e)!).add(fn); },
    off: (e: string, fn: (d: unknown) => void) => { h.handlers.get(e)?.delete(fn); },
  },
}));

import ActionBar from '../ActionBar';

const fighterSheet = {
  id: 'c-fighter', gameSystem: 'FIFTH_EDITION', name: 'Brienne', updatedAt: '1',
  data: {
    armorClass: 18, level: 5, hp: { current: 40, maximum: 44, temporary: 0 },
    stats: { strength: { score: 16, modifier: 3 } },
    skills: { athletics: { proficient: true, bonus: 6 } },
    inventory: [{ name: 'Longsword' }, { name: 'Rope' }],
  },
};
const wizardSheet = {
  id: 'c-wizard', gameSystem: 'FIFTH_EDITION', name: 'Merlo', updatedAt: '1',
  data: {
    armorClass: 12, level: 5, hp: { current: 20, maximum: 20, temporary: 0 },
    spellcasting: { slots: { '1': { total: 4, expended: 0 }, '2': { total: 3, expended: 3 }, '3': { total: 2, expended: 0 } } },
  },
};

function seed() {
  h.role = 'PLAYER';
  h.gameSystem = 'FIFTH_EDITION';
  h.userId = 'u1';
  h.characters = [{ id: 'c-fighter', userId: 'u1', name: 'Brienne' }, { id: 'c-wizard', userId: 'u2', name: 'Merlo' }];
  h.options = { 'tok-fighter': [longsword], 'tok-wizard': [fireBolt, magicMissile], goblin: [scimitar, shortbow] };
  h.sheets = { 'c-fighter': fighterSheet, 'c-wizard': wizardSheet };
  h.list.mockImplementation(async (_map: string, actor: string) => ({ options: h.options[actor] ?? [], ...(h.combat ? { combat: h.combat } : {}) }));
  h.getCharacter.mockImplementation(async (id: string) => ({ character: h.sheets[id] }));
  h.combat = undefined;
  h.roll.mockReset();
  h.recharge.mockReset();
  h.rechargeReset.mockReset();
  h.equip.mockReset();
  h.equip.mockResolvedValue({ ok: true });
  h.detailLevel = 'FAITHFUL';
  h.roll.mockResolvedValue({ ok: true, id: 'r' });
  sentCheck.mockReset().mockResolvedValue({ ok: true, id: 'r' });
  h.handlers.clear();
  window.localStorage.clear();
  act(() => {
    useActionStore.setState({ pending: null, mode: 'normal', concentrationConfirm: null, lastError: null });
    useGameStore.getState().clearGameState();
    useGameStore.getState().setTokens([
      token({ id: 'tok-fighter', characterId: 'c-fighter', name: 'Brienne', type: 'PC' as never }),
      token({ id: 'tok-wizard', characterId: 'c-wizard', name: 'Merlo', type: 'PC' as never }),
      token({ id: 'goblin', name: 'Goblin', hp: { current: 7, max: 7, temp: 0 }, statBlock: { ac: 15 } as never }),
    ], 'map-1');
  });
}

beforeEach(() => { cleanup(); seed(); });

describe('the bar passing to another of the player\'s characters', () => {
  const layOnHands = { id: 'feature:book/paladino/maos', name: 'Lay on Hands', group: 'feature', resolution: 'feature', cost: 'action', uses: { left: 7, max: 10 }, chosenAmount: true, reach: { kind: 'touch' } } as never;
  const turnOf = (tokenId: string) => act(async () => {
    useGameStore.getState().setCombatState({ active: true, round: 1, currentTokenId: tokenId, combatants: [] } as never);
  });
  beforeEach(async () => {
    h.characters = h.characters.map((c) => ({ ...c, userId: 'u1' }));
    h.options['tok-wizard'] = [{ ...longsword, name: 'Greatsword' }, layOnHands];
    h.options['tok-fighter'] = [longsword, layOnHands];
    await turnOf('tok-fighter');
    render(<ActionBar />);
    await screen.findByRole('button', { name: 'Longsword' });
  });

  it('drops the grip question left open', async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Longsword' }));
    expect(screen.getByRole('button', { name: 'Two hands' })).toBeInTheDocument();
    await turnOf('tok-wizard');
    await screen.findByRole('button', { name: 'Greatsword' });
    expect(screen.queryByRole('button', { name: 'Two hands' })).toBeNull();
    await turnOf('tok-fighter');
    await screen.findByRole('button', { name: 'Longsword' });
    expect(screen.queryByRole('button', { name: 'Two hands' })).toBeNull();
  });

  it('closes the menu, with what it was asking', async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Features' }));
    fireEvent.click(await screen.findByRole('button', { name: /Lay on Hands/ }));
    expect(screen.getByRole('group', { name: /How much/ })).toBeInTheDocument();
    await turnOf('tok-wizard');
    await screen.findByRole('button', { name: 'Greatsword' });
    expect(screen.queryByRole('group', { name: /How much/ })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Features' })).toBeNull();
  });

  it('stays with the one whose attack is waiting for its target', async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Longsword' }));
    fireEvent.click(screen.getByRole('button', { name: 'Two hands' }));
    await turnOf('tok-wizard');
    expect(useActionStore.getState().pending).toMatchObject({ actorTokenId: 'tok-fighter', grip: 'two' });
    expect(screen.getByRole('button', { name: 'Longsword' })).toBeInTheDocument();
  });
});

describe('the action bar for a player', () => {
  it("shows the fighter's Longsword, and pressing it asks which grip, then begins targeting", async () => {
    render(<ActionBar />);
    const button = await screen.findByRole('button', { name: 'Longsword' });
    fireEvent.click(button);
    fireEvent.click(await screen.findByRole('button', { name: 'Two hands' }));
    const pending = useActionStore.getState().pending;
    expect(pending?.option.id).toBe('attack:0');
    expect(pending?.actorTokenId).toBe('tok-fighter');
    expect(pending?.grip).toBe('two');
  });

  it('says there is nothing to do only once the server has answered', async () => {
    let answer: (v: unknown) => void = () => {};
    h.list.mockReturnValue(new Promise((r) => { answer = r; }));
    render(<ActionBar />);
    await screen.findByText(/HP 40/);
    expect(screen.queryByText('Nothing to do with this token.')).toBeNull();
    await act(async () => { answer({ options: [] }); });
    expect(screen.getByText('Nothing to do with this token.')).toBeInTheDocument();
  });

  it("shows the actor's own HP and AC on the left", async () => {
    render(<ActionBar />);
    await screen.findByRole('button', { name: 'Longsword' });
    await waitFor(() => expect(screen.getByText(/AC 18/)).toBeInTheDocument());
    expect(screen.getByText(/HP 40\/44/)).toBeInTheDocument();
  });

  it('sends a check with the bar\'s advantage mode applied', async () => {
    render(<ActionBar />);
    await screen.findByRole('button', { name: 'Longsword' });
    fireEvent.click(screen.getByRole('radio', { name: 'Advantage' }));
    fireEvent.click(screen.getByRole('button', { name: 'Checks' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Athletics/ }));
    await waitFor(() => expect(sentCheck).toHaveBeenCalled());
    // The mode is asked for; the server names the one it rolls.
    expect(sentCheck.mock.calls).toEqual([[{
      characterId: 'c-fighter', check: { kind: 'skill', skill: 'athletics' }, mode: 'advantage', purpose: 'Athletics Check',
      token: { tokenId: 'tok-fighter', mapId: 'map-1' },
    }]]);
    expect(h.roll).not.toHaveBeenCalled();
  });

  it.each([
    ['renamed', { name: 'Guarda' }],
    ['obscured', { obscured: true }],
  ])("sends the token of the GM's check for a %s token, and no name", async (_what, over) => {
    h.role = 'GM';
    h.userId = 'gm';
    act(() => { useGameStore.getState().setTokens([token({ id: 'tok-fighter', characterId: 'c-fighter', name: 'Brienne', ...over } as never)], 'map-1'); });
    render(<ActionBar />);
    act(() => { useGameStore.getState().selectToken('tok-fighter'); });
    await screen.findByText(/HP 40/);
    fireEvent.click(await screen.findByRole('button', { name: 'Checks' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Athletics/ }));
    expect(sentCheck.mock.calls).toEqual([[{
      characterId: 'c-fighter', check: { kind: 'skill', skill: 'athletics' }, mode: 'normal', purpose: 'Athletics Check',
      token: { tokenId: 'tok-fighter', mapId: 'map-1' },
    }]]);
  });

  it('asks before a heal of oneself with nothing to heal, and not when wounded', async () => {
    const wind = { id: 'feature:second-wind', name: 'Second Wind', group: 'feature', resolution: 'heal', cost: 'bonus', reach: { kind: 'self' } } as never;
    h.options['tok-fighter'] = [wind];
    const sent = vi.spyOn(useActionStore.getState(), 'resolvePending');
    act(() => { useActionStore.setState({ resolvePending: sent as never, healAsk: null }); });
    const first = render(<ActionBar />);
    await screen.findByText(/HP 40\/44/);
    fireEvent.click(await screen.findByRole('button', { name: 'Features' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Second Wind/ }));
    expect(useActionStore.getState().healAsk).toBeNull();
    expect(sent).toHaveBeenCalledTimes(1);
    first.unmount();
    sent.mockClear();
    act(() => { useActionStore.setState({ pending: null }); });
    h.sheets['c-fighter'] = { ...fighterSheet, data: { ...fighterSheet.data, hp: { current: 44, maximum: 44, temporary: 0 } } };
    render(<ActionBar />);
    await screen.findByText(/HP 44\/44/);
    fireEvent.click(await screen.findByRole('button', { name: 'Features' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Second Wind/ }));
    expect(sent).not.toHaveBeenCalled();
    expect(useActionStore.getState().healAsk?.why).toBe('full');
    act(() => { useActionStore.getState().cancel(); });
  });

  it('has no bar when the player has no token on this map', () => {
    h.characters = [{ id: 'c-wizard', userId: 'u2', name: 'Merlo' }];
    const { container } = render(<ActionBar />);
    expect(container).toBeEmptyDOMElement();
  });

  it('has no bar outside a 5e campaign', () => {
    h.gameSystem = 'FANTASY_D20';
    const { container } = render(<ActionBar />);
    expect(container).toBeEmptyDOMElement();
  });

  it('has no bar for a spectator', () => {
    h.role = 'SPECTATOR';
    const { container } = render(<ActionBar />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('the spell menu', () => {
  beforeEach(() => { h.userId = 'u2'; });

  it('lists cantrips first, and circle 1 as 4/4', async () => {
    render(<ActionBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Spells' }));
    const panel = await screen.findByRole('group', { name: 'Spells' });
    const headings = within(panel).getAllByRole('heading').map((x) => x.textContent);
    expect(headings[0]).toMatch(/Cantrips/);
    expect(headings[1]).toMatch(/Circle 1.*4\/4/);
    expect(headings.some((x) => /Circle 2.*0\/3/.test(x ?? ''))).toBe(true);
  });

  it('asks the circle for a leveled spell, with an empty circle disabled', async () => {
    render(<ActionBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Spells' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Magic Missile' }));
    expect(screen.getByRole('button', { name: /Circle 2/ })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: /Circle 2/ })).toHaveAttribute('title', 'No spell slot left');
    expect(screen.getByRole('button', { name: /Circle 3/ })).toBeEnabled();
  });

  it('disables leveled spells while the slots are unknown, keeping cantrips', async () => {
    h.sheets = { ...h.sheets, 'c-wizard': { ...wizardSheet, data: { ...wizardSheet.data, spellcasting: {} } } };
    render(<ActionBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Spells' }));
    expect(await screen.findByRole('button', { name: 'Magic Missile' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: /^Fire Bolt/ })).toBeEnabled();
  });

  it('casts at once, with no target, in the circle chosen', async () => {
    const { actionsService } = await import('@/services/actions.service');
    render(<ActionBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Spells' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Magic Missile' }));
    fireEvent.click(screen.getByRole('button', { name: /Circle 3/ }));
    await waitFor(() => expect(actionsService.resolve).toHaveBeenCalled());
    expect(vi.mocked(actionsService.resolve).mock.calls[0][0]).toMatchObject({ actionId: 'spell:magic-missile', slotLevel: 3, actorTokenId: 'tok-wizard' });
    expect(useActionStore.getState().pending).toBeNull();
  });
});

describe('the action bar for the GM', () => {
  beforeEach(() => { h.role = 'GM'; h.userId = 'gm'; });

  it('has no bar with nothing selected', () => {
    const { container } = render(<ActionBar />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the selected goblin's Scimitar and Shortbow, and its own HP and AC", async () => {
    act(() => { useGameStore.getState().selectToken('goblin'); });
    render(<ActionBar />);
    expect(await screen.findByRole('button', { name: /Scimitar/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Shortbow/ })).toBeInTheDocument();
    expect(screen.getByText(/HP 7\/7/)).toBeInTheDocument();
    expect(screen.getByText(/AC 15/)).toBeInTheDocument();
  });

  it('shows a spent recharge as Roll recharge, which rolls it rather than acting', async () => {
    h.options.goblin = [scimitar, fireBreath];
    h.recharge.mockResolvedValue({ ok: true, recharged: false, d6: 2 });
    act(() => { useGameStore.getState().selectToken('goblin'); });
    render(<ActionBar />);
    const button = await screen.findByRole('button', { name: /^Fire Breath\s*Roll recharge \(5–6\)$/ });
    fireEvent.click(button);
    expect(h.recharge).toHaveBeenCalledWith('map-1', 'goblin', 'npc:2');
    expect(useActionStore.getState().pending).toBeNull();
  });

  it('brings a spent recharge back by hand', async () => {
    h.options.goblin = [fireBreath];
    h.rechargeReset.mockResolvedValue({ ok: true });
    act(() => { useGameStore.getState().selectToken('goblin'); });
    render(<ActionBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reset the recharge of Fire Breath' }));
    expect(h.rechargeReset).toHaveBeenCalledWith('map-1', 'goblin', 'npc:2');
  });

  it('keeps a recharge that is not spent a normal button', async () => {
    h.options.goblin = [{ ...fireBreath, recharge: { min: 5, spent: false } }];
    act(() => { useGameStore.getState().selectToken('goblin'); });
    render(<ActionBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Fire Breath' }));
    expect(useActionStore.getState().pending?.option.id).toBe('npc:2');
    expect(screen.queryByRole('button', { name: /Reset the recharge/ })).toBeNull();
  });

  it('lists again when the token\'s recharge changes', async () => {
    act(() => { useGameStore.getState().selectToken('goblin'); });
    render(<ActionBar />);
    await screen.findByRole('button', { name: /Scimitar/ });
    const calls = h.list.mock.calls.length;
    act(() => { useGameStore.getState().patchToken('goblin', { rechargeSpent: ['npc:2'] } as never, 'map-1'); });
    await waitFor(() => expect(h.list.mock.calls.length).toBe(calls + 1));
  });
});

describe("a player's bar with a recharge on it", () => {
  // A player's bar lists their characters' tokens; a recharge there stands in for a breath they control.
  const fighter = () => token({ id: 'tok-fighter', characterId: 'c-fighter', name: 'Brienne', type: 'PC' as never });
  const goblin = () => token({ id: 'goblin', name: 'Goblin', hp: { current: 7, max: 7, temp: 0 }, statBlock: { ac: 15 } as never });

  it("lists again when the map comes again with the token (the spent mark itself is the GM's)", async () => {
    h.options['tok-fighter'] = [longsword, { ...fireBreath, recharge: { min: 5, spent: false } }];
    render(<ActionBar />);
    await screen.findByRole('button', { name: 'Fire Breath' });
    await screen.findByText('AC 18'); // the sheet's arrival lists again by itself
    const calls = h.list.mock.calls.length;
    h.options['tok-fighter'] = [longsword, fireBreath];
    act(() => { useGameStore.getState().setTokens([fighter(), goblin()], 'map-1'); });
    expect(await screen.findByRole('button', { name: /^Fire Breath\s*Spent until it recharges$/ })).toHaveAttribute('aria-disabled', 'true');
    expect(h.list.mock.calls.length).toBe(calls + 1);
  });

  it('does not list again on a resend or a move when nothing on the bar recharges', async () => {
    render(<ActionBar />);
    await screen.findByRole('button', { name: 'Longsword' });
    await screen.findByText('AC 18'); // the sheet's arrival lists again by itself
    const calls = h.list.mock.calls.length;
    act(() => { useGameStore.getState().applyTokenMove('tok-fighter', { x: 3, y: 3 }); });
    act(() => { useGameStore.getState().setTokens([fighter(), goblin()], 'map-1'); });
    await new Promise((r) => setTimeout(r, 20));
    expect(h.list.mock.calls.length).toBe(calls);
  });
});

describe('the rest of the bar', () => {
  it("shows a player a spent recharge as spent, with nothing to roll", async () => {
    h.options['tok-fighter'] = [fireBreath];
    render(<ActionBar />);
    expect(await screen.findByRole('button', { name: /^Fire Breath\s*Spent until it recharges$/ })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByRole('button', { name: /Reset the recharge/ })).toBeNull();
  });

  it('says so when the actor has nothing to do', async () => {
    h.options = {};
    render(<ActionBar />);
    expect(await screen.findByText('Nothing to do with this token.')).toBeInTheDocument();
  });

  it('never takes a list that failed for an empty one', async () => {
    h.list.mockRejectedValue(new Error('403'));
    render(<ActionBar />);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(h.list).toHaveBeenCalled();
    expect(screen.queryByText('Nothing to do with this token.')).toBeNull();
  });

  it('says that the list failed, in the app language, and asks for it again on a press', async () => {
    const i18n = (await import('@/i18n')).default;
    await act(async () => { await i18n.changeLanguage('pt-BR'); });
    vi.useFakeTimers();
    try {
      h.list.mockRejectedValue(new Error('403'));
      render(<ActionBar />);
      // In steps: what a timer sets is rendered only as its act ends.
      const pass = async (seconds: number) => {
        for (let s = 0; s < seconds; s += 1) await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      };
      await pass(5);
      expect(screen.queryByText('Não foi possível carregar as ações.')).toBeNull();
      await pass(5);
      expect(screen.getByRole('alert')).toHaveTextContent('Não foi possível carregar as ações.');
      expect(screen.queryByText('Nada a fazer com este token.')).toBeNull();
      const before = h.list.mock.calls.length;
      fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(h.list).toHaveBeenCalledTimes(before + 1);
    } finally {
      vi.useRealTimers();
      await act(async () => { await i18n.changeLanguage('en'); });
    }
  });

  it('names the checks in the app language', async () => {
    const i18n = (await import('@/i18n')).default;
    await act(async () => { await i18n.changeLanguage('pt-BR'); });
    try {
      render(<ActionBar />);
      fireEvent.click(await screen.findByRole('button', { name: 'Testes' }));
      fireEvent.click(await screen.findByRole('button', { name: /^Atletismo/ }));
      await waitFor(() => expect(sentCheck).toHaveBeenCalled());
      expect((sentCheck.mock.calls[0][0] as { purpose: string }).purpose).toBe('Teste de Atletismo');
    } finally {
      await act(async () => { await i18n.changeLanguage('en'); });
    }
  });
});

describe('the turn on the bar', () => {
  beforeEach(() => { h.userId = 'u2'; });
  const spent = 'You already used your action this turn.';

  it('greys an action spell with the refusal as its title and leaves a bonus spell enabled', async () => {
    h.options['tok-wizard'] = [fireBolt, healingWord];
    h.combat = combatTurn({ spend: { action: true } });
    render(<ActionBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Spells' }));
    const bolt = await screen.findByRole('button', { name: /^Fire Bolt/ });
    expect(bolt).toHaveAttribute('aria-disabled', 'true');
    expect(bolt).toHaveAttribute('title', spent);
    expect(screen.getByRole('button', { name: /^Healing Word/ })).toBeEnabled();
  });

  it("says Multiattack only when the creature's block has one", async () => {
    h.userId = 'u1';
    h.options['tok-fighter'] = [longsword];
    h.combat = combatTurn({ attacksPerAction: 100, spend: { action: true, attackActionTaken: true, attacksLeft: 99 } });
    const { unmount } = render(<ActionBar />);
    await screen.findByRole('button', { name: 'Longsword' });
    expect(screen.queryByText('Multiattack')).toBeNull();
    unmount();
    h.options['tok-fighter'] = [longsword, { id: 'npc:actions:0', name: 'Three strikes', group: 'npc', resolution: 'post', reach: { kind: 'none' }, cost: 'action', startsAttackAction: true } as never];
    render(<ActionBar />);
    expect(await screen.findByText('Multiattack')).toBeInTheDocument();
  });

  it('says why on a tap and on focus, and casts nothing', async () => {
    h.options['tok-wizard'] = [fireBolt];
    h.combat = combatTurn({ spend: { action: true } });
    render(<ActionBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Spells' }));
    const bolt = await screen.findByRole('button', { name: /^Fire Bolt/ });
    fireEvent.click(bolt);
    expect(screen.getByRole('tooltip')).toHaveTextContent(spent);
    expect(useActionStore.getState().pending).toBeNull();
    fireEvent.blur(bolt);
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.focus(bolt);
    expect(screen.getByRole('tooltip')).toHaveTextContent(spent);
  });

  it('allows only reactions off turn, and says it is not the turn', async () => {
    h.options['tok-wizard'] = [fireBolt, { ...healingWord, cost: 'reaction' }];
    h.combat = combatTurn({ yourTurn: false });
    render(<ActionBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Spells' }));
    expect(await screen.findByRole('button', { name: /^Fire Bolt/ })).toHaveAttribute('title', 'It is not your turn.');
    expect(screen.getByRole('button', { name: /^Healing Word/ })).toBeEnabled();
  });

  it('greys a spell that takes too long to cast in a fight', async () => {
    h.options['tok-wizard'] = [{ ...fireBolt, combatUnavailable: true, castingTime: '1 minute' }];
    h.combat = combatTurn();
    render(<ActionBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Spells' }));
    const bolt = await screen.findByRole('button', { name: /^Fire Bolt/ });
    expect(bolt).toHaveAttribute('aria-disabled', 'true');
    expect(bolt).toHaveAttribute('title', 'Takes 1 minute');
  });

  it('shows the strip and greys an attack when the action is spent', async () => {
    h.userId = 'u1';
    h.combat = combatTurn({ spend: { action: true, attacksLeft: 0 } });
    render(<ActionBar />);
    const sword = await screen.findByRole('button', { name: 'Longsword' });
    expect(sword).toHaveAttribute('aria-disabled', 'true');
    expect(sword).toHaveAttribute('title', spent);
    expect(screen.getByText('Your turn')).toBeInTheDocument();
  });

  it('greys nothing and shows no strip without a combat', async () => {
    h.userId = 'u1';
    render(<ActionBar />);
    expect(await screen.findByRole('button', { name: 'Longsword' })).toBeEnabled();
    expect(screen.queryByText('Your turn')).toBeNull();
  });

  it('lists again when the turn changes', async () => {
    h.userId = 'u1';
    render(<ActionBar />);
    await screen.findByRole('button', { name: 'Longsword' });
    const calls = h.list.mock.calls.length;
    act(() => { useGameStore.getState().setCombatState({ active: true, round: 1, currentTokenId: 'tok-fighter', combatants: [], spend: {} } as never); });
    await waitFor(() => expect(h.list.mock.calls.length).toBe(calls + 1));
  });
});

describe('class features on the bar', () => {
  it('lists them under Features with the uses as pips, and the commons under their own menu', async () => {
    h.options['tok-fighter'] = [longsword, rage, { id: 'common:dash', name: 'Dash', group: 'common', resolution: 'post', cost: 'action' }, { id: 'common:dash:bonus', name: 'Dash (bonus)', group: 'common', resolution: 'post', cost: 'bonus' }];
    render(<ActionBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Features' }));
    const panel = await screen.findByRole('group', { name: 'Features' });
    expect(within(panel).getByRole('button', { name: /Rage/ })).toBeEnabled();
    expect(within(panel).getByLabelText('2 of 3 uses')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Common actions' }));
    const commons = await screen.findByRole('group', { name: 'Common actions' });
    expect(within(commons).getByRole('button', { name: 'Dash' })).toBeInTheDocument();
    expect(within(commons).getByRole('button', { name: 'Dash (bonus)' })).toBeInTheDocument();
  });

  it('greys a feature with no uses left, and offers to end one that is running', async () => {
    h.options['tok-fighter'] = [{ ...rage, uses: { left: 0, max: 3 } }, { ...rage, id: 'feature:book/barbaro/outra', name: 'Frenzy', active: true, uses: { left: 0, max: 3 } }];
    render(<ActionBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Features' }));
    const panel = await screen.findByRole('group', { name: 'Features' });
    expect(within(panel).getByRole('button', { name: /^Rage/ })).toHaveAttribute('title', 'No uses left');
    expect(within(panel).getByRole('button', { name: /^Rage/ })).toHaveAttribute('aria-disabled', 'true');
    expect(within(panel).getByRole('button', { name: /End Frenzy/ })).toBeEnabled();
  });

  it('does not end a state with the second click of a double click on its start', async () => {
    const { actionsService } = await import('@/services/actions.service');
    vi.mocked(actionsService.resolve).mockClear();
    h.options['tok-fighter'] = [{ ...rage, active: true }];
    render(<ActionBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Features' }));
    const button = await screen.findByRole('button', { name: /End Rage/ });
    fireEvent.click(button, { detail: 2 });
    expect(actionsService.resolve).not.toHaveBeenCalled();
    fireEvent.click(button, { detail: 1 });
    await waitFor(() => expect(actionsService.resolve).toHaveBeenCalledWith(expect.objectContaining({ end: true })));
  });

  it('uses a feature at once, naming no target', async () => {
    const { actionsService } = await import('@/services/actions.service');
    vi.mocked(actionsService.resolve).mockClear();
    h.options['tok-fighter'] = [longsword, rage];
    render(<ActionBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Features' }));
    fireEvent.click(await screen.findByRole('button', { name: /Rage/ }));
    await waitFor(() => expect(actionsService.resolve).toHaveBeenCalled());
    expect(vi.mocked(actionsService.resolve).mock.calls[0][0]).toMatchObject({ actionId: 'feature:book/barbaro/furia', actorTokenId: 'tok-fighter' });
  });

  it('asks how much Lay on Hands spends, within what is left', async () => {
    const { actionsService } = await import('@/services/actions.service');
    vi.mocked(actionsService.resolve).mockClear();
    h.options['tok-fighter'] = [{ id: 'feature:book/paladino/maos', name: 'Lay on Hands', group: 'feature', resolution: 'feature', cost: 'action', uses: { left: 7, max: 10 }, chosenAmount: true, reach: { kind: 'touch' } }];
    render(<ActionBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Features' }));
    fireEvent.click(await screen.findByRole('button', { name: /Lay on Hands/ }));
    const amount = await screen.findByLabelText('Amount');
    expect(amount).toHaveAttribute('max', '7');
    fireEvent.change(amount, { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use' }));
    await act(async () => { await useActionStore.getState().resolvePending('tok-fighter'); });
    expect(vi.mocked(actionsService.resolve).mock.calls[0][0]).toMatchObject({ amount: 4, targetTokenId: 'tok-fighter' });
  });
});

describe('riders on a weapon attack', () => {
  it('sends the Sneak Attack rider that was ticked', async () => {
    const { actionsService } = await import('@/services/actions.service');
    vi.mocked(actionsService.resolve).mockClear();
    h.options['tok-fighter'] = [{ ...longsword, grips: undefined, riders: [sneakAttack] }];
    render(<ActionBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Longsword' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'with Sneak Attack' }));
    await act(async () => { await useActionStore.getState().resolvePending('goblin'); });
    expect(vi.mocked(actionsService.resolve).mock.calls[0][0]).toMatchObject({ riders: [{ featureId: sneakAttack.featureId }] });
  });

  it('sends no riders when none is ticked', async () => {
    const { actionsService } = await import('@/services/actions.service');
    vi.mocked(actionsService.resolve).mockClear();
    h.options['tok-fighter'] = [{ ...longsword, grips: undefined, riders: [sneakAttack] }];
    render(<ActionBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Longsword' }));
    await screen.findByRole('checkbox', { name: 'with Sneak Attack' });
    await act(async () => { await useActionStore.getState().resolvePending('goblin'); });
    expect(vi.mocked(actionsService.resolve).mock.calls[0][0]).not.toHaveProperty('riders');
  });

  it('asks the slot of a smite rider among the free ones and sends its level', async () => {
    const { actionsService } = await import('@/services/actions.service');
    vi.mocked(actionsService.resolve).mockClear();
    h.sheets = { ...h.sheets, 'c-fighter': { ...fighterSheet, data: { ...fighterSheet.data, spellcasting: { slots: { '1': { total: 2, expended: 2 }, '2': { total: 2, expended: 0 }, '3': { total: 1, expended: 0 } } } } } };
    h.options['tok-fighter'] = [{ ...longsword, grips: undefined, riders: [divineSmite] }];
    render(<ActionBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Longsword' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'with Divine Smite' }));
    const picker = await screen.findByRole('combobox', { name: 'Slot for Divine Smite' });
    expect(within(picker).queryByRole('option', { name: /Circle 1/ })).toBeNull();
    fireEvent.change(picker, { target: { value: '3' } });
    await act(async () => { await useActionStore.getState().resolvePending('goblin'); });
    expect(vi.mocked(actionsService.resolve).mock.calls[0][0]).toMatchObject({ riders: [{ featureId: divineSmite.featureId, slotLevel: 3 }] });
  });

  it('greys a rider with no uses left', async () => {
    h.options['tok-fighter'] = [{ ...longsword, grips: undefined, riders: [{ ...sneakAttack, uses: { left: 0, max: 1 } }] }];
    render(<ActionBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Longsword' }));
    const tick = await screen.findByRole('checkbox', { name: 'with Sneak Attack' });
    expect(tick).toBeDisabled();
    expect(tick).toHaveAccessibleDescription('No uses left');
    expect(screen.getByText('No uses left')).toBeInTheDocument();
  });
});

const longbow = { id: 'attack:0', name: 'Longbow', group: 'attack', resolution: 'attack', cost: 'attack', reach: { kind: 'feet', normal: 150, long: 600 }, ammunition: { slug: 'flechas-20', label: 'flechas' } } as never;
const archerSheet = (inventory: unknown[]) => ({
  ...fighterSheet, data: { ...fighterSheet.data, inventory },
});
const arrows = (extra: object) => ({ id: 'arrows', name: 'Arrows', quantity: 17, compendiumRef: { bookId: 'b', slug: 'flechas-20' }, ...extra });

describe('the bar\'s items, weapon swap and ammunition', () => {
  it('shows the items as icons with their quantity', async () => {
    h.sheets['c-fighter'] = archerSheet([{ id: 'arrows', name: 'Arrows', quantity: 20 }, { id: 'rope', name: 'Rope' }]);
    render(<ActionBar />);
    await screen.findByRole('button', { name: 'Longsword' });
    fireEvent.click(screen.getByRole('button', { name: 'Items' }));
    const panel = await screen.findByRole('group', { name: 'Items' });
    fireEvent.click(await within(panel).findByRole('button', { name: 'No action (2)' }));
    expect(within(panel).getAllByTestId('item-icon')).toHaveLength(2);
    expect(within(panel).getByText('×20')).toBeInTheDocument();
    expect(within(panel).queryByText('×1')).toBeNull();
  });

  it('swaps the weapon in hand through the server: a two-handed one is held in both hands', async () => {
    h.sheets['c-fighter'] = archerSheet([
      { id: 'sword', name: 'Longsword', slot: 'main', equipped: true, compendiumRef: { bookId: 'b', slug: 'espada-longa' } },
      { id: 'great', name: 'Greatsword', notes: 'Heavy, two-handed', compendiumRef: { bookId: 'b', slug: 'espada-grande' } },
      { id: 'rope', name: 'Rope' },
    ]);
    render(<ActionBar />);
    await screen.findByRole('button', { name: 'Longsword' });
    fireEvent.click(screen.getByRole('button', { name: 'Swap weapon' }));
    const panel = await screen.findByRole('group', { name: 'Swap weapon' });
    expect(within(panel).queryByRole('button', { name: /Rope/ })).toBeNull();
    fireEvent.click(within(panel).getByRole('button', { name: /Greatsword/ }));
    await waitFor(() => expect(h.equip).toHaveBeenCalledWith({ characterId: 'c-fighter', itemId: 'great', slot: 'both' }));
  });

  it('says what the swap put away, until the next thing is done', async () => {
    h.sheets['c-fighter'] = archerSheet([
      { id: 'mace', name: 'Mace', slot: 'main', equipped: true, compendiumRef: { bookId: 'b', slug: 'maca' } },
      { id: 'great', name: 'Greatsword', notes: 'two-handed', compendiumRef: { bookId: 'b', slug: 'espada-grande' } },
    ]);
    h.equip.mockResolvedValueOnce({ ok: true, ac: 15, acUnknown: false, stowed: ['Mace', 'Shield'] });
    render(<ActionBar />);
    await screen.findByRole('button', { name: 'Longsword' });
    fireEvent.click(screen.getByRole('button', { name: 'Swap weapon' }));
    fireEvent.click(await screen.findByRole('button', { name: /Greatsword/ }));
    expect(await screen.findByText('Put away in the backpack: Mace, Shield.')).toHaveAttribute('role', 'status');
    fireEvent.click(screen.getByRole('button', { name: 'Swap weapon' }));
    expect(screen.queryByText(/Put away/)).toBeNull();
  });

  describe('what the swap put away', () => {
    const fight = (currentTokenId: string, round = 1) =>
      act(() => { useGameStore.getState().setCombatState({ active: true, round, currentTokenId, combatants: [], spend: {} } as never); });
    const swapped = async () => {
      h.characters = [{ id: 'c-fighter', userId: 'u1', name: 'Brienne' }, { id: 'c-wizard', userId: 'u1', name: 'Merlo' }];
      h.sheets['c-fighter'] = archerSheet([{ id: 'great', name: 'Greatsword', notes: 'two-handed', compendiumRef: { bookId: 'b', slug: 'espada-grande' } }]);
      h.equip.mockResolvedValueOnce({ ok: true, ac: 15, acUnknown: false, stowed: ['Shield'] });
      render(<ActionBar />);
      await screen.findByRole('button', { name: 'Longsword' });
      fireEvent.click(screen.getByRole('button', { name: 'Swap weapon' }));
      fireEvent.click(await screen.findByRole('button', { name: /Greatsword/ }));
      expect(await screen.findByText('Put away in the backpack: Shield.')).toBeInTheDocument();
    };

    it('is no longer said once an action is picked', async () => {
      await swapped();
      fireEvent.click(screen.getByRole('button', { name: 'Longsword' }));
      fireEvent.click(await screen.findByRole('button', { name: /two hands/i }));
      expect(screen.queryByText(/Put away/)).toBeNull();
    });

    it('nor once the turn changes', async () => {
      fight('tok-fighter');
      await swapped();
      fight('goblin');
      expect(screen.queryByText(/Put away/)).toBeNull();
    });

    it('nor of another character the player turns the bar to', async () => {
      await swapped();
      const [, wizard] = within(screen.getByRole('group', { name: 'Switch character' })).getAllByRole('button');
      fireEvent.click(wizard);
      await screen.findByRole('button', { name: 'Spells' });
      expect(screen.queryByText(/Put away/)).toBeNull();
    });
  });

  it('tries main first and again with both when the server says the item does not go there', async () => {
    h.sheets['c-fighter'] = archerSheet([{ id: 'great', name: 'Greatsword', compendiumRef: { bookId: 'b', slug: 'espada-grande' } }]);
    h.equip.mockResolvedValueOnce({ ok: false, error: 'Esse item não vai nesse espaço.' }).mockResolvedValueOnce({ ok: true });
    render(<ActionBar />);
    await screen.findByRole('button', { name: 'Longsword' });
    fireEvent.click(screen.getByRole('button', { name: 'Swap weapon' }));
    fireEvent.click(await screen.findByRole('button', { name: /Greatsword/ }));
    await waitFor(() => expect(h.equip).toHaveBeenCalledTimes(2));
    expect(h.equip.mock.calls.map((c) => (c[0] as { slot: string }).slot)).toEqual(['main', 'both']);
  });

  it('reports the refusal and sends one request at a time', async () => {
    h.sheets['c-fighter'] = archerSheet([{ id: 'dagger', name: 'Dagger', compendiumRef: { bookId: 'b', slug: 'adaga' } }]);
    let answer: (v: unknown) => void = () => {};
    h.equip.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    render(<ActionBar />);
    await screen.findByRole('button', { name: 'Longsword' });
    fireEvent.click(screen.getByRole('button', { name: 'Swap weapon' }));
    const pick = await screen.findByRole('button', { name: /Dagger/ });
    fireEvent.click(pick);
    fireEvent.click(pick);
    expect(h.equip).toHaveBeenCalledTimes(1);
    expect(pick).toBeDisabled();
    await act(async () => { answer({ ok: false, error: 'Não é a sua vez.' }); });
    await waitFor(() => expect(useActionStore.getState().lastError?.message).toBe('Não é a sua vez.'));
    expect(pick).toBeEnabled();
  });

  it('puts the weapon in hand back in the backpack', async () => {
    h.sheets['c-fighter'] = archerSheet([{ id: 'sword', name: 'Longsword', slot: 'main', equipped: true, compendiumRef: { bookId: 'b', slug: 'espada-longa' } }]);
    render(<ActionBar />);
    await screen.findByRole('button', { name: 'Longsword' });
    fireEvent.click(screen.getByRole('button', { name: 'Swap weapon' }));
    const panel = await screen.findByRole('group', { name: 'Swap weapon' });
    fireEvent.click(within(panel).getByRole('button', { name: /Longsword/ }));
    await waitFor(() => expect(h.equip).toHaveBeenCalledWith({ characterId: 'c-fighter', itemId: 'sword', slot: null }));
  });

  it('shows the arrows left on a bow in Faithful, from the stack in the ammo slot', async () => {
    h.options['tok-fighter'] = [longbow];
    h.sheets['c-fighter'] = archerSheet([arrows({ slot: 'ammo' }), arrows({ id: 'spare', quantity: 5 })]);
    render(<ActionBar />);
    expect(await screen.findByRole('button', { name: 'Longbow · 17' })).toBeInTheDocument();
  });

  it('counts the first stack in the backpack when none is in the ammo slot, and 0 when there is none', async () => {
    h.options['tok-fighter'] = [longbow];
    h.sheets['c-fighter'] = archerSheet([arrows({ quantity: 9 })]);
    const { unmount } = render(<ActionBar />);
    expect(await screen.findByRole('button', { name: 'Longbow · 9' })).toBeInTheDocument();
    unmount();
    h.sheets['c-fighter'] = archerSheet([]);
    render(<ActionBar />);
    expect(await screen.findByRole('button', { name: 'Longbow · 0' })).toBeInTheDocument();
  });

  it('skips an empty stack in the ammo slot for one in the backpack, as the server shoots', async () => {
    h.options['tok-fighter'] = [longbow];
    h.sheets['c-fighter'] = archerSheet([arrows({ slot: 'ammo', quantity: 0 }), arrows({ id: 'spare', quantity: 20 })]);
    render(<ActionBar />);
    expect(await screen.findByRole('button', { name: 'Longbow · 20' })).toBeInTheDocument();
  });

  it('shows no count in Flexible', async () => {
    h.detailLevel = 'FLEXIBLE';
    h.options['tok-fighter'] = [longbow];
    h.sheets['c-fighter'] = archerSheet([arrows({ slot: 'ammo' })]);
    render(<ActionBar />);
    expect(await screen.findByRole('button', { name: 'Longbow' })).toBeInTheDocument();
  });
});

describe('a menu opened on the bar', () => {
  it('is brought into view, as it opens above the button pressed', async () => {
    const original = Element.prototype.scrollIntoView;
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      render(<ActionBar />);
      fireEvent.click(await screen.findByRole('button', { name: 'Checks' }));
      const panel = await screen.findByRole('group', { name: 'Checks' });
      expect(scrollIntoView.mock.contexts).toContain(panel);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });
});

describe('the items menu', () => {
  it('shows what can be used, and folds the rest under No action', async () => {
    render(<ActionBar />);
    await screen.findByRole('button', { name: 'Longsword' });
    fireEvent.click(screen.getByRole('button', { name: 'Items' }));
    const panel = await screen.findByRole('group', { name: 'Items' });
    expect(await within(panel).findByRole('button', { name: 'Longsword' })).toBeEnabled();
    expect(within(panel).queryByText('Rope')).toBeNull();

    const fold = within(panel).getByRole('button', { name: 'No action (1)' });
    expect(fold).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(fold);
    expect(fold).toHaveAttribute('aria-expanded', 'true');
    expect(within(panel).getByText('Rope')).toBeInTheDocument();
  });

  it('says what an item with no action waits for: to be equipped', async () => {
    const effects = [{ id: 'e', when: { on: 'use', cost: 'action' }, if: [], do: { do: 'note', text: 'x' }, limit: { kind: 'always' } }];
    h.getCampaignItem.mockImplementation(async (_c: string, id: string) => ({ item: id === 'wand' ? { id, kind: 'other', effects, archivedAt: null } : { id, kind: 'ring', effects: [], archivedAt: null } }));
    h.sheets['c-fighter'] = { ...fighterSheet, data: { ...fighterSheet.data, inventory: [
      { id: 'a', name: 'Axe', compendiumRef: { bookId: 'b', slug: 'machadinha' } },
      { id: 'b', name: 'Plate', slot: 'armor', equipped: true, compendiumRef: { bookId: 'b', slug: 'placas' } },
      { id: 'c', name: 'Wand', campaignItemId: 'wand' }, { id: 'd', name: 'Ring', campaignItemId: 'ring' }, { id: 'e', name: 'Rope' },
    ] } };
    render(<ActionBar />);
    await screen.findByRole('button', { name: 'Longsword' });
    fireEvent.click(screen.getByRole('button', { name: 'Items' }));
    fireEvent.click(await screen.findByRole('button', { name: 'No action (5)' }));
    const says = (name: string) => screen.getByText(name).closest('li')!.textContent;
    await waitFor(() => expect(says('Ring')).toBe('Ring· equip it to use it'));
    expect(says('Wand')).toBe('Wand');
    expect(says('Axe')).toBe('Axe· equip it to use it');
    expect(says('Ring')).toBe('Ring· equip it to use it');
    expect(says('Plate')).toBe('Plate');
    expect(says('Rope')).toBe('Rope');
  });

  it('says so when no item has an action', async () => {
    h.sheets['c-fighter'] = { ...fighterSheet, data: { ...fighterSheet.data, inventory: [{ name: 'Rope' }] } };
    render(<ActionBar />);
    await screen.findByText(/AC 18/);
    fireEvent.click(screen.getByRole('button', { name: 'Items' }));
    expect(await screen.findByText('None of the items has an action.')).toBeInTheDocument();
  });
});

describe("a character's weapon", () => {
  const withAttack = (inventory: unknown[] = []) => ({
    ...fighterSheet,
    data: {
      ...fighterSheet.data,
      inventory,
      attacks: [{
        name: 'Longsword', itemId: 'ls', attackBonus: 6, damageRoll: '1d8+3', damageType: 'slashing',
        additionalDamage: [{ label: 'Duas mãos', damageRoll: '1d10+3', damageType: 'slashing' }, { label: 'Flame', damageRoll: '1d4', damageType: 'fire' }],
      }],
    },
  });

  it("shows its bonus and dice, as a creature's does", async () => {
    h.sheets['c-fighter'] = withAttack();
    render(<ActionBar />);
    expect(await screen.findByRole('button', { name: /^Longsword\s*\+6, 1d8 \+ 3 slashing, 1d4 fire$/ })).toBeInTheDocument();
  });

  it('shows the two-handed dice while it is held in both hands', async () => {
    h.sheets['c-fighter'] = withAttack([{ id: 'ls', name: 'Longsword', slot: 'both' }]);
    render(<ActionBar />);
    expect(await screen.findByRole('button', { name: /\+6, 1d10 \+ 3 slashing, 1d4 fire$/ })).toBeInTheDocument();
  });

  it('shows no numbers from a row of another name', async () => {
    h.sheets['c-fighter'] = { ...fighterSheet, data: { ...fighterSheet.data, attacks: [{ name: 'Dagger', attackBonus: 9, damageRoll: '1d4' }] } };
    render(<ActionBar />);
    await screen.findByText(/AC 18/);
    expect(await screen.findByRole('button', { name: 'Longsword' })).toBeInTheDocument();
  });
});

describe('where the bar would be, with no token on the map', () => {
  beforeEach(() => { act(() => { useGameStore.getState().closeMissingBarNote(null); }); });

  it('stays closed for that map after a bar came and went, and leaves the keyboard on the map', () => {
    const goblin = token({ id: 'goblin', name: 'Goblin' });
    only(goblin);
    render(<><div id={MAP_FOCUS_ID} tabIndex={0} /><ActionBar /></>);
    fireEvent.click(screen.getByRole('button', { name: 'Close this note' }));
    expect(document.getElementById(MAP_FOCUS_ID)).toHaveFocus();
    only(goblin, token({ id: 'tok-fighter', characterId: 'c-fighter', name: 'Brienne' }));
    expect(screen.getByRole('region', { name: 'Action bar' })).toBeInTheDocument();
    only(goblin);
    expect(screen.queryByRole('note')).toBeNull();
  });

  const only = (...tokens: ReturnType<typeof token>[]) => act(() => { useGameStore.getState().setTokens(tokens, 'map-1'); });

  it('tells a player with a character why, and what to ask the GM; the note can be closed', () => {
    only(token({ id: 'goblin', name: 'Goblin' }));
    render(<ActionBar />);
    const note = screen.getByRole('note');
    expect(note).toHaveTextContent('Brienne is not on this map');
    expect(note).toHaveTextContent('Ask your GM');
    expect(screen.queryByRole('region', { name: 'Action bar' })).toBeNull();
    fireEvent.click(within(note).getByRole('button', { name: 'Close this note' }));
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('tells the GM how to put a character on the map, only while none is on it', () => {
    h.role = 'GM';
    h.userId = 'gm';
    only(token({ id: 'goblin', name: 'Goblin' }));
    render(<ActionBar />);
    expect(screen.getByRole('note')).toHaveTextContent('Add to Map');
    only(token({ id: 'tok-fighter', characterId: 'c-fighter', name: 'Brienne' }));
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('says nothing until the tokens of this map have arrived', () => {
    act(() => { useGameStore.getState().setTokens([], 'another-map'); });
    render(<ActionBar />);
    expect(screen.queryByRole('note')).toBeNull();
  });
});

it('asks a player for their initiative over the bar, and where the bar is missing', () => {
  const order = (name: string) => act(() => {
    useGameStore.getState().setCombatState({ active: false, round: 0, currentTokenId: null, spend: {}, combatants: [{ tokenId: 'mine', mapId: 'map-1', name, initiative: null }] } as never);
  });
  act(() => { useGameStore.getState().setTokens([token({ id: 'mine', characterId: 'c-fighter', name: 'Brienne', controlledBy: 'u1' })], 'map-1'); });
  order('Brienne');
  const { unmount } = render(<ActionBar />);
  expect(screen.getByRole('region', { name: 'Action bar' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Roll initiative for Brienne' })).toBeInTheDocument();
  unmount();
  // A creature handed to the player has no bar of its own.
  act(() => { useGameStore.getState().setTokens([token({ id: 'mine', name: 'Wolf', controlledBy: 'u1' })], 'map-1'); });
  order('Wolf');
  render(<ActionBar />);
  expect(screen.queryByRole('region', { name: 'Action bar' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Roll initiative for Wolf' })).toBeInTheDocument();
});

describe('item effects to choose', () => {
  const flame = {
    key: 'blade:fire', label: 'Vigil Blade', itemName: 'Vigil Blade', usesLeft: 2,
    effect: { id: 'fire', when: { on: 'hit', scope: 'thisWeapon' }, if: [], do: { do: 'extraDamage', dice: '1d6', damageType: 'fire' }, limit: { kind: 'charges', max: 3, recharge: 'long' } },
  };
  const once = { ...flame, key: 'ring:once', itemName: 'Ring', usesLeft: null, effect: { ...flame.effect, id: 'once', limit: { kind: 'oncePerTurn' } } };
  const sent = async () => {
    const { actionsService } = await import('@/services/actions.service');
    return vi.mocked(actionsService.resolve);
  };
  const pickSword = async (option: object) => {
    h.options['tok-fighter'] = [{ ...longsword, grips: undefined, ...option }];
    render(<ActionBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Longsword' }));
  };

  it('stand with the riders, with what they do and their charges, and go in the request by key', async () => {
    (await sent()).mockClear();
    await pickSword({ riders: [sneakAttack], itemOptions: [flame] });
    const group = await screen.findByRole('group', { name: 'Added to the hit' });
    expect(within(group).getByRole('checkbox', { name: 'with Sneak Attack' })).toBeInTheDocument();
    const box = within(group).getByRole('checkbox', { name: /Vigil Blade: .*1d6.*Charges: 2\/3/ });
    expect(box.closest('label')?.className).toContain('pointer-coarse:min-h-11');
    fireEvent.click(box);
    await act(async () => { await useActionStore.getState().resolvePending('goblin'); });
    expect((await sent()).mock.calls[0][0]).toMatchObject({ itemEffects: ['blade:fire'], targetTokenId: 'goblin' });
    expect((await sent()).mock.calls[0][0]).not.toHaveProperty('riders');
    // Picked again, nothing is ticked.
    fireEvent.click(screen.getByRole('button', { name: 'Longsword' }));
    expect(await screen.findByRole('checkbox', { name: /Vigil Blade/ })).not.toBeChecked();
  });

  it('are disabled with the reason in text when spent, or used this turn', async () => {
    h.combat = combatTurn({ spend: { oncePerTurn: ['ring:once'] } });
    await pickSword({ itemOptions: [{ ...flame, usesLeft: 0 }, once] });
    const blade = await screen.findByRole('checkbox', { name: /Vigil Blade/ });
    expect(blade).toBeDisabled();
    expect(blade.closest('label')).toHaveTextContent('No uses left');
    expect(screen.getByRole('checkbox', { name: /Ring/ })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: /Ring/ }).closest('label')).toHaveTextContent('Once per turn.');
  });

  it('that share the charges of one item stop when those ticked, and the spell being cast, take the last', async () => {
    const shared = (id: string, key: string) => ({ ...flame, key: `item:${key}:${id}`, itemName: `Staff ${id}!`, usesLeft: 2, effect: { ...flame.effect, id, limit: { kind: 'charges' as const, max: 10, recharge: 'long' as const, shared: true as const } } });
    const options = [shared('a', 'staff'), shared('b', 'staff'), shared('c', 'staff'), shared('d', 'other')];
    await pickSword({ itemOptions: options });
    const box = (id: string) => screen.getByRole('checkbox', { name: new RegExp(`Staff ${id}!`) });
    fireEvent.click(await screen.findByRole('checkbox', { name: /Staff a!/ }));
    expect(box('c')).toBeEnabled();
    fireEvent.click(box('b'));
    expect(box('c')).toBeDisabled();
    expect(box('c').closest('label')).toHaveTextContent('No uses left');
    expect(box('a')).toBeEnabled();
    expect(box('d')).toBeEnabled();
    cleanup();

    const bolt = { ...options[0].effect, id: 'bolt' };
    h.options['tok-fighter'] = [{ id: 'spell:shield', name: 'Shield', group: 'spell', resolution: 'cast', cost: 'reaction', spellLevel: 0, itemOptions: options, chargeCost: 2, source: { itemId: 'staff', itemName: 'Staff' }, effects: [{ key: 'item:staff:bolt', effect: bolt, usesLeft: 2 }] }];
    render(<ActionBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Spells' }));
    fireEvent.click(await screen.findByRole('button', { name: /Shield/ }));
    expect(await screen.findByRole('checkbox', { name: /Staff a!/ })).toBeDisabled();
    expect(box('d')).toBeEnabled();
  });

  it('hold a spell with no target until Confirm, and a click on a token does not cast it', async () => {
    const resolve = await sent();
    resolve.mockClear();
    h.options['tok-fighter'] = [{ id: 'spell:shield', name: 'Shield', group: 'spell', resolution: 'cast', cost: 'reaction', spellLevel: 0, itemOptions: [flame] }];
    render(<ActionBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Spells' }));
    fireEvent.click(await screen.findByRole('button', { name: /Shield/ }));
    expect(resolve).not.toHaveBeenCalled();
    await act(async () => { await useActionStore.getState().resolvePending('goblin'); });
    expect(resolve).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox', { name: /Vigil Blade/ }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Confirm' })); });
    expect(resolve.mock.calls[0][0]).toMatchObject({ actionId: 'spell:shield', itemEffects: ['blade:fire'] });
    expect(resolve.mock.calls[0][0]).not.toHaveProperty('targetTokenId');
    expect(useActionStore.getState().pending).toBeNull();
  });

  it('give their reason in Portuguese to a Portuguese reader', async () => {
    h.combat = combatTurn({ spend: { oncePerTurn: ['ring:once'] } });
    await inPortuguese(async () => {
      await pickSword({ itemOptions: [once] });
      expect((await screen.findByRole('checkbox', { name: /Ring/ })).closest('label')).toHaveTextContent('Uma vez por turno.');
      cleanup();
    });
  });

  it('do not hold a spell with no target when the only one was used this turn', async () => {
    const resolve = await sent();
    resolve.mockClear();
    h.combat = combatTurn({ spend: { oncePerTurn: ['ring:once'] } });
    h.options['tok-fighter'] = [{ id: 'spell:shield', name: 'Shield', group: 'spell', resolution: 'cast', cost: 'reaction', spellLevel: 0, itemOptions: [once] }];
    render(<ActionBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Spells' }));
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: /Shield/ })); });
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it('stop at ten, with the reason in text, and one taken off frees its place', async () => {
    const many = Array.from({ length: 11 }, (_, i) => ({ ...flame, key: `k${i}`, itemName: `Charm ${i}!` }));
    await pickSword({ itemOptions: many });
    for (let i = 0; i < 10; i++) fireEvent.click(await screen.findByRole('checkbox', { name: new RegExp(`Charm ${i}!`) }));
    const last = screen.getByRole('checkbox', { name: /Charm 10!/ });
    expect(last).toBeDisabled();
    expect(last.closest('label')).toHaveTextContent('At most 10 at once');
    act(() => { useActionStore.getState().setItemEffect('k10', true); });
    expect(useActionStore.getState().pending?.itemEffects).toHaveLength(10);
    fireEvent.click(screen.getByRole('checkbox', { name: /Charm 3!/ }));
    expect(last).toBeEnabled();
  });

  it('drop what was ticked when it leaves the list', async () => {
    await pickSword({ itemOptions: [flame, once] });
    fireEvent.click(await screen.findByRole('checkbox', { name: /Vigil Blade/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Ring/ }));
    h.options['tok-fighter'] = [{ ...longsword, grips: undefined, itemOptions: [once] }];
    await act(async () => { h.handlers.get('character.updated')?.forEach((fn) => fn({ characterId: 'c-fighter', character: { ...fighterSheet, updatedAt: '2' } })); });
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: /Vigil Blade/ })).toBeNull());
    expect(useActionStore.getState().pending?.itemEffects).toEqual(['ring:once']);
  });
});

describe('an action picked for another actor', () => {
  const second = () => {
    h.characters = [{ id: 'c-fighter', userId: 'u1', name: 'Brienne' }, { id: 'c-wizard', userId: 'u1', name: 'Merlo' }];
  };

  it('is dropped when the player switches character', async () => {
    second();
    h.options['tok-fighter'] = [{ ...longsword, grips: undefined }];
    render(<ActionBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Longsword' }));
    expect(useActionStore.getState().pending?.actorTokenId).toBe('tok-fighter');
    fireEvent.click(screen.getByRole('button', { name: 'Merlo' }));
    expect(useActionStore.getState().pending).toBeNull();
  });

  it('is dropped when the GM selects another token, or none', async () => {
    h.role = 'GM';
    render(<ActionBar />);
    for (const next of ['tok-wizard', null]) {
      act(() => { useGameStore.getState().selectToken('goblin'); });
      fireEvent.click(await screen.findByRole('button', { name: 'Scimitar' }));
      expect(useActionStore.getState().pending?.actorTokenId).toBe('goblin');
      act(() => { useGameStore.getState().selectToken(next); });
      expect(useActionStore.getState().pending).toBeNull();
    }
  });
});

describe('a character whose worn items change its sheet', () => {
  const worn = {
    ...fighterSheet, campaignId: 'camp-1',
    data: {
      ...fighterSheet.data,
      savingThrows: { strength: { proficient: false, bonus: 3 } },
      attacks: [{ name: 'Longsword', attackBonus: 6, damageRoll: '1d8+3', damageType: 'slashing' }],
      inventory: [{ id: 'i1', name: 'Belt', slot: 'ring1', campaignItemId: 'ci-belt' }, { id: 'i2', name: 'Rope', campaignItemId: 'ci-rope' }],
    },
  };
  const sources = [{ itemId: 'i1', itemName: 'Belt', effectId: 'e' }];
  const changed = (...ids: string[]) => act(async () => { for (const id of ids) h.handlers.get('campaign.item.changed')?.forEach((fn) => fn({ campaignItemId: id })); });

  beforeEach(() => {
    h.sheets['c-fighter'] = worn;
    h.getEffectiveSheet.mockReset().mockResolvedValue({ changes: [
      { field: 'armorClass', from: 18, to: 19, sources },
      { field: 'stats.strength.modifier', from: 3, to: 5, sources },
      { field: 'savingThrows.strength.bonus', from: 3, to: 6, sources },
      { field: 'skills.athletics.bonus', from: 6, to: 8, sources },
      { field: 'attacks.0.attackBonus', from: 6, to: 8, sources },
      { field: 'attacks.0.damageRoll', from: 3, to: 5, sources },
    ] });
  });

  it('shows its armour class, weapon and check numbers with them, asked for once', async () => {
    render(<ActionBar />);
    expect(await screen.findByText('AC 19')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Longsword.*\+8, 1d8 \+ 5/ })).toBeInTheDocument();
    for (const [name, check] of [
      [/^Strength \+5/, { kind: 'ability', ability: 'str' }], [/^Athletics \+8/, { kind: 'skill', skill: 'athletics' }], [/Strength.*\+6|\+6.*Strength/, { kind: 'save', ability: 'str' }],
    ] as const) {
      fireEvent.click(screen.getByRole('button', { name: 'Checks' }));
      fireEvent.click(screen.getByRole('button', { name }));
      expect(sentCheck).toHaveBeenLastCalledWith(expect.objectContaining({ check }));
    }
    expect(h.getEffectiveSheet).toHaveBeenCalledTimes(1);
  });

  it('says in words that items changed a value, and of no other', async () => {
    h.sheets['c-fighter'] = { ...worn, data: { ...worn.data, stats: { ...worn.data.stats, wisdom: { score: 10, modifier: 0 } } } };
    render(<ActionBar />);
    const ac = await screen.findByText('AC 19');
    expect(ac.parentElement).toHaveTextContent('AC 19 with items');
    expect(ac.parentElement).toHaveAttribute('title', 'with items');
    expect(within(ac.parentElement!).getByText('with items')).toHaveClass('sr-only');
    expect(await screen.findByRole('button', { name: /Longsword.*1d8 \+ 5.* with items$/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Checks' }));
    expect(screen.getByRole('button', { name: 'Strength +5 with items' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Wisdom +0' })).toBeInTheDocument();
  });

  it('asks for nothing more when its effective values arrive or the map comes again', async () => {
    let answer: (v: unknown) => void = () => {};
    h.getEffectiveSheet.mockReturnValue(new Promise((r) => { answer = r; }));
    render(<ActionBar />);
    // Not the number without the items, for a moment.
    await screen.findByText(/^HP 40/);
    expect(screen.queryByText(/^AC/)).toBeNull();
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    const listed = h.list.mock.calls.length;
    await act(async () => { answer({ changes: [{ field: 'armorClass', from: 18, to: 19, sources }] }); });
    expect(screen.getByText('AC 19')).toBeInTheDocument();
    act(() => { useGameStore.getState().setTokens(Object.values(useGameStore.getState().tokens).map((t) => ({ ...t })), 'map-1'); });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(h.list).toHaveBeenCalledTimes(listed);
    expect(h.getEffectiveSheet).toHaveBeenCalledTimes(1);
  });

  it('has its options listed again, once, when items it carries change, and not for others', async () => {
    render(<ActionBar />);
    await screen.findByText('AC 19');
    const before = h.list.mock.calls.length;
    vi.useFakeTimers();
    try {
      await changed('ci-other');
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(h.list).toHaveBeenCalledTimes(before);
      await changed('ci-rope', 'ci-belt', 'ci-belt');
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(h.list).toHaveBeenCalledTimes(before + 1);
    } finally {
      vi.useRealTimers();
    }
  });
});

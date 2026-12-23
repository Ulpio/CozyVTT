/**
 * The tracker in a long fight. The turn's buttons stand below the list,
 * outside what scrolls; the combatant whose turn comes up is brought into
 * view as the turn passes and at no other time; a row keeps its name and
 * value on one line and the rest on the next; every icon button has a name;
 * and a masked creature reads as one. jsdom lays nothing out, so rows are
 * given their places and the layout is checked by structure and classes.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, within } from '@testing-library/react';
import InitiativeTracker from '../InitiativeTracker';
import { useGameStore } from '@/stores/gameStore';
import type { CombatantEntry, CombatState, Token } from '@/types';
import { TokenLayer, TokenType } from '@/types';
import { freshSpend } from '@/utils/turnEconomy';

const seat = vi.hoisted(() => ({ role: 'GM' }));
const socket = vi.hoisted(() => ({ emit: vi.fn(), on: vi.fn(), off: vi.fn(), emitCombatRestore: vi.fn() }));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ userRole: seat.role, currentMap: { id: 'map-1', tokens: [] }, viewedMap: { id: 'map-1' } }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'gm', platformRole: 'USER' } }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket, isConnected: true }) }));

const token = (id: string): Token => ({
  id, name: id, characterId: null, imageUrl: '', position: { x: 0, y: 0 }, size: { width: 1, height: 1 },
  layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
  type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, notes: '', initiative: null,
} as Token);
const entry = (n: number): CombatantEntry => ({
  tokenId: `t${n}`, mapId: 'map-1', name: `Foe ${n}`, imageUrl: '', initiative: 20 - n,
  hp: { current: 7, max: 7, temp: 0 }, type: 'npc', disposition: 'hostile', characterId: null,
});
const TEN = Array.from({ length: 10 }, (_, n) => entry(n));
const fight = (over: Partial<CombatState> = {}): CombatState => ({
  active: true, round: 1, currentTokenId: 't0', spend: Object.fromEntries(TEN.map((c) => [c.tokenId, freshSpend()])), combatants: TEN, ...over,
});
const put = (state: CombatState) => act(() => useGameStore.getState().setCombatState(state));
const rowOf = (name: string) => screen.getByText(name).closest('div[class*="group/combatant"]') as HTMLElement;
const scroller = () => rowOf('Foe 0').closest('[class*="overflow-y-auto"]') as HTMLElement;
const classesOf = (el: Element | null) => (el as HTMLElement).className.split(/\s+/);

beforeEach(() => {
  seat.role = 'GM';
  socket.emitCombatRestore.mockReset();
  useGameStore.getState().setTokens(TEN.map((c) => token(c.tokenId)));
  useGameStore.getState().setCombatState(fight());
});
afterEach(() => vi.restoreAllMocks());

describe("the turn's buttons", () => {
  it('stand outside the scrolling list, in a panel no taller than its place', () => {
    render(<InitiativeTracker />);
    const box = scroller();
    const next = screen.getByRole('button', { name: 'Next Turn' });
    const end = screen.getByRole('button', { name: 'End combat' });
    expect(box).not.toBeNull();
    expect(box).not.toContainElement(next);
    expect(box).not.toContainElement(end);
    expect(classesOf(box)).toContain('min-h-0');
    expect(classesOf(box.parentElement)).toEqual(expect.arrayContaining(['flex', 'flex-col', 'max-h-full']));
    expect(classesOf(next.parentElement)).toContain('shrink-0');
  });

  it('are named, icon and all, and the heading says whether it is open', () => {
    render(<InitiativeTracker />);
    for (const button of screen.getAllByRole('button')) expect(button).toHaveAccessibleName();
    expect(screen.getByRole('button', { name: 'End combat' })).toHaveAttribute('aria-label', 'End combat');
    const heading = screen.getByRole('button', { name: /Initiative Tracker/ });
    expect(heading).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(heading);
    expect(heading).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('the combatant whose turn comes up', () => {
  /** Rows 50 px tall in a list that shows 200 px, scrolled by `scrollTop`. */
  function laidOut() {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const id = this.getAttribute('data-combatant-row');
      const list = document.querySelector('[data-combatant-row]')?.closest('[class*="overflow-y-auto"]');
      const top = id ? Number(id.slice(1)) * 50 - (list?.scrollTop ?? 0) : 0;
      const height = id ? 50 : this === list ? 200 : 0;
      return { top, height, bottom: top + height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
    });
    return vi.spyOn(Element.prototype, 'scrollTo').mockImplementation((() => undefined) as never);
  }
  const wentTo = (scrollTo: ReturnType<typeof laidOut>) => scrollTo.mock.calls.map(([to]) => (to as unknown as ScrollToOptions).top);

  it('is brought into view with the one after it, and back at the top of a new round', () => {
    const scrollTo = laidOut();
    render(<InitiativeTracker />);
    expect(wentTo(scrollTo).filter((top) => top !== 0)).toEqual([]);
    scrollTo.mockClear();

    put(fight({ currentTokenId: 't1' }));
    expect(scrollTo).not.toHaveBeenCalled();
    put(fight({ currentTokenId: 't5' }));
    expect(wentTo(scrollTo)).toEqual([150]);

    scrollTo.mockClear();
    scroller().scrollTop = 300;
    put(fight({ currentTokenId: 't0', round: 2 }));
    expect(wentTo(scrollTo)).toEqual([0]);
  });

  it('is in view when the tracker opens in the middle of a fight', () => {
    const scrollTo = laidOut();
    useGameStore.getState().setCombatState(fight({ currentTokenId: 't8' }));
    render(<InitiativeTracker />);
    expect(wentTo(scrollTo)).toEqual([300]);
  });

  it('leaves the list where the GM scrolled it while the turn stays', () => {
    const scrollTo = laidOut();
    render(<InitiativeTracker />);
    scrollTo.mockClear();
    scroller().scrollTop = 300;
    put(fight({ combatants: TEN.map((c) => ({ ...c, hp: { current: 1, max: 7, temp: 0 } })) }));
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('does not pull the list from under a scrolling hand or a value being typed', () => {
    const scrollTo = laidOut();
    render(<InitiativeTracker />);
    scrollTo.mockClear();
    fireEvent.wheel(scroller());
    put(fight({ currentTokenId: 't5' }));
    expect(scrollTo).not.toHaveBeenCalled();

    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5000);
    fireEvent.click(screen.getByRole('button', { name: 'Initiative for Foe 0: 20. Edit' }));
    put(fight({ currentTokenId: 't6' }));
    expect(scrollTo).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('spinbutton'), { key: 'Escape' });
    put(fight({ currentTokenId: 't7' }));
    expect(wentTo(scrollTo)).toEqual([250]);
  });
});

describe('a row', () => {
  it('has its name and value on one line, and what is left beside its buttons on the next', () => {
    render(<InitiativeTracker />);
    const row = rowOf('Foe 3');
    const value = within(row).getByRole('button', { name: 'Initiative for Foe 3: 17. Edit' });
    const head = value.closest('[data-row-line]');
    expect(head).toHaveAttribute('data-row-line', 'name');
    expect(head).toContainElement(screen.getByText('Foe 3'));
    const facts = screen.getAllByText('HP 7/7')[3].closest('[data-row-line]');
    expect(facts).toHaveAttribute('data-row-line', 'facts');
    expect(facts).toContainElement(within(row).getByLabelText('Action: free'));
    expect(classesOf(row)).toEqual(expect.arrayContaining(['grid', 'py-1']));
  });

  it('keeps every action, by name', () => {
    render(<InitiativeTracker />);
    const row = within(rowOf('Foe 3'));
    for (const name of ['Move Foe 3', 'Move Foe 3 up', 'Move Foe 3 down', 'Give back for Foe 3', 'Roll initiative for Foe 3', 'Remove Foe 3 from initiative']) {
      expect(row.getByRole('button', { name })).toBeEnabled();
    }
  });

  it("says whose turn it is without the colour, and the GM's menus are drawn outside the list, which would cut them off", () => {
    render(<InitiativeTracker />);
    expect(document.querySelectorAll('[aria-current="true"]')).toHaveLength(1);
    expect(rowOf('Foe 0')).toHaveAttribute('aria-current', 'true');
    const opener = screen.getByRole('button', { name: 'Give back for Foe 9' });
    fireEvent.click(opener);
    expect(opener).toHaveAttribute('aria-expanded', 'true');
    const item = screen.getByRole('button', { name: 'Reaction' });
    expect(scroller()).not.toContainElement(item);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('button', { name: 'Reaction' })).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});

describe('a masked creature, to a player', () => {
  it('is an unknown creature in the list, the turn line and the picture', () => {
    seat.role = 'PLAYER';
    useGameStore.getState().setCombatState(fight({
      spend: {}, combatants: [{ ...entry(0), name: '', hp: null, disposition: null }, entry(1)],
    }));
    render(<InitiativeTracker />);
    expect(screen.getByText('Unknown creature')).toBeInTheDocument();
    expect(screen.getByText(/turn/i)).toHaveTextContent('Unknown creature');
  });
});

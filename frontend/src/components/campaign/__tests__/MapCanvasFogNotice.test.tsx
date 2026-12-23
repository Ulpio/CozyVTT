/**
 * A map whose fog hides everything from the players: the GM is told, with
 * the two ways out of it, and a player is told the GM has not revealed it.
 * Also what the page says with no map at all, once and not twice.
 *
 * The stand-ins are those of MapCanvasFogSends.test.tsx, with a store whose
 * map the page can change.
 */

import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, act, fireEvent, within } from '@testing-library/react';
import type { CampaignMap } from '@/types';

const h = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let version = 0;
  const state = {
    userRole: 'GM' as string,
    currentMap: null as unknown,
    isPreparing: false,
  };
  const handlers = new Map<string, Set<(data: never) => void>>();
  const sent: Array<[string, unknown]> = [];
  const raw = {
    on(event: string, fn: (data: never) => void) {
      if (!handlers.has(event)) handlers.set(event, new Set());
      handlers.get(event)!.add(fn);
      return raw;
    },
    off(event: string, fn: (data: never) => void) {
      handlers.get(event)?.delete(fn);
      return raw;
    },
    emit(event: string, payload: unknown) {
      sent.push([event, payload]);
      return raw;
    },
  };
  return {
    state,
    handlers,
    sent,
    raw,
    subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
    snapshot: () => version,
    set(patch: Partial<typeof state>) {
      Object.assign(state, patch);
      version += 1;
      listeners.forEach((l) => l());
    },
  };
});

vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: () => undefined }) }));
vi.mock('@/contexts/CampaignContext', async () => {
  const { useSyncExternalStore } = await import('react');
  const mapActions = (await import('@/test/viewedMapContext')).mapActionsFor(() => h.state.currentMap, (map) => h.set({ currentMap: map }));
  const noop = () => undefined;
  const campaign = { id: 'campaign-1', name: 'Test', spiritLayerEnabled: false, memberships: [], characters: [] };
  return {
    useCampaign: () => {
      useSyncExternalStore(h.subscribe, h.snapshot);
      return {
        currentMap: h.state.currentMap,
        viewedMap: h.state.currentMap,
        setCurrentMap: noop,
        ...mapActions,
        userRole: h.state.userRole,
        isPreparing: h.state.isPreparing,
        campaign,
        updateCampaignSpiritLayer: noop,
        gmViewBothPlanes: false,
        playerSpiritVisible: false,
        setPlayerSpiritVisible: noop,
        activeVibeEffect: null,
        updateVibe: noop,
        activeAtmosphereEffect: null,
        characterHpCache: {},
      };
    },
  };
});

vi.mock('@/contexts/WebSocketContext', async () => {
  const { useSyncExternalStore } = await import('react');
  const record = (event: string) => (payload: unknown) => { h.sent.push([event, payload]); };
  const client = new Proxy({
    getSocket: () => h.raw,
    emitTokenMoveStart: record('token.move.start'),
    emitTokenMove: record('token.move'),
    emitTokenMoveEnd: record('token.move.end'),
  } as Record<string, unknown>, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      return () => () => undefined;
    },
  });
  return {
    useWebSocket: () => {
      useSyncExternalStore(h.subscribe, h.snapshot);
      return { socket: client, joinedEpoch: 1, status: 'connected', reconnectCount: 0 };
    },
  };
});

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'me', displayName: 'Me' } }),
}));

const updateMap = vi.hoisted(() => vi.fn());
vi.mock('@/services/map.service', () => ({
  default: { updateMap, getMaps: vi.fn().mockResolvedValue([]), getMap: vi.fn() },
}));

vi.mock('@/services/api', () => {
  const client = new Proxy({}, { get: () => vi.fn().mockResolvedValue({}) });
  return { api: client, default: client };
});

import MapCanvas from '../MapCanvas';
import { LayoutProvider } from '@/contexts/LayoutContext';
import { useGameStore } from '@/stores/gameStore';


const map = (extra: Partial<CampaignMap> = {}): CampaignMap => ({
  id: 'map-a', campaignId: 'campaign-1', name: 'Crypt', imageUrl: '/api/assets/maps/x', width: 2, height: 2, gridSize: 50,
  tokens: [], wallSegments: [], lights: [], fogEnabled: true, lightingEnabled: false, globalIllumination: false, explorationEnabled: false, ...extra,
}) as unknown as CampaignMap;

const receive = (event: string, data: unknown) => act(() => { h.handlers.get(event)?.forEach((fn) => fn(data as never)); });
const gmFog = (revealed: boolean[], mapId = 'map-a') => receive('fog:updated', { mapId, fogState: { cols: 2, rows: 2, revealed } });
const covered = [false, false, false, false];
const notice = () => screen.queryByRole('region', { name: 'Fog covers this map' });
const PLAYER_NOTE = 'The GM has not revealed this area yet.';
const show = (compact = false) => render(<LayoutProvider compact={compact}><MapCanvas /></LayoutProvider>);

beforeAll(() => {
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { value: () => null, configurable: true });
  class RO { observe() {} unobserve() {} disconnect() {} }
  Object.defineProperty(window, 'ResizeObserver', { value: RO, configurable: true });
});

beforeEach(() => {
  act(() => { useGameStore.getState().clearGameState(); });
  h.sent.length = 0;
  updateMap.mockReset().mockResolvedValue({});
  h.set({ userRole: 'GM', currentMap: map(), isPreparing: false });
});

describe('the GM on a map wholly under fog', () => {
  it.each([false, true])('is told that players see nothing of it (compact: %s)', (compact) => {
    show(compact);
    expect(notice()).toBeNull(); // not before the fog is known
    gmFog(covered);
    expect(notice()).toHaveTextContent('Players cannot see this map');
  });

  it('is told nothing once any of it is revealed, with fog off, or on a map being prepared', () => {
    show();
    gmFog([true, false, false, false]);
    expect(notice()).toBeNull();
    gmFog(covered);
    act(() => { h.set({ isPreparing: true }); });
    expect(notice()).toBeNull();
    act(() => { h.set({ isPreparing: false, currentMap: map({ fogEnabled: false }) }); });
    expect(notice()).toBeNull();
  });

  it('reveals it all from the notice, as the fog panel does', () => {
    show();
    gmFog(covered);
    fireEvent.click(within(notice()!).getByRole('button', { name: 'Reveal all' }));
    expect(h.sent).toContainEqual(['fog:operation', { mapId: 'map-a', operation: { op: 'reveal_all' } }]);
    expect(notice()).toBeNull();
  });

  it('turns the fog off from the notice, as the fog panel does', async () => {
    show();
    gmFog(covered);
    await act(async () => { fireEvent.click(within(notice()!).getByRole('button', { name: 'Turn fog off' })); });
    expect(updateMap).toHaveBeenCalledWith('campaign-1', 'map-a', { fogEnabled: false });
    expect(notice()).toBeNull();
  });

  it("is not told of a map whose fog has not arrived yet from the last map's", () => {
    show();
    gmFog(covered);
    act(() => { h.set({ currentMap: map({ id: 'map-b' }) }); });
    expect(notice()).toBeNull();
    gmFog(covered, 'map-b');
    expect(notice()).not.toBeNull();
  });

  it.each(['Reveal all', 'Turn fog off', 'Close this notice'])('leaves the keyboard on the map after %s', async (name) => {
    show();
    gmFog(covered);
    const button = within(notice()!).getByRole('button', { name });
    button.focus();
    await act(async () => { fireEvent.click(button); });
    expect(screen.getByRole('application')).toHaveFocus();
  });

  it("drops the panel's Confirm? when the map changes, so one click cannot reveal the next map", () => {
    show();
    gmFog(covered);
    fireEvent.click(screen.getByText('Fog of War'));
    fireEvent.click(screen.getByLabelText('Reveal entire map'));
    act(() => { h.set({ currentMap: map({ id: 'map-b' }) }); });
    fireEvent.click(screen.getByLabelText('Reveal entire map'));
    expect(h.sent.filter(([event]) => event === 'fog:operation')).toEqual([]);
  });

  describe('what the fog panel says it did', () => {
    const twice = (name: string) => { fireEvent.click(screen.getByLabelText(name)); fireEvent.click(screen.getByLabelText(name)); };
    const HIDDEN = 'Entire map hidden.';
    const REVEALED = 'Entire map revealed.';
    beforeEach(() => {
      show();
      gmFog([true, false, false, false]);
      fireEvent.click(screen.getByText('Fog of War'));
    });

    it("goes when the notice's Reveal all undoes it", () => {
      twice('Hide entire map');
      expect(screen.getByText(HIDDEN)).toBeInTheDocument();
      fireEvent.click(within(notice()!).getByRole('button', { name: 'Reveal all' }));
      expect(screen.queryByText(HIDDEN)).toBeNull();
    });

    it('goes at any later change of the fog, and does not come back; the echo of its own keeps it', () => {
      twice('Hide entire map');
      gmFog(covered);
      expect(screen.getByText(HIDDEN)).toBeInTheDocument();
      gmFog([false, true, false, false]);
      expect(screen.queryByText(HIDDEN)).toBeNull();
      gmFog(covered);
      expect(screen.queryByText(HIDDEN)).toBeNull();
      twice('Reveal entire map');
      expect(screen.getByText(REVEALED)).toBeInTheDocument();
      gmFog([true, true, true, false]);
      expect(screen.queryByText(REVEALED)).toBeNull();
    });
  });

  it('may close it, for that map alone', () => {
    show();
    gmFog(covered);
    fireEvent.click(within(notice()!).getByRole('button', { name: 'Close this notice' }));
    expect(notice()).toBeNull();
    act(() => { h.set({ currentMap: map({ id: 'map-b' }) }); });
    gmFog(covered, 'map-b');
    expect(notice()).not.toBeNull();
  });
});

describe('a player on a map wholly under fog', () => {
  beforeEach(() => { h.set({ userRole: 'PLAYER' }); });

  it.each([false, true])('is told the GM has not revealed it, until some of it is (compact: %s)', (compact) => {
    show(compact);
    expect(screen.queryByText(PLAYER_NOTE)).toBeNull();
    receive('fog:cells', { mapId: 'map-a', revealedCells: [] });
    expect(screen.getByText(PLAYER_NOTE)).toBeInTheDocument();
    expect(notice()).toBeNull();
    receive('fog:cells', { mapId: 'map-a', revealedCells: [1] });
    expect(screen.queryByText(PLAYER_NOTE)).toBeNull();
  });

  it("is not told so from the last map's fog", () => {
    show();
    receive('fog:cells', { mapId: 'map-a', revealedCells: [] });
    act(() => { h.set({ currentMap: map({ id: 'map-b' }) }); });
    expect(screen.queryByText(PLAYER_NOTE)).toBeNull();
    receive('fog:cells', { mapId: 'map-b', revealedCells: [] });
    expect(screen.getByText(PLAYER_NOTE)).toBeInTheDocument();
  });
});

it('says there is no map once', () => {
  h.set({ currentMap: null });
  show();
  expect(screen.getAllByText('No map loaded')).toHaveLength(1);
});

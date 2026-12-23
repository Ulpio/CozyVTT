/**
 * A row tapped in the initiative column asks the map to centre on its token
 * (requestCentreOn), and the turn passing to a token off the screen moves it there. The stand-ins are MapCanvasNoTokenHint.test.tsx's; the
 * view is read from useMapControls, wrapped to keep its latest return.
 */

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, act, fireEvent, screen } from '@testing-library/react';
import { TokenLayer, TokenType, type CampaignMap, type Token } from '@/types';

const controls = vi.hoisted(() => ({ current: null as null | { zoom: number; panOffset: { x: number; y: number }; panBy: (dx: number, dy: number) => void; zoomIn: (about?: { x: number; y: number }) => void } }));

const h = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let version = 0;
  const state = {
    userRole: 'PLAYER' as string,
    currentMap: null as unknown,
    spiritLayerEnabled: false,
    playerSpiritVisible: false,
    memberships: [] as Array<{ userId: string; role: string; user: { displayName: string } }>,
  };
  const raw = {
    on() { return raw; },
    off() { return raw; },
    emit() { return raw; },
  };
  return {
    state,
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
  const mapActions = (await import('@/test/viewedMapContext')).mapActionsFor(() => h.state.currentMap, () => undefined);
  const noop = () => undefined;
  const campaign = {
    id: 'campaign-1', name: 'Test', status: 'ACTIVE', characters: [], maps: [{ id: 'map-a', name: 'Map A' }],
    get spiritLayerEnabled() { return h.state.spiritLayerEnabled; },
    get memberships() { return h.state.memberships; },
  };
  return {
    useCampaign: () => {
      useSyncExternalStore(h.subscribe, h.snapshot);
      return {
        currentMap: h.state.currentMap,
        viewedMap: h.state.currentMap,
        setCurrentMap: noop,
        ...mapActions,
        userRole: h.state.userRole,
        campaign,
        updateCampaignSpiritLayer: noop,
        gmViewBothPlanes: false,
        playerSpiritVisible: h.state.playerSpiritVisible,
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
  const client = new Proxy({ getSocket: () => h.raw } as Record<string, unknown>, {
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

vi.mock('@/services/map.service', () => ({
  default: { updateMap: vi.fn().mockResolvedValue({}), getMaps: vi.fn().mockResolvedValue([]), getMap: vi.fn() },
}));

vi.mock('@/services/api', () => {
  const client = new Proxy({}, { get: () => vi.fn().mockResolvedValue({}) });
  return { api: client, default: client };
});

vi.mock('@/hooks/useMapControls', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/hooks/useMapControls')>();
  return {
    ...real,
    useMapControls: (config: Parameters<typeof real.useMapControls>[0]) => {
      const value = real.useMapControls(config);
      controls.current = value;
      return value;
    },
  };
});

import MapCanvasOnly from '../MapCanvas';
import { LayoutProvider } from '@/contexts/LayoutContext';
import { useGameStore } from '@/stores/gameStore';
import { useActionStore } from '@/stores/actionStore';
import { mouse } from '@/test/pointer';
import { longsword } from '../actionBar/__tests__/barHarness';


function mapWith(extra: Partial<CampaignMap> = {}): CampaignMap {
  return {
    id: 'map-a',
    campaignId: 'campaign-1',
    name: 'Map A',
    imageUrl: '/api/assets/maps/x',
    width: 20,
    height: 20,
    gridSize: 50,
    tokens: [],
    wallSegments: [],
    lights: [],
    fogEnabled: false,
    lightingEnabled: true,
    globalIllumination: false,
    explorationEnabled: false,
    ...extra,
  } as unknown as CampaignMap;
}

/** A one-square token on the material plane, controlled by nobody unless given. */
function token(id: string, extra: Partial<Token> = {}): Token {
  return {
    id, name: `Token ${id}`, imageUrl: '', characterId: null, position: { x: 2, y: 2 }, size: { width: 1, height: 1 },
    layer: TokenLayer.TOKEN, visible: true, type: TokenType.PLAYER, conditions: [], rotation: 0, controlledBy: null,
    hp: null, showHpBar: false, ...extra,
  } as unknown as Token;
}

/** Tokens on the map, as the page holds them once it has loaded. */
function show(...tokens: Token[]) {
  act(() => { useGameStore.getState().setTokens(tokens, 'map-a'); });
}

function MapCanvas() {
  return (
    <LayoutProvider compact={false}>
      <MapCanvasOnly />
    </LayoutProvider>
  );
}

const CANVAS = { width: 800, height: 600 };

beforeAll(() => {
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { value: () => null, configurable: true });
  class RO { observe() {} unobserve() {} disconnect() {} }
  Object.defineProperty(window, 'ResizeObserver', { value: RO, configurable: true });
  HTMLElement.prototype.getBoundingClientRect = () => ({
    x: 0, y: 0, left: 0, top: 0, right: CANVAS.width, bottom: CANVAS.height, ...CANVAS, toJSON: () => ({}),
  });
});

beforeEach(() => {
  act(() => { useGameStore.getState().clearGameState(); });
  h.set({
    userRole: 'PLAYER',
    currentMap: mapWith(),
    memberships: [
      { userId: 'dm', role: 'GM', user: { displayName: 'Dee' } },
      { userId: 'me', role: 'PLAYER', user: { displayName: 'Me' } },
    ],
  });
});

/** Where the token's centre is on the canvas, from the view the map is in. */
function screenCentre(t: Token) {
  const { zoom, panOffset } = controls.current!;
  const map = mapWith();
  const w = t.size?.width ?? 1;
  const hgt = t.size?.height ?? 1;
  return {
    x: (t.position.x + w / 2) * map.gridSize * zoom + panOffset.x,
    y: (map.height - t.position.y - hgt / 2) * map.gridSize * zoom + panOffset.y,
  };
}

describe('the map given another size', () => {
  const resizeTo = (width: number, height: number) => {
    Object.assign(CANVAS, { width, height });
    act(() => { window.dispatchEvent(new Event('resize')); });
  };
  const middle = () => {
    const { zoom, panOffset } = controls.current!;
    return { x: (CANVAS.width / 2 - panOffset.x) / zoom, y: (CANVAS.height / 2 - panOffset.y) / zoom };
  };

  it('keeps in the middle what was there when the arrangement changes', () => {
    resizeTo(375, 500);
    try {
      render(<MapCanvas />);
      const t = token('far', { position: { x: 15, y: 4 } });
      show(t);
      act(() => { useGameStore.getState().requestCentreOn('far'); });
      const before = middle();
      resizeTo(1280, 700);
      expect(middle().x).toBeCloseTo(before.x, 3);
      expect(middle().y).toBeCloseTo(before.y, 3);
    } finally { resizeTo(800, 600); }
  });

  it('moves nothing when a row under the map comes or goes', () => {
    render(<MapCanvas />);
    const before = { ...controls.current!.panOffset };
    try {
      resizeTo(800, 550);
      expect(controls.current!.panOffset).toEqual(before);
    } finally { resizeTo(800, 600); }
  });

  // The side panel's scrollbar comes with the taller bar and leaves on its
  // own, before or after it.
  it.each([
    ['the width comes back first', [[785, 560], [800, 560], [800, 600]]],
    ['the height comes back first', [[785, 560], [785, 600], [800, 600]]],
    ['both come back at once', [[800, 560], [785, 560], [800, 600]]],
    ['a panel opens with it', [[500, 560], [500, 600], [800, 600]]],
  ])('comes back exactly to where it was, however often: %s', (_, steps) => {
    render(<MapCanvas />);
    const before = { ...controls.current!.panOffset };
    try {
      for (let i = 0; i < 5; i += 1) for (const [width, height] of steps) resizeTo(width, height);
      expect(controls.current!.panOffset).toEqual(before);
    } finally { resizeTo(800, 600); }
  });

  it.each([['a scrollbar', 785], ['a side panel', 560]])('does not move the map up or down when the bar grows with %s', (_, width) => {
    render(<MapCanvas />);
    const before = controls.current!.panOffset.y;
    try {
      resizeTo(width, 600);
      resizeTo(width, 560);
      expect(controls.current!.panOffset.y).toBe(before);
    } finally { resizeTo(800, 600); }
  });

  it("keeps the viewer's own pan and zoom made while the bar was tall", () => {
    render(<MapCanvas />);
    try {
      resizeTo(785, 560);
      act(() => { controls.current!.panBy(-120, 45); });
      const panned = { ...controls.current!.panOffset };
      resizeTo(800, 560);
      resizeTo(800, 600);
      expect(controls.current!.panOffset).toEqual({ x: panned.x + 7.5, y: panned.y });
      act(() => { controls.current!.zoomIn({ x: 10, y: 10 }); });
      const zoomed = { zoom: controls.current!.zoom, pan: { ...controls.current!.panOffset } };
      resizeTo(785, 560);
      resizeTo(800, 600);
      expect({ zoom: controls.current!.zoom, pan: controls.current!.panOffset }).toEqual(zoomed);
    } finally { resizeTo(800, 600); }
  });
});

describe('centring the map on a combatant', () => {
  it('puts a token on the current map at the canvas centre', () => {
    render(<MapCanvas />);
    const far = token('far', { position: { x: 10, y: 10 } });
    show(far);
    act(() => { useGameStore.getState().requestCentreOn('far'); });
    const at = screenCentre(far);
    expect(Math.abs(at.x - CANVAS.width / 2)).toBeLessThanOrEqual(1);
    expect(Math.abs(at.y - CANVAS.height / 2)).toBeLessThanOrEqual(1);
  });

  it('centres a multi-square token by its middle', () => {
    render(<MapCanvas />);
    const big = token('big', { position: { x: 3, y: 4 }, size: { width: 3, height: 3 } });
    show(big);
    act(() => { useGameStore.getState().requestCentreOn('big'); });
    const at = screenCentre(big);
    expect(Math.abs(at.x - CANVAS.width / 2)).toBeLessThanOrEqual(1);
    expect(Math.abs(at.y - CANVAS.height / 2)).toBeLessThanOrEqual(1);
  });

  it('leaves the view alone for a token that is not on this map', () => {
    render(<MapCanvas />);
    show(token('here'));
    const before = { ...controls.current!.panOffset };
    act(() => { useGameStore.getState().requestCentreOn('elsewhere'); });
    expect(controls.current!.panOffset).toEqual(before);
  });

  it('leaves the view alone when the store holds the tokens of another map', () => {
    render(<MapCanvas />);
    act(() => { useGameStore.getState().setTokens([token('there', { position: { x: 10, y: 10 } })], 'map-b'); });
    const before = { ...controls.current!.panOffset };
    act(() => { useGameStore.getState().requestCentreOn('there'); });
    expect(controls.current!.panOffset).toEqual(before);
  });
});

describe('the map as the turn passes', () => {
  /** Off the 800 by 600 canvas, and on it. */
  const FAR = { position: { x: 17, y: 2 } };
  const NEAR = { position: { x: 2, y: 17 } };
  const mine = { controlledBy: 'me' };
  const turnOf = (currentTokenId: string | null) => act(() => {
    useGameStore.getState().setCombatState({ active: currentTokenId !== null, round: 1, currentTokenId, combatants: [], spend: {} });
  });
  const pan = () => ({ ...controls.current!.panOffset });
  const centred = (t: Token) => {
    const at = screenCentre(t);
    expect(at.x).toBeCloseTo(CANVAS.width / 2, 1);
    expect(at.y).toBeCloseTo(CANVAS.height / 2, 1);
  };
  let still = true;
  const media = window.matchMedia;
  const canvas = () => document.querySelector('canvas:last-of-type') as HTMLCanvasElement;
  /** The map open with a turn already going, and these tokens on it. */
  const table = (role: string, ...tokens: Token[]) => {
    h.set({ userRole: role });
    render(<MapCanvas />);
    show(token('first', NEAR), ...tokens);
    turnOf('first');
  };
  const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

  beforeEach(() => {
    still = true;
    window.matchMedia = ((query: string) => ({
      matches: still && query.includes('prefers-reduced-motion'), media: query,
      addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
    })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => { window.matchMedia = media; useActionStore.setState({ pending: null }); });

  it("goes to any drawn token off the GM's screen, and stays for one on it", () => {
    const goblin = token('goblin', FAR);
    table('GM', goblin, token('near', NEAR));
    const before = pan();
    turnOf('near');
    expect(pan()).toEqual(before);
    turnOf('goblin');
    centred(goblin);
  });

  it("goes to a player's own token, and for no one else's turn", () => {
    const own = token('own', { ...FAR, ...mine });
    table('PLAYER', own, token('goblin', FAR));
    const before = pan();
    turnOf('goblin');
    expect(pan()).toEqual(before);
    turnOf('own');
    centred(own);
  });

  it('gives nothing away of a token the player is not sent, on its turn or when it shows after', () => {
    table('PLAYER');
    const before = pan();
    turnOf('unseen');
    show(token('first', NEAR), token('unseen', { ...FAR, ...mine }));
    expect(pan()).toEqual(before);
  });

  it('stays for a spectator, and for a turn already going as the map opens', () => {
    act(() => { useGameStore.getState().setTokens([token('goblin', FAR)], 'map-a'); });
    turnOf('goblin');
    h.set({ userRole: 'GM' });
    const { unmount } = render(<MapCanvas />);
    expect(pan()).toEqual({ x: 0, y: 0 });
    unmount();
    table('SPECTATOR', token('own', { ...FAR, ...mine }));
    turnOf('own');
    expect(pan()).toEqual({ x: 0, y: 0 });
  });

  describe('stays while the GM', () => {
    const goblin = token('goblin', FAR);
    const unmoved = () => {
      const before = pan();
      turnOf('goblin');
      expect(pan()).toEqual(before);
    };
    it('drags the map', () => {
      table('GM', goblin);
      mouse.down(canvas(), { clientX: 300, clientY: 300 });
      unmoved();
      mouse.up(canvas(), { clientX: 300, clientY: 300 });
      turnOf('first');
      turnOf('goblin');
      centred(goblin);
    });
    it('holds a token', () => {
      table('GM', goblin);
      const at = { clientX: 125, clientY: 125 };
      mouse.down(canvas(), at);
      mouse.up(canvas(), at);
      unmoved();
    });
    it('chooses a target', () => {
      table('GM', goblin);
      act(() => useActionStore.setState({ pending: { actorTokenId: 'first', option: longsword, picked: [], area: null } }));
      unmoved();
    });
    it.each(['Ruler — measure distance', 'AoE Shape — area of effect overlay'])('measures (%s)', (title) => {
      table('GM', goblin);
      fireEvent.click(screen.getByTitle(title));
      unmoved();
    });
    it('has a wall tool up', () => {
      table('GM', goblin);
      fireEvent.click(screen.getByText('Walls'));
      fireEvent.click(screen.getByLabelText('Wall draw mode'));
      unmoved();
    });
  });

  it('stays for a turn already going that is only heard of once the map is open, and goes with the next', () => {
    const goblin = token('goblin', FAR);
    h.set({ userRole: 'GM' });
    render(<MapCanvas />);
    show(token('first', NEAR), goblin);
    turnOf('goblin');
    expect(pan()).toEqual({ x: 0, y: 0 });
    turnOf('first');
    turnOf('goblin');
    centred(goblin);
  });

  it('goes to the first in the order when a fight starts', () => {
    const goblin = token('goblin', FAR);
    h.set({ userRole: 'GM' });
    render(<MapCanvas />);
    show(goblin);
    turnOf(null);
    turnOf('goblin');
    centred(goblin);
  });

  it.each([
    ['the bar grows', 800, 540], ['the canvas narrows', 700, 600], ['both, with a scrollbar', 785, 560],
  ])('still ends on the token when %s as the turn starts, and is left there as it goes back', async (_, width, height) => {
    still = false;
    const resizeTo = (w: number, hgt: number) => {
      Object.assign(CANVAS, { width: w, height: hgt });
      act(() => { window.dispatchEvent(new Event('resize')); });
    };
    try {
      const goblin = token('goblin', FAR);
      table('GM', goblin);
      turnOf('goblin');
      await wait(80);
      resizeTo(width, height);
      await wait(900);
      centred(goblin);
      const small = pan();
      resizeTo(800, 600);
      expect(pan()).toEqual({ x: small.x + (800 - width) / 2, y: small.y });
      resizeTo(width, height);
      expect(pan()).toEqual(small);
    } finally { resizeTo(800, 600); }
  });

  it('goes by where the map is now when the turn passes again on the way', async () => {
    still = false;
    const goblin = token('goblin', FAR);
    // On the screen at both ends of the way; the first is left behind by it.
    const between = token('between', { position: { x: 12, y: 8 } });
    table('GM', goblin, between);
    turnOf('goblin');
    await wait(150);
    turnOf('between');
    const stopped = pan();
    expect(stopped.x).toBeLessThan(-125);
    await wait(500);
    expect(pan()).toEqual(stopped);
    turnOf('first');
    await wait(900);
    centred(token('first', NEAR));
  });

  it('glides there, and gives way to a pan or a press on the way', async () => {
    still = false;
    const goblin = token('goblin', FAR);
    table('GM', goblin);
    turnOf('goblin');
    expect(pan()).toEqual({ x: 0, y: 0 });
    await wait(900);
    centred(goblin);

    act(() => { controls.current!.panBy(2000, 0); });
    turnOf('first');
    turnOf('goblin');
    act(() => { controls.current!.panBy(0, 700); });
    const left = pan();
    await wait(300);
    expect(pan()).toEqual(left);

    turnOf('first');
    turnOf('goblin');
    mouse.down(canvas(), { clientX: 300, clientY: 300 });
    const pressed = pan();
    await wait(300);
    expect(pan()).toEqual(pressed);
    mouse.up(canvas(), { clientX: 300, clientY: 300 });
  });

  it('stops on the way when another map is opened, before its picture has loaded', async () => {
    still = false;
    table('GM', token('goblin', FAR));
    turnOf('goblin');
    await wait(100);
    act(() => { h.set({ currentMap: mapWith({ id: 'map-b', name: 'Map B' }) }); });
    const left = pan();
    expect(left).not.toEqual({ x: 0, y: 0 });
    await wait(300);
    expect(pan()).toEqual(left);
  });
});

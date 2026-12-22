/**
 * The compact layout's Actions button: drawn only for a viewer who has an
 * action bar, and it opens the bar in a sheet.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { TableHosts } from '@/components/campaign/tableHosts';
import { LayoutProvider } from '@/contexts/LayoutContext';
import { useGameStore } from '@/stores/gameStore';
import { CampaignStatus } from '@/types';
import type { Campaign } from '@/types';
import { h, token, longsword, combatTurn } from '@/components/campaign/actionBar/__tests__/barHarness';

vi.mock('react-router', () => ({ useNavigate: () => () => undefined }));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ userRole: h.role, campaign: { id: 'camp-1', gameSystem: h.gameSystem, characters: h.characters }, currentMap: { id: 'map-1' } }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: h.userId } }) }));
vi.mock('@/contexts/WebSocketContext', () => {
  const ws = { status: 'connected', error: null, reconnect: () => undefined };
  return { useWebSocket: () => ws, useOptionalWebSocket: () => ws };
});
vi.mock('@/services/actions.service', () => ({ actionsService: { list: async () => ({ options: [longsword] }), resolve: vi.fn(), pendingSaves: async () => [] } }));
vi.mock('@/services/api', () => ({ api: { getCharacter: async () => ({ character: { id: 'c1', gameSystem: 'FIFTH_EDITION', name: 'B', updatedAt: '1', data: {} } }) } }));
vi.mock('@/hooks/useTableRoll', () => ({ useTableRoll: () => vi.fn() }));
vi.mock('@/services/socket', () => ({ default: { on: () => undefined, off: () => undefined } }));

import CompactTable from '../CompactTable';

const campaign = { id: 'camp-1', name: 'The Sunken Crown', status: CampaignStatus.ACTIVE, ownerId: 'owner', memberships: [], characters: [] } as unknown as Campaign;

function table() {
  render(
    <LayoutProvider compact>
      <TableHosts parts={{ map: <div />, session: <div />, party: <div /> }}>
        <CompactTable campaign={campaign} isOwner={false} onOpenTool={vi.fn()} onOpenDocuments={vi.fn()} onOpenShortcuts={vi.fn()} />
      </TableHosts>
    </LayoutProvider>
  );
}

beforeEach(() => {
  cleanup();
  h.role = 'PLAYER';
  h.gameSystem = 'FIFTH_EDITION';
  h.userId = 'u1';
  h.characters = [{ id: 'c1', userId: 'u1', name: 'B' }];
  act(() => {
    useGameStore.getState().clearGameState();
    useGameStore.getState().setTokens([token({ id: 't1', characterId: 'c1', name: 'Brienne' })], 'map-1');
  });
});

describe('the Actions button', () => {
  it('opens the action bar in a sheet', async () => {
    table();
    const bar = screen.getByRole('navigation', { name: 'Table' });
    fireEvent.click(within(bar).getByRole('button', { name: /^Actions/ }));
    expect(await screen.findByRole('button', { name: 'Longsword' })).toBeInTheDocument();
  });

  it('is not there outside a 5e campaign', () => {
    h.gameSystem = 'HORROR_D100';
    table();
    expect(within(screen.getByRole('navigation', { name: 'Table' })).queryByRole('button', { name: /^Actions/ })).toBeNull();
  });

  it('is not there for a player with no token on the map', () => {
    h.characters = [];
    table();
    expect(within(screen.getByRole('navigation', { name: 'Table' })).queryByRole('button', { name: /^Actions/ })).toBeNull();
  });
});

describe("the player's turn, with the map on screen", () => {
  const turnOf = (tokenId: string, mine: boolean) => act(() => {
    useGameStore.getState().setCombatState({ active: true, round: 1, currentTokenId: tokenId, combatants: [], spend: mine ? { [tokenId]: combatTurn().spend } : {} } as never);
  });
  const actionsButton = () => within(screen.getByRole('navigation', { name: 'Table' })).getByRole('button', { name: /^Actions/ });

  it('is said under the map with the way to the actions, and marked on the Actions button', async () => {
    table();
    turnOf('t1', true);
    expect(screen.getByText('Your turn: Brienne').closest('[role="status"]')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'End turn' })).toBeInTheDocument();
    expect(within(actionsButton()).getByText('Turn')).toBeInTheDocument();
    expect(actionsButton()).toHaveAccessibleName(/Your turn/);
    fireEvent.click(screen.getByRole('button', { name: 'See actions' }));
    expect(await screen.findByRole('button', { name: 'Longsword' })).toBeInTheDocument();
  });

  it('is not said on the turn of another', () => {
    table();
    turnOf('goblin', false);
    expect(screen.queryByText(/Your turn/)).toBeNull();
    expect(actionsButton()).toHaveAccessibleName('Actions');
  });

  it('gives way to the target being picked', async () => {
    const { useActionStore } = await import('@/stores/actionStore');
    table();
    turnOf('t1', true);
    act(() => { useActionStore.setState({ pending: { actorTokenId: 't1', option: longsword, picked: [], area: null } }); });
    expect(screen.queryByText('Your turn: Brienne')).toBeNull();
    act(() => { useActionStore.setState({ pending: null }); });
  });
});

describe('the action bar away from its sheet', () => {
  it('shows the concentration question with the sheet closed', async () => {
    const { useActionStore } = await import('@/stores/actionStore');
    table();
    act(() => { useActionStore.setState({ concentrationConfirm: { mapId: 'map-1', actorTokenId: 't1', actionId: 'attack:0', mode: 'normal' } }); });
    expect(await screen.findByRole('heading', { name: 'Concentration' })).toBeInTheDocument();
    act(() => { useActionStore.setState({ concentrationConfirm: null }); });
  });

  it('shows the target hint with Cancel while an action waits and the sheet is closed', async () => {
    const { useActionStore } = await import('@/stores/actionStore');
    table();
    act(() => { useActionStore.setState({ pending: { actorTokenId: 't1', option: longsword, picked: [], area: null } }); });
    expect(screen.getByText('Choose a target for Longsword')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(useActionStore.getState().pending).toBeNull();
  });
});

describe('moving before the target', () => {
  it('is offered in the hint, which then sends back to the target', async () => {
    const { useActionStore } = await import('@/stores/actionStore');
    table();
    act(() => { useActionStore.setState({ pending: { actorTokenId: 't1', option: longsword, picked: [], area: null } }); });
    fireEvent.click(screen.getByRole('button', { name: 'Move first' }));
    expect(screen.getByText(/Longsword stays picked/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Choose the target' }));
    expect(screen.getByText('Choose a target for Longsword')).toBeInTheDocument();
    act(() => { useActionStore.setState({ pending: null }); });
  });

  it('asks about a doubtful heal over the table, and Go back keeps the action', async () => {
    const { useActionStore } = await import('@/stores/actionStore');
    table();
    const go = vi.fn();
    act(() => { useActionStore.setState({ pending: { actorTokenId: 't1', option: longsword, picked: [], area: null }, healAsk: { name: 'Goblin', why: 'hostile', go } }); });
    expect(await screen.findByText(/^Goblin is hostile/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
    expect(go).not.toHaveBeenCalled();
    expect(useActionStore.getState().pending).not.toBeNull();
    act(() => { useActionStore.setState({ pending: null }); });
  });
});

describe('the target hint with several targets', () => {
  it('counts the picks and confirms them', async () => {
    const { useActionStore } = await import('@/stores/actionStore');
    const confirmPending = vi.fn(async () => ({ ok: true }));
    const rays = { id: 'spell:rays', name: 'Scorching Ray', group: 'spell' as const, resolution: 'attack' as const, spellLevel: 2, targeting: { kind: 'multi' as const, count: 3, perSlot: 1, distinct: false } };
    table();
    act(() => { useActionStore.setState({ pending: { actorTokenId: 't1', option: rays, slotLevel: 3, picked: ['a', 'b'], area: null }, confirmPending } as never); });
    expect(screen.getByText('Choose a target for each shot of Scorching Ray')).toBeInTheDocument();
    const bless = { ...rays, name: 'Bless', targeting: { kind: 'multi' as const, count: 1, perSlot: 0, distinct: true } };
    act(() => { useActionStore.setState({ pending: { actorTokenId: 't1', option: bless, slotLevel: 2, picked: [], area: null } } as never); });
    expect(screen.getByText('Choose a target for Bless')).toBeInTheDocument();
    act(() => { useActionStore.setState({ pending: { actorTokenId: 't1', option: rays, slotLevel: 3, picked: ['a', 'b'], area: null } } as never); });
    expect(screen.getByText('2 of 4')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeDisabled();
    act(() => { useActionStore.setState((s) => ({ pending: { ...s.pending!, picked: ['a', 'b', 'a', 'c'] } })); });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(confirmPending).toHaveBeenCalled();
    act(() => { useActionStore.setState({ pending: null }); });
  });
});

describe('the target hint with an area around the caster', () => {
  it('offers Confirm at once, with no tap', async () => {
    const { useActionStore } = await import('@/stores/actionStore');
    const aura = { id: 'spell:aura', name: 'Aura', group: 'spell' as const, resolution: 'save' as const, cost: 'action' as const, spellLevel: 1, reach: { kind: 'self' as const }, targeting: { kind: 'area' as const, area: { shape: 'sphere' as const, sizeFt: 10 }, origin: 'self' as const } };
    table();
    act(() => { useActionStore.getState().begin({ actorTokenId: 't1', option: aura, slotLevel: 1 }); });
    expect(screen.getByText('Aura around the caster: Confirm to cast')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeEnabled();
    act(() => { useActionStore.setState({ pending: null }); });
  });
});

describe('the sheet while an action waits', () => {
  const effect = { id: 'fire', when: { on: 'hit' as const, scope: 'any' as const }, if: [], do: { do: 'extraDamage' as const, dice: '1d6', damageType: 'fire' }, limit: { kind: 'oncePerTurn' as const } };

  it('stays for an action with item effects to tick, and gets out of the way of any other', async () => {
    const { useActionStore } = await import('@/stores/actionStore');
    table();
    const button = within(screen.getByRole('navigation', { name: 'Table' })).getByRole('button', { name: /^Actions/ });
    fireEvent.click(button);
    await screen.findByRole('button', { name: 'Longsword' });
    const itemOptions = [{ key: 'k', label: 'Blade', itemName: 'Blade', effect, usesLeft: null }];
    act(() => { useActionStore.getState().begin({ actorTokenId: 't1', option: { ...longsword, itemOptions } }); });
    expect(button).toHaveAttribute('aria-expanded', 'true');
    act(() => { useActionStore.getState().begin({ actorTokenId: 't1', option: longsword }); });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    act(() => { useActionStore.getState().cancel(); });
  });

  it('offers the way to the map, where the target is, while the effects are ticked', async () => {
    const { useActionStore } = await import('@/stores/actionStore');
    table();
    const button = within(screen.getByRole('navigation', { name: 'Table' })).getByRole('button', { name: /^Actions/ });
    fireEvent.click(button);
    await screen.findByRole('button', { name: 'Longsword' });
    const itemOptions = [{ key: 'k', label: 'Blade', itemName: 'Blade', effect, usesLeft: null }];
    act(() => { useActionStore.getState().begin({ actorTokenId: 't1', option: { ...longsword, itemOptions } }); });
    fireEvent.click(screen.getByRole('button', { name: 'Go to the map' }));
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(useActionStore.getState().pending).not.toBeNull();
    expect(screen.getByText('Choose a target for Longsword')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Go to the map' })).toBeNull();
    act(() => { useActionStore.getState().cancel(); });
  });

  it('keeps an action begun for the character just switched to, and one whose sheet is closed', async () => {
    const { useActionStore } = await import('@/stores/actionStore');
    h.characters = [{ id: 'c1', userId: 'u1', name: 'B' }, { id: 'c2', userId: 'u1', name: 'M' }];
    act(() => { useGameStore.getState().setTokens([token({ id: 't1', characterId: 'c1', name: 'Brienne' }), token({ id: 't2', characterId: 'c2', name: 'Merlo' })], 'map-1'); });
    table();
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Table' })).getByRole('button', { name: /^Actions/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Merlo' }));
    act(() => { useActionStore.getState().begin({ actorTokenId: 't2', option: longsword }); });
    expect(useActionStore.getState().pending?.actorTokenId).toBe('t2');
    expect(screen.getByText('Choose a target for Longsword')).toBeInTheDocument();
    act(() => { useActionStore.getState().cancel(); });
  });

  it("drops the GM's action when another token is selected with the sheet closed", async () => {
    const { useActionStore } = await import('@/stores/actionStore');
    h.role = 'GM';
    act(() => {
      useGameStore.getState().setTokens([token({ id: 't1', name: 'Goblin' }), token({ id: 't2', name: 'Orc' })], 'map-1');
      useGameStore.getState().selectToken('t1');
    });
    table();
    act(() => { useActionStore.getState().begin({ actorTokenId: 't1', option: longsword }); });
    expect(useActionStore.getState().pending).not.toBeNull();
    act(() => { useGameStore.getState().selectToken('t2'); });
    expect(useActionStore.getState().pending).toBeNull();
  });
});

describe('an item that fired, or is used from a sheet', () => {
  it('asks under the map, and steps aside while a target is picked', async () => {
    const { useActionStore } = await import('@/stores/actionStore');
    const { useEffectPromptStore } = await import('@/stores/effectPromptStore');
    table();
    const effect = { id: 'e', when: { on: 'turnStart' }, if: [], do: { do: 'heal', amount: '5', temporary: false }, limit: { kind: 'oncePerTurn' } };
    act(() => { useEffectPromptStore.getState().apply('m1', { kind: 'action', targets: [], prompts: [{ id: 'p', characterId: 'c1', itemName: 'Ring', status: 'open', effect }] }); });
    const notice = screen.getByRole('region', { name: 'Items that can act' });
    // In the flow under the map, not over it.
    expect(notice.closest('main')).toBeNull();
    expect(notice.className).toContain('shrink-0');
    act(() => { useActionStore.setState({ pending: { actorTokenId: 't1', option: longsword, picked: [], area: null } }); });
    expect(screen.queryByRole('region', { name: 'Items that can act' })).toBeNull();
    act(() => { useActionStore.setState({ pending: null }); useEffectPromptStore.getState().clear(); });
  });

  it('closes the sheet it was picked in, so the map can be touched', async () => {
    const { useActionStore } = await import('@/stores/actionStore');
    table();
    const party = () => within(screen.getByRole('navigation', { name: 'Table' })).getByRole('button', { name: /^Party/ });
    fireEvent.click(party());
    expect(party()).toHaveAttribute('aria-expanded', 'true');
    act(() => { useActionStore.setState({ pending: { actorTokenId: 't1', option: longsword, picked: [], area: null } }); });
    expect(party()).toHaveAttribute('aria-expanded', 'false');
    act(() => { useActionStore.setState({ pending: null }); });
  });
});

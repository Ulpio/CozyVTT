/**
 * The map area of a campaign with no map on screen. A new campaign's GM read
 * "Upload a map to get started" with nothing there to press.
 */

import { it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const { page } = vi.hoisted(() => ({
  page: { userRole: 'GM', campaign: { id: 'camp-1', memberships: [] as { role: string }[], maps: [] as { id: string }[] } },
}));
vi.mock('@/contexts/CampaignContext', () => ({ useCampaign: () => page }));
vi.mock('../InvitePlayerModal', () => ({
  default: ({ open, campaignId, onClose }: { open: boolean; campaignId: string; onClose: () => void }) =>
    open ? <button onClick={onClose}>Inviting to {campaignId}</button> : null,
}));

import NoMapPanel from '../NoMapPanel';

const onCreateMap = vi.fn();
const onOpenMaps = vi.fn();
const show = () => render(<NoMapPanel onCreateMap={onCreateMap} onOpenMaps={onOpenMaps} />);
const button = (name: string) => screen.queryByRole('button', { name });

beforeEach(() => {
  vi.clearAllMocks();
  page.userRole = 'GM';
  page.campaign = { id: 'camp-1', memberships: [{ role: 'GM' }], maps: [] };
});

it('lets the GM of a new campaign create a map or invite a player from there', () => {
  show();
  fireEvent.click(button('Create Map')!);
  expect(onCreateMap).toHaveBeenCalledTimes(1);
  fireEvent.click(button('Invite Player')!);
  fireEvent.click(button('Inviting to camp-1')!);
  expect(button('Inviting to camp-1')).toBeNull();
});

it('offers no invitation once there is a player', () => {
  page.campaign.memberships.push({ role: 'PLAYER' });
  show();
  expect(button('Create Map')).toBeInTheDocument();
  expect(button('Invite Player')).toBeNull();
});

it('leads to the maps the campaign has, when none is on the table', () => {
  page.campaign.maps = [{ id: 'crypt' }];
  show();
  expect(button('Create Map')).toBeNull();
  fireEvent.click(button('Choose a map')!);
  expect(onOpenMaps).toHaveBeenCalledTimes(1);
});

it.each(['PLAYER', 'SPECTATOR'])('tells a %s to wait, with nothing to press', (role) => {
  page.userRole = role;
  show();
  expect(screen.getByText('The GM has not opened a map yet')).toBeInTheDocument();
  expect(screen.queryAllByRole('button')).toHaveLength(0);
});

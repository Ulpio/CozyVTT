/**
 * The dashboard leads into a campaign: a pending invitation comes first on
 * the page, then the campaigns, and accepting an invitation or creating a
 * campaign opens it.
 */

import { it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { CampaignStatus, InvitationStatus, type CampaignInvitation } from '@/types';

const { navigate, refetch, showToast } = vi.hoisted(() => ({ navigate: vi.fn(), refetch: vi.fn(), showToast: vi.fn() }));

const invitation: CampaignInvitation = {
  id: 'inv-1', campaignId: 'camp-1', userId: 'me', status: InvitationStatus.PENDING,
  createdAt: '2026-10-18T00:00:00.000Z', expiresAt: null,
  campaign: { id: 'camp-1', name: 'The Old Mill', description: null, gameSystem: null, status: CampaignStatus.ACTIVE },
};

vi.mock('@/hooks/queries', () => ({
  useCampaignsQuery: () => ({ data: [], isPending: false, error: null, refetch }),
  useCharactersQuery: () => ({ data: [], isPending: false, error: null, refetch }),
  usePendingInvitationsQuery: () => ({ data: [invitation], isPending: false, error: null, refetch }),
  queryKeys: { campaigns: ['campaigns'], characters: ['characters'], pendingInvitations: ['invitations'], leftCampaigns: ['left'] },
}));
let invitationsChanged: (withdrawnId?: string) => void = () => {};
vi.mock('@/hooks/useInvitationNotices', () => ({
  useInvitationNotices: (onChange: (withdrawnId?: string) => void) => { invitationsChanged = onChange; },
}));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn(), setQueryData: vi.fn() }) }));
vi.mock('react-router', () => ({ useNavigate: () => navigate }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me', displayName: 'Me', platformRole: 'USER' }, logout: vi.fn() }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast }) }));
vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ mascotUrl: '' }) }));
vi.mock('@/components/LeftCampaignNotes', () => ({ default: () => null }));
vi.mock('@/components/campaign/CampaignImportDialog', () => ({ default: () => null }));
vi.mock('@/components/CreateCampaignModal', () => ({
  default: ({ onSuccess }: { onSuccess: (c: unknown) => void }) => (
    <button onClick={() => onSuccess({ id: 'camp-new', name: 'New one' })}>stub create</button>
  ),
}));
vi.mock('@/components/campaign/InvitationModal', () => ({
  default: ({ onAccept, onDecline, onRefused }: { onAccept: () => void; onDecline: () => void; onRefused: (m: string) => void }) => (
    <><button onClick={() => onRefused('Este convite expirou.')}>stub refused</button><button onClick={onAccept}>stub accept</button><button onClick={onDecline}>stub decline</button></>
  ),
}));

import DashboardPage from '../DashboardPage';

beforeEach(() => vi.clearAllMocks());

it('puts the pending invitations first and the campaigns before the libraries', () => {
  render(<DashboardPage />);
  const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
  expect(headings.slice(0, 3)).toEqual(['Pending Invitations', 'Your Campaigns', 'Your Characters']);
});

it('opens an invitation from one button that names its campaign', () => {
  render(<DashboardPage />);
  fireEvent.click(screen.getByRole('button', { name: /The Old Mill/ }));
  expect(screen.getByText('stub accept')).toBeInTheDocument();
});

it('opens the campaign once its invitation is accepted, and stays when it is declined', () => {
  render(<DashboardPage />);
  fireEvent.click(screen.getByRole('button', { name: /The Old Mill/ }));
  fireEvent.click(screen.getByText('stub decline'));
  expect(navigate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /The Old Mill/ }));
  fireEvent.click(screen.getByText('stub accept'));
  expect(navigate).toHaveBeenCalledWith('/campaigns/camp-1');
});

it('opens a campaign once it is created', () => {
  render(<DashboardPage />);
  fireEvent.click(screen.getByText('stub create'));
  expect(navigate).toHaveBeenCalledWith('/campaigns/camp-new');
});

it('closes an invitation that no longer stands, says why and reads the lists again', () => {
  render(<DashboardPage />);
  fireEvent.click(screen.getByRole('button', { name: /The Old Mill/ }));
  refetch.mockClear();
  fireEvent.click(screen.getByText('stub refused'));
  expect(screen.queryByText('stub refused')).not.toBeInTheDocument();
  expect(showToast).toHaveBeenCalledWith('Este convite expirou.', 'error');
  // Campaigns and invitations among them.
  expect(refetch.mock.calls.length).toBeGreaterThanOrEqual(2);
  expect(navigate).not.toHaveBeenCalled();
});

it('reads the invitations again when one arrives, and closes the open one when it is withdrawn', () => {
  render(<DashboardPage />);
  refetch.mockClear();
  act(() => invitationsChanged());
  expect(refetch).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole('button', { name: /The Old Mill/ }));
  act(() => invitationsChanged('another'));
  expect(screen.getByText('stub accept')).toBeInTheDocument();
  act(() => invitationsChanged('inv-1'));
  expect(screen.queryByText('stub accept')).not.toBeInTheDocument();
  expect(showToast).toHaveBeenCalledWith('The GM withdrew this invitation.', 'info');
});

/**
 * New Campaign offers the books of the chosen system, ticked but for the
 * English SRD, and creates the campaign with the ones left ticked.
 */

import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const { createCampaign, getCompendiumBooks } = vi.hoisted(() => ({ createCampaign: vi.fn(), getCompendiumBooks: vi.fn() }));
vi.mock('@/services/campaign.service', () => ({ default: { createCampaign } }));
vi.mock('@/services/api', () => ({ default: { getCompendiumBooks } }));

import CreateCampaignModal from '../CreateCampaignModal';

beforeEach(() => {
  createCampaign.mockReset().mockResolvedValue({ id: 'c1', name: 'x' });
  getCompendiumBooks.mockReset().mockResolvedValue([
    { id: 'phb', name: 'Livro do Jogador', gameSystem: 'FIFTH_EDITION' },
    { id: 'srd', name: 'SRD 5.1', gameSystem: 'FIFTH_EDITION' },
  ]);
});

const open = () => render(<CreateCampaignModal isOpen onClose={() => {}} onSuccess={() => {}} />);

it('starts on 5E with its books, and says the system cannot be changed later', async () => {
  open();
  const system = screen.getByLabelText('Game System');
  expect(system).toHaveValue('FIFTH_EDITION');
  await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Livro do Jogador' })).toBeChecked());
  expect(screen.getByText('The system cannot be changed after the campaign is created.')).toBeInTheDocument();
  expect(system).toHaveAccessibleDescription(/cannot be changed after/);
});

it('shows no books for a campaign with no system', async () => {
  open();
  await screen.findByRole('checkbox', { name: 'Livro do Jogador' });
  await userEvent.selectOptions(screen.getByLabelText('Game System'), '');
  expect(screen.queryByRole('group', { name: 'Books in this campaign' })).not.toBeInTheDocument();
});

it("ticks the system's books but the English SRD, and creates the campaign with the ticked ones", async () => {
  open();
  await userEvent.type(screen.getByPlaceholderText('The Lantern Road'), 'Mesa');
  await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Livro do Jogador' })).toBeChecked());
  expect(screen.getByRole('checkbox', { name: 'SRD 5.1' })).not.toBeChecked();

  await userEvent.click(screen.getByRole('checkbox', { name: 'SRD 5.1' }));
  await userEvent.click(screen.getByRole('button', { name: 'Create Campaign' }));
  await waitFor(() => expect(createCampaign).toHaveBeenCalledWith(expect.objectContaining({ gameSystem: 'FIFTH_EDITION', bookIds: ['phb', 'srd'] })));
});

it('forgets the book choices when it is cancelled, and after a campaign is made', async () => {
  const shown = (isOpen: boolean) => <CreateCampaignModal isOpen={isOpen} onClose={() => {}} onSuccess={() => {}} />;
  const view = render(shown(true));
  const phb = () => screen.getByRole('checkbox', { name: 'Livro do Jogador' });
  const reopen = async () => {
    view.rerender(shown(false));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    view.rerender(shown(true));
  };
  await waitFor(() => expect(phb()).toBeChecked());
  await userEvent.click(phb());
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await reopen();
  expect(phb()).toBeChecked();
  expect(screen.getByRole('checkbox', { name: 'SRD 5.1' })).not.toBeChecked();

  await userEvent.click(phb());
  await userEvent.type(screen.getByPlaceholderText('The Lantern Road'), 'Mesa');
  await userEvent.click(screen.getByRole('button', { name: 'Create Campaign' }));
  await waitFor(() => expect(createCampaign).toHaveBeenCalled());
  await reopen();
  expect(phb()).toBeChecked();
});

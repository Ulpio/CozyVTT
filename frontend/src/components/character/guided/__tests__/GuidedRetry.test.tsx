/** When the compendium does not load, the wizard offers to try again without closing. */

import { it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { CompendiumSearch } from '@/types';
import { compendiumPage } from './creationApiMock';

const { client } = vi.hoisted(() => ({ client: { searchCompendium: vi.fn(), getAbilityRoll: vi.fn(), rollAbilities: vi.fn() } }));
vi.mock('@/services/api', () => ({ api: client, default: client }));

import GuidedCreationModal from '../GuidedCreationModal';

it('tries again from the message', async () => {
  let down = true;
  client.searchCompendium.mockImplementation((p: CompendiumSearch) => (down ? Promise.reject(new Error('down')) : compendiumPage(p)));
  client.getAbilityRoll.mockResolvedValue(null);
  const onClose = vi.fn();
  render(<GuidedCreationModal isOpen onClose={onClose} onCreated={() => {}} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('The compendium could not be loaded.');
  down = false;
  fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
  expect(await screen.findByRole('heading', { name: 'Race' })).toBeInTheDocument();
  expect(onClose).not.toHaveBeenCalled();
});

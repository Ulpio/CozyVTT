/**
 * How many of a library item a character has is the GM's to raise: a player's
 * box for it goes down, and says why it goes no higher.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { CharacterData } from '../../../../types';
import { FifthEditionCharacterEditor } from '../FifthEditionCharacterEditor';
import { fifthEditionCharacter } from './fifthEditionFixture';

vi.mock('@/hooks/queries', async (original) => ({
  ...(await original<typeof import('@/hooks/queries')>()),
  useServerConfigQuery: () => ({ data: undefined }),
}));

type Role = 'GM' | 'PLAYER';
let context: { campaign: { id: string }; userRole: Role } | undefined;
vi.mock('@/contexts/CampaignContext', () => ({ useOptionalCampaign: () => context }));

const REASON = 'Only the GM raises it';
const potion = { id: 'p', name: 'Potion', quantity: 3, weight: 0, campaignItemId: 'ci-potion' };

function openInventory(item: Record<string, unknown>, { table, listed }: { table?: Role; listed?: Role } = {}) {
  const onSave = vi.fn<(data: CharacterData) => Promise<void>>().mockResolvedValue(undefined);
  const client = new QueryClient();
  if (listed) client.setQueryData(['campaigns'], [{ id: 'c1', userRole: listed }]);
  context = table ? { campaign: { id: 'c1' }, userRole: table } : undefined;
  render(
    <QueryClientProvider client={client}>
      <FifthEditionCharacterEditor character={{ ...fifthEditionCharacter({ inventory: [item] }), campaignId: 'c1' }} onSave={onSave} onCancel={vi.fn()} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('tab', { name: /Inventory/ }));
  const box = screen.getByLabelText('Quantity');
  const type = (value: string) => { fireEvent.change(box, { target: { value } }); fireEvent.blur(box); };
  const saved = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    return (onSave.mock.calls[0][0] as unknown as { inventory: { quantity: number }[] }).inventory[0].quantity;
  };
  return { box, type, saved };
}

describe('the quantity of a library item', () => {
  it.each([{ table: 'PLAYER' as const }, { listed: 'PLAYER' as const }, {}])('stops at what the GM gave, with the reason, for %o', async (where) => {
    const { box, type, saved } = openInventory(potion, where);
    expect(box).toHaveAttribute('max', '3');
    expect(box).toHaveAccessibleDescription(REASON);
    type('50');
    expect(box).toHaveValue(3);
    type('2');
    expect(await saved()).toBe(2);
  });

  it('emptied, goes to no more than is stored', () => {
    const { box, type } = openInventory({ ...potion, quantity: 0 });
    type('');
    expect(box).toHaveValue(0);
  });

  it.each([{ table: 'GM' as const }, { listed: 'GM' as const }])('is free for the GM, for %o', async (where) => {
    const { box, type, saved } = openInventory(potion, where);
    expect(box).not.toHaveAttribute('max');
    expect(screen.queryByText(REASON)).not.toBeInTheDocument();
    type('50');
    expect(await saved()).toBe(50);
  });

  it('is free on an item of no library', async () => {
    const { type, saved } = openInventory({ id: 'r', name: 'Rope', quantity: 1, weight: 0 }, { table: 'PLAYER' });
    expect(screen.queryByText(REASON)).not.toBeInTheDocument();
    type('9');
    expect(await saved()).toBe(9);
  });
});

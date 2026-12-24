/**
 * A map takes its picture's name until the GM types one: Create Map stayed
 * greyed after a picture was chosen, for want of a name nobody had asked for.
 */

import { it, expect, vi, beforeAll } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Asset } from '@/types';

vi.mock('@/services/api', () => {
  const client = { getAssetUrl: (id: string) => `/maps/${id}` };
  return { api: client, default: client };
});
vi.mock('@/services/map.service', () => ({ default: { createMap: vi.fn() } }));
vi.mock('@/utils/detectMapGrid', () => ({ detectMapGrid: vi.fn().mockResolvedValue(null) }));
vi.mock('@/components/assets/AssetPicker', () => ({
  default: ({ label, onSelect }: { label: string; onSelect: (a: Asset | null) => void }) => (
    <>
      {['old_mill__by_night.PNG', 'River ford'].map((name) => (
        <button key={name} type="button" onClick={() => onSelect({ id: name, name, originalName: name } as Asset)}>{`${label}: ${name}`}</button>
      ))}
      <button type="button" onClick={() => onSelect(null)}>{`${label}: clear`}</button>
    </>
  ),
}));

import CreateMapModal from '../CreateMapModal';
import { detectMapGrid } from '@/utils/detectMapGrid';

beforeAll(() => {
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { value: () => null, configurable: true });
});

const pick = (name: string, of = 'Map Image') => fireEvent.click(screen.getByRole('button', { name: `${of}: ${name}` }));
const nameBox = () => screen.getByPlaceholderText<HTMLInputElement>(/Tavern Interior/);
const type = (value: string) => fireEvent.change(nameBox(), { target: { value } });
const create = () => screen.getByRole('button', { name: 'Create Map' });
const open = () => render(<CreateMapModal isOpen campaignId="c" onClose={vi.fn()} onCreated={vi.fn()} />);

it("takes the picture's name, tidied, and the next picture's after it", async () => {
  open();
  pick('old_mill__by_night.PNG');
  expect(nameBox()).toHaveValue('old mill by night');
  await waitFor(() => expect(create()).toBeEnabled());
  pick('River ford');
  expect(nameBox()).toHaveValue('River ford');
  pick('clear');
  expect(nameBox()).toHaveValue('');
});

it('keeps a name the GM typed, before the picture or after it', () => {
  open();
  type('The Ford');
  pick('River ford');
  expect(nameBox()).toHaveValue('The Ford');
  type('River ford at dusk');
  pick('old_mill__by_night.PNG');
  expect(nameBox()).toHaveValue('River ford at dusk');
  // Emptied, there is no name of theirs to keep.
  type('');
  pick('River ford');
  expect(nameBox()).toHaveValue('River ford');
});

it("does not take the spirit layer's name", () => {
  open();
  pick('River ford', 'Spirit Layer Image (optional)');
  expect(nameBox()).toHaveValue('');
});

it('waits for the grid to be read off the picture, unless the GM set the size', async () => {
  let read = (_grid: null) => {};
  vi.mocked(detectMapGrid).mockImplementation(() => new Promise((resolve) => { read = resolve; }));
  open();
  pick('River ford');
  expect(create()).toBeDisabled();
  await act(async () => read(null));
  expect(create()).toBeEnabled();
  pick('old_mill__by_night.PNG');
  expect(create()).toBeDisabled();
  fireEvent.change(screen.getAllByRole('spinbutton')[0], { target: { value: '33' } });
  expect(create()).toBeEnabled();
});

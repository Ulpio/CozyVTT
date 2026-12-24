/**
 * What Create Map and Edit Map do with the grid read off a picture.
 *
 * It was only ever offered, in a box at the bottom of the window, so a GM who
 * did not scroll made a 20x20 map of a picture of 15x15 squares; and a wide
 * picture with no grid was stretched onto the default 20x20.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { Asset, CampaignMap } from '@/types';
import type { MapPictureGrid } from '@/utils/detectMapGrid';

const { detectMapGrid } = vi.hoisted(() => ({ detectMapGrid: vi.fn() }));
vi.mock('@/utils/detectMapGrid', () => ({ detectMapGrid }));
vi.mock('@/services/api', () => {
  const client = { getAssetUrl: (id: string) => `/maps/${id}` };
  return { api: client, default: client };
});
vi.mock('@/services/map.service', () => ({ default: { createMap: vi.fn(), updateMap: vi.fn() } }));
vi.mock('@/components/assets/AssetPicker', () => ({
  default: ({ label, onSelect }: { label: string; onSelect: (a: Asset | null) => void }) => (
    <>
      {['first', 'second'].map((id) => (
        <button key={id} type="button" onClick={() => onSelect({ id, name: `${id} map`, originalName: `${id}.png` } as Asset)}>{`${label}: ${id}`}</button>
      ))}
    </>
  ),
}));

import CreateMapModal from '../CreateMapModal';
import EditMapModal from '../EditMapModal';

const found = (over: object = {}): MapPictureGrid => ({
  imageWidth: 1770, imageHeight: 1770,
  grid: { width: 15, height: 15, gridSize: 118, source: 'lines', sure: true, ...over },
});
const nothing = (imageWidth: number, imageHeight: number): MapPictureGrid => ({ imageWidth, imageHeight, grid: null });

const pick = (id = 'first') => act(async () => { fireEvent.click(screen.getByRole('button', { name: `Map Image: ${id}` })); });
const box = (name: string) => screen.getByRole<HTMLInputElement>('spinbutton', { name });
const numbers = () => ['Width (grid squares)', 'Height (grid squares)', 'Grid Size (px/square)'].map((name) => Number(box(name).value));
const type = (name: string, value: number) => fireEvent.change(box(name), { target: { value: String(value) } });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const note = () => screen.getByRole('status');

beforeEach(() => {
  detectMapGrid.mockReset().mockResolvedValue(found());
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { value: () => null, configurable: true, writable: true });
});

describe('Create Map', () => {
  const open = () => render(<CreateMapModal isOpen campaignId="c" onClose={vi.fn()} onCreated={vi.fn()} />);

  it('fills in a sure grid by itself, says so, and undoes it', async () => {
    open();
    await pick();
    expect(detectMapGrid).toHaveBeenCalledWith('/maps/first', 'first map first.png');
    expect(numbers()).toEqual([15, 15, 118]);
    expect(note()).toHaveTextContent('Grid filled in: 15×15 squares of 118 px');
    expect(note()).toHaveTextContent('Counted from the lines drawn on the picture.');
    press('Undo');
    expect(numbers()).toEqual([20, 20, 50]);
    // Still offered, for a second thought.
    press('Apply');
    expect(numbers()).toEqual([15, 15, 118]);
  });

  it("says when the picture's name gave it", async () => {
    detectMapGrid.mockResolvedValue(found({ source: 'name' }));
    open();
    await pick();
    expect(note()).toHaveTextContent("Read from the picture's name.");
  });

  it('says it above the spirit layer, right under the picture chosen', async () => {
    open();
    await pick();
    const spirit = screen.getByRole('button', { name: 'Spirit Layer Image (optional): first' });
    expect(note().compareDocumentPosition(spirit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('only offers one it is not sure of', async () => {
    detectMapGrid.mockResolvedValue(found({ sure: false }));
    open();
    await pick();
    expect(numbers()).toEqual([20, 20, 50]);
    expect(note()).toHaveTextContent('Possible grid: 15×15 squares of 118 px');
    press('Apply');
    expect(numbers()).toEqual([15, 15, 118]);
  });

  it("only offers one once the GM has typed numbers, even while the picture was being read", async () => {
    let answer: (found: MapPictureGrid) => void = () => {};
    detectMapGrid.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    open();
    await pick();
    type('Width (grid squares)', 30);
    await act(async () => answer(found()));
    expect(numbers()).toEqual([30, 20, 50]);
    press('Dismiss suggestion');
    expect(note()).toBeEmptyDOMElement();
  });

  it('keeps what was typed after it filled the numbers in, with nothing left to undo it', async () => {
    open();
    await pick();
    type('Height (grid squares)', 16);
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(numbers()).toEqual([15, 16, 118]);
  });

  it('fills in again for another picture', async () => {
    open();
    await pick();
    type('Height (grid squares)', 16);
    detectMapGrid.mockResolvedValue(found({ width: 23, height: 19, gridSize: 128 }));
    await pick('second');
    expect(numbers()).toEqual([23, 19, 128]);
  });

  it('keeps the squares square on a picture with no grid, by its height', async () => {
    detectMapGrid.mockResolvedValue(nothing(1770, 1185));
    open();
    await pick();
    expect(numbers()).toEqual([20, 13, 50]);
    expect(note()).toHaveTextContent('No grid found. Height set to 13');
    press('Undo');
    expect(numbers()).toEqual([20, 20, 50]);
  });

  it('leaves the numbers alone with no grid when they were typed, fit already, or could not be had', async () => {
    detectMapGrid.mockResolvedValue(nothing(1770, 1185));
    open();
    type('Width (grid squares)', 40);
    await pick();
    expect(numbers()).toEqual([40, 20, 50]);
    expect(note()).toHaveTextContent('No grid found');
    detectMapGrid.mockResolvedValue(nothing(100, 9000));
    await pick('second');
    expect(numbers()).toEqual([40, 20, 50]);
  });

  it('fills in nothing the server would refuse', async () => {
    detectMapGrid.mockResolvedValue(found({ width: 640, height: 320, gridSize: 20, source: 'name' }));
    open();
    await pick();
    expect(numbers()).toEqual([20, 20, 50]);
    expect(note()).toHaveTextContent('Possible grid: 500×320');
  });

  it('does not change the size of a map being drawn', async () => {
    let answer: (found: MapPictureGrid) => void = () => {};
    detectMapGrid.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    open();
    await pick();
    press('Draw a map');
    await act(async () => answer(found()));
    expect(box('Width (grid squares)')).toHaveValue(20);
  });
});

describe('Edit Map', () => {
  const map = { id: 'm', name: 'Mill', imageUrl: '/api/assets/maps/stored', width: 20, height: 20, gridSize: 50 } as CampaignMap;
  const open = () => render(<EditMapModal isOpen map={map} campaignId="c" onClose={vi.fn()} onUpdated={vi.fn()} />);

  it('only offers the grid of a new picture, however sure: walls and tokens stand on the numbers it has', async () => {
    open();
    expect(detectMapGrid).not.toHaveBeenCalled();
    await pick();
    expect(numbers()).toEqual([20, 20, 50]);
    expect(note()).toHaveTextContent('Possible grid: 15×15');
    press('Apply');
    expect(numbers()).toEqual([15, 15, 118]);
    press('Undo');
    expect(numbers()).toEqual([20, 20, 50]);
  });

  it('keeps its height for a picture with no grid', async () => {
    detectMapGrid.mockResolvedValue(nothing(1770, 1185));
    open();
    await pick();
    expect(numbers()).toEqual([20, 20, 50]);
  });
});

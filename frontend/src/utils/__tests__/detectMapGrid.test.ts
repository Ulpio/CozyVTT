/** The browser's half of finding a map's grid: loading the picture and reading it off a canvas once. */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { detectMapGrid } from '../detectMapGrid';

const getImageData = vi.fn();
const drawImage = vi.fn();
let size = { width: 1000, height: 1000 };

beforeEach(() => {
  getImageData.mockReset();
  drawImage.mockReset();
  vi.stubGlobal('Image', class {
    onload?: () => void;
    width = size.width;
    height = size.height;
    set src(_url: string) { queueMicrotask(() => this.onload?.()); }
  });
  // Grey, with a dark line at each fortieth of the copy's width, both ways.
  getImageData.mockImplementation((_x: number, _y: number, w: number, h: number) => {
    const data = new Uint8ClampedArray(w * h * 4);
    const onLine = (at: number) => at % (w / 40) < 1;
    for (let y = 0, i = 0; y < h; y++) {
      for (let x = 0; x < w; x++, i += 4) data.fill(onLine(x) || onLine(y) ? 60 : 140 + ((x * 7 + y * 13) % 11), i, i + 4);
    }
    return { data };
  });
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { configurable: true, writable: true, value: () => ({ drawImage, getImageData }) });
});
afterEach(() => {
  vi.unstubAllGlobals();
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { configurable: true, writable: true, value: () => null });
});

describe('detectMapGrid', () => {
  it("takes the name's word without reading the picture", async () => {
    size = { width: 4000, height: 2000 };
    expect(await detectMapGrid('/a', 'Crag 40x20')).toMatchObject({ imageWidth: 4000, imageHeight: 2000, grid: { width: 40, height: 20, source: 'name' } });
    expect(getImageData).not.toHaveBeenCalled();
  });

  it('reads the lines once, off a copy of 2048 px at most, and answers in the pixels of the original', async () => {
    size = { width: 4000, height: 2000 };
    const found = await detectMapGrid('/a', 'Crag');
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 2048, 1024);
    expect(getImageData).toHaveBeenCalledTimes(1);
    expect(found?.grid).toMatchObject({ width: 40, height: 20, gridSize: 100, source: 'lines' });
  });
});

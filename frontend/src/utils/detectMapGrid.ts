// ============================================
// detectMapGrid
// The grid of a map picture, in the browser: from the picture's name, else
// from the lines drawn on it, read off a copy of at most 2048 px a side.
// What the name and the lines mean is mapGridReading.ts.
// ============================================

import { gridFromLines, gridFromName, type GridReading } from './mapGridReading';

/**
 * The long side the picture is reduced to before its lines are read. At 512
 * px, as it was, a line two pixels wide on a large map had all but gone.
 */
const ANALYSIS_MAX_SIDE = 2048;

export interface MapPictureGrid {
  /** The picture's own size, in pixels. */
  imageWidth: number;
  imageHeight: number;
  /** Null when neither its name nor its lines give one. */
  grid: GridReading | null;
}

/** A map picture's size and grid, or null for a picture with no size. Rejects when it does not load. */
export async function detectMapGrid(imageUrl: string, name = ''): Promise<MapPictureGrid | null> {
  const img = await loadImage(imageUrl);
  const { width: imageWidth, height: imageHeight } = img;
  if (!imageWidth || !imageHeight) return null;

  const named = gridFromName(name, imageWidth, imageHeight);
  if (named) return { imageWidth, imageHeight, grid: named };

  const scale = Math.min(1, ANALYSIS_MAX_SIDE / Math.max(imageWidth, imageHeight));
  const w = Math.max(1, Math.round(imageWidth * scale));
  const h = Math.max(1, Math.round(imageHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { imageWidth, imageHeight, grid: null };
  // Averaged, not sampled: a thin line stays in the reduced copy.
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  canvas.width = canvas.height = 0; // lets go of its memory at once

  const columns = new Float32Array(w);
  const rows = new Float32Array(h);
  for (let y = 0, i = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++, i += 4) {
      const grey = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      columns[x] += grey;
      row += grey;
    }
    rows[y] = row / w;
  }
  for (let x = 0; x < w; x++) columns[x] /= h;

  return { imageWidth, imageHeight, grid: gridFromLines({ columns, rows, imageWidth, imageHeight }) };
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image load failed'));
    img.src = url;
  });
}

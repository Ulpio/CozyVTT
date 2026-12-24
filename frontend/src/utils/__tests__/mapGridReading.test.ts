/**
 * Which grid a map's picture has.
 *
 * The one it replaces looked for any repeating brightness in a 512 px copy
 * and read a drawn 15x15 grid as 32x32. The pictures here are made up: the
 * brightness of each column and row, with uneven ground and drawn lines.
 */

import { describe, it, expect } from 'vitest';
import { gridFromLines, gridFromName, type PictureProfile } from '../mapGridReading';

/** The same uneven ground every run. */
function ground(length: number, seed: number): Float32Array {
  let state = seed;
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
  const out = new Float32Array(length);
  let level = 120;
  for (let i = 0; i < length; i++) {
    level += (120 - level) * 0.05 + (random() - 0.5) * 6;
    out[i] = level;
  }
  return out;
}

function lines(profile: Float32Array, step: number, start: number, by: number): Float32Array {
  for (let at = start; at < profile.length; at += step) profile[Math.round(at)] += by;
  return profile;
}

function picture(width: number, height: number, draw: (profile: Float32Array) => void = () => {}, scale = 1): PictureProfile {
  const columns = ground(width, 11);
  const rows = ground(height, 77);
  draw(columns);
  draw(rows);
  return { columns, rows, imageWidth: Math.round(width / scale), imageHeight: Math.round(height / scale) };
}

describe('gridFromLines', () => {
  it('counts the squares of a drawn grid', () => {
    expect(gridFromLines(picture(1770, 1770, (p) => lines(p, 118, 0, -12)))).toEqual({
      width: 15, height: 15, gridSize: 118, source: 'lines', sure: true,
    });
  });

  it('reads light lines as well as dark ones', () => {
    expect(gridFromLines(picture(1400, 700, (p) => lines(p, 70, 0, 12)))).toMatchObject({ width: 20, height: 10, gridSize: 70 });
  });

  it('gives the square in the pixels of the original of a reduced picture', () => {
    expect(gridFromLines(picture(2048, 1024, (p) => lines(p, 51.2, 0, -12), 0.5))).toMatchObject({ width: 40, height: 20, gridSize: 102 });
  });

  it('takes the grid over the floor tiles drawn at half its square', () => {
    const tiled = picture(1400, 1400, (p) => {
      lines(p, 35, 0, -9);
      lines(p, 70, 0, -9);
    });
    expect(gridFromLines(tiled)).toMatchObject({ width: 20, height: 20, gridSize: 70 });
  });

  it('finds none in a picture with no lines, or with lines one way only', () => {
    expect(gridFromLines(picture(1770, 1185))).toBeNull();
    const planks = picture(1400, 1400);
    lines(planks.columns, 70, 0, -12);
    expect(gridFromLines(planks)).toBeNull();
  });

  it('finds none in one flat colour, or in a picture too small to hold a grid', () => {
    expect(gridFromLines({ columns: new Float32Array(900).fill(80), rows: new Float32Array(900).fill(80), imageWidth: 900, imageHeight: 900 })).toBeNull();
    expect(gridFromLines(picture(8, 8))).toBeNull();
  });

  it('is not sure of a grid that starts inside a square, whose lines the map cannot follow', () => {
    expect(gridFromLines(picture(1770, 1770, (p) => lines(p, 118, 50, -14)))).toMatchObject({ gridSize: 118, sure: false });
  });

  it('is not sure of a grid the picture cuts part-way through a square', () => {
    expect(gridFromLines(picture(1829, 1770, (p) => lines(p, 118, 0, -14)))).toMatchObject({ height: 15, gridSize: 118, sure: false });
  });

  it('is not sure of tiles that fit when the grid over them does not', () => {
    const tiled = picture(1085, 1050, (p) => {
      lines(p, 35, 0, -9);
      lines(p, 70, 0, -9);
    });
    expect(gridFromLines(tiled)).toMatchObject({ gridSize: 70, sure: false });
  });

  it('is sure of a grid the picture misses by a few pixels', () => {
    expect(gridFromLines(picture(1770, 1185, (p) => lines(p, 118, 0, -14)))).toMatchObject({ width: 15, height: 10, sure: true });
  });
});

describe('gridFromName', () => {
  it.each([
    ['Harbour - Fog - 85x28', 11900, 3920, 85, 28, 140],
    ['crag_40x20_100ppi_4000x2000.jpg', 4000, 2000, 40, 20, 100],
    ['Manor - 60 × 40 - 70ppi', 4200, 2800, 60, 40, 70],
    ['crypt_gridless_70px', 2100, 2800, 30, 40, 70],
    ['Road 1500x1000 50PPI', 1500, 1000, 30, 20, 50],
  ])('reads %j', (name, w, h, width, height, gridSize) => {
    expect(gridFromName(name, w, h)).toEqual({ width, height, gridSize, source: 'name', sure: true });
  });

  it.each([
    ['a size of another shape', 'Harbour 85x28', 2000, 2000],
    ["the picture's own size", 'Road 3000x2000', 3000, 2000],
    ['pixels that do not divide the picture', 'crypt_70px', 2135, 2800],
    ['a small count that names a version or a room', 'Tower 2x2', 1000, 1000],
    ['no number', 'Tower', 1000, 1000],
  ])('leaves %s to the lines', (_what, name, w, h) => {
    expect(gridFromName(name, w, h)).toBeNull();
  });
});

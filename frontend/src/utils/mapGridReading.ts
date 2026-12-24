// ============================================
// mapGridReading
// The pure half of detectMapGrid: which grid a map picture has, from its
// name and from the brightness of its columns and rows. No canvas here.
//
// A drawn grid is a comb of thin lines at one step across the picture and
// down it. For each step, the places its lines would be are compared with
// the rest of the picture (how many standard errors they stand out by), and
// both axes must agree on the same step.
// ============================================

/** A picture's grid, and where it was read from. */
export interface GridReading {
  /** Whole squares across and down. */
  width: number;
  height: number;
  /** Pixels per square in the original picture. */
  gridSize: number;
  /** The picture's name says it, or its drawn lines do. */
  source: 'name' | 'lines';
  /** Sure enough to fill the form without asking. */
  sure: boolean;
}

/** Squares smaller or larger than this, in the picture's own pixels, are not a map's grid. */
const MIN_SQUARE_PX = 20;
const MAX_SQUARE_PX = 600;

// ── From the name ───────────────────────────────────────────────────────────

/** A smaller count in a name is more likely a version, a part or a room. */
const MIN_NAMED_SQUARES = 5;

const isSquareSize = (pixels: number) => pixels >= MIN_SQUARE_PX && pixels <= MAX_SQUARE_PX;
const fromWhole = (squares: number) => Math.abs(squares - Math.round(squares));

/**
 * The grid a picture's name gives: "85x28" when it has the picture's shape,
 * else "70px" or "100ppi" when that many pixels divide both sides evenly.
 * A pixel size ("4000x2000") has the shape too, but its squares would be
 * a pixel or so.
 */
export function gridFromName(name: string, imageWidth: number, imageHeight: number): GridReading | null {
  const named = (width: number, height: number, square: number): GridReading | null =>
    width >= MIN_NAMED_SQUARES && height >= MIN_NAMED_SQUARES && isSquareSize(square)
      ? { width, height, gridSize: Math.round(square), source: 'name', sure: true }
      : null;

  for (const [, across, down] of name.matchAll(/(?:^|\D)(\d{1,4})\s*[x×]\s*(\d{1,4})(?!\d)/gi)) {
    const [width, height] = [Number(across), Number(down)];
    const grid = named(width, height, imageWidth / width);
    if (grid && Math.abs((width * imageHeight) / (height * imageWidth) - 1) <= 0.02) return grid;
  }
  for (const [, pixels] of name.matchAll(/(?:^|\D)(\d{2,3})\s*(?:px|ppi)(?![a-z])/gi)) {
    const [width, height] = [imageWidth / Number(pixels), imageHeight / Number(pixels)];
    const grid = named(Math.round(width), Math.round(height), Number(pixels));
    if (grid && fromWhole(width) <= 0.05 && fromWhole(height) <= 0.05) return grid;
  }
  return null;
}

// ── From the drawn lines ────────────────────────────────────────────────────

/** Mean brightness of each column and row of the picture as analysed, and its original size. */
export interface PictureProfile {
  columns: Float32Array;
  rows: Float32Array;
  imageWidth: number;
  imageHeight: number;
}

/**
 * The least score a grid is offered at, and the least it is used at without
 * asking. Measured on 60 free battle maps: with the lines starting at the
 * edge, the right grid scored 5.4 to 21.7 where one is drawn or shows in the
 * floor, and no wrong one passed 3.1.
 */
const MIN_SCORE = 5;
const SURE_SCORE = 7;
/**
 * The same for lines that start anywhere, which chance favours: the same maps
 * cut off the grid scored 7.5 or more, those without one 5.5 at most.
 */
const MIN_LOOSE_SCORE = 6.5;

/** Fewer squares than this on a side prove nothing. */
const MIN_SQUARES = 3;
/** More than this on the long side are too close together in the picture as analysed. */
const MAX_SQUARES = 120;

/** Lines this near the edge, in squares, are where the map draws them. */
const AT_EDGE = 0.06;
/** A side this near a whole number of squares is stretched to it unseen. */
const WHOLE_SIDE = 0.1;

/**
 * How much each sample stands out from its neighbours as a thin line, dark
 * or light, in standard deviations. Each takes the strongest of itself and
 * the two beside it, so a line drawn a pixel off still counts.
 */
function lineStrengths(profile: Float32Array): { dark: Float32Array; light: Float32Array } {
  const n = profile.length;
  const at = (i: number) => profile[Math.min(n - 1, Math.max(0, i))];
  const dark = new Float32Array(n);
  const light = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const around = (at(i - 5) + at(i - 4) + at(i - 3) + at(i + 3) + at(i + 4) + at(i + 5)) / 6;
    dark[i] = Math.max(0, around - profile[i]);
    light[i] = Math.max(0, profile[i] - around);
  }
  return { dark: standardised(dark), light: standardised(light) };
}

function standardised(strength: Float32Array): Float32Array {
  const n = strength.length;
  // One strong edge, a wall say, counts no more than a strong line.
  const cap = Float32Array.from(strength).sort()[Math.floor((n - 1) * 0.995)];
  const out = new Float32Array(n);
  let sum = 0;
  let squares = 0;
  for (let i = 0; i < n; i++) {
    const v = Math.min(cap, Math.max(strength[i], strength[Math.max(0, i - 1)], strength[Math.min(n - 1, i + 1)]));
    out[i] = v;
    sum += v;
    squares += v * v;
  }
  const mean = sum / n;
  const deviation = Math.sqrt(Math.max(0, squares / n - mean * mean));
  for (let i = 0; i < n; i++) out[i] = deviation > 1e-6 ? (out[i] - mean) / deviation : 0;
  return out;
}

/** The best score of lines `step` apart, the first within `reach` of the edge either way. */
function combScore(strength: Float32Array, step: number, reach: number): number {
  const n = strength.length;
  let best = 0;
  const last = Math.min(Math.floor(reach), Math.ceil(step / 2));
  for (let start = -last; start <= last; start++) {
    let sum = 0;
    let count = 0;
    for (let at = start < 0 ? start + step : start; at < n - 0.5; at += step) {
      sum += strength[Math.round(at)];
      count++;
    }
    if (count >= MIN_SQUARES) best = Math.max(best, sum / Math.sqrt(count));
  }
  return best;
}

interface Comb {
  step: number;
  score: number;
}

/** The grid drawn on a picture, or null when no comb of lines stands out. */
export function gridFromLines({ columns, rows, imageWidth, imageHeight }: PictureProfile): GridReading | null {
  const w = columns.length;
  const h = rows.length;
  const longest = Math.max(w, h);
  const shortest = Math.min(w, h);
  const scale = longest / Math.max(imageWidth, imageHeight);
  const smallest = Math.max(MIN_SQUARE_PX * scale, longest / MAX_SQUARES);
  const largest = Math.min(shortest / MIN_SQUARES, MAX_SQUARE_PX * scale);
  if (!(largest >= smallest)) return null;

  const across = lineStrengths(columns);
  const down = lineStrengths(rows);
  const score = (step: number, reach: number) =>
    Math.max(
      Math.min(combScore(across.dark, step, reach), combScore(down.dark, step, reach)),
      Math.min(combScore(across.light, step, reach), combScore(down.light, step, reach)),
    );
  // Floor tiles halve the grid: the square twice as large, if nearly as strong.
  const strongest = (steps: number[], reach: (step: number) => number): Comb => {
    let best: Comb = { step: 0, score: 0 };
    for (const step of steps) {
      const found = score(step, reach(step));
      if (found > best.score) best = { step, score: found };
    }
    const twice = best.step * 2;
    if (best.step && twice <= largest) {
      const found = score(twice, reach(twice));
      if (found >= best.score * 0.9) return { step: twice, score: found };
    }
    return best;
  };
  const answer = ({ step }: Comb, sure: boolean): GridReading => ({
    width: Math.round(w / step),
    height: Math.round(h / step),
    gridSize: Math.round(step / scale),
    source: 'lines',
    sure: sure && fromWhole(w / step) <= WHOLE_SIDE && fromWhole(h / step) <= WHOLE_SIDE,
  });

  // Whole squares from edge to edge first, as most maps have.
  const whole: number[] = [];
  for (let n = Math.ceil(w / largest); w / n >= smallest; n++) {
    if (fromWhole((h * n) / w) <= WHOLE_SIDE) whole.push(w / n);
  }
  const fitting = strongest(whole, (step) => Math.max(2, step * AT_EDGE));

  // Then any size and any start: a picture cut from a larger one. The map
  // draws its grid from the corner, so these lines never quite meet it.
  const loose: number[] = [];
  for (let step = smallest; step <= largest; step += (3 * step) / longest) loose.push(step);
  const cut = strongest(loose, (step) => step);

  // A grid off the edge can still meet every other line of one that is not
  // there, which it then outscores by far.
  if (fitting.score >= MIN_SCORE && cut.score < fitting.score * 1.5) return answer(fitting, fitting.score >= SURE_SCORE);
  return cut.score >= MIN_LOOSE_SCORE ? answer(cut, false) : null;
}

/**
 * Where a new token goes and what it is called.
 *
 * The server stores the square and the name it is sent, so whoever places a
 * token decides both. The libraries, the roster and Duplicate all name one
 * square (the middle of the map, or beside the original), and dropped one
 * token on another. A creature or a character now goes to the free square
 * nearest to the one named, and a creature whose name is on the map already
 * gets a number: Goblin, Goblin 2, Goblin 3. Scenery stays where and as it is
 * put, and holds no square.
 */

import { TokenLayer, TokenType, type CreateTokenRequest, type Position, type Size, type Token } from '@/types';
import { useGameStore } from '@/stores/gameStore';
import { clampTokenPosition } from './tokenCopy';

type Placed = Pick<Token, 'name' | 'position' | 'size' | 'layer' | 'type'>;

const overlap = (a: Position, aSize: Size, b: Position, bSize: Size) =>
  a.x < b.x + bSize.width && b.x < a.x + aSize.width && a.y < b.y + bSize.height && b.y < a.y + aSize.height;

/** The free square nearest to `wanted` for a token of `size`; `wanted` itself, kept on the map, when there is none. */
export function freeSquareNear(wanted: Position, size: Size, map: { width: number; height: number }, held: readonly Placed[]): Position {
  const from = clampTokenPosition(wanted, size, map);
  const free = (p: Position) => !held.some((t) => overlap(p, size, t.position, t.size));
  if (free(from)) return from;
  let best: { at: Position; far: number } | null = null;
  for (let y = 0; y + size.height <= map.height; y += 1) {
    for (let x = 0; x + size.width <= map.width; x += 1) {
      const far = (x - from.x) ** 2 + (y - from.y) ** 2;
      if ((!best || far < best.far) && free({ x, y })) best = { at: { x, y }, far };
    }
  }
  return best?.at ?? from;
}

const plain = (name: string) => name.trim().toLowerCase();

/** `name`, or with the next number when a token on the map has it: "Goblin 2", also for a copy of "Goblin 2" itself. */
export function numberedName(name: string, taken: readonly string[]): string {
  if (!taken.some((other) => plain(other) === plain(name))) return name;
  const base = name.trim().replace(/\s+\d+$/, '');
  let last = 1;
  for (const other of taken) {
    const [, stem, number] = /^(.*?)(?:\s+(\d+))?$/.exec(other.trim()) ?? [];
    if (stem !== undefined && plain(stem) === plain(base) && number !== undefined) last = Math.max(last, Number(number));
  }
  return `${base} ${last + 1}`;
}

/** The request for a new token on `map`, with the square and the name it should have among `tokens`. */
export function settledToken(request: CreateTokenRequest, map: { width: number; height: number }, tokens: readonly Token[]): CreateTokenRequest {
  const type = request.type ?? TokenType.NPC;
  if (type === TokenType.OBJECT) return request;
  const layer = request.layer ?? TokenLayer.TOKEN;
  const held = tokens.filter((t) => t.type !== TokenType.OBJECT && t.layer === layer);
  return {
    ...request,
    position: freeSquareNear(request.position, request.size ?? { width: 1, height: 1 }, map, held),
    ...(type === TokenType.NPC ? { name: numberedName(request.name, tokens.map((t) => t.name)) } : {}),
  };
}

/** `settledToken` among the tokens this page holds of `map`. */
export function settleOnMap(request: CreateTokenRequest, map: { id: string; width: number; height: number }): CreateTokenRequest {
  const { tokens, tokensMapId } = useGameStore.getState();
  return settledToken(request, map, tokensMapId === map.id ? Object.values(tokens) : []);
}

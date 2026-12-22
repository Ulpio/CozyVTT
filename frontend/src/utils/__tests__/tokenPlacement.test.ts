/** Where a new token goes, and the number a repeated creature's name gets. */
import { describe, it, expect } from 'vitest';
import { TokenLayer, TokenType, type CreateTokenRequest, type Token } from '@/types';
import { freeSquareNear, numberedName, settledToken } from '../tokenPlacement';

const map = { width: 5, height: 5 };
const one = { width: 1, height: 1 };
const token = (name: string, x: number, y: number, extra: Partial<Token> = {}): Token =>
  ({ id: `${name}${x}${y}`, name, position: { x, y }, size: one, layer: TokenLayer.TOKEN, type: TokenType.NPC, ...extra }) as unknown as Token;
const goblin = (extra: Partial<CreateTokenRequest> = {}): CreateTokenRequest =>
  ({ name: 'Goblin', imageUrl: '', position: { x: 2, y: 2 }, size: one, type: TokenType.NPC, ...extra }) as CreateTokenRequest;

describe('freeSquareNear', () => {
  it('keeps a free square, and moves to one beside a taken one', () => {
    expect(freeSquareNear({ x: 2, y: 2 }, one, map, [])).toEqual({ x: 2, y: 2 });
    const beside = freeSquareNear({ x: 2, y: 2 }, one, map, [token('A', 2, 2)]);
    expect(Math.abs(beside.x - 2) + Math.abs(beside.y - 2)).toBe(1);
  });

  it('fits the whole of a large creature on the map and clear of others', () => {
    const at = freeSquareNear({ x: 4, y: 4 }, { width: 2, height: 2 }, map, [token('A', 3, 3)]);
    expect(at.x + 2).toBeLessThanOrEqual(5);
    expect(at.y + 2).toBeLessThanOrEqual(5);
    expect(at.x > 3 || at.x + 2 <= 3 || at.y > 3 || at.y + 2 <= 3).toBe(true);
  });

  it('stays where it was asked on a map with no free square', () => {
    expect(freeSquareNear({ x: 0, y: 0 }, one, { width: 1, height: 1 }, [token('A', 0, 0)])).toEqual({ x: 0, y: 0 });
  });
});

describe('numberedName', () => {
  it('numbers a name that is on the map, after the highest there', () => {
    expect(numberedName('Goblin', [])).toBe('Goblin');
    expect(numberedName('Goblin', ['Goblin'])).toBe('Goblin 2');
    expect(numberedName('Goblin', ['goblin', 'Goblin 4'])).toBe('Goblin 5');
    expect(numberedName('Goblin 2', ['Goblin', 'Goblin 2'])).toBe('Goblin 3');
    expect(numberedName('Guard 7', ['Guard'])).toBe('Guard 7');
    expect(numberedName('Goblin', ['Goblin Boss'])).toBe('Goblin');
  });
});

describe('settledToken', () => {
  it('moves and numbers a creature', () => {
    const settled = settledToken(goblin(), map, [token('Goblin', 2, 2)]);
    expect(settled.name).toBe('Goblin 2');
    expect(settled.position).not.toEqual({ x: 2, y: 2 });
  });

  it('moves a character and keeps its name', () => {
    const settled = settledToken(goblin({ name: 'Ana', type: TokenType.PLAYER }), map, [token('Ana', 2, 2, { type: TokenType.PLAYER })]);
    expect(settled.name).toBe('Ana');
    expect(settled.position).not.toEqual({ x: 2, y: 2 });
  });

  it('leaves scenery as it is put, and takes no notice of scenery or of the other plane', () => {
    const rug = goblin({ name: 'Rug', type: TokenType.OBJECT });
    expect(settledToken(rug, map, [token('Rug', 2, 2, { type: TokenType.OBJECT })])).toEqual(rug);
    const others = [token('Rug', 2, 2, { type: TokenType.OBJECT }), token('Ghost', 2, 2, { layer: TokenLayer.SPIRIT })];
    expect(settledToken(goblin(), map, others).position).toEqual({ x: 2, y: 2 });
  });
});

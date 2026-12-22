/** Tokens on one square: the top one carries how many are there, of those this viewer is drawn. */
import { describe, it, expect } from 'vitest';
import { drawTokens, type TokenDrawState } from '../layers/drawTokens';
import type { Viewport } from '../layers/types';
import { TokenLayer, TokenType, type Token } from '@/types';

const viewport: Viewport = { zoom: 1, panOffset: { x: 0, y: 0 }, gridSize: 50, mapWidth: 10, mapHeight: 10 };
const token = (id: string, x: number, extra: Partial<Token> = {}): Token => ({
  id, name: 'Wolf', characterId: null, imageUrl: '', position: { x, y: 2 }, size: { width: 1, height: 1 }, layer: TokenLayer.TOKEN, visible: true,
  controlledBy: null, rotation: 0, conditions: [], metadata: {}, type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, ...extra,
}) as unknown as Token;

/** Every text drawn. */
function texts(tokens: Token[], over: Partial<TokenDrawState> = {}): string[] {
  const said: string[] = [];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (t, prop: string) => (prop in t ? t[prop] : (...a: unknown[]) => { if (prop === 'fillText') said.push(String(a[0])); return { width: 10, addColorStop: () => undefined }; }),
    set: (t, prop: string, v) => { t[prop] = v; return true; },
  }) as unknown as CanvasRenderingContext2D;
  drawTokens(ctx, {
    tokens, tokenImages: new Map(), animatingTokens: new Map(), heldAt: {}, now: 0, draggedToken: null, heldDrawnAt: null, hoverTokenId: null, revealedCells: null,
    isGM: true, gmShowSpiritTokens: true, gmViewBothPlanes: false, spiritAccentColor: '#000', characterHpCache: {}, isOwnToken: () => false,
    currentTurnTokenId: null, pulsePhase: 0.5, peekTokenId: null, selectedTokenId: null, ...over,
  }, viewport);
  return said;
}

describe('a stack of tokens', () => {
  it('says how many are on the square, once', () => {
    expect(texts([token('a', 2), token('b', 2), token('c', 2), token('d', 5)]).filter((s) => s.startsWith('×'))).toEqual(['×3']);
  });

  it('does not count scenery, nor one alone', () => {
    expect(texts([token('a', 2), token('rug', 2, { type: TokenType.OBJECT })]).filter((s) => s.startsWith('×'))).toEqual([]);
  });

  it('does not tell a player of a token they are not drawn', () => {
    expect(texts([token('a', 2), token('b', 2, { visible: false })], { isGM: false }).filter((s) => s.startsWith('×'))).toEqual([]);
  });

  it('leaves out the one in hand', () => {
    const held = token('b', 2);
    expect(texts([token('a', 2), held], { draggedToken: held, heldDrawnAt: { x: 6, y: 6 } }).filter((s) => s.startsWith('×'))).toEqual([]);
  });
});

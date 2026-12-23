/** What items brought to an action, on its card in the chat: each change by the item's name, and nothing a reader was not sent. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { inPortuguese } from '@/test/inPortuguese';
import type { ActionCardView, ConcentrationCard } from '@/types/actions';
import type { ItemEffect } from '@/utils/itemEffects';

const h = { role: 'PLAYER' };
vi.mock('@/contexts/CampaignContext', () => ({ useCampaign: () => ({ userRole: h.role, campaign: { id: 'camp-1', characters: [] } }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
vi.mock('@/services/actions.service', () => ({ actionsService: {} }));

import ActionCardMessage, { ConcentrationLine } from '../ActionCardMessage';

beforeEach(() => { h.role = 'PLAYER'; });

const hit = (over: object = {}) => ({ d20s: [15], natural: 15, total: 20, hit: true, critical: false, ...over });
const fire: ItemEffect = { id: 'f', when: { on: 'hit', scope: 'thisWeapon' }, if: [], do: { do: 'extraDamage', dice: '1d6', damageType: 'fire' }, limit: { kind: 'charges', max: 3, recharge: 'long' } };
const card = (target: object, over: object = {}) => ({
  kind: 'action', actor: { tokenId: 'a', name: 'Mara' }, actionName: 'Espada', mode: 'normal',
  targets: [{ tokenId: 'g', name: 'Goblin', isCharacter: false, ...target }], ...over,
}) as unknown as ActionCardView;
const gmTarget = { ac: 16, hitChance: 0.5, hpBefore: 7, hpAfter: 7, hpMax: 7, showHpBar: false };

/** The card's text in Portuguese. */
const read = (c: ActionCardView) => inPortuguese(() => {
  const { container, unmount } = render(<ActionCardMessage messageId="m" card={c} />);
  const lines = [...container.querySelectorAll('p')].map((p) => p.textContent);
  unmount();
  return lines;
});

describe('items on an action card', () => {
  it('tells the temporary hit points a target was given', async () => {
    expect(await read(card({ healing: 4, temporaryHealing: 6 }))).toEqual(expect.arrayContaining(['Cura 4', 'Ganha 6 PV temporários']));
  });

  it('says an effect of the item used had no uses left', async () => {
    const lines = await read(card({}, { itemOptionsUnused: [{ key: 'item:e:f', itemName: 'Cajado', effect: fire, noUses: true }] }));
    expect(lines.some((l) => l?.startsWith('Não usado, sem usos restantes: Cajado ('))).toBe(true);
  });

  it('tells the GM an undo left something of the items that fired, and nobody else', async () => {
    const over = { undoneAt: 'x', undoPartial: true, undoPartialByItems: true, undo: {} };
    h.role = 'GM';
    expect(await read(card(gmTarget, over))).toContain('Desfeito, menos em parte o que um item fez em resposta: veja o cartão dele');
    expect(await read(card(gmTarget, { ...over, undoPartialByItems: undefined }))).toContain('Desfeito em parte: algo mudou depois (PV, espaços ou usos)');
  });

  it('gives each modifier a line with its number, its mode or its critical, and the item', async () => {
    const lines = await read(card({
      attack: hit(),
      modifiers: [
        { label: 'Lâmina da Vigília', value: 2, on: 'attack' },
        { label: 'Elmo do Vigia', mode: 'advantage', on: 'attack' },
        { label: 'Gume', critMin: 19, on: 'attack' },
        { label: 'Anel Pesado', value: -1, on: 'damage' },
        { label: 'Antigo', value: 1 },
      ],
    }));
    expect(lines).toEqual(expect.arrayContaining([
      'Ataque: +2 (Lâmina da Vigília)', 'Ataque: vantagem (Elmo do Vigia)', 'Ataque: crítico em 19–20 (Gume)', 'Dano: -1 (Anel Pesado)', '+1 (Antigo)',
    ]));
  });

  it('says which item made a critical a plain hit, to who is sent it, and draws the attack with no dice for the others', async () => {
    const plain = { d20s: [], natural: undefined, total: 25 };
    expect(await read(card({ attack: hit({ d20s: [20], natural: 20, total: 25, critStoppedBy: 'Couraça Surda' }) }))).toContain('O crítico virou um acerto normal (Couraça Surda)');
    const lines = await read(card({ attack: hit(plain) }));
    expect(lines).toContain('Ataque 25 · Acertou');
    expect(lines.join()).not.toContain('crítico');
  });

  it('says what a defense took of the damage, and names it, a state too', async () => {
    const lines = await read(card({
      damage: [
        { total: 14, type: 'fogo', breakdown: '4d6: 14', taken: { total: 7, reason: 'resistance', label: 'Anel da Brasa' } },
        { total: 5, type: 'cortante', breakdown: '1d8: 5', label: 'Ataque Furtivo', taken: { total: 0, reason: 'immunity', label: 'Fúria' } },
        { total: 3, breakdown: '1d4: 3', taken: { total: 6, reason: 'vulnerability', label: 'Manto' } },
        { total: 2, type: 'frio', breakdown: '1d4: 2' },
      ],
    }));
    expect(lines).toContain('Dano: 7 de fogo (metade: Anel da Brasa), Ataque Furtivo (1d8): 0 cortante (imune: Fúria), 6 (dobro: Manto), 2 frio');
  });

  it("tells the GM each ray's own armour class and items, and the shared ones once", async () => {
    h.role = 'GM';
    const own = { label: 'Lâmina', value: 2, on: 'attack' };
    const lines = await read(card({
      ...gmTarget, acModifiers: [{ label: 'Escudo', value: 1 }], modifiers: [own, { label: 'Cajado', value: 1, on: 'dc' }],
      attacks: [hit({ numbers: { ac: 17, hitChance: 0.4, acModifiers: [{ label: 'Escudo', value: 1 }], modifiers: [own] } }), hit({ numbers: { ac: 16, hitChance: 0.45 } })],
    }));
    expect(lines.filter((l) => l === '[mestre] CA: +1 (Escudo)')).toHaveLength(1);
    expect(lines.filter((l) => l === 'Ataque: +2 (Lâmina)')).toHaveLength(1);
    expect(lines).toContain('CD: +1 (Cajado)');
    expect(lines.some((l) => l?.includes('contra CA 17') && l.includes('40%'))).toBe(true);
    expect(lines.some((l) => l?.includes('contra CA 16') && l.includes('45%'))).toBe(true);
  });

  it('names an item once where it brought several things', async () => {
    const lines = await read(card({ modifiers: [
      { label: 'Lâmina da Vigília Eterna', value: 2, on: 'attack' }, { label: 'Anel', value: 1, on: 'damage' }, { label: 'Lâmina da Vigília Eterna', value: 2, on: 'damage' },
    ] }));
    expect(lines).toContain('Ataque: +2, Dano: +2 (Lâmina da Vigília Eterna)');
    expect(lines).toContain('Dano: +1 (Anel)');
    expect(lines.filter((l) => l?.includes('Vigília'))).toHaveLength(1);
  });

  it('marks for the GM what the players never get: armour class, chance, hit points before and after', async () => {
    h.role = 'GM';
    const lines = await read(card({ ...gmTarget, attack: hit(), hpBefore: 12, hpAfter: 5, hpMax: 12 }));
    expect(lines.find((l) => l?.includes('contra CA'))).toContain('[mestre] contra CA');
    expect(lines).toContain('[mestre] PV 12 → 5');
  });

  it("names the items behind the DC, the common damage and the target's save", async () => {
    const lines = await read(card(
      { save: { ability: 'dex', dc: 16, status: 'rolled', success: true, modifiers: [{ label: 'Manto', value: 1 }] } },
      { save: { ability: 'dex', dc: 16, halfOnSave: true, modifiers: [{ label: 'Cajado', value: 1 }] }, damageRoll: [{ total: 9, type: 'fogo', breakdown: '2d6: 9' }], modifiers: [{ label: 'Luvas', value: 2, on: 'damage' }] },
    ));
    expect(lines).toEqual(expect.arrayContaining(['CD: +1 (Cajado)', 'Dano: +2 (Luvas)', 'Salvaguarda: +1 (Manto)']));
  });

  it('says each condition by its state, with nothing in place of what was not sent', async () => {
    const c = (status: string, over: object = {}) => ({ name: 'Poisoned', label: 'Adaga', status, ...over });
    const lines = await read(card({
      conditions: [c('applied', { rounds: 2 }), c('pending'), c('saved'), c('immune', { immuneBy: 'Amuleto' }), c('immune', { label: undefined }), c('other-save'), c('gone')],
    }));
    expect(lines).toEqual(expect.arrayContaining([
      'Condição: Envenenado por 2 rodadas (Adaga)',
      'Condição se falhar na salvaguarda: Envenenado (Adaga)',
      'Condição evitada na salvaguarda: Envenenado (Adaga)',
      'Imune à condição, graças a Amuleto: Envenenado (Adaga)',
      'Imune à condição: Envenenado',
      'Condição não aplicada, a ação já pede outra salvaguarda: Envenenado (Adaga)',
      'Condição não aplicada, o token saiu do mapa: Envenenado (Adaga)',
    ]));
    expect(lines.join()).not.toContain('undefined');
  });

  it('shows healing, notes and the options not used; those kept to the GM only to the GM', async () => {
    const over = {
      itemHealing: [{ label: 'Espada Rubra', amount: 8, gained: 3 }, { label: 'Broche', amount: 5, gained: 5, temporary: true }],
      notes: ['Corrente: o alvo pode cair.'], ridersUnused: ['Ataque Furtivo'],
      itemOptionsUnused: [{ key: 'i:f', itemName: 'Lâmina', effect: fire }, { key: 'i:g', itemName: 'Varinha', effect: fire, spent: true }],
    };
    const gmOver = { ...over, gmNotes: ['Lanterna: há algo ali.'], gmItemOptionsUnused: [{ key: 'i:h', itemName: 'Estaca', effect: fire }, { key: 'i:v', itemName: 'Vara', effect: fire, spent: true, unmet: true }] };
    const lines = await read(card({}, over));
    expect(lines).toEqual(expect.arrayContaining([
      'Mara recupera 3 PV (Espada Rubra) · rolou 8', 'Mara ganha 5 PV temporários (Broche)', 'Corrente: o alvo pode cair.', 'Errou, não usado: Ataque Furtivo',
    ]));
    expect(lines.find((l) => l?.startsWith('Não usado: Lâmina ('))).toContain('+1d6 de dano de fogo');
    expect(lines.some((l) => l?.startsWith('Gasto, mas nenhum ataque acertou: Varinha'))).toBe(true);
    expect((await read(card({}, gmOver))).join()).not.toContain('Lanterna');
    h.role = 'GM';
    const gm = await read(card(gmTarget, gmOver));
    expect(gm).toContain('[mestre] Lanterna: há algo ali.');
    expect(gm.some((l) => l?.startsWith('[mestre] Não usado: Estaca'))).toBe(true);
    expect(gm.some((l) => l?.startsWith('[mestre] Gasto, mas não se aplicou: Vara'))).toBe(true);
  });

  it('draws a card from before items as it was', async () => {
    const lines = await read(card({ attack: hit(), damage: [{ total: 7, type: 'cortante', breakdown: '1d8+3: 7' }] }));
    expect(lines).toEqual(['Mara → Goblin · Espada', 'Ataque 20 (15) · Acertou', 'Dano: 7 cortante']);
  });

  it('names what items brought to a concentration check', () => {
    const line = { kind: 'concentration', actionMessageId: 'm', tokenId: 't', name: 'Mara', dc: 10, d20: 12, bonus: 3, total: 15, kept: true, mode: 'advantage', modifiers: [{ label: 'Manto', value: 1 }] } as ConcentrationCard;
    const { container } = render(<ConcentrationLine card={line} />);
    expect(container.textContent).toMatch(/15, keeps concentration · advantage · \+1 \(Manto\)$/);
    expect(screen.queryByText(/undefined/)).toBeNull();
  });

  it('tells the GM which modifier, damage label, condition label and healing players do not see', async () => {
    h.role = 'GM';
    const lines = await read(card({
      ...gmTarget,
      modifiers: [{ label: 'Lâmina', value: 2, on: 'attack', gmOnly: true }, { label: 'Elmo', value: 1, on: 'attack' }],
      damage: [{ total: 4, type: 'fogo', breakdown: '1d6: 4', label: 'Estaca', labelGmOnly: true }],
      conditions: [{ name: 'Poisoned', label: 'Adaga', labelGmOnly: true, status: 'applied' }],
    }, { itemHealing: [{ label: 'Espada Rubra', amount: 3, gained: 3, gmOnly: true }] }));
    expect(lines).toEqual(expect.arrayContaining([
      '[mestre] Ataque: +2 (Lâmina)', 'Ataque: +1 (Elmo)',
      'Dano: Estaca [mestre] (1d6): 4 fogo',
      'Condição: Envenenado (Adaga [mestre])',
      '[mestre] Mara recupera 3 PV (Espada Rubra)',
    ]));
  });
});

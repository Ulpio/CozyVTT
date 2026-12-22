/** The sheet with worn library items: values with the items counted, each marked, with where it comes from. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { inPortuguese } from '@/test/inPortuguese';

const h = vi.hoisted(() => ({ get: vi.fn(), handlers: new Map<string, Set<(d: unknown) => void>>() }));
vi.mock('@/services/api', () => {
  const api = { getEffectiveSheet: h.get, getCampaignItem: vi.fn(async () => { throw new Error('offline'); }) };
  return { api, default: api };
});
const socket = vi.hoisted(() => ({ on: vi.fn(), off: vi.fn() }));
vi.mock('@/contexts/WebSocketContext', () => ({ useOptionalWebSocket: () => ({ socket, joinedEpoch: 1 }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));

import { FifthEditionCharacterView } from '../FifthEditionCharacterView';
import { fifthEditionCharacter } from './fifthEditionFixture';
import type { Character } from '@/types';

const from = (...names: string[]) => names.map((itemName, i) => ({ itemId: `e${i}`, itemName, effectId: 'x' }));
const CHANGES = [
  { field: 'armorClass', from: 10, to: 12, sources: from('Anel de Proteção', 'Manto', 'Manto') },
  { field: 'speed', from: 30, to: 40, sources: from('Botas') },
  { field: 'stats.strength.score', from: 10, to: 19, sources: from('Cinturão') },
  { field: 'stats.strength.modifier', from: 0, to: 4, sources: from('Cinturão') },
  { field: 'savingThrows.strength.bonus', from: 0, to: 4, sources: from('Cinturão') },
  { field: 'skills.athletics.bonus', from: 0, to: 4, sources: from('Cinturão') },
  { field: 'skills.perception.bonus', from: 0, to: 2, sources: from('Lente') },
  { field: 'customSkills.0.bonus', from: 0, to: 4, sources: from('Cinturão') },
  { field: 'spellcasting.spellSaveDC', from: 10, to: 11, sources: from('Cajado') },
];
const worn = [{ id: 'e0', name: 'Anel', quantity: 1, slot: 'ring1', campaignItemId: 'ci-1' }];
const wearer = (over: Record<string, unknown> = {}, updatedAt = '1') => ({
  ...fifthEditionCharacter({ inventory: worn, spellcasting: { ability: 'Intelligence', spells: [{ name: 'Shield', level: 1 }] }, ...over }), campaignId: 'camp-1', updatedAt,
}) as Character;
const mark = (name: string) => screen.findByRole('button', { name: `${name}: changed by items. See where it comes from` });
const tab = (name: RegExp) => fireEvent.click(screen.getByRole('tab', { name }));

beforeEach(() => {
  h.handlers.clear();
  socket.on.mockImplementation((e: string, fn: (d: unknown) => void) => { (h.handlers.get(e) ?? h.handlers.set(e, new Set()).get(e)!).add(fn); });
  socket.off.mockImplementation((e: string, fn: (d: unknown) => void) => { h.handlers.get(e)?.delete(fn); });
  h.get.mockReset().mockResolvedValue({ changes: CHANGES });
});

describe('a 5e sheet with worn library items', () => {
  it('shows ability, save, skill and passive values with the items, and rolls what it shows', async () => {
    const onRoll = vi.fn();
    render(<FifthEditionCharacterView character={wearer({ customSkills: [{ name: 'Smithing', ability: 'strength', proficient: false }] })} onRoll={onRoll} />);
    await mark('Strength');
    expect(screen.getByText('19')).toBeInTheDocument();
    await mark('Saving Throws, strength');
    await mark('Athletics');
    await mark('Smithing');
    await mark('Passive Perception');
    expect(screen.getByText('12')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Athletics'));
    expect(onRoll).toHaveBeenLastCalledWith('1d20+4', expect.any(String), { check: { kind: 'skill', skill: 'athletics' }, mode: 'normal' });
    // Untouched values have no mark: six and Perception.
    expect(screen.getAllByRole('button', { name: /changed by items/ })).toHaveLength(6);
  });

  it('shows armour class, speed and spell save DC with the items', async () => {
    render(<FifthEditionCharacterView character={wearer()} />);
    await mark('Strength');
    tab(/Combat/);
    expect(await mark('Armor Class')).toHaveTextContent('items');
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText('40 ft')).toBeInTheDocument();
    tab(/Spells/);
    await mark('Spell Save DC');
    expect(screen.getByText('11')).toBeInTheDocument();
  });

  it('opens the origin with a press without rolling, and closes it with Escape before the dialog around hears it', async () => {
    const onRoll = vi.fn();
    const heard = vi.fn();
    document.addEventListener('keydown', heard);
    render(<FifthEditionCharacterView character={wearer()} onRoll={onRoll} />);
    const button = await mark('Strength');
    expect(button.className).toContain('touch-target');
    fireEvent.click(button);
    expect(onRoll).not.toHaveBeenCalled();
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(button).toHaveAccessibleDescription('Strength On the sheet: 10. With items: 19. Comes from: Cinturão');
    fireEvent.keyDown(button, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(heard).not.toHaveBeenCalled();
    document.removeEventListener('keydown', heard);
    fireEvent.click(button);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('opens with the mouse over it, and says it in Portuguese with each item once', async () => {
    await inPortuguese(async () => {
      render(<FifthEditionCharacterView character={wearer()} />);
      await screen.findByRole('button', { name: /^Força: alterado por itens/ });
      tab(/Combate/);
      const button = screen.getByRole('button', { name: 'Classe de Armadura: alterado por itens. Ver de onde vem' });
      fireEvent.pointerEnter(button, { pointerType: 'mouse' });
      expect(screen.getByRole('tooltip')).toHaveTextContent('Na ficha: 10. Com os itens: 12.Vem de: Anel de Proteção, Manto');
      fireEvent.pointerLeave(button, { pointerType: 'mouse' });
      expect(screen.queryByRole('tooltip')).toBeNull();
    });
  });

  it('shows the stored values while loading and after a failure', async () => {
    let fail: (e: Error) => void = () => {};
    h.get.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    render(<FifthEditionCharacterView character={wearer()} />);
    tab(/Combat/);
    expect(screen.getByText('30 ft')).toBeInTheDocument();
    await act(async () => { fail(new Error('offline')); });
    expect(screen.getByText('30 ft')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /changed by items/ })).toBeNull();
  });

  it('asks nothing for a character that wears no library item', () => {
    render(<FifthEditionCharacterView character={wearer({ inventory: [{ ...worn[0], slot: undefined }, { id: 'r', name: 'Rope', slot: 'main' }] })} />);
    expect(h.get).not.toHaveBeenCalled();
  });

  it('asks again when the character is updated and when a worn item changes, and not otherwise', async () => {
    const { rerender, unmount } = render(<FifthEditionCharacterView character={wearer()} />);
    await mark('Strength');
    rerender(<FifthEditionCharacterView character={wearer()} />);
    expect(h.get).toHaveBeenCalledTimes(1);

    // Changed since: what was worked out from the old score is not shown over the new one.
    h.get.mockReturnValue(new Promise(() => {}));
    rerender(<FifthEditionCharacterView character={wearer({ stats: { ...(wearer().data as { stats: object }).stats, strength: { score: 12, modifier: 1 } } }, '2')} />);
    expect(h.get).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('19')).toBeNull();
    expect(screen.getByText('12', { selector: 'span.text-sm' })).toBeInTheDocument();

    h.get.mockResolvedValue({ changes: [] });
    const send = (id: string) => act(async () => { h.handlers.get('campaign.item.changed')?.forEach((fn) => fn({ campaignItemId: id })); });
    await send('other');
    expect(h.get).toHaveBeenCalledTimes(2);
    await send('ci-1');
    expect(h.get).toHaveBeenCalledTimes(3);
    await waitFor(() => expect(screen.queryByRole('button', { name: /changed by items/ })).toBeNull());
    unmount();
    expect(h.handlers.get('campaign.item.changed')?.size).toBe(0);
  });

  it('keeps presses inside the open origin from rolling the row behind it', async () => {
    const onRoll = vi.fn();
    const pressed = vi.fn();
    render(<div onPointerDown={pressed}><FifthEditionCharacterView character={wearer()} onRoll={onRoll} /></div>);
    fireEvent.click(await mark('Athletics'));
    const panel = screen.getByRole('tooltip');
    fireEvent.pointerDown(panel);
    fireEvent.click(screen.getByText(/Comes from/));
    expect(onRoll).not.toHaveBeenCalled();
    expect(pressed).not.toHaveBeenCalled();
    expect(screen.getByRole('tooltip')).toBe(panel);
  });

  it('shows and rolls attack rows with the items, damage and two-handed damage too', async () => {
    const sources = from('Cinturão');
    h.get.mockResolvedValue({ changes: [
      { field: 'attacks.1.attackBonus', from: 2, to: 6, sources },
      { field: 'attacks.1.damageRoll', from: 0, to: 4, sources },
      { field: 'attacks.1.additionalDamage.1.damageRoll', from: 0, to: 4, sources },
    ] });
    const onRoll = vi.fn();
    const attacks = [
      { name: 'Dagger', attackBonus: 5, damageRoll: '1d4+3', damageType: 'piercing' },
      { name: 'Spear', attackBonus: 2, damageRoll: '1d6', damageType: 'piercing', additionalDamage: [{ label: 'Empty', damageRoll: '' }, { label: 'Duas mãos', damageRoll: '1d8' }] },
    ];
    render(<FifthEditionCharacterView character={wearer({ attacks })} onRoll={onRoll} />);
    tab(/Combat/);
    await mark('Spear, Attack');
    expect(screen.getAllByRole('button', { name: /changed by items/ })).toHaveLength(3);
    fireEvent.click(screen.getByText('Spear'));
    expect(onRoll).toHaveBeenLastCalledWith('1d20+6', expect.any(String));
    fireEvent.click(screen.getByText('1d6+4'));
    expect(onRoll).toHaveBeenLastCalledWith('1d6+4', expect.any(String));
    fireEvent.click(screen.getByText('1d8+4'));
    expect(onRoll).toHaveBeenLastCalledWith('1d8+4', expect.any(String));
    expect(screen.getByText('1d4+3')).toBeInTheDocument();
    onRoll.mockClear();
    const damage = await mark('Spear, Damage');
    fireEvent.click(damage);
    expect(screen.getByRole('tooltip')).toHaveTextContent('On the sheet: 1d6. With items: 1d6+4.');
    expect(onRoll).not.toHaveBeenCalled();
  });

  it('shows initiative as the server works it out, Dexterity in it once, on a sheet that stores only the total too', async () => {
    h.get.mockResolvedValue({ changes: [
      { field: 'stats.dexterity.score', from: 14, to: 18, sources: from('Luvas') },
      { field: 'stats.dexterity.modifier', from: 2, to: 4, sources: from('Luvas') },
      { field: 'initiative', from: 7, to: 12, sources: from('Luvas', 'Sentinela') },
    ] });
    const stats = { ...(wearer().data as { stats: object }).stats, dexterity: { score: 14, modifier: 2 } };
    render(<FifthEditionCharacterView character={wearer({ stats, initiative: 7, initiativeBonus: undefined })} />);
    tab(/Combat/);
    fireEvent.click(await mark('Initiative'));
    expect(screen.getByRole('tooltip')).toHaveTextContent('On the sheet: +7. With items: +12.Comes from: Luvas, Sentinela');
    expect(screen.getByText('+12')).toBeInTheDocument();
  });

  it('shows a bonus to every skill on the player\'s own, same-named ones apart, and rolls the one pressed', async () => {
    h.get.mockResolvedValue({ changes: [
      { field: 'customSkills.0.bonus', from: 0, to: 1, sources: from('Pedra') },
      { field: 'customSkills.1.bonus', from: 0, to: 6, sources: from('Pedra', 'Tiara') },
    ] });
    const onRoll = vi.fn();
    const customSkills = [{ name: 'Tools', ability: 'dexterity' }, { name: 'Tools', ability: 'intelligence' }];
    render(<FifthEditionCharacterView character={wearer({ customSkills })} onRoll={onRoll} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Tools +6' }));
    expect(onRoll).toHaveBeenLastCalledWith('1d20+6', 'Tools Check', { check: { kind: 'customSkill', name: 'Tools', ability: 'int' }, mode: 'normal' });
    fireEvent.click(screen.getByRole('button', { name: 'Tools +1' }));
    expect(onRoll).toHaveBeenLastCalledWith('1d20+1', 'Tools Check', { check: { kind: 'customSkill', name: 'Tools', ability: 'dex' }, mode: 'normal' });
  });

  it('marks the saves and skills items give advantage or disadvantage on, with where it comes from', async () => {
    h.get.mockResolvedValue({
      changes: [{ field: 'savingThrows.wisdom.bonus', from: 0, to: 1, sources: from('Anel') }],
      rollModes: [
        { field: 'savingThrows.dexterity', mode: 'advantage', sources: from('Manto') },
        { field: 'savingThrows.wisdom', mode: 'advantage', sources: from('Manto') },
        { field: 'skills.stealth', mode: 'disadvantage', sources: from('Cota') },
        { field: 'customSkills.0', mode: 'advantage', sources: from('Luvas') },
      ],
    });
    const onRoll = vi.fn();
    render(<FifthEditionCharacterView character={wearer({ customSkills: [{ name: 'Tools', ability: 'dexterity' }] })} onRoll={onRoll} />);
    const dexterity = await screen.findByRole('button', { name: 'Saving Throws, dexterity: advantage from items. See where it comes from' });
    expect(dexterity).toHaveTextContent('advantage');
    fireEvent.click(dexterity);
    expect(screen.getByRole('tooltip')).toHaveTextContent('Saving Throws, dexterityadvantage (Manto)');
    expect(screen.getByRole('tooltip')).not.toHaveTextContent('On the sheet');
    const wisdom = screen.getByRole('button', { name: /^Saving Throws, wisdom: advantage/ });
    fireEvent.click(wisdom);
    expect(wisdom).toHaveAccessibleDescription('Saving Throws, wisdom On the sheet: +0. With items: +1. Comes from: Anel advantage (Manto)');
    expect(screen.getByRole('button', { name: /^Stealth: disadvantage/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Tools: advantage/ })).toBeInTheDocument();
    // The mode is the server's to add: the player's own is what is asked for.
    fireEvent.click(screen.getByRole('button', { name: 'Saving Throws, dexterity +0' }));
    expect(onRoll).toHaveBeenLastCalledWith('1d20+0', 'Dexterity Save', { check: { kind: 'save', ability: 'dex' }, mode: 'normal' });
  });

  it('asks once for two views of one character opened together', async () => {
    render(<><FifthEditionCharacterView character={wearer({}, 'both')} /><FifthEditionCharacterView character={wearer({}, 'both')} /></>);
    await waitFor(() => expect(screen.getAllByRole('button', { name: /^Strength: changed/ })).toHaveLength(2));
    expect(h.get).toHaveBeenCalledTimes(1);
  });

  it('spends a hit die with the Constitution the items leave', async () => {
    h.get.mockResolvedValue({ changes: [{ field: 'stats.constitution.modifier', from: 0, to: 4, sources: from('Amuleto') }, { field: 'armorClass', from: 10, to: 12, sources: from('Anel') }] });
    const onRoll = vi.fn();
    render(<FifthEditionCharacterView character={wearer({ hitDice: [{ class: 'mage', die: 'd6', maximum: 2, remaining: 2 }] })} onRoll={onRoll} />);
    tab(/Combat/);
    await mark('Armor Class');
    fireEvent.click(screen.getByText('mage'));
    expect(onRoll).toHaveBeenLastCalledWith('d6+4', expect.any(String), { check: { kind: 'hitDie', index: 0 }, mode: 'normal' });
  });
});

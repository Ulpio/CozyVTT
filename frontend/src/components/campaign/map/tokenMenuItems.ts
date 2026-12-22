// ============================================
// The token menu as data: what a viewer is offered on a token, in order,
// with what each item does. The menu a right-click or a long-press opens on
// the map draws this list, and whether there is a menu at all is whether the
// list has anything in it, so the two cannot disagree.
//
// Pure: no React, no DOM. What a viewer may do is decided by the caller
// (utils/tokenCharacter, MapCanvas's move rule) and handed in.
// ============================================

import { CampaignRole, TokenLayer, TokenType, type Token } from '@/types';
import type { MenuAction, MenuItem } from '@/components/ui/menu';
import { gmTokenControls } from '@/utils/gmTokenMenu';
import { ROTATION_STEP } from '@/utils/tokenRotation';
import i18n from '@/i18n';
import type { TokenLight } from '@/utils/tokenLights';
import { LIGHT_OUT, LIGHT_PRESETS, isLightOut, presetLight, presetOf, type LightPresetId } from './tokenLightChoices';

/** What the menu's items do, each given the token the menu is open on. */
export interface TokenMenuActions {
  viewSheet: (token: Token) => void;
  /** Rolls from the token's character's sheet. */
  rollCharacter: (token: Token) => void;
  /** Temporary hit points, for its character or for the creature itself. */
  grantTemporaryHp: (token: Token) => void;
  /** Turns the token by `step` degrees, clockwise when positive. */
  rotate: (token: Token, step: number) => void;
  /** The GM's rolls for a creature with no character. */
  rollCreature: (token: Token) => void;
  edit: (token: Token) => void;
  addToInitiative: (token: Token, mapId: string) => void;
  duplicate: (token: Token) => void;
  saveAsTemplate: (token: Token) => void;
  setVisible: (token: Token, visible: boolean) => void;
  setObscured: (token: Token, obscured: boolean) => void;
  setLayer: (token: Token, layer: TokenLayer) => void;
  moveToMap: (token: Token, mapId: string) => void;
  /** Asks first, through the same dialog as the Token Roster. */
  remove: (token: Token) => void;
  /** Lights the token (by hand), or puts its light out with null. */
  setLight: (token: Token, light: TokenLight | null) => void;
  /** Opens the custom light dialog. */
  customLight: (token: Token) => void;
}

/** The viewer, what they may do with this token, and the table around it. */
export interface TokenMenuView {
  /** The viewer's role in the campaign; null until it is known. */
  role: CampaignRole | null;
  /** The token is in the initiative order already, and is not offered to it again. */
  inInitiative?: boolean;
  /**
   * The token's character is one of this campaign's, which every member may
   * read (utils/tokenCharacter). A token keeps its character after the
   * character leaves, and then offers no sheet.
   */
  mayViewSheet: boolean;
  /** The viewer may roll from the token's character's sheet (utils/tokenCharacter). */
  mayRoll: boolean;
  /**
   * The viewer may grant temporary hit points here (utils/temporaryHp): to
   * the token's character, or the GM to a creature's token.
   */
  mayGrantTemporaryHp: boolean;
  /**
   * The viewer may turn the token, by the move rule: the GM any token at any
   * time, a player a token they control while the session is live.
   */
  mayRotate: boolean;
  /** The viewer may light the token: the GM any token, a player one they control (the server's rule). */
  mayLight: boolean;
  /** The map on screen, or null while none is. */
  mapId: string | null;
  /** The campaign's maps, in its order; Move to Map… offers all but the one on screen. */
  maps: ReadonlyArray<{ id: string; name: string }>;
  /** A crossing between the planes, or a move to another map, is on its way. */
  busy: { crossing: boolean; moving: boolean };
}

/** What the token menu is built from: the view, and what its items do. */
export interface TokenMenuContext extends TokenMenuView {
  actions: TokenMenuActions;
}

/** A command the token menu offers. */
function command(
  id: string,
  label: string,
  run: () => void,
  extra: Pick<MenuAction, 'tone' | 'strong' | 'title' | 'keepsOpen' | 'busy'> = {},
): MenuAction {
  return { kind: 'command', id, label, run, ...extra };
}

export function tokenMenuItems(token: Token, ctx: TokenMenuContext): MenuItem[] {
  const act = ctx.actions;
  const items: MenuItem[] = [];

  // The character's sheet and rolls, by the same rules as the initiative
  // tracker's menu.
  if (token.characterId) {
    if (ctx.mayViewSheet) items.push(command('view-sheet', i18n.t('tokenMenu.viewSheet'), () => act.viewSheet(token)));
    if (ctx.mayRoll) items.push(command('roll', i18n.t('tokenMenu.roll'), () => act.rollCharacter(token)));
    if (ctx.mayGrantTemporaryHp) items.push(command('temporary-hp', i18n.t('tokenMenu.temporaryHp'), () => act.grantTemporaryHp(token)));
  }

  // The menu stays open so presses add up.
  if (ctx.mayRotate) {
    items.push(
      command('rotate-left', i18n.t('tokenMenu.rotateLeft'), () => act.rotate(token, -ROTATION_STEP), {
        title: i18n.t('tokenMenu.turnLeft', { degrees: ROTATION_STEP }), keepsOpen: true,
      }),
      command('rotate-right', i18n.t('tokenMenu.rotateRight'), () => act.rotate(token, ROTATION_STEP), {
        title: i18n.t('tokenMenu.turnRight', { degrees: ROTATION_STEP }), keepsOpen: true,
      }),
    );
  }

  if (ctx.mayLight) items.push(lightSubmenu(token, act));

  if (ctx.role !== CampaignRole.GM) return items;

  const type = token.type ?? (token.characterId ? TokenType.PLAYER : TokenType.NPC);
  const controls = gmTokenControls(type);

  // A creature's own rolls. The `characterId` check is what keeps a token
  // typed NPC and bound to a character (a companion, or a PC the GM re-typed)
  // from offering Roll... twice: it rolls from the sheet, above.
  if (type === TokenType.NPC && !token.characterId) {
    items.push(command('roll-creature', i18n.t('tokenMenu.roll'), () => act.rollCreature(token)));
  }
  // A creature's own hit points, which only the GM changes.
  if (!token.characterId && ctx.mayGrantTemporaryHp) {
    items.push(command('temporary-hp', i18n.t('tokenMenu.temporaryHp'), () => act.grantTemporaryHp(token)));
  }

  // Every token type. The editor shows a player token its name, image,
  // darkvision and controller; the NPC-only sections stay hidden.
  items.push(command('edit', i18n.t('tokenMenu.edit'), () => act.edit(token), { tone: 'brand', strong: true }));

  const { mapId } = ctx;
  if (mapId && !ctx.inInitiative) items.push(command('add-to-initiative', i18n.t('tokenMenu.addToInitiative'), () => act.addToInitiative(token, mapId), { tone: 'accent' }));

  items.push(
    command('duplicate', i18n.t('tokenMenu.duplicate'), () => act.duplicate(token)),
    command('save-as-template', i18n.t('tokenMenu.saveAsTemplate'), () => act.saveAsTemplate(token)),
  );

  if (controls.hide) {
    items.push(command('visibility', token.visible ? i18n.t('tokenMenu.hide') : i18n.t('tokenMenu.reveal'), () => act.setVisible(token, !token.visible)));
  }
  if (controls.obscure) {
    items.push(command('identity', token.obscured ? i18n.t('tokenMenu.revealIdentity') : i18n.t('tokenMenu.obscureIdentity'), () => act.setObscured(token, !token.obscured)));
  }

  // Creatures cross planes; scenery does not.
  if (controls.crossPlanes) {
    const toSpirit = token.layer === TokenLayer.TOKEN;
    items.push(command(
      'plane',
      toSpirit ? i18n.t('tokenMenu.toSpirit') : i18n.t('tokenMenu.toMaterial'),
      () => act.setLayer(token, toSpirit ? TokenLayer.SPIRIT : TokenLayer.TOKEN),
      { tone: toSpirit ? 'spirit' : 'brand', busy: { active: ctx.busy.crossing, label: i18n.t('tokenMenu.moving') } },
    ));
  }

  // The rule above Move to Map… goes with it: with no other map to move to,
  // the rule above Remove from Map is the only one.
  const otherMaps = ctx.maps.filter((m) => m.id !== mapId);
  if (otherMaps.length > 0) {
    items.push({ kind: 'separator', id: 'separator-moves' });
    items.push({
      kind: 'command',
      id: 'move-to-map',
      label: i18n.t('tokenMenu.moveToMap'),
      tone: 'accent',
      busy: { active: ctx.busy.moving, label: i18n.t('tokenMenu.moving') },
      children: otherMaps.map((m) => ({ id: `map:${m.id}`, label: m.name, run: () => act.moveToMap(token, m.id) })),
    });
  }
  items.push({ kind: 'separator', id: 'separator-remove' });

  items.push(command('remove', i18n.t('tokenMenu.remove'), () => act.remove(token), { tone: 'danger' }));
  return items;
}

/** Actions that do nothing, for asking what the menu holds without opening it. */
const NO_ACTIONS: TokenMenuActions = {
  viewSheet: () => undefined, rollCharacter: () => undefined, grantTemporaryHp: () => undefined, rotate: () => undefined, rollCreature: () => undefined,
  edit: () => undefined, addToInitiative: () => undefined, duplicate: () => undefined, saveAsTemplate: () => undefined,
  setVisible: () => undefined, setObscured: () => undefined, setLayer: () => undefined, moveToMap: () => undefined,
  remove: () => undefined, setLight: () => undefined, customLight: () => undefined,
};

/**
 * Whether the token menu offers this viewer anything on this token: whether
 * its list has anything in it. A right-click, a long-press and Enter ask
 * this before opening it, so none opens an empty menu or misses one.
 */
export function tokenMenuHasItems(token: Token, view: TokenMenuView): boolean {
  return tokenMenuItems(token, { ...view, actions: NO_ACTIONS }).length > 0;
}

/**
 * Luz: none (put out by hand, so the inventory never relights it), from the
 * item in hand (a character's token: no light of its own), a candle, a torch,
 * a lamp, a lantern, or a custom light. The token's own is marked.
 */
function lightSubmenu(token: Token, act: TokenMenuActions): MenuItem {
  const t = (key: 'menu' | 'none' | 'custom' | 'hand' | LightPresetId): string => i18n.t(`tokenLight.${key}`);
  const light = token.light ?? null;
  const hasHand = !!token.characterId;
  // No light of its own on a character's token is the hands deciding.
  const current = light === null ? (hasHand ? 'hand' : 'none')
    : light.source === 'item' ? 'hand'
    : isLightOut(light) ? 'none'
    : presetOf(light) ?? 'custom';
  const choice = (id: string, label: string, run: () => void) => ({
    id: `light:${id}`, label: current === id ? `✓ ${label}` : label, checked: current === id, run,
  });
  return {
    kind: 'command',
    id: 'light',
    label: t('menu'),
    children: [
      choice('none', t('none'), () => act.setLight(token, LIGHT_OUT)),
      ...(hasHand ? [choice('hand', t('hand'), () => act.setLight(token, null))] : []),
      ...LIGHT_PRESETS.map((p) => choice(p.id, t(p.id), () => act.setLight(token, presetLight(p)))),
      choice('custom', t('custom'), () => act.customLight(token)),
    ],
  };
}

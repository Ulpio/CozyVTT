/**
 * Rolling from a character sheet, as the 5E and Fantasy d20 sheets do.
 *
 * - A click or a tap on a d20 test (an ability check, a save, a skill, an
 *   attack) rolls it in the sheet's Roll mode; one on a damage roll or a hit
 *   die rolls it as written, since advantage is a rule for tests only.
 * - A right-click on a test, or a finger held on it for half a second, opens
 *   the roll menu (SheetRollPopup) there, whose choice is the roll's mode
 *   whatever Roll mode is set to.
 *
 * The press is told apart at the sheet's root, for every row that carries
 * `rollTarget`'s attributes, so a row in a list needs no handler of its own
 * for it. It is the panels' long-press (hooks/useLongPress.ts), so its
 * numbers, Android's own long-press and the click iOS sends as the finger
 * lifts are handled as they are on the map. Elsewhere on the sheet the
 * browser keeps its own long-press and right-click. The sheet holds no roll
 * state of its own; this holds the open menu.
 */

import { useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import i18n from '@/i18n';
import type { AskedCheck, SheetCheck } from '@/types';
import { useLongPress } from '@/hooks/useLongPress';
import { applyRollMode, getModeLabels, type RollMode } from '@/utils/rollModes';
import { SheetRollPopup, type RollPoint } from './SheetRollPopup';

/**
 * Roll at the table; resolves whether the roll was made, when the host can
 * tell. `asked` names a 5e check, or a hit die to spend, for the server to work out, and the
 * expression is then only the one shown and the purpose has no mode, which
 * the server adds.
 */
export type SheetRollHandler = (expression: string, purpose: string, asked?: AskedCheck) => void | Promise<boolean>;

/** What marks an element as a d20 test the roll menu offers. */
const ROLL_TARGET = '[data-roll]';

/**
 * The attributes of a row that rolls a d20 test: its roll as a Normal one,
 * which the menu reads, and the title that says how to reach the menu. The
 * row adds `select-none [-webkit-touch-callout:none]` to its classes, so a
 * held finger selects no text and iOS shows no callout. `check` is the 5e
 * check the row asks of the server.
 */
export function rollTarget(expression: string, purpose: string, gameSystem: string | null, check?: SheetCheck) {
  const labels = getModeLabels(gameSystem);
  return {
    'data-roll': expression,
    'data-roll-purpose': purpose,
    'data-roll-check': check && JSON.stringify(check),
    title: i18n.t('sheetRolls.rollTitle', { advantage: labels.advantage, disadvantage: labels.disadvantage }),
  };
}

/**
 * The mark of an element that rolls when pressed and is no d20 test (a
 * damage roll, a hit die, a Horror d100 skill), so the roll's feedback
 * pulses it as it does a test (hooks/useRollFeedback.ts).
 */
export const sheetRoll = { 'data-sheet-roll': '' } as const;

/** What `rollTarget` gives a row. */
export type RollTargetProps = ReturnType<typeof rollTarget>;

/**
 * The attributes of a value in a rolling row that does not roll, such as
 * damage the dice cannot read: a title of its own giving the dice parser's
 * reason, in place of the row's, and the mark the row's hover classes look
 * for (`hover:not-has-[[data-not-a-roll]:hover]:…`, and its dice icon's
 * `group-hover:not-group-has-[[data-not-a-roll]:hover]:…`), so the row does
 * not light up while the pointer is on the value. The value adds
 * `cursor-default` to its classes.
 */
export function notARoll(problem: string) {
  return { 'data-not-a-roll': '', title: problem };
}

interface OpenMenu { at: RollPoint; expression: string; purpose: string; check?: SheetCheck }

/** For the sheet's root element. */
export interface SheetRollRootProps {
  onPointerDown?: (event: PointerEvent<Element>) => void;
  onPointerMove?: (event: PointerEvent<Element>) => void;
  onPointerUp?: (event: PointerEvent<Element>) => void;
  onPointerCancel?: (event: PointerEvent<Element>) => void;
  onContextMenu?: (event: MouseEvent<Element>) => void;
}

export interface SheetRolls {
  /** Rolls as written: a damage roll, or a hit die, which `check` names for the server to spend. Closes the menu. */
  roll: (expression: string, purpose: string, check?: SheetCheck) => void | Promise<boolean>;
  /** Rolls a d20 test, given as a Normal roll, in the sheet's Roll mode; `check` as in rollTarget. Closes the menu. */
  rollTest: (expression: string, purpose: string, check?: SheetCheck) => void | Promise<boolean>;
  /** Spread on the sheet's root: the right-click and the press and hold, for every test in it. None where the sheet cannot roll. */
  rootProps: SheetRollRootProps;
  /** The open menu, for the sheet to render; null while none is. */
  menu: ReactNode;
}

export function useSheetRolls(
  onRoll: SheetRollHandler | undefined,
  gameSystem: string | null,
  rollMode: RollMode = 'normal'
): SheetRolls {
  const [open, setOpen] = useState<OpenMenu | null>(null);

  const roll = (expression: string, purpose: string, check?: SheetCheck) => {
    setOpen(null);
    return check ? onRoll?.(expression, purpose, { check, mode: 'normal' }) : onRoll?.(expression, purpose);
  };

  /** Rolls a test, given as a Normal roll, in `mode`. */
  const rollIn = (mode: RollMode, expression: string, purpose: string, check?: SheetCheck) => {
    const inMode = applyRollMode(expression, purpose, mode, gameSystem);
    if (!check) return roll(inMode.expression, inMode.purpose);
    setOpen(null);
    return onRoll?.(inMode.expression, purpose, { check, mode });
  };

  const rollTest = (expression: string, purpose: string, check?: SheetCheck) => rollIn(rollMode, expression, purpose, check);

  const openFor = (target: Element, at: RollPoint) => {
    if (!(target instanceof HTMLElement)) return;
    const { roll: expression, rollPurpose: purpose, rollCheck: check } = target.dataset;
    if (expression === undefined || purpose === undefined) return;
    setOpen({ at, expression, purpose, check: check === undefined ? undefined : JSON.parse(check) as SheetCheck });
  };

  const press = useLongPress((at, on) => openFor(on, at), { within: ROLL_TARGET });

  const rootProps: SheetRollRootProps = onRoll ? {
    onPointerDown: press.onPointerDown,
    onPointerMove: press.onPointerMove,
    onPointerUp: press.onPointerUp,
    onPointerCancel: press.onPointerCancel,
    onContextMenu: (event) => {
      const target = event.target instanceof Element ? event.target.closest(ROLL_TARGET) : null;
      if (!target) return;
      // Android's own long-press of a finger the press is timing: it opens
      // the menu once, whichever of the two comes first.
      if (press.takeContextMenu(event)) return;
      event.preventDefault();
      openFor(target, { clientX: event.clientX, clientY: event.clientY });
    },
  } : {};

  const menu = open && onRoll ? (
    <SheetRollPopup
      at={open.at}
      purpose={open.purpose}
      gameSystem={gameSystem}
      onRoll={(mode) => { void rollIn(mode, open.expression, open.purpose, open.check); }}
      onClose={() => setOpen(null)}
    />
  ) : null;

  return { roll, rollTest, rootProps, menu };
}

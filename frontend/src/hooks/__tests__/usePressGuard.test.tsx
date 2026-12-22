/** A press meant for what stood in a control's place just before is told from one meant for the control. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { MouseEvent } from 'react';
import { renderHook } from '@testing-library/react';
import { usePressGuard } from '../usePressGuard';

const press = (detail: number) => ({ detail }) as MouseEvent;

beforeEach(() => { vi.useFakeTimers({ toFake: ['performance'] }); });
afterEach(() => { vi.useRealTimers(); });

describe('usePressGuard', () => {
  it('drops the presses of a double click for a second, and then takes one however many came before', () => {
    const { left, strayed } = renderHook(() => usePressGuard()).result.current;
    left('moved');
    const at = [400, 800, 1200].map((ms, i) => {
      vi.advanceTimersByTime(i === 0 ? ms : 400);
      return strayed('save', press(i + 1));
    });
    expect(at).toEqual([true, true, false]);
  });

  it('takes a first press once half a second has gone, and any press on the same control', () => {
    const { left, strayed } = renderHook(() => usePressGuard()).result.current;
    left('save');
    expect(strayed('save', press(2))).toBe(false);
    vi.advanceTimersByTime(499);
    expect(strayed('other', press(1))).toBe(true);
    vi.advanceTimersByTime(1);
    expect(strayed('other', press(1))).toBe(false);
  });
});

/** A distance kept in feet and typed in the language's unit: metres in Portuguese (5 ft = 1.5 m), feet in English. */
import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { inPortuguese } from '@/test/inPortuguese';
import DistanceInput from '../DistanceInput';

const onFeet = vi.fn();
function Box({ start, squares }: { start: number; squares?: boolean }) {
  const [feet, setFeet] = useState(start);
  return <DistanceInput aria-label="Reach" value={feet} squares={squares} min={0} max={120} fallback={30} onChange={(n) => { onFeet(n); setFeet(n); }} />;
}
const box = () => screen.getByRole('spinbutton', { name: 'Reach' });
const type = (value: string) => fireEvent.change(box(), { target: { value } });

describe('DistanceInput', () => {
  it('shows and takes metres in Portuguese, without rewriting what is being typed', () => inPortuguese(() => {
    onFeet.mockClear();
    render(<Box start={35} />);
    expect(box()).toHaveValue(10.5);
    type('1');
    type('12');
    expect(box()).toHaveValue(12);
    expect(onFeet).toHaveBeenLastCalledWith(40);
  }));

  it('lands on a whole square where asked', () => inPortuguese(() => {
    onFeet.mockClear();
    render(<Box start={10} squares />);
    type('4');
    expect(onFeet).toHaveBeenLastCalledWith(15);
    fireEvent.blur(box());
    expect(box()).toHaveValue(4.5);
  }));

  it('keeps feet in English', () => {
    onFeet.mockClear();
    render(<Box start={30} />);
    type('32');
    expect(onFeet).toHaveBeenLastCalledWith(32);
  });

  it('changes nothing by being passed through, and settles an empty or too large one', () => {
    onFeet.mockClear();
    render(<Box start={33} squares />);
    fireEvent.blur(box());
    expect(onFeet).not.toHaveBeenCalled();
    type('500');
    fireEvent.blur(box());
    expect(box()).toHaveValue(120);
    type('');
    fireEvent.blur(box());
    expect(onFeet).toHaveBeenLastCalledWith(30);
  });
});

describe('a DistanceInput that only ever gives distances within its limits', () => {
  function Within({ start = 20 }: { start?: number }) {
    const [feet, setFeet] = useState(start);
    return <DistanceInput aria-label="Reach" value={feet} within min={5} max={500} onChange={(n) => { onFeet(n); setFeet(n); }} />;
  }

  it('ignores one below the least while it is typed, keeps the text, and settles on the last good one', () => inPortuguese(() => {
    onFeet.mockClear();
    render(<Within />);
    for (const [text, shown] of [['-3', -3], ['0', 0], ['1', 1]] as const) {
      type(text);
      expect(box()).toHaveValue(shown);
    }
    expect(onFeet).not.toHaveBeenCalled();
    type('12');
    type('-1');
    expect(onFeet.mock.calls).toEqual([[40]]);
    fireEvent.blur(box());
    expect(box()).toHaveValue(12);
  }));

  it('settles on the last good one when left empty', () => {
    render(<Within />);
    type('');
    fireEvent.blur(box());
    expect(box()).toHaveValue(20);
  });

  it('gives the most for one above it, with the text left as typed until the box is left', () => {
    onFeet.mockClear();
    render(<Within />);
    type('9000');
    expect(onFeet).toHaveBeenLastCalledWith(500);
    expect(box()).toHaveValue(9000);
    fireEvent.blur(box());
    expect(box()).toHaveValue(500);
  });
});

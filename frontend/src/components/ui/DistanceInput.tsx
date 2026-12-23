/**
 * A distance kept in feet, typed in the language's unit (utils/distanceUnit),
 * with the limits and the fallback in feet too. As NumberField, it may be
 * emptied while typing and settles when left; one only passed through is not
 * reported. The label says the unit, or stands beside it.
 *
 * What is typed is reported as it stands, and held to the limits when the
 * box is left. With `within`, for a distance used while it is typed, nothing
 * outside the limits is ever reported, and the box settles on the last one
 * that was.
 */

import { distanceStep, feetToShown } from '@/utils/distanceUnit';
import { useDistanceText } from '@/hooks/useDistanceText';

interface DistanceInputProps {
  value: number | undefined | null;
  onChange: (feet: number) => void;
  min?: number;
  max?: number;
  /** Kept when the box is left empty. */
  fallback?: number;
  /** Called instead when it is emptied, for a distance that may be none. */
  onClear?: () => void;
  placeholder?: string;
  /** Report only distances within `min` and `max`, while typing too. */
  within?: boolean;
  /** Only whole map squares. */
  squares?: boolean;
  /** What the arrows add, in feet, when not the unit's own step. */
  step?: number;
  id?: string;
  className?: string;
  'aria-label'?: string;
}

export default function DistanceInput({ value, onChange, min, max, within = false, fallback = (within ? value : null) ?? min ?? 0, onClear, placeholder, squares = false, step, id, className, 'aria-label': ariaLabel }: DistanceInputProps) {
  const { text, type, settle } = useDistanceText(value, onChange, squares, within ? { min, max } : undefined);

  const leave = () => {
    if (onClear && text.trim() === '') return;
    let feet = text.trim() === '' ? fallback : (value ?? fallback);
    if (min !== undefined && feet < min) feet = min;
    if (max !== undefined && feet > max) feet = max;
    if (feet !== value) onChange(feet);
    settle(feet);
  };

  return (
    <input
      type="number"
      inputMode="decimal"
      id={id}
      aria-label={ariaLabel}
      value={text}
      min={min === undefined ? undefined : feetToShown(min)}
      max={max === undefined ? undefined : feetToShown(max)}
      step={step === undefined ? distanceStep(squares) : feetToShown(step)}
      placeholder={placeholder}
      onChange={(e) => {
        type(e.target.value);
        if (e.target.value === '') onClear?.();
      }}
      onBlur={leave}
      className={className}
    />
  );
}

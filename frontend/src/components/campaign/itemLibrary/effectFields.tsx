/**
 * The small labelled controls the effect parts are built from: a select, a
 * whole number, an optional whole number, a distance and a line of text.
 */

import { useEffect, useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useDistanceText } from '@/hooks/useDistanceText';
import { distanceStep, distanceUnit, feetToShown } from '@/utils/distanceUnit';

const LABEL = 'flex flex-col gap-0.5 text-[10px] text-stone-gray';
const CONTROL = 'input-cozy text-xs';

/** What is wrong with a field, in words under it; the field names it as its description. */
export function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return <span id={id} className="block max-w-56 text-[10px] text-danger-ink">{children}</span>;
}

interface SelectFieldProps<T extends string> {
  label: string;
  value: T | '';
  options: readonly T[];
  /** Every choice there is, when `options` leaves some out: one of them that is already chosen keeps its label. */
  known?: readonly T[];
  labelOf: (option: T) => string;
  onChange: (value: T) => void;
  /** A first, empty choice, for an optional field. */
  emptyLabel?: string;
  onEmpty?: () => void;
  className?: string;
}

export function SelectField<T extends string>({ label, value, options, known, labelOf, onChange, emptyLabel, onEmpty, className }: SelectFieldProps<T>) {
  // A word typed elsewhere (an older item, a hand-written one) stays chosen, as written.
  const notOffered = value !== '' && !options.includes(value);
  return (
    <label className={`${LABEL} ${className ?? ''}`}>
      <span>{label}</span>
      <select
        value={value}
        onChange={(e) => {
          if (e.target.value === '') onEmpty?.();
          else onChange(e.target.value as T);
        }}
        className={CONTROL}
      >
        {emptyLabel !== undefined && <option value="">{emptyLabel}</option>}
        {notOffered && <option value={value}>{known?.includes(value) ? labelOf(value) : value}</option>}
        {options.map((option) => (
          <option key={option} value={option}>{labelOf(option)}</option>
        ))}
      </select>
    </label>
  );
}

interface NumberFieldProps {
  label: string;
  value: number | undefined;
  /** Called with a whole number, or with undefined when `optional` and emptied. */
  onChange: (value: number | undefined) => void;
  min?: number;
  max?: number;
  optional?: boolean;
}

/** Keeps what is typed, and reports it only once it is a whole number (or empty, when optional). */
export function NumberField({ label, value, onChange, min, max, optional = false }: NumberFieldProps) {
  const { t } = useTranslation();
  const errorId = useId();
  const [text, setText] = useState(value === undefined ? '' : String(value));
  useEffect(() => {
    const shown = text.trim() === '' ? undefined : Number(text);
    if (shown !== value) setText(value === undefined ? '' : String(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follows the value from outside, not each keystroke
  }, [value]);
  const outside = value !== undefined && ((min !== undefined && value < min) || (max !== undefined && value > max));
  return (
    <span className="block">
      <label className={LABEL}>
        <span>{label}</span>
        <input
          type="number"
          inputMode="numeric"
          step={1}
          min={min}
          max={max}
          value={text}
          onChange={(e) => {
            const next = e.target.value;
            setText(next);
            if (next.trim() === '') {
              if (optional) onChange(undefined);
              return;
            }
            const n = Number(next);
            if (Number.isInteger(n)) onChange(n);
          }}
          // What was typed and is no whole number was never taken: show the number that is.
          onBlur={() => setText(value === undefined ? '' : String(value))}
          aria-invalid={outside || undefined}
          aria-describedby={outside ? errorId : undefined}
          className={`${CONTROL} input-cozy-number w-20`}
        />
      </label>
      {outside && <FieldError id={errorId}>{t('items.editor.range', { min, max })}</FieldError>}
    </span>
  );
}

interface DistanceFieldProps {
  label: string;
  /** In feet, as the limits. */
  value: number;
  onChange: (feet: number) => void;
  min: number;
  max: number;
}

/** A distance in whole map squares, typed in the language's unit, which stands beside it. */
export function DistanceField({ label, value, onChange, min, max }: DistanceFieldProps) {
  const { t } = useTranslation();
  const unitId = useId();
  const errorId = useId();
  const { text, type, settle } = useDistanceText(value, onChange, true);
  const outside = value < min || value > max;
  return (
    <span className="block">
      <span className="flex items-end gap-1">
        <label className={LABEL}>
          <span>{label}</span>
          <input
            type="number"
            inputMode="decimal"
            step={distanceStep(true)}
            min={feetToShown(min)}
            max={feetToShown(max)}
            value={text}
            onChange={(e) => type(e.target.value)}
            onBlur={() => settle()}
            aria-invalid={outside || undefined}
            aria-describedby={outside ? `${unitId} ${errorId}` : unitId}
            className={`${CONTROL} input-cozy-number w-20`}
          />
        </label>
        <span id={unitId} className="pb-2 text-xs text-stone-gray">{distanceUnit()}</span>
      </span>
      {outside && <FieldError id={errorId}>{t('items.editor.range', { min: feetToShown(min), max: feetToShown(max) })}</FieldError>}
    </span>
  );
}

interface TextFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  maxLength?: number;
  placeholder?: string;
  multiline?: boolean;
  /** What is wrong with the text, shown under it. */
  error?: string;
}

export function TextField({ label, value, onChange, maxLength = 120, placeholder, multiline = false, error }: TextFieldProps) {
  const errorId = useId();
  const invalid = { 'aria-invalid': error ? true : undefined, 'aria-describedby': error ? errorId : undefined };
  return (
    <span className={multiline ? 'block w-full' : 'block'}>
      <label className={LABEL}>
        <span>{label}</span>
        {multiline ? (
          <textarea {...invalid} value={value} rows={2} maxLength={maxLength} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className={`${CONTROL} w-full resize-y`} />
        ) : (
          <input {...invalid} type="text" value={value} maxLength={maxLength} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className={CONTROL} />
        )}
      </label>
      {error && <FieldError id={errorId}>{error}</FieldError>}
    </span>
  );
}

/** One part of an effect row: its main menu, then the fields that choice needs. */
export function PartLine({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-end gap-2">{children}</div>;
}

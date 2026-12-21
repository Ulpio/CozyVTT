/**
 * The small labelled controls the effect parts are built from: a select, a
 * whole number, an optional whole number and a line of text.
 */

import { useEffect, useState, type ReactNode } from 'react';

const LABEL = 'flex flex-col gap-0.5 text-[10px] text-stone-gray';
const CONTROL = 'input-cozy text-xs';

interface SelectFieldProps<T extends string> {
  label: string;
  value: T | '';
  options: readonly T[];
  labelOf: (option: T) => string;
  onChange: (value: T) => void;
  /** A first, empty choice, for an optional field. */
  emptyLabel?: string;
  onEmpty?: () => void;
  className?: string;
}

export function SelectField<T extends string>({ label, value, options, labelOf, onChange, emptyLabel, onEmpty, className }: SelectFieldProps<T>) {
  // A word typed elsewhere (an older item, a hand-written one) stays chosen, as written.
  const unknown = value !== '' && !options.includes(value);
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
        {unknown && <option value={value}>{value}</option>}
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
  const [text, setText] = useState(value === undefined ? '' : String(value));
  useEffect(() => {
    const shown = text.trim() === '' ? undefined : Number(text);
    if (shown !== value) setText(value === undefined ? '' : String(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follows the value from outside, not each keystroke
  }, [value]);
  return (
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
        className={`${CONTROL} input-cozy-number w-20`}
      />
    </label>
  );
}

interface TextFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  maxLength?: number;
  placeholder?: string;
  multiline?: boolean;
}

export function TextField({ label, value, onChange, maxLength = 120, placeholder, multiline = false }: TextFieldProps) {
  return (
    <label className={`${LABEL} ${multiline ? 'w-full' : ''}`}>
      <span>{label}</span>
      {multiline ? (
        <textarea value={value} rows={2} maxLength={maxLength} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className={`${CONTROL} w-full resize-y`} />
      ) : (
        <input type="text" value={value} maxLength={maxLength} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className={CONTROL} />
      )}
    </label>
  );
}

/** One part of an effect row: its main menu, then the fields that choice needs. */
export function PartLine({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-end gap-2">{children}</div>;
}

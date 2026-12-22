/**
 * The name in a row that rolls when pressed. The row itself takes the mouse
 * and holds other controls, so the name is the button the keyboard reaches:
 * Enter or Space on it is a click, which the row hears. Without a `label` the
 * row does not roll, and the name is plain text.
 */

import type { ReactNode } from 'react';

interface RollNameProps {
  /** What is rolled and its bonus: "Stealth +5". */
  label?: string;
  className?: string;
  children: ReactNode;
}

export function RollName({ label, className = '', children }: RollNameProps) {
  if (!label) return <span className={className}>{children}</span>;
  return (
    <button
      type="button"
      aria-label={label}
      className={`${className} cursor-pointer rounded-sm text-left select-none [-webkit-touch-callout:none] focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand`}
    >
      {children}
    </button>
  );
}

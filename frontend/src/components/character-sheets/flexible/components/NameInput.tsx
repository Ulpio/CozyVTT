/**
 * The input for a section's or stat's name. It opens on the name as shown in
 * the app's language and stores only what is typed. Once typed in, it shows
 * the text as typed, so a name on its way to a longer one is not translated
 * under the cursor.
 */

import { useState } from 'react';
import { SHEET_NAME_MAX } from '@/constants/sheetLimits';

interface NameInputProps {
  /** The stored name. */
  value: string;
  /** The stored name as the sheet shows it. */
  shown: string;
  onChange: (name: string) => void;
  className: string;
  placeholder: string;
}

export function NameInput({ value, shown, onChange, className, placeholder }: NameInputProps) {
  const [typed, setTyped] = useState(false);
  return (
    <input
      type="text"
      value={typed ? value : shown}
      onChange={(e) => {
        setTyped(true);
        onChange(e.target.value);
      }}
      maxLength={SHEET_NAME_MAX}
      className={className}
      placeholder={placeholder}
    />
  );
}

/**
 * Text Editor Component
 */

import { useTranslation } from 'react-i18next';
import React, { useEffect, useRef } from 'react';
import type { TextSection } from '../../../../../types/flexible-character-sheet';
import { SHEET_LONG_TEXT_MAX } from '@/constants/sheetLimits';

interface TextEditorProps {
  section: TextSection;
  onUpdate: (updates: Partial<TextSection>) => void;
}

export const TextEditor: React.FC<TextEditorProps> = ({ section, onUpdate }) => {
  const { t } = useTranslation();
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Auto-resize textarea based on content
  useEffect(() => {
    const textarea = textareaRef.current;
    if (textarea) {
      textarea.style.height = 'auto';
      textarea.style.height = `${textarea.scrollHeight}px`;
    }
  }, [section.value]);

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    onUpdate({ value: e.target.value });
  };

  return (
    <div className="p-4">
      <textarea
        ref={textareaRef}
        value={section.value}
        onChange={handleChange}
        maxLength={SHEET_LONG_TEXT_MAX}
        className="w-full min-h-[150px] p-4 bg-ink/5 border border-moss-green/20 rounded-lg focus:border-moss-green focus:outline-hidden text-warm-gray resize-none"
        placeholder={t('flexSheet.textPlaceholder')}
      />
      <div className="mt-2 text-sm text-stone-gray text-right">
        {t('flexSheet.characters', { count: section.value.length })}
      </div>
    </div>
  );
};

/**
 * Text Display Component
 */

import { useTranslation } from 'react-i18next';
import React from 'react';
import type { TextSection } from '../../../../../types/flexible-character-sheet';

interface TextDisplayProps {
  section: TextSection;
}

export const TextDisplay: React.FC<TextDisplayProps> = ({ section }) => {
  const { t } = useTranslation();
  if (!section.value || section.value.trim() === '') {
    return (
      <div className="p-4 text-center text-stone-gray">
        {t('flexSheet.emptyText')}
      </div>
    );
  }

  return (
    <div className="p-4">
      <div className="bg-ink/5 border border-moss-green/10 rounded-lg p-4">
        <pre className="whitespace-pre-wrap font-sans text-warm-gray leading-relaxed">
          {section.value}
        </pre>
      </div>
    </div>
  );
};

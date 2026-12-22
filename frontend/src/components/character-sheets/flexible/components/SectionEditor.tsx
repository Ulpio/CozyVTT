/**
 * Section Editor Wrapper Component
 */

import { useTranslation } from 'react-i18next';
import React from 'react';
import { GripVertical, Trash2 } from 'lucide-react';
import type { FlexibleSection } from '../../../../types/flexible-character-sheet';
import { shownSectionTitle } from '../utils/stock-names';
import { NameInput } from './NameInput';
import type { DragGrip } from './DragEntry';

interface SectionEditorProps {
  section: FlexibleSection;
  onUpdate: (updates: Partial<FlexibleSection>) => void;
  onRemove: () => void;
  /** The grip a finger drags the section by (DragEntry). */
  grip: DragGrip;
  children: React.ReactNode;
}

export const SectionEditor: React.FC<SectionEditorProps> = ({
  section,
  onUpdate,
  onRemove,
  grip,
  children,
}) => {
  const { t } = useTranslation();
  const updateTitle = (title: string) => {
    onUpdate({ title });
  };

  return (
    <div className="bg-paper border border-ink/10 rounded-cozy shadow-lg overflow-hidden group">
      {/* Header with drag handle and delete */}
      <div className="flex items-center gap-3 p-3 border-b border-moss-green/20 bg-moss-green/5">
        <div
          data-drag-grip
          onPointerDown={grip.onPointerDown}
          className={`shrink-0 touch-target inline-flex items-center justify-center cursor-grab active:cursor-grabbing ${grip.className}`}
        >
          <GripVertical className="w-5 h-5 text-stone-gray" />
        </div>

        <NameInput
          value={section.title}
          shown={shownSectionTitle(section)}
          onChange={updateTitle}
          className="min-w-0 flex-1 text-lg font-semibold bg-transparent border-b border-transparent focus:border-moss-green focus:outline-hidden text-brand-ink"
          placeholder={t('flexSheet.sectionTitle')}
        />

        <button
          onClick={onRemove}
          // Shown where nothing can hover, such as a phone, where a finger
          // never brings it up.
          className="shrink-0 touch-target inline-flex items-center justify-center p-2 rounded-sm bg-danger/10 text-danger-ink opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity hover:bg-danger/15"
          title={t('flexSheet.removeSection')}
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>

      {/* Section content */}
      <div>{children}</div>
    </div>
  );
};

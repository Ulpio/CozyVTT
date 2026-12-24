// ============================================
// MapGridNote
// Right under the picture chosen in Create Map and Edit Map: the grid read
// off it, whether it was filled in or is only offered, and how to take that
// back (useMapGridFill).
// ============================================

import { useTranslation } from 'react-i18next';
import { Loader2, Sparkles } from 'lucide-react';
import type { useMapGridFill } from './useMapGridFill';

export default function MapGridNote({ fill }: { fill: ReturnType<typeof useMapGridFill> }) {
  const { t } = useTranslation();
  return (
    // On the page before it has anything to say, so a screen reader hears it.
    <div role="status">
      {fill.isDetecting ? (
        <p className="flex items-center gap-1.5 text-xs text-stone-gray">
          <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
          {t('mapModal.analysing')}
        </p>
      ) : (
        fill.note && <Note fill={fill} note={fill.note} />
      )}
    </div>
  );
}

function Note({ fill, note }: { fill: ReturnType<typeof useMapGridFill>; note: NonNullable<ReturnType<typeof useMapGridFill>['note']> }) {
  const { t } = useTranslation();
  if (note.kind === 'none') {
    return <p className="text-xs text-stone-gray">{t('mapModal.noGridDetected')} {t('mapModal.alignManually')}</p>;
  }

  const offered = note.kind === 'offer';
  const colours = offered ? 'bg-warning/10 border-warning/30 text-warning-ink' : 'bg-brand/10 border-brand/30 text-brand-ink';
  const button = 'text-xs px-2 py-1 border border-current/30 rounded-sm hover:bg-current/10 transition-colors';
  let title: string;
  let detail: string;
  if (note.kind === 'squared') {
    title = t('mapModal.heightSquared', { height: note.height });
    detail = t('mapModal.heightSquaredWhy');
  } else {
    const { width, height, gridSize, source, sure } = note.grid;
    title = t(offered ? 'mapModal.gridOffered' : 'mapModal.gridFilled', { width, height, size: gridSize });
    detail = t(source === 'name' ? 'mapModal.gridFromName' : sure ? 'mapModal.gridFromLines' : 'mapModal.gridUnsure');
  }

  return (
    <div className={`flex items-start gap-2 p-2.5 border rounded-lg ${colours}`}>
      <Sparkles className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
      <div className="flex-1 min-w-0 text-xs">
        <p className="font-medium">{title}</p>
        <p className="mt-0.5">{detail}</p>
      </div>
      <div className="flex gap-1 shrink-0">
        {offered ? (
          <>
            <button type="button" onClick={fill.apply} className={button}>{t('mapModal.apply')}</button>
            <button type="button" onClick={fill.dismiss} className="text-xs px-2 py-1" aria-label={t('mapModal.dismiss')}>✕</button>
          </>
        ) : (
          <button type="button" onClick={fill.undo} className={button}>{t('mapModal.undoGrid')}</button>
        )}
      </div>
    </div>
  );
}

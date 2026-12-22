// ============================================
// The GM's notice that the map the table is on is wholly under fog, so the
// players see nothing of it: a new map starts that way. It offers the fog
// panel's own two ways out, and can be closed. Each button takes the notice
// away, so the keyboard goes to the map.
// ============================================

import { useTranslation } from 'react-i18next';
import { EyeOff, X } from 'lucide-react';
import Button from '@/components/ui/Button';
import { focusMap } from '@/utils/focusMap';

interface FogCoversNoticeProps {
  onRevealAll: () => void;
  onTurnOff: () => void;
  onClose: () => void;
}

export default function FogCoversNotice({ onRevealAll, onTurnOff, onClose }: FogCoversNoticeProps) {
  const { t } = useTranslation();
  const leaving = (act: () => void) => () => { act(); focusMap(); };
  return (
    <div
      role="region"
      aria-label={t('gmFog.covered.label')}
      className="pointer-events-auto flex w-full max-w-md items-start gap-2 rounded-cozy border border-warning/40 bg-parchment px-3 py-2 text-sm text-ink shadow-md"
    >
      <EyeOff className="mt-0.5 h-4 w-4 shrink-0 text-warning-ink" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-2">
        <p>{t('gmFog.covered.text')}</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={leaving(onRevealAll)}>{t('gmFog.revealAll')}</Button>
          <Button size="sm" variant="secondary" onClick={leaving(onTurnOff)}>{t('gmFog.covered.turnOff')}</Button>
        </div>
      </div>
      <button
        type="button"
        aria-label={t('gmFog.covered.close')}
        onClick={leaving(onClose)}
        className="touch-target inline-flex min-h-8 min-w-8 shrink-0 items-center justify-center rounded-sm text-ink-muted hover:bg-brand/10 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}

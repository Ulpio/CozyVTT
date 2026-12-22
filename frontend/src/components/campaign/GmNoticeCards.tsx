// ============================================
// The GM's notices over the map, in one card: the newest on top, closed with
// "Close". The card leaves by itself some seconds after the last notice
// arrived (each stays in the chat as a message), unless the pointer or the
// keyboard is on it, and is not drawn while an action waits for its target,
// when the map is needed. Fed by the live chat stream only (useGmNoticeSync,
// on the campaign page), not by history, so a notice is raised once, when it
// is sent.
// ============================================

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import GmNoticeText from '@/components/campaign/GmNoticeText';
import { useGmNoticeStore } from '@/stores/gmNoticeStore';
import { useActionStore } from '@/stores/actionStore';
import { ItemIcon } from '@/components/character-sheets/fifth-edition/components/ItemIcon';

/** How long the card stays after the last notice, or after the reader leaves it. */
const STAYS_MS = 12_000;

export default function GmNoticeCards({ className = '' }: { className?: string }) {
  const { t } = useTranslation();
  const notices = useGmNoticeStore((s) => s.notices);
  const targeting = useActionStore((s) => s.pending !== null);
  const [held, setHeld] = useState(false);

  const newest = notices[0]?.id;
  const shown = newest !== undefined && !targeting;
  useEffect(() => {
    // Taken off the page under the pointer, the card hears no leave.
    if (!shown) setHeld(false);
  }, [shown]);
  useEffect(() => {
    if (!shown || held) return;
    const timer = setTimeout(() => useGmNoticeStore.getState().clear(), STAYS_MS);
    return () => clearTimeout(timer);
  }, [shown, held, newest]);

  if (!shown) return null;
  return (
    <div role="region" aria-label={t('gmNotice.label')} className={className}>
      <div
        role="status"
        onPointerEnter={() => setHeld(true)}
        onPointerLeave={() => setHeld(false)}
        onFocus={() => setHeld(true)}
        onBlur={() => setHeld(false)}
        className="flex items-start gap-2 rounded-cozy border border-warning/40 bg-parchment/95 px-3 py-2 text-sm text-warning-ink shadow-md"
      >
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold">{notices.length > 1 ? t('gmNotice.several', { count: notices.length }) : t('gmNotice.label')}</div>
          <ul className="max-h-24 space-y-1 overflow-y-auto">
            {notices.map((notice) => (
              <li key={notice.id} className="flex items-center gap-2">
                {notice.item && <ItemIcon item={{ name: notice.item.name, ...(notice.item.compendiumRef ? { compendiumRef: notice.item.compendiumRef } : {}) }} size={24} />}
                <p data-testid="gm-notice-text" className="min-w-0 whitespace-pre-wrap wrap-break-word text-brand-ink"><GmNoticeText notice={notice} /></p>
              </li>
            ))}
          </ul>
        </div>
        <button
          type="button"
          aria-label={t('gmNotice.close')}
          onClick={() => useGmNoticeStore.getState().clear()}
          className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-sm text-stone-gray hover:bg-brand/10 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

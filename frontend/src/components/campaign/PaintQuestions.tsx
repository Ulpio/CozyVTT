/**
 * PaintQuestions
 * What Paint asks the GM: before Save writes over the map's picture (Save
 * over it, or Not now, which Esc is too), naming the other maps using it;
 * about paint not saved, before something takes it off the screen (Save my
 * painting, Discard my painting, or Not now, which Esc is too; before the
 * map is deleted, Discard or Not now), and, when its map left the screen
 * without asking, what to do with the painting left behind (Download my
 * painting, where the keyboard starts, or Discard my painting: a choice
 * must be made, so Esc does nothing there).
 */

import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import { Download } from 'lucide-react';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import { Button, Modal } from '@/components/ui';
import { leavingQuestion, type PaintLeaveAnswer, type PaintLeaving } from './map/paint/usePaintGuards';
import type { PaintLeftover } from './map/paint/usePaintSurface';

const DISCARD_LINK = 'touch-target text-sm text-danger-ink underline underline-offset-2 hover:no-underline disabled:opacity-50';

/** Names as a sentence lists them: "A", "A and B", "A, B and C". */
function listed(names: readonly string[]): string {
  return names.length < 2 ? names.join('') : i18n.t('paint.listAnd', { first: names.slice(0, -1).join(', '), last: names[names.length - 1] });
}

/** What Save asks before it writes over the picture of `mapName`. */
export function saveQuestion(mapName: string): string {
  return i18n.t('paint.overwriteQuestion', { mapName });
}

/** What the question adds of the other maps using the picture, by name, or null for none. */
export function sharingWords(sharing: readonly string[]): string | null {
  if (sharing.length === 0) return null;
  return i18n.t('paint.sharing', { count: sharing.length, maps: listed(sharing) });
}

export function PaintSaveQuestion({ open, mapName, sharing, onSave, onCancel }: {
  open: boolean;
  mapName: string;
  /** The names of the other maps of the campaign using the picture. */
  sharing: readonly string[];
  onSave: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const alsoChanging = sharingWords(sharing);
  return (
    <ConfirmDialog
      isOpen={open}
      title={t('paint.overwriteTitle')}
      message={saveQuestion(mapName)}
      confirmLabel={t('paint.saveOver')}
      cancelLabel={t('paint.notNow')}
      variant="warning"
      onConfirm={onSave}
      onCancel={onCancel}
    >
      {alsoChanging && <p className="text-sm text-ink-secondary">{alsoChanging}</p>}
    </ConfirmDialog>
  );
}

export function PaintLeaveQuestion({ leaving, mapName, overwrites, answering, onAnswer }: {
  leaving: PaintLeaving | null;
  mapName: string;
  /** A save would write over the map's picture. */
  overwrites: boolean;
  answering: boolean;
  onAnswer: (answer: PaintLeaveAnswer) => void;
}) {
  const { t } = useTranslation();
  if (leaving === 'delete') {
    return (
      <ConfirmDialog
        isOpen
        title={t('paint.discardTitle')}
        message={leavingQuestion(mapName, leaving)}
        confirmLabel={t('paint.discard')}
        cancelLabel={t('paint.notNow')}
        variant="danger"
        onConfirm={() => onAnswer('discard')}
        onCancel={() => onAnswer('later')}
      />
    );
  }
  return (
    <ConfirmDialog
      isOpen={leaving !== null}
      title={t('paint.saveTitle')}
      message={leaving ? leavingQuestion(mapName, leaving, overwrites) : ''}
      confirmLabel={t('paint.saveMine')}
      cancelLabel={t('paint.notNow')}
      variant="warning"
      isLoading={answering}
      onConfirm={() => onAnswer('save')}
      onCancel={() => onAnswer('later')}
    >
      <button type="button" onClick={() => onAnswer('discard')} disabled={answering} className={DISCARD_LINK}>
        {t('paint.discard')}
      </button>
    </ConfirmDialog>
  );
}

/** Why the painting was left behind, as the GM is told. */
export function leftoverWords(leftover: PaintLeftover): string {
  return leftover.reason === 'not-gm'
    ? i18n.t('paint.leftNotGm', { mapName: leftover.mapName })
    : i18n.t('paint.leftOffScreen', { mapName: leftover.mapName });
}

export function PaintLeftoverQuestion({ leftover, onDownload, onDiscard }: {
  leftover: PaintLeftover | null;
  onDownload: () => void;
  onDiscard: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal
      open={leftover !== null}
      onClose={() => undefined}
      closeDisabled
      title={t('paint.notSavedTitle')}
      size="sm"
      layer="overlay"
      footer={
        <>
          <button type="button" onClick={onDiscard} className={DISCARD_LINK}>
            {t('paint.discard')}
          </button>
          <Button type="button" icon={Download} onClick={onDownload} data-autofocus="">
            {t('paint.downloadMine')}
          </Button>
        </>
      }
    >
      {leftover && <p className="text-sm text-ink-secondary">{leftoverWords(leftover)}</p>}
    </Modal>
  );
}

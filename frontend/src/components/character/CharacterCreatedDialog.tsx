// ============================================
// What to do with a character just created: open the sheet, or go to its
// campaign. Closed, the page behind stays as it was.
// ============================================

import { useTranslation } from 'react-i18next';
import { ArrowRight, FileText, PartyPopper } from 'lucide-react';
import { Button, Modal } from '@/components/ui';

interface CharacterCreatedDialogProps {
  name: string;
  onOpenSheet: () => void;
  /** Left out for a character in no campaign. */
  onGoToCampaign?: () => void;
  /** True on the campaign's own page, where going to it is going back to the table. */
  atTheTable?: boolean;
  onClose: () => void;
}

export default function CharacterCreatedDialog({ name, onOpenSheet, onGoToCampaign, atTheTable, onClose }: CharacterCreatedDialogProps) {
  const { t } = useTranslation();
  return (
    <Modal open onClose={onClose} title={t('characterCreated.title', { name })} icon={PartyPopper} size="sm">
      <p className="mb-4 text-sm text-ink">{t(onGoToCampaign ? 'characterCreated.inCampaign' : 'characterCreated.noCampaign')}</p>
      <div className="flex flex-col gap-2">
        {onGoToCampaign && (
          <Button type="button" icon={ArrowRight} onClick={onGoToCampaign}>
            {t(atTheTable ? 'characterCreated.toTable' : 'characterCreated.toCampaign')}
          </Button>
        )}
        <Button type="button" icon={FileText} variant={onGoToCampaign ? 'secondary' : 'primary'} onClick={onOpenSheet}>
          {t('characterCreated.openSheet')}
        </Button>
      </div>
    </Modal>
  );
}

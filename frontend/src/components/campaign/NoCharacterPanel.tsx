// ============================================
// A player with no character in the campaign, over the map: what is missing
// and the two ways to put it right, creating a character here or bringing
// one of theirs. A spectator and the GM need none. Once the character is
// made, its sheet and the table are offered, though the panel is gone by then.
// ============================================

import { lazy, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { UserPlus, UserRoundPlus } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useCampaign } from '@/contexts/CampaignContext';
import { useToast } from '@/contexts/ToastContext';
import { storeCharacterInList } from '@/hooks/queries';
import CharacterCreatedDialog from '@/components/character/CharacterCreatedDialog';
import { templateFailedText } from '@/components/character/templateFailedText';
import CharacterSheetViewerModal from '@/components/character/CharacterSheetViewerModal';
import { Button } from '@/components/ui';
import type { Campaign, Character } from '@/types';
import BringCharacterDialog from './BringCharacterDialog';

// The guided creation comes with it, which most visits to the table never open.
const NewCharacterModal = lazy(() => import('@/components/character/NewCharacterModal'));

export default function NoCharacterPanel() {
  const { campaign, userRole } = useCampaign();
  const { user } = useAuth();
  if (!campaign?.characters || !user || userRole !== 'PLAYER') return null;
  return (
    <PlayerWithoutCharacter
      key={campaign.id}
      campaign={campaign}
      userId={user.id}
      missing={!campaign.characters.some((c) => c.userId === user.id)}
    />
  );
}

function PlayerWithoutCharacter({ campaign, userId, missing }: { campaign: Campaign; userId: string; missing: boolean }) {
  const { t } = useTranslation();
  const { refreshCampaign } = useCampaign();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState<'create' | 'bring' | null>(null);
  const [created, setCreated] = useState<Character | null>(null);
  const [viewing, setViewing] = useState<Character | null>(null);
  const membership = campaign.memberships?.find((m) => m.userId === userId);

  // The server tells the table too; this covers a connection that is down.
  const joined = (character: Character) => {
    storeCharacterInList(queryClient, character);
    void refreshCampaign();
  };

  return (
    <>
      {missing && (
        <section
          aria-label={t('noCharacter.title')}
          className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b-2 border-brand/40 bg-parchment px-4 py-3 text-ink"
        >
          <UserRoundPlus className="h-6 w-6 shrink-0 text-brand-ink max-sm:hidden" aria-hidden="true" />
          <div className="min-w-56 flex-1">
            <p className="font-semibold text-brand-ink">{t('noCharacter.title')}</p>
            <p className="text-sm">{t('noCharacter.text')}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" icon={UserPlus} onClick={() => setOpen('create')}>{t('noCharacter.create')}</Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => setOpen('bring')}>{t('noCharacter.bring')}</Button>
          </div>
        </section>
      )}

      {open === 'create' && (
        <Suspense fallback={null}>
          <NewCharacterModal
            isOpen
            campaign={campaign}
            onClose={() => setOpen(null)}
            onSuccess={(character, templateFailure) => {
              setCreated(character);
              joined(character);
              // The dialog has closed, so the half that did not happen is said here.
              if (templateFailure) showToast(templateFailedText(t, character.name, templateFailure), 'warning');
            }}
          />
        </Suspense>
      )}
      {open === 'bring' && (
        <BringCharacterDialog
          campaign={campaign}
          onClose={() => setOpen(null)}
          onBrought={(character) => {
            setOpen(null);
            joined(character);
          }}
        />
      )}
      {created && (
        <CharacterCreatedDialog
          name={created.name}
          atTheTable
          onGoToCampaign={() => setCreated(null)}
          onOpenSheet={() => {
            setViewing(created);
            setCreated(null);
          }}
          onClose={() => setCreated(null)}
        />
      )}
      {viewing && (
        <CharacterSheetViewerModal
          character={viewing}
          campaignId={campaign.id}
          membership={membership}
          onClose={() => setViewing(null)}
        />
      )}
    </>
  );
}

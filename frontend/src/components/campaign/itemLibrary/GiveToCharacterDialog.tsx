/**
 * "Dar a um personagem", from an item's row in the library: whom, how many.
 * It is the give of a character's menu (GiveItemDialog) begun from the item:
 * the same `character.item.give`, and a refusal shows here with the dialog open.
 */

import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Gift } from 'lucide-react';
import { Button, Modal } from '@/components/ui';
import { useCampaign } from '@/contexts/CampaignContext';
import { useToast } from '@/contexts/ToastContext';
import { useWebSocket } from '@/contexts/WebSocketContext';
import { GameSystem } from '@/types';
import type { CampaignItem } from '@/types/campaignItems';
import { byNamePt } from '@/utils/comparePt';
import { apiErrorMessage } from '@/utils/errors';
import { gmToolRefusal } from '@/utils/gmToolRefusal';

interface GiveToCharacterDialogProps {
  item: CampaignItem;
  onClose: () => void;
}

export default function GiveToCharacterDialog({ item, onClose }: GiveToCharacterDialogProps) {
  const { t } = useTranslation();
  const { campaign } = useCampaign();
  const { socket } = useWebSocket();
  const { showToast } = useToast();
  const ids = useId();
  const [characterId, setCharacterId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The server gives items to 5E sheets only.
  const characters = (campaign?.characters ?? []).filter((c) => c.gameSystem === GameSystem.FIFTH_EDITION).sort(byNamePt);
  const count = /^\d{1,3}$/.test(quantity.trim()) ? Number(quantity) : 0;
  const ready = characterId !== '' && count >= 1;

  const give = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready || sending) return;
    if (!socket) {
      setError(t('giveItem.noConnection'));
      return;
    }
    setSending(true);
    setError(null);
    try {
      const ack = await socket.giveItem({ characterId, campaignItemId: item.id, quantity: count });
      if (!ack.ok) {
        setError(gmToolRefusal(t, ack.error));
        return;
      }
      const name = characters.find((c) => c.id === characterId)?.name;
      showToast(t(ack.noticeSent ? 'giveItem.delivered' : 'giveItem.deliveredNoNotice', { name }), 'success');
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err) || t('giveItem.noConnection'));
    } finally {
      setSending(false);
    }
  };

  const label = 'block text-xs font-medium text-stone-gray mb-1.5';
  return (
    <Modal open onClose={onClose} title={t('items.library.giveTitle', { name: item.name })} icon={Gift} size="md" layer="overlay" closeDisabled={sending}>
      <form onSubmit={(e) => void give(e)} className="space-y-4">
        {characters.length === 0 ? (
          <p className="text-sm text-warm-gray">{t('items.library.giveNobody')}</p>
        ) : (
          <>
            <div>
              <label htmlFor={`${ids}-who`} className={label}>{t('items.library.giveWho')}</label>
              <select id={`${ids}-who`} value={characterId} onChange={(e) => setCharacterId(e.target.value)} className="input-cozy w-full text-sm pointer-coarse:min-h-11">
                <option value="">{t('items.library.giveChoose')}</option>
                {characters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor={`${ids}-qty`} className={label}>{t('giveItem.quantity')}</label>
              <input
                id={`${ids}-qty`}
                type="number"
                inputMode="numeric"
                min={1}
                max={999}
                step={1}
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                aria-describedby={count < 1 ? `${ids}-qty-hint` : undefined}
                className="input-cozy w-24 text-sm pointer-coarse:min-h-11"
              />
              {count < 1 && <p id={`${ids}-qty-hint`} className="mt-1 text-xs text-danger-ink">{t('giveItem.quantityHint')}</p>}
            </div>
          </>
        )}
        {error && <p role="alert" className="text-sm text-danger-ink">{error}</p>}
        <div className="flex items-center justify-end gap-3">
          <Button type="button" variant="secondary" className="touch-target" onClick={onClose} disabled={sending}>{t('giveItem.cancel')}</Button>
          <Button type="submit" className="touch-target" disabled={!ready || sending}>{sending ? t('giveItem.giving') : t('giveItem.give')}</Button>
        </div>
      </form>
    </Modal>
  );
}

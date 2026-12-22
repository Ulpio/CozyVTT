/**
 * NewCharacterTemplateModal
 * Publishes a new shareable starter sheet.
 *
 * The sheet itself starts from the same blank the character-creation flow uses,
 * fetched from the backend so it arrives with every field its game system
 * requires. The author then fills it in through the normal sheet editor.
 */

import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { FileText } from 'lucide-react';
import api from '@/services/api';
import { useToast } from '@/contexts/ToastContext';
import { GAME_SYSTEM_OPTIONS } from '@/constants/game-systems';
import Modal from '@/components/ui/Modal';
import Button from '@/components/ui/Button';
import Field from '@/components/ui/Field';
import { Input, Textarea, Select } from '@/components/ui/Input';
import { pictureForTemplate, templatePublishedWithoutPicture } from '@/utils/templatePicture';

interface NewCharacterTemplateModalProps {
  onClose: () => void;
  onCreated: () => void;
  /** Prefill from an existing sheet — used by "Save as Template". */
  initial?: {
    name?: string;
    gameSystem?: string | null;
    data?: unknown;
    tokenImageUrl?: string | null;
  };
}

export default function NewCharacterTemplateModal({
  onClose,
  onCreated,
  initial,
}: NewCharacterTemplateModalProps) {
  const { t } = useTranslation();
  const { showToast } = useToast();

  const [name, setName] = useState(initial?.name ?? '');
  const [description, setDescription] = useState('');
  const [gameSystem, setGameSystem] = useState(initial?.gameSystem ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // When prefilled from an existing sheet the system is fixed — the data only
  // makes sense against the system it was written for.
  const systemLocked = initial?.data !== undefined;

  const handleSubmit = async () => {
    if (!name.trim()) {
      setError(t('characterTemplates.nameRequired'));
      return;
    }

    setSaving(true);
    setError(null);
    try {
      let data = initial?.data;

      // No sheet supplied: start from the backend's blank for this system so
      // every required field is present, exactly as character creation does.
      if (data === undefined) {
        const systemParam = gameSystem || 'null';
        const starter = await api.getStarterSheet(systemParam, 'blank');
        data = starter.data ?? {};
      }

      // A character's picture goes with it only when everyone can load it.
      const tokenImageUrl = await pictureForTemplate(initial?.tokenImageUrl);

      await api.createCharacterTemplate({
        name: name.trim(),
        description: description.trim() || null,
        gameSystem: gameSystem || null,
        tokenImageUrl,
        data,
      });

      if (initial?.tokenImageUrl && !tokenImageUrl) {
        showToast(templatePublishedWithoutPicture(), 'warning');
      } else {
        showToast(t('characterTemplates.published'), 'success');
      }
      onCreated();
    } catch (err) {
      const message =
        (err as { response?: { data?: { message?: string } } }).response?.data?.message ??
        t('characterTemplates.createFailed');
      setError(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={initial?.data !== undefined ? t('characterTemplates.saveAsTitle') : t('characterTemplates.newTitle')}
      icon={FileText}
      closeDisabled={saving}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            {t('common.cancel')}
          </Button>
          <Button onClick={handleSubmit} loading={saving}>
            {t('characterTemplates.publish')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-ink-secondary">
          {t('characterTemplates.visibleToAll')}
        </p>

        <Field label={t('characterTemplates.name')} required error={error}>
          {(props) => (
            <Input
              {...props}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('characterTemplates.namePlaceholder')}
              maxLength={200}
            />
          )}
        </Field>

        <Field
          label={t('characterTemplates.description')}
          hint={t('characterTemplates.descriptionHint')}
        >
          {(props) => (
            <Textarea
              {...props}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              maxLength={2000}
              placeholder={t('characterTemplates.descriptionPlaceholder')}
            />
          )}
        </Field>

        <Field
          label={t('characterTemplates.gameSystem')}
          hint={
            systemLocked
              ? t('characterTemplates.systemFromSheet')
              : t('characterTemplates.systemFixed')
          }
        >
          {(props) => (
            <Select
              {...props}
              value={gameSystem ?? ''}
              disabled={systemLocked}
              onChange={(e) => setGameSystem(e.target.value)}
            >
              <option value="">{t('characterTemplates.flexibleNoSystem')}</option>
              {GAME_SYSTEM_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
    </Modal>
  );
}

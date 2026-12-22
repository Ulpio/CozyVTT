/**
 * Write a text or Markdown document without uploading a file.
 *
 * For the things a GM makes on the fly: session notes, a handout, a house rule
 * decided at the table. Opened from the Documents page, where the scope is
 * chosen like an upload's; opened from inside a campaign, the scope is locked
 * to that campaign so members can read it as soon as it exists.
 *
 * What is typed is stored as typed. The server checks it is text and bounds
 * its size, and never interprets it. Making it harmless is the reader's job,
 * which renders Markdown with raw HTML off, and the serving route's, which
 * sends it as plain text.
 */

import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { FilePlus, Loader2 } from 'lucide-react';
import { Modal, Button, Input, Textarea } from '@/components/ui';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import api from '@/services/api';
import { apiErrorMessage } from '@/utils/errors';
import { useAuth } from '@/contexts/AuthContext';
import { PlatformRole, AssetScope, type Asset } from '@/types';
import { assetScopeLabel } from '@/utils/assetUrl';
import { MAX_DOCUMENT_NAME_LENGTH, MAX_TYPED_DOCUMENT_BYTES } from '@/utils/documentLimits';

interface NewDocumentDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: (asset: Asset) => void;
  /** Fix the scope, and hide the picker. Used from inside a campaign. */
  lockedScope?: AssetScope;
  campaignId?: string;
}

export default function NewDocumentDialog({
  isOpen,
  onClose,
  onCreated,
  lockedScope,
  campaignId,
}: NewDocumentDialogProps) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const canUploadGlobal = user?.platformRole === PlatformRole.ADMIN || user?.globalAssetManager === true;

  const [name, setName] = useState('');
  const [format, setFormat] = useState<'md' | 'txt'>('md');
  const [content, setContent] = useState('');
  const [scope, setScope] = useState<AssetScope>(lockedScope ?? AssetScope.USER);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setConfirmingDiscard(false);
    setName('');
    setFormat('md');
    setContent('');
    setScope(lockedScope ?? AssetScope.USER);
    setError(null);
  }, [isOpen, lockedScope]);

  const canSave = name.trim().length > 0 && !saving;

  // Closing from Escape, the X or Cancel throws away what was typed, so once
  // there is any, ask first. Saving closes through onClose directly.
  const hasText = name.trim().length > 0 || content.trim().length > 0;
  const requestClose = () => {
    if (hasText) setConfirmingDiscard(true);
    else onClose();
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const { asset } = await api.createDocument({
        name: name.trim(),
        format,
        content,
        scope,
        campaignId: scope === 'CAMPAIGN' ? campaignId : undefined,
      });
      onCreated(asset);
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err) ?? t('documents.createFailed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
    <Modal
      open={isOpen}
      onClose={requestClose}
      title={t('documents.newTitle')}
      icon={FilePlus}
      size="lg"
      closeDisabled={saving}
      footer={
        <>
          <Button type="button" variant="secondary" onClick={requestClose} disabled={saving}>
            {t('common.cancel')}
          </Button>
          <Button type="button" onClick={handleSave} disabled={!canSave} className="flex items-center gap-2">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <FilePlus className="w-4 h-4" />}
            {t('documents.create')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && (
          <p className="text-xs text-danger-ink" role="alert">
            {error}
          </p>
        )}

        <div className="flex flex-col sm:flex-row gap-3">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('documents.namePlaceholder')}
            aria-label={t('documents.nameLabel')}
            className="flex-1"
            maxLength={MAX_DOCUMENT_NAME_LENGTH}
          />
          <div className="flex rounded-lg border border-moss-green/30 overflow-hidden shrink-0" role="radiogroup" aria-label={t('documents.format')}>
            {(['md', 'txt'] as const).map((f) => (
              <button
                key={f}
                type="button"
                role="radio"
                aria-checked={format === f}
                onClick={() => setFormat(f)}
                className={`px-3 py-2 text-sm ${format === f ? 'bg-moss-green/15 text-brand-ink font-medium' : 'text-ink-secondary hover:bg-surface'}`}
              >
                {f === 'md' ? 'Markdown' : t('documents.plainText')}
              </button>
            ))}
          </div>
        </div>

        {!lockedScope && (
          <div className="space-y-1">
            <span className="text-xs text-ink-secondary">{t('documents.whoReads')}</span>
            <div className="flex flex-wrap gap-2 mt-1" role="radiogroup" aria-label={t('documents.scope')}>
              {(
                [
                  { value: AssetScope.USER, label: assetScopeLabel(AssetScope.USER), help: t('documents.scopeHint.personal') },
                  ...(campaignId ? [{ value: AssetScope.CAMPAIGN, label: assetScopeLabel(AssetScope.CAMPAIGN), help: t('documents.scopeHint.campaign') }] : []),
                  ...(canUploadGlobal ? [{ value: AssetScope.GLOBAL, label: assetScopeLabel(AssetScope.GLOBAL), help: t('documents.scopeHint.global') }] : []),
                ]
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={scope === opt.value}
                  onClick={() => setScope(opt.value)}
                  title={opt.help}
                  className={`px-3 py-1.5 rounded-lg border text-sm ${
                    scope === opt.value
                      ? 'border-moss-green bg-moss-green/10 text-brand-ink font-medium'
                      : 'border-moss-green/30 text-ink-secondary hover:bg-surface'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <Textarea
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder={format === 'md' ? '# Heading\n\nWrite in Markdown…' : t('documents.writeHere')}
          aria-label={t('documents.content')}
          rows={14}
          className="w-full font-mono text-sm"
        />
        <p className="text-[11px] text-ink-secondary">
          {t('documents.sizeHint', { size: Math.round(MAX_TYPED_DOCUMENT_BYTES / 1024) })}
        </p>
      </div>
    </Modal>
    <ConfirmDialog
      isOpen={confirmingDiscard}
      title={t('documents.discardNewTitle')}
      message={name.trim() ? t('documents.discardNewNamed', { name: name.trim() }) : t('documents.discardNew')}
      confirmLabel={t('documents.discard')}
      cancelLabel={t('documents.keepWriting')}
      variant="danger"
      onConfirm={() => {
        setConfirmingDiscard(false);
        onClose();
      }}
      onCancel={() => setConfirmingDiscard(false)}
    />
    </>
  );
}

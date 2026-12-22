/**
 * The documents shared with this campaign, from inside the campaign.
 *
 * Every member sees the same list and can read any of it; that is what sharing
 * means. The GM also shares and unshares here, choosing from documents they can
 * already read: their own uploads and anything global. The server checks that
 * again on its own, so this picker cannot offer a document the GM has no right
 * to hand out.
 *
 * The one place in a session a player can open a file at all. Every other asset
 * surface is the GM's, which is right for maps and tokens and wrong for a
 * rulebook the whole table is meant to read.
 */

import { useTranslation } from 'react-i18next';
import { useCallback, useEffect, useState } from 'react';
import { BookOpen, ExternalLink, FilePlus, Link2, Loader2, Trash2, Unlink, Upload } from 'lucide-react';
import { Modal, Button } from '@/components/ui';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import DocumentReader, { documentFormat, FORMAT_LABEL } from './DocumentReader';
import NewDocumentDialog from './NewDocumentDialog';
import AssetUploadModal from '@/components/assets/AssetUploadModal';
import { useAuth } from '@/contexts/AuthContext';
import { useAssetDelete } from '@/hooks/useAssetDelete';
import api from '@/services/api';
import { apiErrorMessage } from '@/utils/errors';
import { AssetType, AssetScope, type Asset, type CampaignDocument } from '@/types';
import { listEveryAsset } from '@/services/assetPages';

interface CampaignDocumentsModalProps {
  isOpen: boolean;
  onClose: () => void;
  campaignId: string;
  /** Whether the viewer may share and unshare. The server decides for real. */
  isGM: boolean;
}

export default function CampaignDocumentsModal({ isOpen, onClose, campaignId, isGM }: CampaignDocumentsModalProps) {
  const { t } = useTranslation();
  const [shared, setShared] = useState<CampaignDocument[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [reading, setReading] = useState<CampaignDocument | null>(null);
  const [toUnshare, setToUnshare] = useState<CampaignDocument | null>(null);
  const [toDelete, setToDelete] = useState<CampaignDocument | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // GM only: what could be shared.
  const [mine, setMine] = useState<Asset[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [showUpload, setShowUpload] = useState(false);
  const [showNew, setShowNew] = useState(false);

  const { user } = useAuth();

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { documents } = await api.listCampaignDocuments(campaignId);
      setShared(documents);
      if (isGM) {
        setMine(await listEveryAsset({ type: AssetType.DOCUMENT }));
      }
    } catch (err) {
      setError(apiErrorMessage(err) ?? t('documents.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [campaignId, isGM, t]);

  useEffect(() => {
    if (!isOpen) return;
    void load();
    setPickerOpen(false);
  }, [isOpen, load]);

  // The asset list includes documents from other campaigns the GM belongs to
  // and documents other people uploaded, and for an admin everyone's. The
  // server only lets a GM share their own or a global one, admin or not, so
  // only those are offered.
  const ownOrGlobal = mine.filter(
    (a) => a.scope === AssetScope.GLOBAL || a.uploadedById === user?.id
  );
  const sharedIds = new Set(shared.map((d) => d.id));
  const shareable = ownOrGlobal.filter((a) => !sharedIds.has(a.id));

  const handleShare = async (asset: Asset) => {
    setBusyId(asset.id);
    setError(null);
    try {
      await api.linkCampaignDocument(campaignId, asset.id);
      await load();
    } catch (err) {
      setError(apiErrorMessage(err) ?? t('documents.shareFailed'));
    } finally {
      setBusyId(null);
    }
  };

  const handleUnshare = async () => {
    if (!toUnshare) return;
    const doc = toUnshare;
    setToUnshare(null);
    setBusyId(doc.id);
    setError(null);
    try {
      await api.unlinkCampaignDocument(campaignId, doc.id);
      setShared((prev) => prev.filter((d) => d.id !== doc.id));
    } catch (err) {
      setError(apiErrorMessage(err) ?? t('documents.unshareFailed'));
    } finally {
      setBusyId(null);
    }
  };

  const documentDelete = useAssetDelete({
    onDeleted: (deleted) => setShared((prev) => prev.filter((d) => d.id !== deleted.id)),
    onError: setError,
    failureMessage: t('documents.deleteFailed'),
  });

  /**
   * Delete one of the campaign's own documents. The server lets the campaign's
   * GM delete its campaign assets, and this is where the GM sees them; it is
   * also the only way to remove one whose uploader has deleted their account.
   */
  const handleDelete = async () => {
    if (!toDelete) return;
    const doc = toDelete;
    setToDelete(null);
    setBusyId(doc.id);
    setError(null);
    try {
      await documentDelete.deleteAsset(doc);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <Modal open={isOpen} onClose={onClose} title={t('documents.campaignTitle')} icon={BookOpen} size="lg">
        <div className="space-y-4">
          <p className="text-xs text-ink-secondary">
            {isGM
              ? t('documents.gmHint')
              : t('documents.playerHint')}
          </p>

          {error && (
            <p className="text-xs text-danger-ink" role="alert">
              {error}
            </p>
          )}

          {loading ? (
            <div className="flex items-center gap-2 text-xs text-ink-secondary">
              <Loader2 className="w-4 h-4 animate-spin" />
              {t('documents.loading')}
            </div>
          ) : shared.length === 0 ? (
            <p className="text-xs text-ink-secondary italic">
              {isGM ? t('documents.nothingShared') : t('documents.nothingSharedPlayer')}
            </p>
          ) : (
            <ul className="space-y-1.5">
              {shared.map((doc) => (
                <li
                  key={doc.id}
                  className="flex items-center gap-2 p-2 rounded-lg border border-moss-green/20 bg-surface/40"
                >
                  <div className="flex-1 min-w-0">
                    <button
                      type="button"
                      onClick={() => setReading(doc)}
                      className="text-sm text-ink hover:underline truncate block text-left max-w-full"
                    >
                      {doc.name}
                    </button>
                    <p className="text-[11px] text-ink-secondary truncate">
                      {t('documents.sharedBy', { format: FORMAT_LABEL[documentFormat(doc.filename)], name: doc.linkedBy?.displayName ?? t('documents.deletedAccount') })}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setReading(doc)}
                    className="flex items-center gap-1.5 text-xs"
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    {t('documents.read')}
                  </Button>
                  <a
                    href={api.getDocumentUrl(doc.id)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="touch-target inline-flex items-center justify-center p-1.5 rounded-lg text-ink-secondary hover:bg-surface"
                    aria-label={t('documents.openOf', { name: doc.name })}
                    title={t('documents.openTab')}
                  >
                    <ExternalLink className="w-4 h-4" />
                  </a>
                  {isGM && doc.shared && (
                    <button
                      type="button"
                      onClick={() => setToUnshare(doc)}
                      disabled={busyId === doc.id}
                      className="touch-target inline-flex items-center justify-center p-1.5 rounded-lg text-danger-ink hover:bg-danger/10 disabled:opacity-40"
                      aria-label={t('documents.stopOf', { name: doc.name })}
                      title={t('documents.stop')}
                    >
                      {busyId === doc.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Unlink className="w-4 h-4" />}
                    </button>
                  )}
                  {isGM && !doc.shared && (
                    <button
                      type="button"
                      onClick={() => setToDelete(doc)}
                      disabled={busyId === doc.id}
                      className="touch-target inline-flex items-center justify-center p-1.5 rounded-lg text-danger-ink hover:bg-danger/10 disabled:opacity-40"
                      aria-label={t('documents.deleteOf', { name: doc.name })}
                      title={t('documents.delete')}
                    >
                      {busyId === doc.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {isGM && (
            <div className="pt-3 border-t border-moss-green/20 space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs text-ink-secondary">{t('documents.addTitle')}</span>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setShowNew(true)}
                    className="flex items-center gap-1.5 text-xs"
                    title={t('documents.writeHint')}
                  >
                    <FilePlus className="w-3.5 h-3.5" />
                    {t('documents.writeShort')}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setShowUpload(true)}
                    className="flex items-center gap-1.5 text-xs"
                    title={t('documents.uploadHint')}
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {t('documents.uploadShort')}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setPickerOpen((v) => !v)}
                    className="flex items-center gap-1.5 text-xs"
                    title={t('documents.shareHint')}
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    {pickerOpen ? t('documents.hide') : t('documents.shareExisting')}
                  </Button>
                </div>
              </div>
              {pickerOpen &&
                (shareable.length === 0 ? (
                  <p className="text-xs text-ink-secondary italic">
                    {ownOrGlobal.length === 0
                      ? t('documents.noneToShare')
                      : t('documents.allShared')}
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {shareable.map((asset) => (
                      <li
                        key={asset.id}
                        className="flex items-center gap-2 p-2 rounded-lg border border-dashed border-moss-green/30"
                      >
                        <span className="flex-1 min-w-0 truncate text-sm text-ink">{asset.name}</span>
                        <span className="text-[11px] text-ink-secondary shrink-0">
                          {FORMAT_LABEL[documentFormat(asset.filename)]}
                        </span>
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => handleShare(asset)}
                          disabled={busyId === asset.id}
                          className="text-xs"
                        >
                          {busyId === asset.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : t('documents.share')}
                        </Button>
                      </li>
                    ))}
                  </ul>
                ))}
            </div>
          )}
        </div>
      </Modal>

      <DocumentReader
        isOpen={reading !== null}
        onClose={() => setReading(null)}
        documentId={reading?.id ?? null}
        name={reading?.name ?? ''}
        filename={reading?.filename ?? ''}
        layer="overlay"
        // Edit rights follow the rule for deleting, which turns on facts this
        // page does not have, so the list says, per document, whether the
        // server will take an edit from this user.
        canEdit={reading?.canEdit === true}
        onSaved={(id, fileSize) => setShared((prev) => prev.map((d) => (d.id === id ? { ...d, fileSize } : d)))}
      />

      {isGM && (
        <>
          <AssetUploadModal
            isOpen={showUpload}
            onClose={() => setShowUpload(false)}
            onSuccess={() => {
              // Uploaded at CAMPAIGN scope, so it is the campaign's own and
              // appears in the list with no share step.
              void load();
            }}
            defaultType={AssetType.DOCUMENT}
            defaultScope={AssetScope.CAMPAIGN}
            defaultCampaignId={campaignId}
          />
          <NewDocumentDialog
            isOpen={showNew}
            onClose={() => setShowNew(false)}
            onCreated={() => void load()}
            lockedScope={AssetScope.CAMPAIGN}
            campaignId={campaignId}
          />
        </>
      )}

      <ConfirmDialog
        isOpen={toUnshare !== null}
        title={t('documents.stop')}
        message={t('documents.stopConfirm', { name: toUnshare?.name ?? '' })}
        confirmLabel={t('documents.stop')}
        cancelLabel={t('common.cancel')}
        variant="warning"
        onConfirm={handleUnshare}
        onCancel={() => setToUnshare(null)}
      />

      <ConfirmDialog
        isOpen={toDelete !== null}
        title={t('documents.deleteTitle')}
        message={t('documents.deleteCampaignConfirm', { name: toDelete?.name ?? '' })}
        confirmLabel={t('documents.delete')}
        cancelLabel={t('common.cancel')}
        variant="danger"
        onConfirm={handleDelete}
        onCancel={() => setToDelete(null)}
      />
      {documentDelete.inUseDialog}
    </>
  );
}

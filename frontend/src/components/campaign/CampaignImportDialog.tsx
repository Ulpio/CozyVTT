// ============================================
// CampaignImportDialog
// Multi-step modal: Upload → Preview → Options → Importing → Done
// ============================================

import i18n from '@/i18n';
import { Trans, useTranslation } from 'react-i18next';
import { useState, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router';
import {
  Upload,
  FileArchive,
  Map as MapIcon,
  Skull,
  Stamp,
  Music,
  Loader2,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import api from '@/services/api';
import type { CampaignImportPreview, CampaignImportResult, CampaignImportSkipped } from '@/types';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import { apiErrorMessage, apiErrorStatus, errorMessage as thrownMessage } from '@/utils/errors';
import { readArchiveManifest } from '@/utils/archiveManifest';
import { formatFileSize } from '@/utils/format';

interface CampaignImportDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

type ImportStep = 'upload' | 'preview' | 'importing' | 'done' | 'error';

/**
 * A web proxy in front of CozyVTT refuses a body over its own size limit
 * with 413 and a page of HTML, before the server has seen it, so there is no
 * message of the server's to show.
 */
const tooLargeForServer = () => i18n.t('campaignImport.tooLarge');

/** What to tell the user about a refused preview or import. */
function refusalMessage(err: unknown, fallback: string): string {
  const message = apiErrorMessage(err);
  if (message) return message;
  if (apiErrorStatus(err) === 413) return tooLargeForServer();
  return thrownMessage(err) || fallback;
}

export default function CampaignImportDialog({
  isOpen,
  onClose,
  onSuccess,
}: CampaignImportDialogProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<ImportStep>('upload');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<CampaignImportPreview | null>(null);
  const [result, setResult] = useState<CampaignImportResult | null>(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [loading, setLoading] = useState(false);

  // Options
  const [campaignName, setCampaignName] = useState('');
  const [importTokens, setImportTokens] = useState(true);

  const resetState = useCallback(() => {
    setStep('upload');
    setFile(null);
    setPreview(null);
    setResult(null);
    setErrorMessage('');
    setLoading(false);
    setCampaignName('');
    setImportTokens(true);
  }, []);

  const handleClose = () => {
    resetState();
    onClose();
  };

  const handleFileSelect = async (selectedFile: File) => {
    setFile(selectedFile);
    setLoading(true);
    setErrorMessage('');

    try {
      // Read here, the archive is sent once, to be imported. The server is
      // asked only about one this cannot read, and says what is wrong with it.
      let previewData = await readArchiveManifest(selectedFile);
      if (!previewData) {
        const formData = new FormData();
        formData.append('file', selectedFile);
        previewData = await api.previewCampaignImport(formData);
      }
      setPreview(previewData);
      setCampaignName(previewData.campaignName);
      setStep('preview');
    } catch (err) {
      setErrorMessage(refusalMessage(err, t('campaignImport.readFailed')));
      setStep('error');
    } finally {
      setLoading(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const droppedFile = e.dataTransfer.files[0];
    if (droppedFile) handleFileSelect(droppedFile);
  };

  const handleImport = async () => {
    if (!file) return;

    setStep('importing');
    setErrorMessage('');

    try {
      const formData = new FormData();
      formData.append('file', file);
      if (campaignName.trim()) {
        formData.append('campaignName', campaignName.trim());
      }
      formData.append('importTokens', String(importTokens));

      const importResult = await api.importCampaign(formData);
      setResult(importResult);
      setStep('done');
      onSuccess?.();
    } catch (err) {
      setErrorMessage(refusalMessage(err, t('campaignImport.failed')));
      setStep('error');
    }
  };

  // The shared dialog: announced to a screen reader by its title, keeping
  // keyboard focus inside it, and closed by Escape, the backdrop or its X,
  // none of which work while the import runs: the request carries on without
  // the window, and closing would leave no sign of whether a campaign was made.
  return (
    <Modal
      open={isOpen}
      onClose={handleClose}
      title={t('campaignImport.title')}
      icon={FileArchive}
      size="md"
      closeDisabled={step === 'importing'}
    >
      <div>
        {/* ── UPLOAD STEP ── */}
        {step === 'upload' && (
          <div>
            <div
              role="button"
              tabIndex={0}
              aria-label={t('campaignImport.chooseLabel')}
              className="border-2 border-dashed border-moss-green/30 rounded-xl p-8 text-center
                         hover:border-moss-green/50 hover:bg-moss-green/5 transition-colors cursor-pointer
                         focus:outline-hidden focus:ring-2 focus:ring-brand"
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleDrop}
            >
              {loading ? (
                <div className="flex flex-col items-center gap-3">
                  <Loader2 className="w-10 h-10 text-brand-ink animate-spin" />
                  <p className="text-sm text-stone-gray">{t('campaignImport.reading')}</p>
                </div>
              ) : (
                <>
                  <Upload className="w-10 h-10 text-brand-ink/50 mx-auto mb-3" />
                  <p className="text-sm font-medium text-stone-gray mb-1">
                    <Trans i18nKey="campaignImport.drop" components={{ mono: <span className="font-mono text-brand-ink" /> }} />
                  </p>
                  <p className="text-xs text-warm-gray">{t('campaignImport.orBrowse')}</p>
                </>
              )}
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".cozyvtt,.zip"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFileSelect(f);
              }}
            />
          </div>
        )}

        {/* ── PREVIEW STEP ── */}
        {step === 'preview' && preview && (
          <div className="space-y-5">
            {/* Archive summary */}
            <div className="grid grid-cols-2 gap-3">
              <StatCard icon={<MapIcon className="w-4 h-4" />} label={t('campaignImport.maps')} value={preview.mapCount} />
              <StatCard icon={<Skull className="w-4 h-4" />} label={t('campaignImport.creatures')} value={preview.creatureCount} />
              <StatCard icon={<Stamp className="w-4 h-4" />} label={t('campaignImport.templates')} value={preview.tokenTemplateCount} />
              <StatCard icon={<Music className="w-4 h-4" />} label={t('campaignImport.audio')} value={preview.includesAudio ? t('common.yes') : t('common.no')} />
            </div>

            <div className="text-xs text-warm-gray flex items-center justify-between">
              <span>{t('campaignImport.totals', { tokens: preview.tokenCount, assets: preview.assetCount })}</span>
              <span>{formatFileSize(preview.totalSizeBytes, { largest: 'MB' })}</span>
            </div>

            <div className="text-xs text-warm-gray">
              {t('campaignImport.exportedFrom', { source: preview.exportedFrom, date: new Date(preview.exportedAt).toLocaleDateString(i18n.language) })}
            </div>

            {/* Options */}
            <div className="space-y-3 pt-2 border-t border-moss-green/10">
              <div>
                <label htmlFor="import-name" className="block text-sm font-semibold text-stone-gray mb-1">
                  {t('campaignImport.name')}
                </label>
                <input
                  id="import-name"
                  type="text"
                  value={campaignName}
                  onChange={(e) => setCampaignName(e.target.value)}
                  maxLength={200}
                  className="input-cozy w-full"
                  placeholder={preview.campaignName}
                />
              </div>

              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-semibold text-stone-gray">{t('campaignImport.tokens')}</p>
                  <p className="text-xs text-warm-gray">{t('campaignImport.tokensHint')}</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={importTokens}
                  onClick={() => setImportTokens((v) => !v)}
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-hidden focus:ring-2 focus:ring-moss-green/50 ${
                    importTokens ? 'bg-moss-green' : 'bg-warm-gray/30'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                      importTokens ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            </div>

            {/* Actions */}
            <div className="flex items-center gap-3 pt-2">
              <Button
                onClick={handleClose}
                variant="secondary" className="flex-1"
              >
                {t('common.cancel')}
              </Button>
              <Button
                onClick={handleImport}
                disabled={!campaignName.trim()}
                className="flex-1 flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Upload className="w-4 h-4" />
                {t('campaignImport.title')}
              </Button>
            </div>
          </div>
        )}

        {/* ── IMPORTING STEP ── */}
        {step === 'importing' && (
          <div className="text-center py-8">
            <Loader2 className="w-12 h-12 text-brand-ink animate-spin mx-auto mb-4" />
            <p className="text-sm font-medium text-stone-gray mb-1">{t('campaignImport.importing')}</p>
            <p className="text-xs text-warm-gray">{t('campaignImport.mayTake')}</p>
          </div>
        )}

        {/* ── DONE STEP ── */}
        {step === 'done' && result && (
          <div className="text-center py-6 space-y-4">
            <CheckCircle2 className="w-12 h-12 text-brand-ink mx-auto" />
            <div>
              <p className="text-lg font-bold text-brand-ink mb-1">{t('campaignImport.done')}</p>
              <p className="text-sm text-stone-gray">
                <span className="font-semibold">{result.campaignName}</span>{' '}{t('campaignImport.ready')}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2 text-sm max-w-xs mx-auto">
              <div className="text-warm-gray text-right">{t('campaignImport.mapsLine')}</div>
              <div className="text-stone-gray font-medium text-left">{result.mapCount}</div>
              <div className="text-warm-gray text-right">{t('campaignImport.tokensLine')}</div>
              <div className="text-stone-gray font-medium text-left">{result.tokenCount}</div>
              <div className="text-warm-gray text-right">{t('campaignImport.creaturesLine')}</div>
              <div className="text-stone-gray font-medium text-left">{result.creatureCount}</div>
              <div className="text-warm-gray text-right">{t('campaignImport.templatesLine')}</div>
              <div className="text-stone-gray font-medium text-left">{result.tokenTemplateCount}</div>
            </div>

            <ImportReport skipped={result.skipped ?? []} warnings={result.warnings ?? []} />

            <div className="flex items-center gap-3 pt-2">
              <Button onClick={handleClose} variant="secondary" className="flex-1">
                {t('common.close')}
              </Button>
              <Button
                onClick={() => {
                handleClose();
                navigate(`/campaigns/${result.campaignId}`);
                }}
                className="flex-1"
              >
                {t('campaignImport.open')}
              </Button>
            </div>
          </div>
        )}

        {/* ── ERROR STEP ── */}
        {step === 'error' && (
          <div className="text-center py-6 space-y-4">
            <AlertCircle className="w-12 h-12 text-danger-ink mx-auto" />
            <div>
              <p className="text-lg font-bold text-danger-ink mb-1">{t('campaignImport.failedTitle')}</p>
              <p className="text-sm text-stone-gray">{errorMessage}</p>
            </div>
            <div className="flex items-center gap-3 pt-2">
              <Button onClick={handleClose} variant="secondary" className="flex-1">
                {t('common.close')}
              </Button>
              <Button onClick={resetState} className="flex-1">
                {t('common.tryAgain')}
              </Button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

// ── What the import left out or changed ────────
function ImportReport({ skipped, warnings }: { skipped: CampaignImportSkipped[]; warnings: string[] }) {
  const { t } = useTranslation();
  if (skipped.length === 0 && warnings.length === 0) return null;
  return (
    <div className="text-left max-h-56 overflow-y-auto rounded-lg border border-moss-green/20 bg-parchment/50 p-3 space-y-3">
      <p className="text-sm text-stone-gray">{t('campaignImport.partial')}</p>
      {skipped.length > 0 && (
        <div>
          <p id="import-left-out" className="text-sm font-semibold text-stone-gray">{t('campaignImport.leftOut')}</p>
          <ul aria-labelledby="import-left-out" className="mt-1 space-y-1 text-xs text-stone-gray list-disc pl-4">
            {skipped.map((item, i) => (
              <li key={i}>
                <span className="font-medium">{item.name}</span> ({t(`campaignImport.kind.${item.kind}`)}): {item.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
      {warnings.length > 0 && (
        <div>
          <p id="import-changed" className="text-sm font-semibold text-stone-gray">{t('campaignImport.changed')}</p>
          <ul aria-labelledby="import-changed" className="mt-1 space-y-1 text-xs text-stone-gray list-disc pl-4">
            {warnings.map((warning, i) => (
              <li key={i}>{warning}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// ── Small stat card for preview ────────────────
function StatCard({ icon, label, value }: { icon: React.ReactNode; label: string; value: string | number }) {
  return (
    <div className="flex items-center gap-2 p-3 rounded-lg bg-parchment/50 border border-moss-green/10">
      <span className="text-brand-ink">{icon}</span>
      <div>
        <p className="text-xs text-warm-gray">{label}</p>
        <p className="text-sm font-semibold text-stone-gray">{value}</p>
      </div>
    </div>
  );
}

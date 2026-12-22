// ============================================
// MFA Section
//
// Embedded in ProfilePage > Security section.
// Shows MFA status and provides enable/disable/regenerate actions.
// ============================================

import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '@/contexts/AuthContext';
import {
  Shield,
  ShieldCheck,
  ShieldOff,
  RefreshCw,
  AlertTriangle,
  CheckCircle,
  Copy,
  Loader2,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import Button from '@/components/ui/Button';
import { apiErrorMessage } from '@/utils/errors';
import { copyText } from '@/utils/clipboard';
import { BACKUP_CODE_COUNT } from '@/constants/accountLimits';

// ============================================
// Inline Disable Form
// ============================================

function DisableForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { disableMFA, user } = useAuth();
  const [password, setPassword] = useState('');
  const [token, setToken] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  const isAdmin = user?.platformRole === 'ADMIN';

  if (isAdmin) {
    return (
      <div className="mt-4 p-4 rounded-lg bg-warm-amber/10 border border-warm-amber/30 flex gap-3">
        <AlertTriangle className="w-5 h-5 text-accent-ink shrink-0 mt-0.5" />
        <p className="text-sm text-stone-gray">
          {t('mfa.adminMustKeep')}
        </p>
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!password || !token) {
      setError(t('mfa.bothRequired'));
      return;
    }
    try {
      setSubmitting(true);
      await disableMFA(password, token);
      setSuccess(true);
      setTimeout(onClose, 1500);
    } catch (err) {
      setError(apiErrorMessage(err) || t('mfa.disableFailed'));
    } finally {
      setSubmitting(false);
    }
  };

  if (success) {
    return (
      <div className="mt-4 flex items-center gap-2 text-sm text-brand-ink">
        <CheckCircle className="w-4 h-4" />
        {t('mfa.disabledDone')}
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="mt-4 space-y-3 border-t border-moss-green/10 pt-4">
      {error && (
        <div className="p-3 rounded-lg bg-danger/10 border border-danger/30 text-sm text-danger-ink">
          {error}
        </div>
      )}
      <div>
        <label className="block text-xs font-medium text-stone-gray mb-1">{t('profile.currentPassword')}</label>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={submitting}
          className="input-cozy w-full text-sm"
          placeholder={t('accountForm.enterPassword')}
          autoComplete="current-password"
        />
      </div>
      <div>
        <label className="block text-xs font-medium text-stone-gray mb-1">
          {t('mfa.code')}
        </label>
        <input
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={6}
          value={token}
          onChange={(e) => setToken(e.target.value.replace(/[^0-9]/g, ''))}
          disabled={submitting}
          className="input-cozy w-full text-sm font-mono tracking-widest text-center"
          placeholder="000000"
          autoComplete="one-time-code"
        />
      </div>
      <div className="flex gap-2">
        <Button type="button" onClick={onClose} disabled={submitting} variant="secondary" className="flex-1 text-sm">
          {t('common.cancel')}
        </Button>
        <button
          type="submit"
          disabled={submitting || !password || token.length !== 6}
          className="flex-1 flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-danger-fill hover:bg-danger-fill text-white text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldOff className="w-3.5 h-3.5" />}
          {submitting ? t('mfa.disabling') : t('mfa.disableMfa')}
        </button>
      </div>
    </form>
  );
}

// ============================================
// Inline Regenerate Form
// ============================================

function RegenerateForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { refreshUser } = useAuth();
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [newCodes, setNewCodes] = useState<string[]>([]);
  /** What the last press of Copy all did; a failure stays until the next press. */
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!password) {
      setError(t('accountForm.passwordRequired'));
      return;
    }
    try {
      setSubmitting(true);
      // Call authService directly via api
      const { api } = await import('@/services/api');
      const result = await api.mfaRegenerateBackupCodes(password);
      setNewCodes(result.backupCodes);
      // The count of codes left, shown beside Enabled, starts again.
      void refreshUser();
    } catch (err) {
      setError(apiErrorMessage(err) || t('mfa.regenerateFailed'));
    } finally {
      setSubmitting(false);
    }
  };

  const copyAll = async () => {
    const copied = await copyText(newCodes.join('\n'));
    setCopyState(copied ? 'copied' : 'failed');
    if (copied) setTimeout(() => setCopyState('idle'), 2000);
  };

  if (newCodes.length > 0) {
    return (
      <div className="mt-4 space-y-4 border-t border-moss-green/10 pt-4">
        <div className="flex items-center gap-2 p-3 rounded-lg bg-warm-amber/10 border border-warm-amber/30">
          <AlertTriangle className="w-4 h-4 text-accent-ink shrink-0" />
          <p className="text-xs text-stone-gray font-medium">
            {t('mfa.oldInvalid')}
          </p>
        </div>
        <div>
          <div className="flex items-center justify-between mb-2">
            <p className="text-xs font-semibold text-stone-gray uppercase tracking-wide">{t('mfa.newCodes')}</p>
            <button onClick={copyAll} className="flex items-center gap-1 text-xs text-brand-ink hover:text-brand-ink/80">
              {copyState === 'copied' ? <CheckCircle className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copyState === 'copied' ? t('mfa.copied') : t('mfa.copyAll')}
            </button>
          </div>
          {copyState === 'failed' && (
            <p role="status" className="mb-2 text-xs text-danger-ink">
              {t('mfa.copyCodesFailed')}
            </p>
          )}
          <div className="grid grid-cols-2 gap-1.5 p-3 rounded-lg bg-parchment/60 border border-moss-green/15">
            {newCodes.map((code, i) => (
              <code key={i} className="text-xs font-mono text-brand-ink text-center py-1 px-1.5 rounded-sm bg-paper/60 border border-moss-green/10">
                {code}
              </code>
            ))}
          </div>
        </div>
        <Button onClick={onClose} variant="secondary" className="w-full text-sm">{t('mfa.done')}</Button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="mt-4 space-y-3 border-t border-moss-green/10 pt-4">
      {error && (
        <div className="p-3 rounded-lg bg-danger/10 border border-danger/30 text-sm text-danger-ink">{error}</div>
      )}
      <div>
        <label className="block text-xs font-medium text-stone-gray mb-1">{t('profile.currentPassword')}</label>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={submitting}
          className="input-cozy w-full text-sm"
          placeholder={t('accountForm.enterPassword')}
          autoComplete="current-password"
        />
      </div>
      <div className="flex gap-2">
        <Button type="button" onClick={onClose} disabled={submitting} variant="secondary" className="flex-1 text-sm">
          {t('common.cancel')}
        </Button>
        <Button
          type="submit"
          disabled={submitting || !password}
          className="flex-1 flex items-center justify-center gap-2 text-sm"
        >
          {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          {submitting ? t('mfa.regenerating') : t('mfa.regenerate')}
        </Button>
      </div>
    </form>
  );
}

// ============================================
// MFA Section (main export)
// ============================================

export default function MFASection() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [activeForm, setActiveForm] = useState<'disable' | 'regenerate' | null>(null);

  const isEnabled = user?.mfaEnabled ?? false;
  const isAdmin = user?.platformRole === 'ADMIN';

  const closeForm = () => setActiveForm(null);

  return (
    <div className="space-y-4">
      {/* Status Row */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          {isEnabled ? (
            <ShieldCheck className="w-5 h-5 text-brand-ink" />
          ) : (
            <Shield className="w-5 h-5 text-stone-gray/50" />
          )}
          <div>
            <h3 className="text-sm font-semibold text-brand-ink">{t('mfa.title')}</h3>
            <p className="text-xs text-warm-gray">
              {isEnabled ? (
                <>
                  <span className="text-brand-ink font-medium">{t('mfa.enabled')}</span>
                  {typeof user?.mfaBackupCodesRemaining === 'number' && (
                    <span className={`ml-2 ${user.mfaBackupCodesRemaining <= 3 ? 'text-warning-ink font-medium' : ''}`}>
                      {t('mfa.codesLeft', { left: user.mfaBackupCodesRemaining, total: BACKUP_CODE_COUNT })}
                    </span>
                  )}
                </>
              ) : (
                t('mfa.notEnabled')
              )}
              {!isEnabled && isAdmin && (
                <span className="ml-2 text-accent-ink font-medium">{t('mfa.adminShould')}</span>
              )}
            </p>
          </div>
        </div>

        {/* Action buttons */}
        <div className="flex items-center gap-2">
          {!isEnabled && (
            <Button
              onClick={() => navigate('/auth/mfa-setup')}
              className="text-sm py-1.5 px-3"
            >
              {t('mfa.enable')}
            </Button>
          )}
          {isEnabled && (
            <>
              <Button
                onClick={() => setActiveForm(activeForm === 'regenerate' ? null : 'regenerate')}
                variant="secondary" className="text-sm py-1.5 px-3 flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {t('mfa.backupCodes')}
                {activeForm === 'regenerate' ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              </Button>
              {!isAdmin && (
                <button
                  onClick={() => setActiveForm(activeForm === 'disable' ? null : 'disable')}
                  className="text-sm py-1.5 px-3 rounded-lg border border-danger/30 text-danger-ink hover:bg-danger/10 transition-colors font-medium flex items-center gap-1.5"
                >
                  <ShieldOff className="w-3.5 h-3.5" />
                  {t('mfa.disable')}
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Admin MFA notice */}
      {isEnabled && isAdmin && (
        <div className="flex items-start gap-2 p-3 rounded-lg bg-moss-green/5 border border-moss-green/15">
          <ShieldCheck className="w-4 h-4 text-brand-ink shrink-0 mt-0.5" />
          <p className="text-xs text-stone-gray">
            {t('mfa.adminRequired')}
          </p>
        </div>
      )}

      {/* Expanded forms */}
      {activeForm === 'disable' && <DisableForm onClose={closeForm} />}
      {activeForm === 'regenerate' && <RegenerateForm onClose={closeForm} />}
    </div>
  );
}

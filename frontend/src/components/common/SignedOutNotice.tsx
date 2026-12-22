import { useTranslation } from 'react-i18next';
/**
 * Shown in an editor whose browser was signed out while it held unsaved
 * changes. The page has stayed where it is; signing in again in another tab
 * shares the session with this one, so Save then works.
 */
export default function SignedOutNotice() {
  const { t } = useTranslation();
  return (
    <div role="alert" className="mb-4 bg-danger/10 border border-danger/30 rounded-lg p-4">
      <p className="text-sm text-danger-ink font-medium">{t('signedOutNotice.title')}</p>
      <p className="text-sm text-ink mt-1">
        {t('signedOutNotice.body')}{' '}
        <a href="/auth/login" target="_blank" rel="noopener noreferrer" className="font-medium underline">
          {t('signedOutNotice.link')}
        </a>
        {t('signedOutNotice.after')}
      </p>
    </div>
  );
}

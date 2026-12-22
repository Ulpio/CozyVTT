/**
 * The page shown while the sign-in check gets no answer: a restart or an
 * upgrade under way. The sign-in may well be fine, so it waits for the server
 * and offers to try now, instead of sending the user to sign in again.
 */
import { useTranslation } from 'react-i18next';
import Button from '@/components/ui/Button';

export default function ServerUnreachablePanel({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="min-h-page flex items-center justify-center bg-linear-to-br/srgb from-soft-cream via-parchment to-warm-amber/20 px-4">
      <div role="alert" className="glass-panel max-w-md w-full p-8 text-center space-y-4">
        <h1 className="text-2xl font-bold text-brand-ink font-heading">{t('serverDown.title')}</h1>
        <p className="text-stone-gray">
          {t('serverDown.body')}
        </p>
        <Button onClick={onRetry} className="w-full">
          {t('serverDown.tryAgain')}
        </Button>
      </div>
    </div>
  );
}

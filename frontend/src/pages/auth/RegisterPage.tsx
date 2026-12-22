// ============================================
// Register Page
// Handles new user registration
// Includes password strength validation and confirmation
// ============================================

import { useTranslation } from 'react-i18next';
import { useEffect, useState, FormEvent } from 'react';
import { Link, Navigate } from 'react-router';
import { useAuth } from '@/contexts/AuthContext';
import { api } from '@/services/api';
import {
  isValidEmail,
  isStrongPassword,
  getPasswordStrength,
} from '@/utils/validation';
import Button from '@/components/ui/Button';
import PasswordStrengthIndicator from '@/components/PasswordStrengthIndicator';
import { apiErrorMessage, apiErrorStatus, apiErrorText } from '@/utils/errors';
import { DISPLAY_NAME_MIN_LENGTH, DISPLAY_NAME_MAX_LENGTH } from '@/constants/accountLimits';

export default function RegisterPage() {
  const { t } = useTranslation();
  const { register, authenticated, mfaPending } = useAuth();

  // Form state
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // UI state
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** What comes after a registration the page could not sign in: an administrator's approval, or a sign-in. */
  const [received, setReceived] = useState<'approval' | 'signIn' | null>(null);
  // Whether this server takes registrations, asked as the page opens. One
  // that cannot answer leaves the form, and the refusal says so then.
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    api.getRegistrationStatus().then((status) => setClosed(!status.allowRegistration)).catch(() => {});
  }, []);
  const [fieldErrors, setFieldErrors] = useState<{
    displayName?: string;
    email?: string;
    password?: string;
    confirmPassword?: string;
  }>({});

  // Password strength
  const passwordStrength = password ? getPasswordStrength(password) : null;

  // Redirect if already authenticated. <Navigate>, since a navigate()
  // during the first render is ignored and left a blank page.
  if (authenticated) {
    return <Navigate to="/dashboard" replace />;
  }
  if (mfaPending) {
    return <Navigate to="/auth/mfa-verify" replace />;
  }

  /**
   * Validate form fields
   * Returns true if valid, false otherwise
   */
  const validateForm = (): boolean => {
    const errors: {
      displayName?: string;
      email?: string;
      password?: string;
      confirmPassword?: string;
    } = {};

    // Validate display name
    if (displayName.trim().length < DISPLAY_NAME_MIN_LENGTH) {
      errors.displayName = t('accountForm.nameRequired');
    } else if (displayName.trim().length > DISPLAY_NAME_MAX_LENGTH) {
      errors.displayName = t('accountForm.nameTooLong', { max: DISPLAY_NAME_MAX_LENGTH });
    }

    // Validate email
    if (!email) {
      errors.email = t('accountForm.emailRequired');
    } else if (!isValidEmail(email)) {
      errors.email = t('accountForm.emailInvalid');
    }

    // Validate password
    if (!password) {
      errors.password = t('accountForm.passwordRequired');
    } else if (!isStrongPassword(password)) {
      errors.password =
        t('accountForm.passwordRules');
    }

    // Validate confirm password
    if (!confirmPassword) {
      errors.confirmPassword = t('accountForm.confirmRequired');
    } else if (password !== confirmPassword) {
      errors.confirmPassword = t('accountForm.mismatch');
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  /**
   * Handle form submission
   */
  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setFieldErrors({});

    // Validate form
    if (!validateForm()) {
      return;
    }

    try {
      setLoading(true);
      const result = await register(email, password, displayName);

      if (result.pendingApproval) {
        setReceived('approval');
        return;
      }
      if (result.signIn) {
        setReceived('signIn');
        return;
      }
      // On success, user is logged in and will be redirected by auth check above
    } catch (err) {
      // The reply's sentence (`message`) says why, such as a weak password,
      // and never that an address has an account; its `error` is a short label, shown only without one.
      const serverError = apiErrorMessage(err) || apiErrorText(err);
      if (apiErrorStatus(err) === 403) {
        setError(apiErrorMessage(err) || t('register.disabled'));
      } else if (apiErrorStatus(err) === 429) {
        setError(apiErrorMessage(err) || t('register.tooMany'));
      } else if (serverError) {
        setError(serverError);
      } else {
        setError(t('register.failed'));
      }
    } finally {
      setLoading(false);
    }
  };

  if (received || closed) {
    return (
      <div className="min-h-page flex items-center justify-center bg-linear-to-br/srgb from-soft-cream via-parchment to-warm-amber/20 px-4">
        <main id="main-content" className="glass-panel max-w-md w-full p-8 space-y-4 text-center">
          <h1 className="text-2xl font-bold text-brand-ink font-heading">{t(received ? 'register.receivedTitle' : 'register.closedTitle')}</h1>
          <p className="text-warm-gray text-sm">
            {t(received === 'approval' ? 'register.receivedApproval' : received === 'signIn' ? 'register.receivedSignIn' : 'register.closed')}
          </p>
          <Link to="/auth/login" className="btn-primary inline-block">
            {t(received === 'signIn' ? 'register.signIn' : 'register.backToLogin')}
          </Link>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-page flex items-center justify-center bg-linear-to-br/srgb from-soft-cream via-parchment to-warm-amber/20 px-4">
      <div className="glass-panel max-w-md w-full p-8 space-y-6">
        {/* Header */}
        <div className="text-center">
          <h1 className="text-3xl font-bold text-brand-ink font-heading">
            {t('register.title')}
          </h1>
          <p className="mt-2 text-sm text-warm-gray">
            {t('register.subtitle')}
          </p>
        </div>

        {/* Error Alert */}
        {error && (
          <div role="alert" className="bg-spirit-red/10 border border-spirit-red/30 rounded-lg p-4">
            <p className="text-sm text-danger-ink font-medium">{error}</p>
          </div>
        )}

        {/* Register Form */}
        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Display Name Input */}
          <div>
            <label
              htmlFor="displayName"
              className="block text-sm font-medium text-brand-ink mb-1"
            >
              {t('accountForm.displayName')}
            </label>
            <input
              id="displayName"
              type="text"
              autoComplete="name"
              value={displayName}
              onChange={(e) => {
                setDisplayName(e.target.value);
                setFieldErrors((prev) => ({ ...prev, displayName: undefined }));
              }}
              className={`input-cozy w-full ${
                fieldErrors.displayName
                  ? 'border-spirit-red focus:ring-spirit-red'
                  : ''
              }`}
              placeholder={t('accountForm.namePlaceholder')}
              disabled={loading}
              maxLength={DISPLAY_NAME_MAX_LENGTH}
              aria-required="true"
              aria-invalid={!!fieldErrors.displayName}
              aria-describedby={fieldErrors.displayName ? 'displayName-error' : undefined}
            />
            {fieldErrors.displayName && (
              <p id="displayName-error" role="alert" className="mt-1 text-xs text-danger-ink">
                {fieldErrors.displayName}
              </p>
            )}
          </div>

          {/* Email Input */}
          <div>
            <label
              htmlFor="email"
              className="block text-sm font-medium text-brand-ink mb-1"
            >
              {t('accountForm.email')}
            </label>
            <input
              id="email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setFieldErrors((prev) => ({ ...prev, email: undefined }));
              }}
              className={`input-cozy w-full ${
                fieldErrors.email ? 'border-spirit-red focus:ring-spirit-red' : ''
              }`}
              placeholder={t('accountForm.emailPlaceholder')}
              disabled={loading}
              aria-required="true"
              aria-invalid={!!fieldErrors.email}
              aria-describedby={fieldErrors.email ? 'reg-email-error' : undefined}
            />
            {fieldErrors.email && (
              <p id="reg-email-error" role="alert" className="mt-1 text-xs text-danger-ink">{fieldErrors.email}</p>
            )}
          </div>

          {/* Password Input */}
          <div>
            <label
              htmlFor="password"
              className="block text-sm font-medium text-brand-ink mb-1"
            >
              {t('accountForm.password')}
            </label>
            <input
              id="password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setFieldErrors((prev) => ({ ...prev, password: undefined }));
              }}
              className={`input-cozy w-full ${
                fieldErrors.password
                  ? 'border-spirit-red focus:ring-spirit-red'
                  : ''
              }`}
              placeholder={t('accountForm.passwordPlaceholder')}
              disabled={loading}
              aria-required="true"
              aria-invalid={!!fieldErrors.password}
              aria-describedby={[
                fieldErrors.password ? 'reg-password-error' : '',
                password ? 'password-strength' : '',
              ].filter(Boolean).join(' ') || undefined}
            />
            {fieldErrors.password && (
              <p id="reg-password-error" role="alert" className="mt-1 text-xs text-danger-ink">
                {fieldErrors.password}
              </p>
            )}

            <PasswordStrengthIndicator id="password-strength" aria-live="polite" password={password} strength={passwordStrength} />
          </div>

          {/* Confirm Password Input */}
          <div>
            <label
              htmlFor="confirmPassword"
              className="block text-sm font-medium text-brand-ink mb-1"
            >
              {t('accountForm.confirmPassword')}
            </label>
            <input
              id="confirmPassword"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                setFieldErrors((prev) => ({
                  ...prev,
                  confirmPassword: undefined,
                }));
              }}
              className={`input-cozy w-full ${
                fieldErrors.confirmPassword
                  ? 'border-spirit-red focus:ring-spirit-red'
                  : ''
              }`}
              placeholder={t('accountForm.confirmPlaceholder')}
              disabled={loading}
            />
            {fieldErrors.confirmPassword && (
              <p className="mt-1 text-xs text-danger-ink">
                {fieldErrors.confirmPassword}
              </p>
            )}
          </div>

          {/* Submit Button */}
          <Button
            type="submit"
            disabled={loading}
            className="w-full"
          >
            {loading ? (
              <span className="flex items-center justify-center">
                <svg
                  className="animate-spin -ml-1 mr-3 h-5 w-5 text-white"
                  xmlns="http://www.w3.org/2000/svg"
                  fill="none"
                  viewBox="0 0 24 24"
                >
                  <circle
                    className="opacity-25"
                    cx="12"
                    cy="12"
                    r="10"
                    stroke="currentColor"
                    strokeWidth="4"
                  ></circle>
                  <path
                    className="opacity-75"
                    fill="currentColor"
                    d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                  ></path>
                </svg>
                {t('register.creating')}
              </span>
            ) : (
              t('register.title')
            )}
          </Button>
        </form>

        {/* Login Link */}
        <div className="text-center">
          <p className="text-sm text-warm-gray">
            {t('register.haveAccount')}{' '}
            <Link
              to="/auth/login"
              className="text-brand-ink hover:text-brand-ink/80 font-medium transition-colors"
            >
              {t('register.signIn')}
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}

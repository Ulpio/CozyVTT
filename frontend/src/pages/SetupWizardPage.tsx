// ============================================
// Setup Wizard Page
// First-time setup for CozyVTT installation
// Multi-step wizard with form validation
// ============================================

import { useTranslation } from 'react-i18next';
import { useState, useEffect, FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { motion, AnimatePresence } from 'framer-motion';
import { useMotionExit } from '@/utils/motion';
import { Shield, Settings, CheckCircle, ArrowRight, ArrowLeft, Loader2 } from 'lucide-react';
import { useTheme } from '@/contexts/ThemeContext';
import { setupService } from '@/services/setup.service';
import { useAuth } from '@/contexts/AuthContext';
import {
  isValidEmail,
  isStrongPassword,
  getPasswordStrength,
  type PasswordStrength,
} from '@/utils/validation';
import Button from '@/components/ui/Button';
import PasswordStrengthIndicator from '@/components/PasswordStrengthIndicator';
import { apiErrorMessage, apiErrorStatus, apiErrorText, errorSummary } from '@/utils/errors';
import { DISPLAY_NAME_MIN_LENGTH, DISPLAY_NAME_MAX_LENGTH } from '@/constants/accountLimits';

// ============================================
// Types
// ============================================

interface AdminAccountData {
  email: string;
  password: string;
  confirmPassword: string;
  displayName: string;
}

interface SystemConfigData {
  instanceName: string;
  enableRegistration: boolean;
}

// ============================================
// Main Component
// ============================================

export default function SetupWizardPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { adoptSession } = useAuth();
  const { mascotUrl } = useTheme();

  // Step management
  const [currentStep, setCurrentStep] = useState(1);
  const stepExit = useMotionExit({ opacity: 0, x: -20 });
  const totalSteps = 4;

  // Form data
  const [adminData, setAdminData] = useState<AdminAccountData>({
    email: '',
    password: '',
    confirmPassword: '',
    displayName: '',
  });

  const [systemConfig, setSystemConfig] = useState<SystemConfigData>({
    instanceName: 'QuestForge VTT',
    enableRegistration: false,
  });

  // The one-time token the backend printed in its log at start (or the
  // SETUP_TOKEN value in .env). The server refuses the wizard without it, so
  // a stranger who reaches a fresh instance first cannot become its admin.
  const [setupToken, setSetupToken] = useState('');

  // UI state
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Guard: the wizard is only for a brand-new install. If setup is already
  // complete (an existing install or a container update), never show the form —
  // bounce to the landing page. POST /api/setup/init also rejects
  // re-initialization server-side; this keeps the URL from exposing the wizard.
  const [checkingStatus, setCheckingStatus] = useState(true);

  // Each step starts at its top. The steps differ in height, so the page kept
  // the scroll of a long step and could open the next one scrolled past its
  // fields, showing only empty space and the Next button.
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [currentStep]);

  useEffect(() => {
    let cancelled = false;
    setupService.checkSetupStatus()
      .then((status) => {
        if (cancelled) return;
        if (!status.needsSetup) {
          navigate('/', { replace: true });
        } else {
          setCheckingStatus(false);
        }
      })
      // On a failed check, allow the wizard through — the backend still guards
      // against double-initialization, so this can't corrupt an existing install.
      .catch(() => { if (!cancelled) setCheckingStatus(false); });
    return () => { cancelled = true; };
  }, [navigate]);

  // Password strength
  const passwordStrength = adminData.password
    ? getPasswordStrength(adminData.password)
    : null;

  // ============================================
  // Validation
  // ============================================

  const validateStep2 = (): boolean => {
    const errors: Record<string, string> = {};

    // Setup token
    if (!setupToken.trim()) {
      errors.setupToken = t('setup.tokenRequired');
    }

    // Display name
    if (adminData.displayName.trim().length < DISPLAY_NAME_MIN_LENGTH) {
      errors.displayName = t('accountForm.nameRequired');
    } else if (adminData.displayName.trim().length > DISPLAY_NAME_MAX_LENGTH) {
      errors.displayName = t('accountForm.nameTooLong', { max: DISPLAY_NAME_MAX_LENGTH });
    }

    // Email
    if (!adminData.email) {
      errors.email = t('accountForm.emailRequired');
    } else if (!isValidEmail(adminData.email)) {
      errors.email = t('accountForm.emailInvalid');
    }

    // Password
    if (!adminData.password) {
      errors.password = t('accountForm.passwordRequired');
    } else if (!isStrongPassword(adminData.password)) {
      errors.password =
        t('accountForm.passwordRules');
    }

    // Confirm password
    if (!adminData.confirmPassword) {
      errors.confirmPassword = t('accountForm.confirmRequired');
    } else if (adminData.password !== adminData.confirmPassword) {
      errors.confirmPassword = t('accountForm.mismatch');
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const validateStep3 = (): boolean => {
    const errors: Record<string, string> = {};

    if (!systemConfig.instanceName) {
      errors.instanceName = t('setup.instanceRequired');
    } else if (systemConfig.instanceName.length < 2) {
      errors.instanceName = t('setup.instanceShort');
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  // ============================================
  // Navigation
  // ============================================

  const handleNext = () => {
    setError(null);
    setFieldErrors({});

    // Validate current step
    if (currentStep === 2 && !validateStep2()) {
      return;
    }
    if (currentStep === 3 && !validateStep3()) {
      return;
    }

    if (currentStep < totalSteps) {
      setCurrentStep(currentStep + 1);
    }
  };

  const handleBack = () => {
    setError(null);
    setFieldErrors({});
    if (currentStep > 1) {
      setCurrentStep(currentStep - 1);
    }
  };

  // ============================================
  // Submit
  // ============================================

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      // Call setup initialization endpoint.
      //
      // The system configuration step travels with the admin's details: it was
      // collected and shown back on the review screen but never sent, so every
      // instance came up with the defaults no matter what was chosen.
      const { user } = await setupService.initializeSetup({
        setupToken: setupToken.trim(),
        email: adminData.email,
        password: adminData.password,
        displayName: adminData.displayName,
        instanceName: systemConfig.instanceName,
        allowRegistration: systemConfig.enableRegistration,
      });

      // Take up the session the server just created. `refreshUser()` cannot do
      // this — it returns early while the context still thinks nobody is signed
      // in, which is exactly the state we are in here, so the navigation below
      // used to hit the route guard and bounce the new admin to the login page.
      adoptSession(user);

      // Redirect to dashboard
      navigate('/dashboard');
    } catch (err) {
      console.error('Setup error:', errorSummary(err));

      const serverError = apiErrorText(err);
      if (serverError) {
        setError(apiErrorMessage(err) || serverError);
      } else if (apiErrorStatus(err) === 400) {
        setError(t('setup.alreadyDone'));
      } else {
        setError(t('setup.failed'));
      }
    } finally {
      setLoading(false);
    }
  };

  // ============================================
  // Render Steps
  // ============================================

  const renderStep = () => {
    switch (currentStep) {
      case 1:
        return <Step1Welcome />;
      case 2:
        return (
          <Step2AdminAccount
            data={adminData}
            setData={setAdminData}
            setupToken={setupToken}
            setSetupToken={setSetupToken}
            fieldErrors={fieldErrors}
            passwordStrength={passwordStrength}
          />
        );
      case 3:
        return (
          <Step3SystemConfig
            data={systemConfig}
            setData={setSystemConfig}
            fieldErrors={fieldErrors}
          />
        );
      case 4:
        return <Step4Review adminData={adminData} systemConfig={systemConfig} />;
      default:
        return null;
    }
  };

  // ============================================
  // Main Render
  // ============================================

  // Don't flash the wizard while we confirm this is actually a fresh install.
  if (checkingStatus) {
    return (
      <div
        className="min-h-page flex items-center justify-center bg-linear-to-br/srgb from-soft-cream via-parchment to-warm-amber/20"
        aria-live="polite"
        aria-label={t('setup.checking')}
      >
        <Loader2 className="w-8 h-8 text-brand-ink animate-spin" aria-hidden="true" />
      </div>
    );
  }

  return (
    <div className="min-h-page flex items-center justify-center bg-linear-to-br/srgb from-soft-cream via-parchment to-warm-amber/20 px-4 py-8">
      <div className="glass-panel max-w-3xl w-full p-8 space-y-6">
        {/* Header */}
        <div className="text-center">
          <div className="flex justify-center mb-4">
            <img src={mascotUrl} alt="QuestForge VTT" className="w-20 h-20 object-contain animate-pulse-soft" />
          </div>
          <h1 className="text-4xl font-bold text-brand-ink font-heading">
            {t('setup.title')}
          </h1>
          <p className="mt-2 text-warm-gray">
            {t('setup.subtitle')}
          </p>
        </div>

        {/* Progress Indicator */}
        <div className="flex items-center justify-center gap-2">
          {[1, 2, 3, 4].map((step) => (
            <div
              key={step}
              className={`h-2 rounded-full transition-all ${
                step === currentStep
                  ? 'w-12 bg-warm-amber'
                  : step < currentStep
                  ? 'w-8 bg-moss-green'
                  : 'w-8 bg-warm-gray/20'
              }`}
            />
          ))}
        </div>

        {/* Error Alert */}
        {error && (
          <div className="bg-spirit-red/10 border border-spirit-red/30 rounded-lg p-4">
            <p className="text-sm text-danger-ink font-medium">{error}</p>
          </div>
        )}

        {/* Step Content */}
        <AnimatePresence mode="wait">
          <motion.div
            key={currentStep}
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={stepExit}
            transition={{ duration: 0.3 }}
          >
            {renderStep()}
          </motion.div>
        </AnimatePresence>

        {/* Navigation Buttons */}
        <div className="flex items-center justify-between pt-6 border-t border-warm-gray/20">
          <Button
            type="button"
            onClick={handleBack}
            disabled={currentStep === 1 || loading}
            variant="secondary" className={`flex items-center gap-2 ${
            currentStep === 1 ? 'invisible' : ''
            }`}
          >
            <ArrowLeft className="w-4 h-4" />
            {t('setup.back')}
          </Button>

          {currentStep < totalSteps ? (
            <Button
              type="button"
              onClick={handleNext}
              disabled={loading}
              className="flex items-center gap-2"
            >
              {t('setup.next')}
              <ArrowRight className="w-4 h-4" />
            </Button>
          ) : (
            <form onSubmit={handleSubmit} className="inline">
              <Button
                type="submit"
                disabled={loading}
                className="flex items-center gap-2"
              >
                {loading ? (
                  <>
                    <svg
                      className="animate-spin h-4 w-4"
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
                    {t('setup.completing')}
                  </>
                ) : (
                  <>
                    {t('setup.complete')}
                    <CheckCircle className="w-4 h-4" />
                  </>
                )}
              </Button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================================
// Step 1: Welcome
// ============================================

function Step1Welcome() {
  const { t } = useTranslation();
  return (
    <div className="space-y-6 text-center">
      <div className="flex justify-center gap-4">
        <Shield className="w-12 h-12 text-spirit-ink" />
        <Settings className="w-12 h-12 text-brand-ink" />
      </div>

      <div>
        <h2 className="text-2xl font-bold text-brand-ink mb-3">
          {t('setup.welcome')}
        </h2>
        <p className="text-stone-gray max-w-xl mx-auto">
          {t('setup.welcomeBody')}
        </p>
      </div>

      <div className="glass-panel p-6 text-left space-y-4 bg-warm-amber/5">
        <h3 className="font-semibold text-brand-ink">{t('setup.willSetUp')}</h3>
        <ul className="space-y-2 text-sm text-stone-gray">
          <li className="flex items-start gap-2">
            <CheckCircle className="w-5 h-5 text-brand-ink shrink-0 mt-0.5" />
            <span>{t('setup.stepAccount')}</span>
          </li>
          <li className="flex items-start gap-2">
            <CheckCircle className="w-5 h-5 text-brand-ink shrink-0 mt-0.5" />
            <span>{t('setup.stepSystem')}</span>
          </li>
          <li className="flex items-start gap-2">
            <CheckCircle className="w-5 h-5 text-brand-ink shrink-0 mt-0.5" />
            <span>{t('setup.stepFinish')}</span>
          </li>
        </ul>
      </div>

      <p className="text-sm text-warm-gray">
        {t('setup.duration')}
      </p>
    </div>
  );
}

// ============================================
// Step 2: Admin Account
// ============================================

interface Step2Props {
  data: AdminAccountData;
  setData: (data: AdminAccountData) => void;
  setupToken: string;
  setSetupToken: (token: string) => void;
  fieldErrors: Record<string, string>;
  passwordStrength: PasswordStrength | null;
}

function Step2AdminAccount({ data, setData, setupToken, setSetupToken, fieldErrors, passwordStrength }: Step2Props) {
  const { t } = useTranslation();
  return (
    <div className="space-y-6">
      <div className="text-center">
        <h2 className="text-2xl font-bold text-brand-ink mb-2">
          {t('setup.accountTitle')}
        </h2>
        <p className="text-sm text-stone-gray">
          {t('setup.accountHint')}
        </p>
      </div>

      <div className="space-y-4">
        {/* Setup token */}
        <div className="glass-panel p-4 bg-warm-amber/5">
          <label htmlFor="setupToken" className="block text-sm font-medium text-brand-ink mb-1">
            {t('setup.token')}
          </label>
          <input
            id="setupToken"
            type="text"
            value={setupToken}
            onChange={(e) => setSetupToken(e.target.value)}
            className={`input-cozy w-full font-mono ${
              fieldErrors.setupToken ? 'border-spirit-red' : ''
            }`}
            placeholder={t('setup.tokenPlaceholder')}
            autoComplete="off"
            spellCheck={false}
          />
          <p className="mt-1 text-xs text-stone-gray">
            {t('setup.tokenLead')}{' '}<code className="font-mono">docker compose logs backend</code>{' '}{t('setup.tokenTail')}
          </p>
          {fieldErrors.setupToken && (
            <p className="mt-1 text-xs text-danger-ink">{fieldErrors.setupToken}</p>
          )}
        </div>

        {/* Display Name */}
        <div>
          <label htmlFor="displayName" className="block text-sm font-medium text-brand-ink mb-1">
            {t('accountForm.displayName')}
          </label>
          <input
            id="displayName"
            type="text"
            value={data.displayName}
            onChange={(e) => setData({ ...data, displayName: e.target.value })}
            className={`input-cozy w-full ${
              fieldErrors.displayName ? 'border-spirit-red' : ''
            }`}
            placeholder={t('accountForm.namePlaceholder')}
            maxLength={DISPLAY_NAME_MAX_LENGTH}
          />
          {fieldErrors.displayName && (
            <p className="mt-1 text-xs text-danger-ink">{fieldErrors.displayName}</p>
          )}
        </div>

        {/* Email */}
        <div>
          <label htmlFor="email" className="block text-sm font-medium text-brand-ink mb-1">
            {t('setup.emailAddress')}
          </label>
          <input
            id="email"
            type="email"
            value={data.email}
            onChange={(e) => setData({ ...data, email: e.target.value })}
            className={`input-cozy w-full ${
              fieldErrors.email ? 'border-spirit-red' : ''
            }`}
            placeholder="admin@example.com"
          />
          {fieldErrors.email && (
            <p className="mt-1 text-xs text-danger-ink">{fieldErrors.email}</p>
          )}
        </div>

        {/* Password */}
        <div>
          <label htmlFor="password" className="block text-sm font-medium text-brand-ink mb-1">
            {t('accountForm.password')}
          </label>
          <input
            id="password"
            type="password"
            value={data.password}
            onChange={(e) => setData({ ...data, password: e.target.value })}
            className={`input-cozy w-full ${
              fieldErrors.password ? 'border-spirit-red' : ''
            }`}
            placeholder={t('accountForm.passwordPlaceholder')}
          />
          {fieldErrors.password && (
            <p className="mt-1 text-xs text-danger-ink">{fieldErrors.password}</p>
          )}

          <PasswordStrengthIndicator password={data.password} strength={passwordStrength} />
        </div>

        {/* Confirm Password */}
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
            value={data.confirmPassword}
            onChange={(e) => setData({ ...data, confirmPassword: e.target.value })}
            className={`input-cozy w-full ${
              fieldErrors.confirmPassword ? 'border-spirit-red' : ''
            }`}
            placeholder={t('accountForm.confirmPlaceholder')}
          />
          {fieldErrors.confirmPassword && (
            <p className="mt-1 text-xs text-danger-ink">{fieldErrors.confirmPassword}</p>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================================
// Step 3: System Configuration
// ============================================

interface Step3Props {
  data: SystemConfigData;
  setData: (data: SystemConfigData) => void;
  fieldErrors: Record<string, string>;
}

function Step3SystemConfig({ data, setData, fieldErrors }: Step3Props) {
  const { t } = useTranslation();
  return (
    <div className="space-y-6">
      <div className="text-center">
        <h2 className="text-2xl font-bold text-brand-ink mb-2">
          {t('setup.systemTitle')}
        </h2>
        <p className="text-sm text-stone-gray">
          {t('setup.systemHint')}
        </p>
      </div>

      <div className="space-y-4">
        {/* Instance Name */}
        <div>
          <label
            htmlFor="instanceName"
            className="block text-sm font-medium text-brand-ink mb-1"
          >
            {t('setup.instanceName')}
          </label>
          <input
            id="instanceName"
            type="text"
            value={data.instanceName}
            onChange={(e) => setData({ ...data, instanceName: e.target.value })}
            className={`input-cozy w-full ${
              fieldErrors.instanceName ? 'border-spirit-red' : ''
            }`}
            placeholder="QuestForge VTT"
          />
          <p className="mt-1 text-xs text-warm-gray">
            {t('setup.instanceHint')}
          </p>
          {fieldErrors.instanceName && (
            <p className="mt-1 text-xs text-danger-ink">{fieldErrors.instanceName}</p>
          )}
        </div>

        {/* Enable Registration */}
        <div className="glass-panel p-4 bg-warm-amber/5">
          <div className="flex items-start gap-3">
            <input
              id="enableRegistration"
              type="checkbox"
              checked={data.enableRegistration}
              onChange={(e) =>
                setData({ ...data, enableRegistration: e.target.checked })
              }
              className="mt-1 h-4 w-4 text-accent-ink focus:ring-warm-amber border-warm-gray/30 rounded-sm"
            />
            <div className="flex-1">
              <label
                htmlFor="enableRegistration"
                className="block text-sm font-medium text-brand-ink cursor-pointer"
              >
                {t('setup.openRegistration')}
              </label>
              <p className="mt-1 text-xs text-stone-gray">
                {t('setup.openRegistrationHint')}
              </p>
              <p className="mt-2 text-xs text-accent-ink font-medium">
                {t('setup.keepClosed')}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================
// Step 4: Review
// ============================================

interface Step4Props {
  adminData: AdminAccountData;
  systemConfig: SystemConfigData;
}

function Step4Review({ adminData, systemConfig }: Step4Props) {
  const { t } = useTranslation();
  return (
    <div className="space-y-6">
      <div className="text-center">
        <h2 className="text-2xl font-bold text-brand-ink mb-2">
          {t('setup.reviewTitle')}
        </h2>
        <p className="text-sm text-stone-gray">
          {t('setup.reviewHint')}
        </p>
      </div>

      <div className="space-y-4">
        {/* Admin Account */}
        <div className="glass-panel p-4 bg-moss-green/5">
          <h3 className="font-semibold text-brand-ink mb-3 flex items-center gap-2">
            <Shield className="w-5 h-5" />
            {t('setup.adminAccount')}
          </h3>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between">
              <dt className="text-warm-gray">{t('setup.nameLine')}</dt>
              <dd className="text-brand-ink font-medium">{adminData.displayName}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-warm-gray">{t('setup.emailLine')}</dt>
              <dd className="text-brand-ink font-medium">{adminData.email}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-warm-gray">{t('setup.passwordLine')}</dt>
              <dd className="text-stone-gray">••••••••••••</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-warm-gray">{t('setup.tokenLine')}</dt>
              <dd className="text-stone-gray">{t('setup.entered')}</dd>
            </div>
          </dl>
        </div>

        {/* System Configuration */}
        <div className="glass-panel p-4 bg-warm-amber/5">
          <h3 className="font-semibold text-brand-ink mb-3 flex items-center gap-2">
            <Settings className="w-5 h-5" />
            {t('setup.systemTitle')}
          </h3>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between">
              <dt className="text-warm-gray">{t('setup.instanceLine')}</dt>
              <dd className="text-brand-ink font-medium">{systemConfig.instanceName}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-warm-gray">{t('setup.registrationLine')}</dt>
              <dd
                className={`font-medium ${
                  systemConfig.enableRegistration ? 'text-accent-ink' : 'text-stone-gray'
                }`}
              >
                {systemConfig.enableRegistration ? t('setup.enabled') : t('setup.disabled')}
              </dd>
            </div>
          </dl>
        </div>

        {/* Confirmation Message */}
        <div className="glass-panel p-4 border-2 border-moss-green/30">
          <p className="text-sm text-stone-gray text-center">
            {t('setup.finishLead')}{' '}<span className="font-medium text-brand-ink">{t('setup.complete')}</span>{' '}{t('setup.finishTail')}
          </p>
        </div>
      </div>
    </div>
  );
}

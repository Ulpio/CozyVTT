// ============================================
// AdminPage
//
// Platform administration — Admin role only.
// Protected by ProtectedRoute requireRole={PlatformRole.ADMIN} in App.tsx.
//
// Tabs: Dashboard | Users | Settings | Activity
// ============================================

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useDebounce } from '@/hooks/useDebounce';
import { useAssetDelete } from '@/hooks/useAssetDelete';
import { useLiveConnectionCheck } from '@/hooks/useLiveConnectionCheck';
import { useNavigate } from 'react-router';
import {
  Users,
  Settings,
  Activity,
  BarChart3,
  ChevronLeft,
  Copy,
  Check,
  Loader2,
  Trash2,
  RefreshCw,
  Search,
  Shield,
  Database,
  FolderOpen,
  CalendarDays,
  UserPlus,
  Wifi,
  Clock,
  X,
  BookUser,
  Download,
  HardDrive,
  Mail,
  AlertCircle,
  Layers,
  Globe,
  FileText,
  User as UserIcon,
  MapPin,
  FileAudio,
  Image as ImageIcon,
  ArrowRightLeft,
  ChevronRight,
  Upload,
  RotateCcw,
  Palette,
  LockOpen,
  BookMarked,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { copyText } from '@/utils/clipboard';
import { adminService } from '@/services/admin.service';
import type {
  User,
  AdminListedUser,
  SystemStats,
  AdminHealth,
  AdminSystemSettings,
  AdminActivityData,
  AdminOnlineUser,
  AdminSystemLog,
  AdminServerConfig,
  ServerUploadLimits,
  AdminBackup,
  Asset,
  Campaign,
  DeletionBlocker,
} from '@/types';
import { PlatformRole, AssetType, AssetScope } from '@/types';
import { api, type RestoreReply } from '@/services/api';
import { useTheme } from '@/contexts/ThemeContext';
import {
  PRESET_THEMES,
  FONT_OPTIONS,
  applyThemeColors,
  applyFont,
} from '@/themes';
import ThemePicker from '@/components/appearance/ThemePicker';
import TableSkeleton from '@/components/skeletons/TableSkeleton';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import Button from '@/components/ui/Button';
import { apiErrorMessage, apiErrorStatus, apiDeletionBlockers } from '@/utils/errors';
import Modal from '@/components/ui/Modal';
import { ScrollChevrons, scrollFade, useScrollMore } from '@/components/ui/ScrollCue';
import { cn } from '@/utils/cn';
import { assetScopeLabel } from '@/utils/assetUrl';
import DeletionBlockers from '@/components/admin/DeletionBlockers';
import OrphanedFilesPanel from '@/components/admin/OrphanedFilesPanel';
import CompendiumPanel from '@/components/admin/CompendiumPanel';
import { Trans, useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import { LogActor, LogChanges } from '@/components/admin/AdminLogDetails';
import {
  formatDate as formatDay,
  formatDuration,
  formatFileSize,
  formatRelativeTime,
  formatTimeOfDay,
  type FileSizeOptions,
} from '@/utils/format';
import { serverText } from '@/utils/serverText';
import { tabKeyTarget } from '@/utils/tabKeys';

/** The four colours the appearance form edits. */
interface AppearanceColors {
  primary: string;
  accent: string;
  background: string;
  text: string;
}

// ============================================
// Helpers
// ============================================

/** How long a new backup's warning that the restore would refuse it stays up: long enough to read. */
const BACKUP_WARNING_MS = 20_000;

/** How the Admin Panel writes a size: "512.0 B", "1.5 KB", up to TB. */
const ADMIN_SIZES: FileSizeOptions = { byteDecimals: 1, largest: 'TB' };

/**
 * Body size a reverse proxy must accept: the largest upload limit plus a few MB
 * of multipart overhead (mirrors UPLOAD_OVERHEAD_BYTES in the backend).
 */
function requiredProxyBodyMB(uploadLimits: ServerUploadLimits): number {
  const largest = Math.max(...Object.values(uploadLimits));
  return Math.ceil((largest + 5 * 1024 * 1024) / (1024 * 1024));
}

function formatDate(dateStr: string | null): string {
  return dateStr ? formatDay(dateStr) : '\u2014';
}

/**
 * Scroll a strip that scrolls sideways, as the row of tabs does on a narrow
 * screen, just far enough to show `item` inside its padding. Only the strip
 * moves: scrollIntoView would scroll the page too.
 */
function keepInStrip(strip: HTMLElement, item: HTMLElement) {
  const style = getComputedStyle(strip);
  const box = strip.getBoundingClientRect();
  const left = box.left + (parseFloat(style.paddingLeft) || 0);
  const right = box.right - (parseFloat(style.paddingRight) || 0);
  const shown = item.getBoundingClientRect();
  if (shown.left < left) strip.scrollLeft -= left - shown.left;
  else if (shown.right > right) strip.scrollLeft += shown.right - right;
}

/** The time of day a sign-in lock ends, as the user list shows it. */
function formatLockTime(dateStr: string): string {
  return formatTimeOfDay(dateStr);
}

function formatExpiry(dateStr: string | null): string {
  if (!dateStr) return '\u2014';
  const diff = new Date(dateStr).getTime() - Date.now();
  if (diff <= 0) return i18n.t('admin.expiry.expired');
  const minutes = Math.floor(diff / 60000);
  if (minutes < 60) return i18n.t('admin.expiry.minutes', { minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return i18n.t('admin.expiry.hours', { hours, minutes: minutes % 60 });
  return formatTimeOfDay(dateStr);
}

const LOG_LEVEL_COLORS: Record<string, string> = {
  INFO: 'bg-info/10 text-info-ink',
  WARNING: 'bg-warning/10 text-warning-ink',
  ERROR: 'bg-danger/10 text-danger-ink',
  CRITICAL: 'bg-danger/15 text-danger-ink font-bold',
};

type Tab = 'dashboard' | 'users' | 'settings' | 'appearance' | 'activity' | 'backups' | 'assets' | 'compendium';

// ============================================
// AdminPage
// ============================================

export default function AdminPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { showToast } = useToast();

  const [activeTab, setActiveTab] = useState<Tab>('dashboard');

  // The open tab stays in view in a row of tabs scrolled sideways, however
  // it was opened (Assets also opens from a link in Delete User).
  const tabStripRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const strip = tabStripRef.current;
    const tab = strip?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (strip && tab) keepInStrip(strip, tab);
  }, [activeTab]);

  // Which ends of the row have tabs past them, as it scrolls or resizes.
  const { ref: tabStripCue, more: tabStripMore } = useScrollMore(tabStripRef);

  // ---- Dashboard ----
  const [stats, setStats] = useState<SystemStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [statsError, setStatsError] = useState('');
  // What the server says about itself, for the status card; when it could
  // not be asked, whether the request reached the server at all.
  const [health, setHealth] = useState<AdminHealth | null>(null);
  const [healthFailed, setHealthFailed] = useState<{ reachedServer: boolean } | null>(null);
  // Counts the answers, so the card checks live connections after each one:
  // a check open while the server counts them would be counted.
  const [healthAnswers, setHealthAnswers] = useState(0);

  // ---- Users ----
  const [users, setUsers] = useState<AdminListedUser[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersError, setUsersError] = useState('');
  const [userSearch, setUserSearch] = useState('');
  const debouncedUserSearch = useDebounce(userSearch, 250);

  // Delete flow
  const [deletingUser, setDeletingUser] = useState<User | null>(null);
  const [deleteEmail, setDeleteEmail] = useState('');
  const [deleteError, setDeleteError] = useState('');
  // Campaigns the user runs, which the server says must be handed over or deleted first.
  const [deleteBlockers, setDeleteBlockers] = useState<DeletionBlocker[]>([]);
  const [isDeleting, setIsDeleting] = useState(false);

  // Reset password flow
  const [resetTarget, setResetTarget] = useState<User | null>(null);
  const [tempPassword, setTempPassword] = useState('');
  const [isResetting, setIsResetting] = useState(false);
  const [resetError, setResetError] = useState('');
  const [isSendingResetLink, setIsSendingResetLink] = useState(false);
  const [resetLinkSent, setResetLinkSent] = useState(false);
  const [resetLinkError, setResetLinkError] = useState('');
  const [copied, setCopied] = useState(false);

  // Role change
  const [roleChangingId, setRoleChangingId] = useState<string | null>(null);
  // The user whose role chip was clicked, until the change is confirmed or cancelled.
  const [roleChangeTarget, setRoleChangeTarget] = useState<User | null>(null);

  // Create user modal
  const [createUserOpen, setCreateUserOpen] = useState(false);
  const [createUserForm, setCreateUserForm] = useState({ email: '', displayName: '', platformRole: 'USER' });
  const [creatingUser, setCreatingUser] = useState(false);
  const [createUserError, setCreateUserError] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserPasswordCopied, setNewUserPasswordCopied] = useState(false);
  // 'create' generates a temporary password; 'invite' emails a set-password link
  const [createUserMode, setCreateUserMode] = useState<'create' | 'invite'>('create');
  // Success message shown after an invite or an emailed create
  const [createUserSuccess, setCreateUserSuccess] = useState('');
  const [resendingInviteId, setResendingInviteId] = useState<string | null>(null);
  const [resendInviteResult, setResendInviteResult] = useState<{ id: string; message: string } | null>(null);

  // MFA reset per-row (inline confirm)
  const [resetMfaConfirmId, setResetMfaConfirmId] = useState<string | null>(null);
  const [isResettingMfa, setIsResettingMfa] = useState(false);
  const [resetMfaError, setResetMfaError] = useState('');

  // User approval
  const [approvingUserId, setApprovingUserId] = useState<string | null>(null);

  // Clearing a sign-in lock, after the confirmation
  const [lockToClear, setLockToClear] = useState<AdminListedUser | null>(null);
  const [clearingLock, setClearingLock] = useState(false);

  // ---- Settings ----
  const [settings, setSettings] = useState<AdminSystemSettings | null>(null);
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [settingsForm, setSettingsForm] = useState({
    instanceName: '',
    allowRegistration: false,
    requireAdminApproval: true,
  });
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsError, setSettingsError] = useState('');
  // Why the settings could not be loaded. Until they are, the Settings and
  // Appearance tabs show this and Retry, never a form: one filled with
  // placeholders would save them over the real settings.
  const [settingsLoadError, setSettingsLoadError] = useState('');

  // ---- Appearance ----
  const { refreshAppearance } = useTheme();
  const [appearanceForm, setAppearanceForm] = useState<{
    themeId: string;
    fontId: string;
    customColors: AppearanceColors;
  }>({
    themeId: 'cozy-default',
    fontId: 'default',
    customColors: {
      primary: '#4A5D4E',
      accent: '#D4A574',
      background: '#FFF9E6',
      text: '#1F2937',
    },
  });
  const [appearanceSaving, setAppearanceSaving] = useState(false);
  const [appearanceError, setAppearanceError] = useState('');

  // ---- Server Config (read-only) ----
  const [serverConfig, setServerConfig] = useState<AdminServerConfig | null>(null);
  const [configLoading, setConfigLoading] = useState(false);
  const [smtpTesting, setSmtpTesting] = useState(false);
  const [smtpTestResult, setSmtpTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  // ---- Backups ----
  const [backups, setBackups] = useState<AdminBackup[]>([]);
  const [backupsLoading, setBackupsLoading] = useState(false);
  const [backupsError, setBackupsError] = useState('');
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [backupCreateError, setBackupCreateError] = useState('');
  const [deletingBackupFile, setDeletingBackupFile] = useState<string | null>(null);
  // The backup whose bin was clicked, until the delete is confirmed or cancelled.
  const [backupToDelete, setBackupToDelete] = useState<string | null>(null);
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [showRestoreConfirm, setShowRestoreConfirm] = useState(false);
  const [restoreError, setRestoreError] = useState('');
  const [restoreResult, setRestoreResult] = useState<RestoreReply | null>(null);
  const restoreInputRef = useRef<HTMLInputElement>(null);

  // ---- Activity ----
  const [activity, setActivity] = useState<AdminActivityData | null>(null);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityError, setActivityError] = useState('');

  // ---- Admin Assets ----
  const [adminAssets, setAdminAssets] = useState<Asset[]>([]);
  const [adminAssetsLoading, setAdminAssetsLoading] = useState(false);
  const [adminAssetsError, setAdminAssetsError] = useState('');
  const [adminAssetsTotal, setAdminAssetsTotal] = useState(0);
  const [adminAssetsTotalPages, setAdminAssetsTotalPages] = useState(0);
  const [adminAssetsPage, setAdminAssetsPage] = useState(1);
  const [adminAssetsScope, setAdminAssetsScope] = useState('');
  const [adminAssetsType, setAdminAssetsType] = useState('');
  // 'none': only assets whose uploader's account was deleted.
  const [adminAssetsOwner, setAdminAssetsOwner] = useState('');
  const [adminAssetsSearch, setAdminAssetsSearch] = useState('');
  const debouncedAdminAssetsSearch = useDebounce(adminAssetsSearch, 300);
  const [adminCampaigns, setAdminCampaigns] = useState<Campaign[]>([]);
  // Which asset list request is the newest: an older answer is ignored.
  const adminAssetsRequestRef = useRef(0);
  // Per-row scope change: if set, this asset's row shows the campaign picker
  const [assetScopePicker, setAssetScopePicker] = useState<{ assetId: string; campaignId: string } | null>(null);
  const [assetScopeChanging, setAssetScopeChanging] = useState<string | null>(null);
  const [assetDeleting, setAssetDeleting] = useState<string | null>(null);
  // The asset whose bin was clicked, until the delete is confirmed or cancelled.
  const [assetToDelete, setAssetToDelete] = useState<Asset | null>(null);

  // ---- Global Asset Manager toggle ----
  const [togglingGlobalAssets, setTogglingGlobalAssets] = useState<string | null>(null);
  const [togglingTemplateEditor, setTogglingTemplateEditor] = useState<string | null>(null);

  // ---- Delete user — asset warning ----
  const [deletingUserAssetCount, setDeletingUserAssetCount] = useState<number>(0);
  const [loadingDeleteWarning, setLoadingDeleteWarning] = useState<string | null>(null);

  // ============================================
  // Data loaders
  // ============================================

  const loadHealth = useCallback(async () => {
    try {
      setHealth(await adminService.getHealth());
      setHealthFailed(null);
    } catch (err: unknown) {
      setHealth(null);
      setHealthFailed({ reachedServer: apiErrorStatus(err) !== undefined });
    } finally {
      setHealthAnswers((answers) => answers + 1);
    }
  }, []);

  const loadStats = useCallback(async () => {
    setStatsLoading(true);
    setStatsError('');
    void loadHealth();
    try {
      setStats(await adminService.getStats());
    } catch (err: unknown) {
      setStatsError(apiErrorMessage(err) ?? (err instanceof Error ? serverText(err.message) : t('admin.fail.stats')));
    } finally {
      setStatsLoading(false);
    }
  }, [loadHealth, t]);

  const loadUsers = useCallback(async () => {
    setUsersLoading(true);
    setUsersError('');
    try {
      setUsers(await adminService.getUsers());
    } catch (err: unknown) {
      setUsersError(err instanceof Error ? serverText(err.message) : t('admin.fail.users'));
    } finally {
      setUsersLoading(false);
    }
  }, [t]);

  const loadSettings = useCallback(async () => {
    setSettingsLoading(true);
    setSettingsLoadError('');
    try {
      setSettings(await adminService.getSettings());
    } catch (err: unknown) {
      setSettingsLoadError(apiErrorMessage(err) ?? t('admin.fail.settings'));
    } finally {
      setSettingsLoading(false);
    }
  }, [t]);

  const loadServerConfig = useCallback(async () => {
    setConfigLoading(true);
    try {
      setServerConfig(await adminService.getConfig());
    } catch {
      // non-fatal — config panel just won't show
    } finally {
      setConfigLoading(false);
    }
  }, []);

  const loadBackups = useCallback(async () => {
    setBackupsLoading(true);
    setBackupsError('');
    try {
      setBackups(await adminService.listBackups());
    } catch (err: unknown) {
      setBackupsError(apiErrorMessage(err) ?? t('admin.fail.backups'));
    } finally {
      setBackupsLoading(false);
    }
  }, [t]);

  const loadActivity = useCallback(async () => {
    setActivityLoading(true);
    setActivityError('');
    try {
      setActivity(await adminService.getActivity());
    } catch (err: unknown) {
      setActivityError(err instanceof Error ? serverText(err.message) : t('admin.fail.activity'));
    } finally {
      setActivityLoading(false);
    }
  }, [t]);

  const loadAdminAssets = useCallback(async (
    page: number,
    scope: string,
    type: string,
    search: string,
    owner: string,
  ) => {
    const request = ++adminAssetsRequestRef.current;
    setAdminAssetsLoading(true);
    setAdminAssetsError('');
    try {
      const resp = await api.listAssets({
        page,
        limit: 25,
        scope: scope || undefined,
        type: type || undefined,
        search: search || undefined,
        uploadedBy: owner || undefined,
      });
      if (request !== adminAssetsRequestRef.current) return;
      setAdminAssets(resp.assets);
      setAdminAssetsTotal(resp.pagination.total);
      setAdminAssetsTotalPages(resp.pagination.totalPages);
    } catch (err: unknown) {
      if (request !== adminAssetsRequestRef.current) return;
      setAdminAssetsError(apiErrorMessage(err) ?? (err instanceof Error ? serverText(err.message) : t('admin.fail.assets')));
    } finally {
      if (request === adminAssetsRequestRef.current) setAdminAssetsLoading(false);
    }
  }, [t]);

  const loadAdminCampaigns = useCallback(async () => {
    try {
      const { campaigns } = await api.adminListAllCampaigns();
      setAdminCampaigns(campaigns);
    } catch {
      // non-fatal
    }
  }, []);

  // Populate forms when settings load
  useEffect(() => {
    if (settings) {
      setSettingsForm({
        instanceName: settings.instanceName,
        allowRegistration: settings.allowRegistration,
        requireAdminApproval: settings.requireAdminApproval,
      });
      setAppearanceForm({
        themeId: settings.themeId || 'cozy-default',
        fontId: settings.fontId || 'default',
        customColors: (settings.customThemeColors as AppearanceColors | null) || {
          primary: '#4A5D4E',
          accent: '#D4A574',
          background: '#FFF9E6',
          text: '#1F2937',
        },
      });
    }
  }, [settings]);

  // Lazy-load per tab
  useEffect(() => {
    if (activeTab === 'dashboard' && !stats && !statsLoading) loadStats();
    if (activeTab === 'users' && users.length === 0 && !usersLoading) loadUsers();
    // The Users tab needs smtp.configured to decide whether inviting is possible
    if (activeTab === 'users' && !serverConfig && !configLoading) loadServerConfig();
    if (activeTab === 'settings' || activeTab === 'appearance') {
      if (!settings && !settingsLoading) loadSettings();
      if (activeTab === 'settings' && !serverConfig && !configLoading) loadServerConfig();
    }
    if (activeTab === 'activity' && !activity && !activityLoading) loadActivity();
    if (activeTab === 'backups' && backups.length === 0 && !backupsLoading) loadBackups();
    if (activeTab === 'assets') {
      // With the filters the tab still shows, kept from the last visit.
      loadAdminAssets(adminAssetsPage, adminAssetsScope, adminAssetsType, debouncedAdminAssetsSearch, adminAssetsOwner);
      if (adminCampaigns.length === 0) loadAdminCampaigns();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- loads what a tab needs as it is opened, not as its data arrives
  }, [activeTab]);

  // Reload assets when filters/page change
  useEffect(() => {
    if (activeTab !== 'assets') return;
    loadAdminAssets(adminAssetsPage, adminAssetsScope, adminAssetsType, debouncedAdminAssetsSearch, adminAssetsOwner);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- reloads the assets when a filter or the page changes; opening the tab loads them above
  }, [adminAssetsPage, adminAssetsScope, adminAssetsType, debouncedAdminAssetsSearch, adminAssetsOwner]);

  // Reset page when filters change
  useEffect(() => {
    setAdminAssetsPage(1);
  }, [adminAssetsScope, adminAssetsType, debouncedAdminAssetsSearch, adminAssetsOwner]);

  // ============================================
  // User management actions
  // ============================================

  const handleToggleTemplateEditor = async (u: User) => {
    setTogglingTemplateEditor(u.id);
    const next = !u.templateEditor;
    // Optimistic update
    setUsers(prev => prev.map(x => x.id === u.id ? { ...x, templateEditor: next } : x));
    try {
      const updated = await adminService.updateUser(u.id, { templateEditor: next });
      setUsers(prev => prev.map(x => x.id === u.id ? { ...x, ...updated } : x));
      showToast(t(next ? 'admin.templatesOn' : 'admin.templatesOff', { name: u.displayName }), 'success');
    } catch (err: unknown) {
      // Revert on error
      setUsers(prev => prev.map(x => x.id === u.id ? { ...x, templateEditor: !next } : x));
      const e = err as { response?: { data?: { message?: string } } };
      showToast(apiErrorMessage(e) ?? t('admin.fail.permission'), 'error');
    } finally {
      setTogglingTemplateEditor(null);
    }
  };

  const handleToggleGlobalAssets = async (u: User) => {
    setTogglingGlobalAssets(u.id);
    const next = !u.globalAssetManager;
    // Optimistic update
    setUsers(prev => prev.map(x => x.id === u.id ? { ...x, globalAssetManager: next } : x));
    try {
      const updated = await adminService.updateUser(u.id, { globalAssetManager: next });
      setUsers(prev => prev.map(x => x.id === u.id ? { ...x, ...updated } : x));
      showToast(t(next ? 'admin.globalAssetsOn' : 'admin.globalAssetsOff', { name: u.displayName }), 'success');
    } catch (err: unknown) {
      // Revert on error
      setUsers(prev => prev.map(x => x.id === u.id ? { ...x, globalAssetManager: !next } : x));
      const e = err as { response?: { data?: { message?: string } } };
      showToast(apiErrorMessage(e) ?? t('admin.fail.permission'), 'error');
    } finally {
      setTogglingGlobalAssets(null);
    }
  };

  const handleRoleChange = async (u: User) => {
    setRoleChangeTarget(null);
    setRoleChangingId(u.id);
    try {
      const newRole = u.platformRole === PlatformRole.ADMIN
        ? PlatformRole.USER
        : PlatformRole.ADMIN;
      const updated = await adminService.updateUser(u.id, { platformRole: newRole });
      setUsers(prev => prev.map(x => x.id === u.id ? { ...x, ...updated } : x));
      showToast(t('admin.roleUpdated', { role: t(`admin.role.${newRole}`) }), 'success');
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      showToast(apiErrorMessage(e) ?? t('admin.fail.role'), 'error');
    } finally {
      setRoleChangingId(null);
    }
  };

  const handleResetPassword = async () => {
    if (!resetTarget) return;
    setIsResetting(true);
    setResetError('');
    try {
      const pwd = await adminService.resetUserPassword(resetTarget.id);
      setTempPassword(pwd);
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      setResetError(apiErrorMessage(e) ?? t('admin.fail.resetPassword'));
    } finally {
      setIsResetting(false);
    }
  };

  const handleSendPasswordResetLink = async () => {
    if (!resetTarget) return;
    setIsSendingResetLink(true);
    setResetLinkError('');
    try {
      await adminService.sendPasswordResetLink(resetTarget.id);
      setResetLinkSent(true);
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      setResetLinkError(apiErrorMessage(e) ?? t('admin.fail.resetLink'));
    } finally {
      setIsSendingResetLink(false);
    }
  };

  const handleDeleteUser = async () => {
    if (!deletingUser) return;
    setIsDeleting(true);
    setDeleteError('');
    try {
      const deletedName = deletingUser.displayName;
      await adminService.deleteUser(deletingUser.id);
      setUsers(prev => prev.filter(u => u.id !== deletingUser.id));
      setDeletingUser(null);
      setDeleteEmail('');
      showToast(t('admin.userDeleted', { name: deletedName }), 'success');
    } catch (err: unknown) {
      setDeleteError(apiErrorMessage(err) ?? t('admin.fail.deleteUser'));
      setDeleteBlockers(apiDeletionBlockers(err) ?? []);
    } finally {
      setIsDeleting(false);
    }
  };

  const clearDeleteBlocker = (campaignId: string) => {
    const left = deleteBlockers.filter((c) => c.id !== campaignId);
    setDeleteBlockers(left);
    if (left.length === 0) setDeleteError('');
  };

  // copyText also works over plain HTTP, where navigator.clipboard is missing.
  const handleCopyToClipboard = async (text: string, setCopiedFn: (v: boolean) => void) => {
    if (await copyText(text)) {
      setCopiedFn(true);
      setTimeout(() => setCopiedFn(false), 2000);
    } else {
      showToast(t('admin.copyPasswordFailed'), 'warning');
    }
  };

  const closeResetModal = () => {
    setResetTarget(null);
    setTempPassword('');
    setResetError('');
    setCopied(false);
    setResetLinkSent(false);
    setResetLinkError('');
  };

  const closeDeleteModal = () => {
    setDeletingUser(null);
    setDeleteEmail('');
    setDeleteError('');
    setDeleteBlockers([]);
    setDeletingUserAssetCount(0);
  };

  const openDeleteModal = async (u: User) => {
    closeResetModal();
    setResetMfaConfirmId(null);
    setDeleteEmail('');
    setDeleteError('');
    setDeletingUserAssetCount(0);
    setLoadingDeleteWarning(u.id);
    try {
      // A list with no type leaves documents out, so they are counted apart.
      const [files, documents] = await Promise.all([
        api.listAssets({ uploadedBy: u.id, scope: 'USER', limit: 1 }),
        api.listAssets({ uploadedBy: u.id, scope: 'USER', type: 'DOCUMENT', limit: 1 }),
      ]);
      setDeletingUserAssetCount(files.pagination.total + documents.pagination.total);
    } catch {
      // non-fatal — just proceed without warning
    } finally {
      setLoadingDeleteWarning(null);
    }
    setDeletingUser(u);
  };

  const handleCreateUser = async () => {
    setCreatingUser(true);
    setCreateUserError('');
    try {
      const payload = {
        email: createUserForm.email.trim(),
        displayName: createUserForm.displayName.trim() || undefined,
        platformRole: createUserForm.platformRole,
      };

      if (createUserMode === 'invite') {
        const { user: newUser, expiresInDays } = await adminService.inviteUser(payload);
        setCreateUserSuccess(
          t('admin.inviteSent', { email: newUser.email, count: expiresInDays })
        );
        setUsers(prev => [newUser, ...prev]);
      } else {
        const { user: newUser, emailSent, temporaryPassword } = await adminService.createUser(payload);
        if (emailSent) {
          // The user has their password by email; the admin doesn't need it
          setCreateUserSuccess(t('admin.createdEmailed', { email: newUser.email }));
        } else {
          setNewUserPassword(temporaryPassword ?? '');
        }
        setUsers(prev => [newUser, ...prev]);
      }
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      setCreateUserError(
        apiErrorMessage(e) ??
          (createUserMode === 'invite' ? t('admin.fail.invite') : t('admin.fail.createUser'))
      );
    } finally {
      setCreatingUser(false);
    }
  };

  const handleResendInvite = async (userId: string) => {
    setResendingInviteId(userId);
    setResendInviteResult(null);
    try {
      const { message } = await adminService.resendInvite(userId);
      setResendInviteResult({ id: userId, message: serverText(message) });
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      setResendInviteResult({
        id: userId,
        message: apiErrorMessage(e) ?? t('admin.fail.resendInvite'),
      });
    } finally {
      setResendingInviteId(null);
    }
  };

  const closeCreateUserModal = () => {
    setCreateUserOpen(false);
    setCreateUserForm({ email: '', displayName: '', platformRole: 'USER' });
    setCreateUserError('');
    setNewUserPassword('');
    setNewUserPasswordCopied(false);
    setCreateUserSuccess('');
  };

  const handleResetMfa = async (userId: string) => {
    setIsResettingMfa(true);
    setResetMfaError('');
    try {
      await adminService.resetMfa(userId);
      setUsers(prev => prev.map(u => u.id === userId ? { ...u, mfaEnabled: false } : u));
      setResetMfaConfirmId(null);
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      setResetMfaError(apiErrorMessage(e) ?? t('admin.fail.resetMfa'));
    } finally {
      setIsResettingMfa(false);
    }
  };

  const handleClearSignInLock = async (target: AdminListedUser) => {
    setClearingLock(true);
    try {
      await adminService.clearSignInLock(target.id);
      setUsers(prev => prev.map(u => u.id === target.id ? { ...u, signInLockedUntil: null } : u));
      showToast(t('admin.lockCleared', { name: target.displayName }), 'success');
    } catch (err: unknown) {
      showToast(apiErrorMessage(err) ?? t('admin.fail.clearLock'), 'error');
    } finally {
      setClearingLock(false);
      setLockToClear(null);
    }
  };

  const handleApproveUser = async (userId: string) => {
    setApprovingUserId(userId);
    try {
      await adminService.approveUser(userId);
      setUsers(prev => prev.map(u => u.id === userId ? { ...u, isApproved: true } : u));
      showToast(t('admin.approved'), 'success');
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      showToast(apiErrorMessage(e) ?? t('admin.fail.approve'), 'error');
    } finally {
      setApprovingUserId(null);
    }
  };

  // ============================================
  // Admin asset management
  // ============================================

  const handleAdminAssetScopeChange = async (asset: Asset, newScope: string, campaignId?: string) => {
    if (newScope === AssetScope.CAMPAIGN && !campaignId) return;
    setAssetScopeChanging(asset.id);
    try {
      const result = await api.patchAssetScope(asset.id, newScope, campaignId);
      setAdminAssets(prev => prev.map(a => a.id === asset.id ? result.asset : a));
      setAssetScopePicker(null);
      showToast(t('admin.scopeUpdated'), 'success');
    } catch (err: unknown) {
      showToast(apiErrorMessage(err) ?? t('admin.fail.scope'), 'error');
    } finally {
      setAssetScopeChanging(null);
    }
  };

  // Deleting an asset takes two questions: this tab asks "delete this?", and if
  // the server says something still uses it, the hook's dialog shows where and
  // asks again before forcing it.
  const assetDelete = useAssetDelete({
    onDeleted: ({ id: assetId }) => {
      setAdminAssets(prev => prev.filter(a => a.id !== assetId));
      setAdminAssetsTotal(prev => prev - 1);
    },
    onError: (message) => showToast(message, 'error'),
  });

  const handleAdminDeleteAsset = async () => {
    const asset = assetToDelete;
    if (!asset) return;
    setAssetToDelete(null);
    setAssetDeleting(asset.id);
    try {
      await assetDelete.deleteAsset(asset);
    } finally {
      setAssetDeleting(null);
    }
  };

  // ============================================
  // SMTP test
  // ============================================

  const handleSmtpTest = async () => {
    setSmtpTesting(true);
    setSmtpTestResult(null);
    try {
      const message = await adminService.testSmtp();
      setSmtpTestResult({ ok: true, message: serverText(message) });
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      setSmtpTestResult({ ok: false, message: apiErrorMessage(e) ?? t('admin.fail.smtpTest') });
    } finally {
      setSmtpTesting(false);
    }
  };

  // ============================================
  // Backup actions
  // ============================================

  const handleCreateBackup = async () => {
    setCreatingBackup(true);
    setBackupCreateError('');
    try {
      const { warning, ...backup } = await adminService.createBackup();
      setBackups(prev => [backup, ...prev]);
      // Made and kept, but past what the restore takes: said now, not on the
      // day it is needed.
      if (warning) showToast(serverText(warning), 'warning', BACKUP_WARNING_MS);
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      setBackupCreateError(apiErrorMessage(e) ?? t('admin.fail.createBackup'));
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleDeleteBackup = async (filename: string) => {
    setBackupToDelete(null);
    setDeletingBackupFile(filename);
    try {
      await adminService.deleteBackup(filename);
      setBackups(prev => prev.filter(b => b.filename !== filename));
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      showToast(apiErrorMessage(e) ?? t('admin.fail.deleteBackup'), 'error');
    } finally {
      setDeletingBackupFile(null);
    }
  };

  const handleRestoreBackup = () => {
    if (!restoreFile) return;
    setShowRestoreConfirm(true);
  };

  const handleRestoreBackupConfirmed = async () => {
    setShowRestoreConfirm(false);
    if (!restoreFile) return;
    setRestoring(true);
    setRestoreError('');
    try {
      setRestoreResult(await adminService.restoreBackup(restoreFile));
      setRestoreFile(null);
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      setRestoreError(apiErrorMessage(e) ?? t('admin.fail.restore'));
    } finally {
      setRestoring(false);
    }
  };

  // ============================================
  // Settings actions
  // ============================================

  const handleSaveSettings = async () => {
    setSettingsSaving(true);
    setSettingsError('');
    try {
      const updated = await adminService.updateSettings(settingsForm);
      setSettings(updated);
      showToast(t('admin.settingsSaved'), 'success');
      // The instance name is the browser tab's title.
      void refreshAppearance();
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      setSettingsError(apiErrorMessage(e) ?? t('admin.fail.saveSettings'));
    } finally {
      setSettingsSaving(false);
    }
  };

  // ============================================
  // Filtered users (client-side search)
  // ============================================

  const filteredUsers = useMemo(() => {
    const q = debouncedUserSearch.toLowerCase();
    if (!q) return users;
    return users.filter(u =>
      u.email.toLowerCase().includes(q) ||
      u.displayName.toLowerCase().includes(q)
    );
  }, [users, debouncedUserSearch]);

  // ============================================
  // Tab bar config
  // ============================================

  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: 'dashboard', label: t('admin.tab.dashboard'), icon: <BarChart3 className="w-4 h-4" /> },
    { id: 'users',     label: t('admin.tab.users'),     icon: <Users className="w-4 h-4" /> },
    { id: 'assets',    label: t('admin.tab.assets'),    icon: <Layers className="w-4 h-4" /> },
    { id: 'settings',  label: t('admin.tab.settings'),  icon: <Settings className="w-4 h-4" /> },
    { id: 'appearance', label: t('admin.tab.appearance'), icon: <Palette className="w-4 h-4" /> },
    { id: 'backups',   label: t('admin.tab.backups'),   icon: <HardDrive className="w-4 h-4" /> },
    { id: 'activity',  label: t('admin.tab.activity'),  icon: <Activity className="w-4 h-4" /> },
    { id: 'compendium', label: t('compendium.tab'), icon: <BookMarked className="w-4 h-4" /> },
  ];

  // The open tab is the one stop for Tab; the arrows, Home and End open
  // another and move the focus to it (tabKeyTarget).
  const onTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    const target = tabKeyTarget(event.key, index, tabs.length);
    if (target === null) return;
    event.preventDefault();
    setActiveTab(tabs[target].id);
    document.getElementById(`tab-${tabs[target].id}`)?.focus();
  };

  // ============================================
  // Render
  // ============================================

  return (
    <div className="min-h-page bg-linear-to-br/srgb from-soft-cream via-parchment to-warm-amber/20">

      {/* ---- Header ---- */}
      <header className="bg-moss-green/10 border-b border-moss-green/20">
        <div className="max-w-7xl mx-auto px-4 py-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-4">
              <button
                onClick={() => navigate('/dashboard')}
                aria-label={t('admin.backToDashboard')}
                className="flex items-center gap-1 text-sm text-warm-gray hover:text-brand-ink transition-colors"
              >
                <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                {t('admin.tab.dashboard')}
              </button>
              <div>
                <h1 className="text-2xl font-bold text-brand-ink font-heading flex items-center gap-2">
                  <Shield className="w-6 h-6" aria-hidden="true" />
                  {t('admin.title')}
                </h1>
                <p className="text-xs text-warm-gray mt-0.5">{t('admin.subtitle')}</p>
              </div>
            </div>
            {/* A name of one long word breaks where it must, so on a phone
                it never pushes the header past the screen's edge. */}
            <span className="min-w-0 wrap-anywhere text-sm text-warm-gray">
              <Trans
                i18nKey="admin.signedInAs"
                components={{ name: <span className="font-medium text-brand-ink">{user?.displayName}</span> }}
              />
            </span>
          </div>

          {/* Tab Navigation */}
          <nav aria-label={t('admin.sectionsAria')} className={tabStripMore === 'none' ? undefined : 'relative'}>
            {/* The seven tabs need about 820 px. Below 1024 px they scroll
                sideways in their own strip, which runs to the screen's
                edges, so the page never does; its padding keeps a focus
                ring and the open tab's lower edge inside it, and an end
                with more tabs past it fades under a chevron that is only
                for the eye (ScrollCue.tsx). */}
            <div
              ref={tabStripCue}
              role="tablist"
              aria-label={t('admin.tabsAria')}
              className={cn(
                'flex gap-1 mt-4 max-lg:-mx-4 max-lg:px-4 max-lg:py-1 max-lg:overflow-x-auto max-lg:overscroll-x-contain',
                scrollFade(tabStripMore, { belowLg: true })
              )}
            >
              {tabs.map((tab, index) => (
                <button
                  key={tab.id}
                  role="tab"
                  id={`tab-${tab.id}`}
                  aria-selected={activeTab === tab.id}
                  aria-controls={`tabpanel-${tab.id}`}
                  tabIndex={activeTab === tab.id ? 0 : -1}
                  onClick={() => setActiveTab(tab.id)}
                  onKeyDown={(event) => onTabKeyDown(event, index)}
                  // A tab reached with the keyboard comes wholly into view;
                  // the browser stops at one partly shown.
                  onFocus={(e) => { if (tabStripRef.current) keepInStrip(tabStripRef.current, e.currentTarget); }}
                  className={`flex items-center gap-2 shrink-0 px-4 py-2 pointer-coarse:min-h-11 rounded-t-lg text-sm font-medium transition-colors ${
                    activeTab === tab.id
                      ? 'bg-paper text-brand-ink border border-b-paper border-moss-green/20 -mb-px'
                      : 'text-warm-gray hover:text-brand-ink hover:bg-paper/50'
                  }`}
                >
                  <span aria-hidden="true">{tab.icon}</span>
                  {tab.label}
                </button>
              ))}
            </div>
            <ScrollChevrons more={tabStripMore} start="-left-3" end="-right-3" className="text-warm-gray lg:hidden" />
          </nav>
        </div>
      </header>

      {/* ---- Main ---- */}
      <main id="main-content" className="max-w-7xl mx-auto px-4 py-8">

        {/* ===== DASHBOARD TAB ===== */}
        {activeTab === 'dashboard' && (
          <div role="tabpanel" id="tabpanel-dashboard" aria-labelledby="tab-dashboard">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-xl font-semibold text-brand-ink">{t('admin.overview')}</h2>
              <Button
                onClick={loadStats}
                disabled={statsLoading}
                variant="secondary" className="flex items-center gap-2 text-sm py-1.5 px-3"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${statsLoading ? 'animate-spin' : ''}`} />
                {t('admin.refresh')}
              </Button>
            </div>

            {statsError && (
              <div className="bg-danger/10 border border-danger/30 text-danger-ink rounded-lg p-4 mb-6 text-sm">
                {statsError}
              </div>
            )}

            {statsLoading && !stats ? (
              <div className="glass-panel overflow-hidden">
                {/* Stat card skeletons */}
                <div className="p-4 grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-4 animate-pulse">
                  {[...Array(7)].map((_, i) => (
                    <div key={i} className="flex flex-col items-center p-4 space-y-2">
                      <div className="w-7 h-7 bg-moss-green/10 rounded-full" />
                      <div className="h-8 w-10 bg-moss-green/15 rounded-sm" />
                      <div className="h-3 w-14 bg-stone-gray/10 rounded-sm" />
                    </div>
                  ))}
                </div>
                <TableSkeleton rows={6} columns={3} />
              </div>
            ) : (
              <div className="space-y-6">
                {/* No per-user storage quota is enforced: this warning is the
                    check, before uploads, backups or the database fail. */}
                {stats?.uploadsDisk?.warning && (
                  <div
                    role="alert"
                    aria-label={t('admin.disk.aria')}
                    className="bg-danger/10 border border-danger/30 text-danger-ink rounded-lg p-4 text-sm flex items-start gap-3"
                  >
                    <HardDrive className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
                    <div>
                      <p className="font-semibold">
                        {t('admin.disk.full', { percent: stats.uploadsDisk.usedPercent, free: formatFileSize(stats.uploadsDisk.freeBytes, ADMIN_SIZES) })}
                      </p>
                      <p className="mt-1">
                        {t('admin.disk.advice')}
                      </p>
                    </div>
                  </div>
                )}

                {/* Stat Cards */}
                <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-4">
                  <div className="glass-panel p-5 flex flex-col items-center text-center">
                    <Users className="w-7 h-7 text-brand-ink mb-2" />
                    <p className="text-3xl font-bold text-brand-ink">{stats?.userCount ?? '\u2014'}</p>
                    <p className="text-xs text-warm-gray mt-1">{t('admin.tab.users')}</p>
                  </div>

                  <div className="glass-panel p-5 flex flex-col items-center text-center">
                    <FolderOpen className="w-7 h-7 text-accent-ink mb-2" />
                    <p className="text-3xl font-bold text-brand-ink">{stats?.campaignCount ?? '\u2014'}</p>
                    <p className="text-xs text-warm-gray mt-1">{t('admin.stat.campaigns')}</p>
                    {stats && (
                      <p className="text-xs text-success-ink mt-0.5">{t('admin.stat.active', { count: stats.activeCampaignCount })}</p>
                    )}
                  </div>

                  <div className="glass-panel p-5 flex flex-col items-center text-center">
                    <CalendarDays className="w-7 h-7 text-info-ink mb-2" />
                    <p className="text-3xl font-bold text-brand-ink">{stats?.sessionCount ?? '\u2014'}</p>
                    <p className="text-xs text-warm-gray mt-1">{t('admin.stat.sessions')}</p>
                    {stats && (
                      <p className="text-xs text-success-ink mt-0.5">{t('admin.stat.live', { count: stats.activeSessionCount })}</p>
                    )}
                  </div>

                  <div className="glass-panel p-5 flex flex-col items-center text-center">
                    <BookUser className="w-7 h-7 text-info-ink mb-2" />
                    <p className="text-3xl font-bold text-brand-ink">{stats?.characterCount ?? '\u2014'}</p>
                    <p className="text-xs text-warm-gray mt-1">{t('admin.stat.characters')}</p>
                  </div>

                  <div className="glass-panel p-5 flex flex-col items-center text-center">
                    <Database className="w-7 h-7 text-token-friendly-ink mb-2" />
                    <p className="text-3xl font-bold text-brand-ink">{stats?.mapCount ?? '\u2014'}</p>
                    <p className="text-xs text-warm-gray mt-1">{t('admin.stat.maps')}</p>
                  </div>

                  <div className="glass-panel p-5 flex flex-col items-center text-center">
                    <Database className="w-7 h-7 text-spirit-ink mb-2" />
                    <p className="text-2xl font-bold text-brand-ink break-all">
                      {stats ? formatFileSize(stats.totalStorageBytes, ADMIN_SIZES) : '\u2014'}
                    </p>
                    <p className="text-xs text-warm-gray mt-1">{t('admin.storage')}</p>
                    {stats?.uploadsDisk && (
                      <p className={`text-xs mt-0.5 ${stats.uploadsDisk.warning ? 'text-danger-ink' : 'text-success-ink'}`}>
                        {t('admin.stat.diskFree', { free: formatFileSize(stats.uploadsDisk.freeBytes, ADMIN_SIZES) })}
                      </p>
                    )}
                  </div>

                  <HealthCard health={health} failed={healthFailed} answers={healthAnswers} />
                </div>

                {/* Asset Breakdown Table */}
                {stats && stats.assetBreakdown.length > 0 && (
                  <section className="glass-panel overflow-hidden">
                    <div className="px-4 py-3 border-b border-warm-gray/20 flex items-center gap-2">
                      <FolderOpen className="w-4 h-4 text-accent-ink" />
                      <h3 className="font-semibold text-brand-ink text-sm">{t('admin.breakdown')}</h3>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-warm-gray/10 bg-moss-green/5">
                            <th className="text-left px-4 py-2 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.type')}</th>
                            <th className="text-right px-4 py-2 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.countHeading')}</th>
                            <th className="text-right px-4 py-2 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.storage')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {stats.assetBreakdown.map(row => (
                            <tr key={row.type} className="border-b border-warm-gray/10 hover:bg-moss-green/5">
                              <td className="px-4 py-2 font-medium text-stone-gray">{t(`admin.typeTag.${row.type as AssetType}`, { defaultValue: row.type })}</td>
                              <td className="px-4 py-2 text-right text-warm-gray">{row.count}</td>
                              <td className="px-4 py-2 text-right text-warm-gray">{formatFileSize(row.sizeBytes, ADMIN_SIZES)}</td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr className="bg-moss-green/5 font-medium">
                            <td className="px-4 py-2 text-stone-gray">{t('admin.total')}</td>
                            <td className="px-4 py-2 text-right text-stone-gray">
                              {stats.assetBreakdown.reduce((s, r) => s + r.count, 0)}
                            </td>
                            <td className="px-4 py-2 text-right text-stone-gray">
                              {formatFileSize(stats.totalStorageBytes, ADMIN_SIZES)}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </section>
                )}
              </div>
            )}
          </div>
        )}

        {/* ===== USERS TAB ===== */}
        {activeTab === 'users' && (
          <div role="tabpanel" id="tabpanel-users" aria-labelledby="tab-users">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-xl font-semibold text-brand-ink">{t('admin.users.title')}</h2>
              <div className="flex items-center gap-2">
                {/* Only offered when email can actually be delivered — the
                    invitation link is the sole way into an invited account */}
                {serverConfig?.smtp.configured && (
                  <Button
                    onClick={() => { setCreateUserMode('invite'); setCreateUserOpen(true); }}
                    className="flex items-center gap-2 text-sm py-1.5 px-3"
                  >
                    <Mail className="w-3.5 h-3.5" />
                    {t('admin.inviteUser')}
                  </Button>
                )}
                <Button
                  onClick={() => { setCreateUserMode('create'); setCreateUserOpen(true); }}
                  variant={serverConfig?.smtp.configured ? 'secondary' : 'primary'}
                  className="flex items-center gap-2 text-sm py-1.5 px-3"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  {t('admin.createUser')}
                </Button>
                <Button
                  onClick={loadUsers}
                  disabled={usersLoading}
                  variant="secondary" className="flex items-center gap-2 text-sm py-1.5 px-3"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${usersLoading ? 'animate-spin' : ''}`} />
                  {t('admin.refresh')}
                </Button>
              </div>
            </div>

            {usersError && (
              <div className="bg-danger/10 border border-danger/30 text-danger-ink rounded-lg p-4 mb-4 text-sm">
                {usersError}
              </div>
            )}

            {/* Search */}
            <div className="relative mb-4">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-warm-gray" />
              <input
                type="text"
                placeholder={t('admin.users.search')}
                value={userSearch}
                onChange={e => setUserSearch(e.target.value)}
                className="input-cozy pl-9 w-full max-w-sm"
              />
            </div>

            {usersLoading && users.length === 0 ? (
              <div className="glass-panel overflow-hidden">
                <TableSkeleton rows={8} columns={6} />
              </div>
            ) : (
              <div className="glass-panel overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-warm-gray/20 bg-moss-green/5">
                        <th className="text-left px-4 py-3 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.user')}</th>
                        <th className="text-left px-4 py-3 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.email')}</th>
                        <th className="text-left px-4 py-3 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.roleHeading')}</th>
                        <th className="text-left px-4 py-3 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.mfa')}</th>
                        <th className="text-left px-4 py-3 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.joined')}</th>
                        <th className="text-left px-4 py-3 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.lastLogin')}</th>
                        <th className="text-right px-4 py-3 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.actions')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredUsers.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="text-center py-10 text-warm-gray">
                            {userSearch ? t('admin.users.noMatch') : t('admin.users.none')}
                          </td>
                        </tr>
                      ) : (
                        filteredUsers.map(u => {
                          const isSelf = u.id === user?.id;
                          const isRoleChanging = roleChangingId === u.id;
                          const isDeleteExpanded = deletingUser?.id === u.id;
                          const isResetExpanded = resetTarget?.id === u.id;
                          const isMfaConfirm = resetMfaConfirmId === u.id;
                          const isPending = u.isApproved === false;
                          const isApproving = approvingUserId === u.id;

                          return (
                            <React.Fragment key={u.id}>
                              <tr className="border-b border-warm-gray/10 hover:bg-moss-green/5 transition-colors">
                                {/* User */}
                                <td className="px-4 py-3">
                                  <div className="flex items-center gap-2">
                                    <div className="w-8 h-8 rounded-full bg-moss-green/15 flex items-center justify-center text-brand-ink font-medium text-xs shrink-0">
                                      {u.displayName.charAt(0).toUpperCase()}
                                    </div>
                                    <span className="font-medium text-stone-gray">{u.displayName}</span>
                                    {isSelf && (
                                      <span className="text-xs text-warm-gray">{t('admin.you')}</span>
                                    )}
                                    {isPending && (
                                      <span className="text-xs px-1.5 py-0.5 rounded-full bg-warning/10 text-warning-ink font-medium">{t('admin.pending')}</span>
                                    )}
                                    {u.signInLockedUntil && (
                                      <span
                                        className="text-xs px-1.5 py-0.5 rounded-full bg-danger/10 text-danger-ink font-medium whitespace-nowrap"
                                        title={t('admin.lock.hint')}
                                      >
                                        {t('admin.lock.until', { time: formatLockTime(u.signInLockedUntil) })}
                                      </span>
                                    )}
                                  </div>
                                </td>
                                {/* Email */}
                                <td className="px-4 py-3 text-warm-gray">{u.email}</td>
                                {/* Role */}
                                <td className="px-4 py-3">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <button
                                      onClick={() => !isSelf && !isRoleChanging && setRoleChangeTarget(u)}
                                      disabled={isSelf || isRoleChanging}
                                      aria-label={t('admin.changeRoleAria', { name: u.displayName, role: t(`admin.role.${u.platformRole}`) })}
                                      title={isSelf ? t('admin.ownRole') : t('admin.changeRole')}
                                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium transition-colors ${
                                        u.platformRole === PlatformRole.ADMIN
                                          ? 'bg-moss-green/15 text-brand-ink hover:bg-moss-green/30'
                                          : 'bg-warm-gray/20 text-warm-gray hover:bg-warm-gray/30'
                                      } ${isSelf ? 'opacity-60 cursor-default' : 'cursor-pointer'}`}
                                    >
                                      {isRoleChanging && <Loader2 className="w-3 h-3 animate-spin" />}
                                      {t(`admin.role.${u.platformRole}`)}
                                    </button>
                                    {/* Global Assets toggle — only for non-admin users */}
                                    {u.platformRole !== PlatformRole.ADMIN && (
                                      <button
                                        onClick={() => !isSelf && togglingGlobalAssets !== u.id && handleToggleGlobalAssets(u)}
                                        disabled={isSelf || togglingGlobalAssets === u.id}
                                        title={t('admin.globalAssetsHint')}
                                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium transition-colors ${
                                          u.globalAssetManager
                                            ? 'bg-warm-amber/15 text-accent-ink hover:bg-warm-amber/30'
                                            : 'bg-warm-gray/10 text-warm-gray/60 hover:bg-warm-gray/20'
                                        } ${isSelf ? 'opacity-60 cursor-default' : 'cursor-pointer'}`}
                                      >
                                        {togglingGlobalAssets === u.id
                                          ? <Loader2 className="w-3 h-3 animate-spin" />
                                          : <Globe className="w-3 h-3" />
                                        }
                                        {t('admin.globalAssets')}
                                      </button>
                                    )}
                                    {/* Template editor toggle — only for non-admin users */}
                                    {u.platformRole !== PlatformRole.ADMIN && (
                                      <button
                                        onClick={() => !isSelf && togglingTemplateEditor !== u.id && handleToggleTemplateEditor(u)}
                                        disabled={isSelf || togglingTemplateEditor === u.id}
                                        title={t('admin.templatesHint')}
                                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium transition-colors ${
                                          u.templateEditor
                                            ? 'bg-spirit-purple/15 text-spirit-ink hover:bg-spirit-purple/30'
                                            : 'bg-warm-gray/10 text-warm-gray/60 hover:bg-warm-gray/20'
                                        } ${isSelf ? 'opacity-60 cursor-default' : 'cursor-pointer'}`}
                                      >
                                        {togglingTemplateEditor === u.id
                                          ? <Loader2 className="w-3 h-3 animate-spin" />
                                          : <FileText className="w-3 h-3" />
                                        }
                                        {t('admin.templates')}
                                      </button>
                                    )}
                                  </div>
                                </td>
                                {/* MFA */}
                                <td className="px-4 py-3">
                                  <span className={`text-xs font-medium ${u.mfaEnabled ? 'text-success-ink' : 'text-warm-gray'}`}>
                                    {u.mfaEnabled ? t('admin.enabled') : t('admin.off')}
                                  </span>
                                </td>
                                {/* Joined */}
                                <td className="px-4 py-3 text-warm-gray text-xs">{formatDate(u.createdAt)}</td>
                                {/* Last Login */}
                                <td className="px-4 py-3 text-warm-gray text-xs">
                                  {u.lastLoginAt ? (
                                    formatDate(u.lastLoginAt)
                                  ) : (
                                    <span className="inline-flex items-center rounded-full bg-warm-amber/15 text-accent-ink px-2 py-0.5 text-[10px] font-medium">
                                      {t('admin.neverSignedIn')}
                                    </span>
                                  )}
                                </td>
                                {/* Actions */}
                                <td className="px-4 py-3">
                                  <div className="flex items-center justify-end gap-1.5">
                                    {/* Resend invite — only useful before a first sign-in */}
                                    {!u.lastLoginAt && serverConfig?.smtp.configured && (
                                      <button
                                        onClick={() => handleResendInvite(u.id)}
                                        disabled={resendingInviteId === u.id}
                                        title={t('admin.resendHint')}
                                        className="text-xs py-1 px-2 flex items-center gap-1 rounded-sm border border-moss-green/30 text-brand-ink hover:bg-moss-green/5 transition-colors disabled:opacity-50"
                                      >
                                        {resendingInviteId === u.id
                                          ? <Loader2 className="w-3 h-3 animate-spin" />
                                          : <Mail className="w-3 h-3" />}
                                        {t('admin.resend')}
                                      </button>
                                    )}
                                    {/* Clear lock: only while the account's sign-in is locked */}
                                    {u.signInLockedUntil && (
                                      <button
                                        onClick={() => setLockToClear(u)}
                                        title={t('admin.lock.clearHint')}
                                        className="text-xs py-1 px-2 flex items-center gap-1 rounded-sm border border-danger/30 text-danger-ink hover:bg-danger/10 transition-colors whitespace-nowrap"
                                      >
                                        <LockOpen className="w-3 h-3" />
                                        {t('admin.lock.clear')}
                                      </button>
                                    )}
                                    {/* Approve — only when pending */}
                                    {isPending && (
                                      <button
                                        onClick={() => handleApproveUser(u.id)}
                                        disabled={isApproving}
                                        title={t('admin.approveHint')}
                                        className="text-xs py-1 px-2 flex items-center gap-1 rounded-sm border border-success/30 text-success-ink hover:bg-success/10 transition-colors disabled:opacity-50"
                                      >
                                        {isApproving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                                        {t('admin.approve')}
                                      </button>
                                    )}
                                    {/* Reset MFA — only when MFA enabled */}
                                    {u.mfaEnabled && (
                                      <button
                                        onClick={() => {
                                          if (isMfaConfirm) {
                                            setResetMfaConfirmId(null);
                                            setResetMfaError('');
                                          } else {
                                            closeResetModal();
                                            closeDeleteModal();
                                            setResetMfaConfirmId(u.id);
                                            setResetMfaError('');
                                          }
                                        }}
                                        disabled={isSelf}
                                        title={isSelf ? t('admin.ownMfa') : t('admin.resetMfa')}
                                        className={`text-xs py-1 px-2 flex items-center gap-1 rounded border transition-colors ${
                                          isSelf
                                            ? 'opacity-40 cursor-not-allowed border-warm-gray/20 text-warm-gray'
                                            : 'border-warning/30 text-warning-ink hover:bg-warning/10'
                                        }`}
                                      >
                                        <Shield className="w-3 h-3" />
                                        {t('admin.mfa')}
                                      </button>
                                    )}
                                    {/* Reset Password */}
                                    <Button
                                      onClick={() => {
                                      if (isResetExpanded) {
                                      closeResetModal();
                                      } else {
                                      closeDeleteModal();
                                      setResetMfaConfirmId(null);
                                      setResetTarget(u);
                                      setTempPassword('');
                                      setResetError('');
                                      }
                                      }}
                                      disabled={isSelf}
                                      title={isSelf ? t('admin.ownPassword') : t('admin.resetPassword')}
                                      variant="secondary" className={`text-xs py-1 px-2 flex items-center gap-1 ${isSelf ? 'opacity-40 cursor-not-allowed' : ''}`}
                                    >
                                      <RefreshCw className="w-3 h-3" />
                                      {t('admin.pwd')}
                                    </Button>
                                    {/* Delete */}
                                    <button
                                      onClick={() => {
                                        if (isDeleteExpanded) {
                                          closeDeleteModal();
                                        } else {
                                          openDeleteModal(u);
                                        }
                                      }}
                                      disabled={isSelf || loadingDeleteWarning === u.id}
                                      title={isSelf ? t('admin.ownAccount') : t('admin.deleteUser')}
                                      className={`text-xs py-1 px-2 flex items-center gap-1 rounded border transition-colors ${
                                        isSelf
                                          ? 'opacity-40 cursor-not-allowed border-warm-gray/20 text-warm-gray'
                                          : 'border-danger/30 text-danger-ink hover:bg-danger/10'
                                      }`}
                                    >
                                      {loadingDeleteWarning === u.id
                                        ? <Loader2 className="w-3 h-3 animate-spin" />
                                        : <Trash2 className="w-3 h-3" />
                                      }
                                    </button>
                                  </div>
                                </td>
                              </tr>

                              {/* MFA Reset Inline Confirm */}
                              {isMfaConfirm && (
                                <tr className="bg-warning/10 border-b border-warm-gray/10">
                                  <td colSpan={7} className="px-6 py-4">
                                    <div className="max-w-md">
                                      <p className="text-sm font-medium text-warning-ink mb-1">
                                        <Trans i18nKey="admin.resetMfaFor" components={{ name: <strong>{u.displayName}</strong> }} />
                                      </p>
                                      <p className="text-xs text-warning-ink mb-3">
                                        {t('admin.mfaBody')}
                                      </p>
                                      {resetMfaError && (
                                        <p className="text-xs text-danger-ink mb-2">{resetMfaError}</p>
                                      )}
                                      <div className="flex items-center gap-2">
                                        <button
                                          onClick={() => handleResetMfa(u.id)}
                                          disabled={isResettingMfa}
                                          className="flex items-center gap-2 px-4 py-1.5 rounded-lg text-sm font-medium bg-warning/15 border border-warning/30 text-warning-ink hover:bg-warning/25 disabled:opacity-50 transition-colors"
                                        >
                                          {isResettingMfa && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                                          {t('admin.confirmReset')}
                                        </button>
                                        <Button
                                          onClick={() => { setResetMfaConfirmId(null); setResetMfaError(''); }}
                                          variant="secondary" className="text-sm py-1.5 px-4"
                                        >
                                          {t('admin.cancel')}
                                        </Button>
                                      </div>
                                    </div>
                                  </td>
                                </tr>
                              )}

                              {/* Resend invite result */}
                              {resendInviteResult?.id === u.id && (
                                <tr className="bg-moss-green/5 border-b border-warm-gray/10">
                                  <td colSpan={7} className="px-6 py-2">
                                    <p className="text-xs text-stone-gray">{resendInviteResult.message}</p>
                                  </td>
                                </tr>
                              )}
                              {/* Reset Password Inline Panel */}
                              {isResetExpanded && (
                                <tr className="bg-info/10 border-b border-warm-gray/10">
                                  <td colSpan={7} className="px-6 py-4">
                                    <div className="max-w-md">
                                      <p className="text-sm font-medium text-stone-gray mb-3">
                                        <Trans i18nKey="admin.resetPasswordFor" components={{ name: <strong>{u.displayName}</strong> }} />
                                      </p>
                                      {tempPassword ? (
                                        <div>
                                          <p className="text-xs text-warm-gray mb-2">
                                            {t('admin.tempPassword.shown')}
                                          </p>
                                          <div className="flex items-center gap-2">
                                            <code className="flex-1 bg-paper border border-warm-gray/30 rounded-sm px-3 py-2 text-sm font-mono text-ink-secondary select-all">
                                              {tempPassword}
                                            </code>
                                            <Button
                                              onClick={() => handleCopyToClipboard(tempPassword, setCopied)}
                                              variant="secondary" className="flex items-center gap-1 text-xs py-2 px-3"
                                            >
                                              {copied ? <Check className="w-3.5 h-3.5 text-success-ink" /> : <Copy className="w-3.5 h-3.5" />}
                                              {copied ? t('admin.copied') : t('admin.copy')}
                                            </Button>
                                          </div>
                                          <button
                                            onClick={closeResetModal}
                                            className="mt-3 text-xs text-warm-gray hover:text-stone-gray"
                                          >
                                            {t('admin.close')}
                                          </button>
                                        </div>
                                      ) : (
                                        <div className="space-y-3">
                                          {/* Option 1: Generate temporary password */}
                                          <div>
                                            <p className="text-xs text-warm-gray mb-1.5">{t('admin.tempPassword.intro')}</p>
                                            {resetError && (
                                              <p className="text-xs text-danger-ink mb-1.5">{resetError}</p>
                                            )}
                                            <Button
                                              onClick={handleResetPassword}
                                              disabled={isResetting || isSendingResetLink}
                                              className="flex items-center gap-2 text-sm py-1.5 px-4"
                                            >
                                              {isResetting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                                              {t('admin.tempPassword.generate')}
                                            </Button>
                                          </div>

                                          {/* Option 2: Send reset link via email */}
                                          <div>
                                            <p className="text-xs text-warm-gray mb-1.5">{t('admin.resetLink.intro')}</p>
                                            {resetLinkSent ? (
                                              <p className="text-xs text-success-ink flex items-center gap-1">
                                                <Check className="w-3.5 h-3.5" /> {t('admin.resetLink.sent', { email: resetTarget?.email })}
                                              </p>
                                            ) : (
                                              <>
                                                {resetLinkError && (
                                                  <p className="text-xs text-danger-ink mb-1.5">{resetLinkError}</p>
                                                )}
                                                <Button
                                                  onClick={handleSendPasswordResetLink}
                                                  disabled={isSendingResetLink || isResetting}
                                                  variant="secondary" className="flex items-center gap-2 text-sm py-1.5 px-4"
                                                >
                                                  {isSendingResetLink ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mail className="w-3.5 h-3.5" />}
                                                  {t('admin.resetLink.send')}
                                                </Button>
                                              </>
                                            )}
                                          </div>

                                          <button
                                            onClick={closeResetModal}
                                            className="text-xs text-warm-gray hover:text-stone-gray"
                                          >
                                            {t('admin.cancel')}
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              )}

                              {/* Delete Inline Panel */}
                              {isDeleteExpanded && (
                                <tr className="bg-danger/10 border-b border-warm-gray/10">
                                  <td colSpan={7} className="px-6 py-4">
                                    <div className="max-w-md">
                                      <p className="text-sm font-medium text-danger-ink mb-1">
                                        <Trans i18nKey="admin.deleteUserFor" components={{ name: <strong>{u.displayName}</strong> }} />
                                      </p>
                                      <p className="text-xs text-warm-gray mb-3">
                                        {t('admin.deleteUserBody')}
                                      </p>
                                      {deletingUserAssetCount > 0 && (
                                        <div className="flex items-start gap-2 mb-3 p-2.5 bg-warning/10 border border-warning/30 rounded-lg text-xs text-warning-ink">
                                          <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0 text-warning-ink" />
                                          <span>
                                            <Trans
                                              i18nKey="admin.deleteUserFiles"
                                              count={deletingUserAssetCount}
                                              components={{
                                                strong: <strong />,
                                                tab: <button onClick={() => { closeDeleteModal(); setActiveTab('assets'); }} className="underline hover:no-underline" />,
                                              }}
                                            />
                                          </span>
                                        </div>
                                      )}
                                      {deleteError && (
                                        <p className="text-xs text-danger-ink mb-2">{deleteError}</p>
                                      )}
                                      {deleteBlockers.length > 0 && (
                                        <DeletionBlockers campaigns={deleteBlockers} onCleared={clearDeleteBlocker} onError={setDeleteError} />
                                      )}
                                      <div className="flex items-center gap-2">
                                        <input
                                          type="email"
                                          placeholder={u.email}
                                          value={deleteEmail}
                                          onChange={e => setDeleteEmail(e.target.value)}
                                          className="input-cozy text-sm flex-1"
                                        />
                                        <button
                                          onClick={handleDeleteUser}
                                          disabled={deleteEmail !== u.email || isDeleting}
                                          className="flex items-center gap-1 px-4 py-2 rounded-lg text-sm font-medium bg-danger-fill text-white hover:bg-danger-fill disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                                        >
                                          {isDeleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                                          {t('admin.delete')}
                                        </button>
                                        <Button
                                          onClick={closeDeleteModal}
                                          variant="secondary" className="text-sm py-2 px-4"
                                        >
                                          {t('admin.cancel')}
                                        </Button>
                                      </div>
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
                {users.length > 0 && (
                  <div className="px-4 py-2 border-t border-warm-gray/10 text-xs text-warm-gray">
                    {t('admin.users.shown', { shown: filteredUsers.length, count: users.length })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ===== ASSETS TAB ===== */}
        {activeTab === 'assets' && (
          <div role="tabpanel" id="tabpanel-assets" aria-labelledby="tab-assets">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-xl font-semibold text-brand-ink">{t('admin.assets.title')}</h2>
              <Button
                onClick={() => loadAdminAssets(adminAssetsPage, adminAssetsScope, adminAssetsType, debouncedAdminAssetsSearch, adminAssetsOwner)}
                disabled={adminAssetsLoading}
                variant="secondary" className="flex items-center gap-2 text-sm py-1.5 px-3"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${adminAssetsLoading ? 'animate-spin' : ''}`} />
                {t('admin.refresh')}
              </Button>
            </div>

            {/* Filter Bar */}
            <div className="flex flex-wrap items-center gap-3 mb-4">
              {/* Search */}
              <div className="relative flex-1 min-w-48">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-warm-gray" />
                <input
                  type="text"
                  placeholder={t('admin.assets.search')}
                  value={adminAssetsSearch}
                  onChange={e => setAdminAssetsSearch(e.target.value)}
                  className="input-cozy pl-9 w-full"
                />
                {adminAssetsSearch && (
                  <button
                    onClick={() => setAdminAssetsSearch('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-warm-gray hover:text-stone-gray"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Scope filter */}
              <select
                value={adminAssetsScope}
                onChange={e => setAdminAssetsScope(e.target.value)}
                className="input-cozy text-sm"
              >
                <option value="">{t('admin.assets.allScopes')}</option>
                <option value="GLOBAL">{t('assetScope.GLOBAL')}</option>
                <option value="USER">{t('assetScope.USER')}</option>
                <option value="CAMPAIGN">{t('assetScope.CAMPAIGN')}</option>
              </select>

              {/* Type filter */}
              <select
                value={adminAssetsType}
                onChange={e => setAdminAssetsType(e.target.value)}
                className="input-cozy text-sm"
                aria-label={t('admin.type')}
              >
                <option value="">{t('admin.assets.allTypes')}</option>
                <option value="MAP">{t('admin.types.MAP')}</option>
                <option value="TOKEN">{t('admin.types.TOKEN')}</option>
                <option value="AUDIO">{t('admin.types.AUDIO')}</option>
                <option value="AVATAR">{t('admin.types.AVATAR')}</option>
                <option value="DOCUMENT">{t('admin.types.DOCUMENT')}</option>
              </select>

              {/* Uploader filter: an asset whose uploader was deleted, in no
                  campaign, is readable by admins alone */}
              <select
                value={adminAssetsOwner}
                onChange={e => setAdminAssetsOwner(e.target.value)}
                className="input-cozy text-sm"
                aria-label={t('admin.uploader')}
              >
                <option value="">{t('admin.assets.anyUploader')}</option>
                <option value="none">{t('admin.assets.noUploader')}</option>
              </select>
            </div>

            {adminAssetsError && (
              <div className="bg-danger/10 border border-danger/30 text-danger-ink rounded-lg p-4 mb-4 text-sm">
                {adminAssetsError}
              </div>
            )}

            <div className="glass-panel overflow-hidden">
              {adminAssetsLoading && adminAssets.length === 0 ? (
                <TableSkeleton rows={8} columns={7} />
              ) : adminAssets.length === 0 ? (
                <div className="text-center py-12 text-warm-gray">
                  <Layers className="w-10 h-10 mx-auto mb-3 opacity-30" />
                  <p className="text-sm">{t('admin.assets.none')}</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-warm-gray/20 bg-moss-green/5">
                        <th className="text-left px-3 py-3 text-xs font-semibold text-warm-gray uppercase tracking-wide w-14">{t('admin.assets.preview')}</th>
                        <th className="text-left px-3 py-3 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.name')}</th>
                        <th className="text-left px-3 py-3 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.type')}</th>
                        <th className="text-left px-3 py-3 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.assets.scope')}</th>
                        <th className="text-left px-3 py-3 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.uploader')}</th>
                        <th className="text-left px-3 py-3 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.campaign')}</th>
                        <th className="text-left px-3 py-3 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.size')}</th>
                        <th className="text-right px-3 py-3 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.actions')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {adminAssets.map(asset => {
                        const isScopePickerOpen = assetScopePicker?.assetId === asset.id;
                        const isChangingScope = assetScopeChanging === asset.id;
                        const isDeleting = assetDeleting === asset.id;

                        // Thumb URL
                        const thumbUrl = asset.type === AssetType.AVATAR
                          ? (asset.uploadedById ? api.getAssetUrl(asset.uploadedById, 'avatars') : '')
                          : asset.type === AssetType.MAP
                            ? api.getAssetUrl(asset.id, 'maps')
                            : asset.type === AssetType.TOKEN
                              ? api.getAssetUrl(asset.id, 'tokens')
                              : null;

                        return (
                          <React.Fragment key={asset.id}>
                            <tr className={`border-b border-warm-gray/10 hover:bg-moss-green/5 transition-colors ${isDeleting ? 'opacity-50' : ''}`}>
                              {/* Thumb */}
                              <td className="px-3 py-2">
                                <div className="w-10 h-10 rounded-sm bg-moss-green/10 overflow-hidden flex items-center justify-center shrink-0">
                                  {thumbUrl ? (
                                    <img src={thumbUrl} alt="" className="w-full h-full object-cover" onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }} />
                                  ) : asset.type === AssetType.AUDIO ? (
                                    <FileAudio className="w-5 h-5 text-spirit-ink" />
                                  ) : asset.type === AssetType.DOCUMENT ? (
                                    <FileText className="w-5 h-5 text-stone-gray/60" />
                                  ) : (
                                    <ImageIcon className="w-5 h-5 text-stone-gray/40" />
                                  )}
                                </div>
                              </td>
                              {/* Name */}
                              <td className="px-3 py-2 max-w-[180px]">
                                <p className="font-medium text-stone-gray truncate" title={asset.description ?? asset.name}>
                                  {asset.name}
                                </p>
                                {asset.description && (
                                  <p className="text-xs text-warm-gray truncate">{asset.description}</p>
                                )}
                              </td>
                              {/* Type */}
                              <td className="px-3 py-2">
                                <span className="inline-flex items-center gap-1 text-xs px-1.5 py-0.5 rounded-full bg-parchment border border-moss-green/20 text-stone-gray">
                                  {asset.type === AssetType.MAP && <MapPin className="w-3 h-3 text-accent-ink" />}
                                  {asset.type === AssetType.TOKEN && <UserIcon className="w-3 h-3 text-brand-ink" />}
                                  {asset.type === AssetType.AUDIO && <FileAudio className="w-3 h-3 text-spirit-ink" />}
                                  {asset.type === AssetType.AVATAR && <UserIcon className="w-3 h-3 text-accent-ink" />}
                                  {asset.type === AssetType.DOCUMENT && <FileText className="w-3 h-3 text-stone-gray" />}
                                  {t(`admin.typeTag.${asset.type}`)}
                                </span>
                              </td>
                              {/* Scope */}
                              <td className="px-3 py-2">
                                <span className={`inline-flex items-center gap-1 text-xs px-1.5 py-0.5 rounded-full font-medium ${
                                  asset.scope === AssetScope.GLOBAL
                                    ? 'bg-spirit/10 text-spirit-ink'
                                    : asset.scope === AssetScope.USER
                                      ? 'bg-moss-green/15 text-brand-ink'
                                      : 'bg-warm-amber/15 text-accent-ink'
                                }`}>
                                  {asset.scope === AssetScope.GLOBAL && <Globe className="w-3 h-3" />}
                                  {asset.scope === AssetScope.USER && <UserIcon className="w-3 h-3" />}
                                  {asset.scope === AssetScope.CAMPAIGN && <Users className="w-3 h-3" />}
                                  {assetScopeLabel(asset.scope)}
                                </span>
                              </td>
                              {/* Uploader */}
                              <td className="px-3 py-2 text-warm-gray text-xs">
                                {asset.uploadedBy?.displayName ?? t('admin.assets.noOne')}
                              </td>
                              {/* Campaign */}
                              <td className="px-3 py-2 text-warm-gray text-xs">
                                {asset.campaign?.name ?? '—'}
                              </td>
                              {/* Size */}
                              <td className="px-3 py-2 text-warm-gray text-xs whitespace-nowrap">
                                {formatFileSize(asset.fileSize, ADMIN_SIZES)}
                              </td>
                              {/* Actions */}
                              <td className="px-3 py-2">
                                <div className="flex items-center justify-end gap-1.5">
                                  {/* Scope change dropdown */}
                                  <div className="relative">
                                    <select
                                      value={asset.scope}
                                      disabled={isChangingScope || isDeleting}
                                      onChange={e => {
                                        const newScope = e.target.value;
                                        if (newScope === AssetScope.CAMPAIGN) {
                                          setAssetScopePicker({ assetId: asset.id, campaignId: '' });
                                        } else if (newScope !== asset.scope) {
                                          handleAdminAssetScopeChange(asset, newScope);
                                        }
                                      }}
                                      className="text-xs py-1 px-2 pr-6 rounded-sm border border-moss-green/30 text-stone-gray bg-paper-white hover:border-moss-green/60 cursor-pointer disabled:opacity-50 appearance-none"
                                      title={t('admin.assets.changeScope')}
                                    >
                                      <option value={AssetScope.GLOBAL}>{t('assetScope.GLOBAL')}</option>
                                      <option value={AssetScope.USER}>{t('assetScope.USER')}</option>
                                      <option value={AssetScope.CAMPAIGN}>{t('admin.assets.campaignOption')}</option>
                                    </select>
                                    {isChangingScope && (
                                      <Loader2 className="absolute right-1.5 top-1/2 -translate-y-1/2 w-3 h-3 animate-spin text-brand-ink pointer-events-none" />
                                    )}
                                    {!isChangingScope && (
                                      <ArrowRightLeft className="absolute right-1.5 top-1/2 -translate-y-1/2 w-3 h-3 text-warm-gray/60 pointer-events-none" />
                                    )}
                                  </div>
                                  {/* Delete */}
                                  <button
                                    onClick={() => setAssetToDelete(asset)}
                                    disabled={isDeleting || isChangingScope}
                                    className="text-xs py-1 px-2 flex items-center gap-1 rounded-sm border border-danger/30 text-danger-ink hover:bg-danger/10 transition-colors disabled:opacity-50"
                                    title={t('admin.assets.delete')}
                                    aria-label={t('admin.assets.deleteAria', { name: asset.name })}
                                  >
                                    {isDeleting
                                      ? <Loader2 className="w-3 h-3 animate-spin" />
                                      : <Trash2 className="w-3 h-3" />
                                    }
                                  </button>
                                </div>
                              </td>
                            </tr>

                            {/* Campaign picker row */}
                            {isScopePickerOpen && (
                              <tr className="bg-warm-amber/5 border-b border-warm-gray/10">
                                <td colSpan={8} className="px-6 py-3">
                                  <div className="flex items-center gap-3 max-w-lg">
                                    <Users className="w-4 h-4 text-accent-ink shrink-0" />
                                    <p className="text-xs text-stone-gray font-medium whitespace-nowrap">{t('admin.assets.moveTo')}</p>
                                    <select
                                      value={assetScopePicker?.campaignId ?? ''}
                                      onChange={e => setAssetScopePicker(p => p ? { ...p, campaignId: e.target.value } : null)}
                                      className="input-cozy text-xs flex-1"
                                      autoFocus
                                    >
                                      <option value="">{t('admin.assets.select')}</option>
                                      {adminCampaigns.map(c => (
                                        <option key={c.id} value={c.id}>{c.name}</option>
                                      ))}
                                    </select>
                                    <Button
                                      onClick={() => {
                                      if (assetScopePicker?.campaignId) {
                                      handleAdminAssetScopeChange(asset, AssetScope.CAMPAIGN, assetScopePicker.campaignId);
                                      }
                                      }}
                                      disabled={!assetScopePicker?.campaignId || isChangingScope}
                                      className="text-xs py-1 px-3 flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed"
                                    >
                                      {isChangingScope && <Loader2 className="w-3 h-3 animate-spin" />}
                                      {t('admin.assets.move')}
                                    </Button>
                                    <Button
                                      onClick={() => setAssetScopePicker(null)}
                                      variant="secondary" className="text-xs py-1 px-3"
                                    >
                                      {t('admin.cancel')}
                                    </Button>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Footer: count + pagination */}
              {adminAssetsTotal > 0 && (
                <div className="px-4 py-3 border-t border-warm-gray/10 flex items-center justify-between text-xs text-warm-gray">
                  <span>
                    {t('admin.assets.total', { count: adminAssetsTotal })}
                    {(adminAssetsScope || adminAssetsType || adminAssetsSearch || adminAssetsOwner) ? ` ${t('admin.assets.filtered')}` : ''}
                  </span>
                  {adminAssetsTotalPages > 1 && (
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => setAdminAssetsPage(p => Math.max(1, p - 1))}
                        disabled={adminAssetsPage <= 1 || adminAssetsLoading}
                        className="p-1 rounded-sm hover:bg-moss-green/10 disabled:opacity-40"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <span>{t('admin.page', { page: adminAssetsPage, total: adminAssetsTotalPages })}</span>
                      <button
                        onClick={() => setAdminAssetsPage(p => Math.min(adminAssetsTotalPages, p + 1))}
                        disabled={adminAssetsPage >= adminAssetsTotalPages || adminAssetsLoading}
                        className="p-1 rounded-sm hover:bg-moss-green/10 disabled:opacity-40"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            <OrphanedFilesPanel />
          </div>
        )}

        {/* ===== SETTINGS TAB ===== */}
        {activeTab === 'settings' && (
          <div role="tabpanel" id="tabpanel-settings" aria-labelledby="tab-settings" className="max-w-2xl space-y-6">
            <h2 className="text-xl font-semibold text-brand-ink">{t('admin.settings.title')}</h2>

            {settingsLoading && !settings ? (
              <div className="flex items-center justify-center py-20">
                <Loader2 className="w-8 h-8 text-brand-ink animate-spin" />
              </div>
            ) : !settings ? (
              <SettingsLoadFailed message={settingsLoadError} onRetry={loadSettings} />
            ) : (
              <section className="glass-panel p-6 space-y-6">
                {/* Instance Name */}
                <div>
                  <label htmlFor="admin-instance-name" className="block text-sm font-medium text-stone-gray mb-1">
                    {t('admin.settings.instanceName')}
                  </label>
                  <input
                    id="admin-instance-name"
                    type="text"
                    value={settingsForm.instanceName}
                    maxLength={100}
                    onChange={e => setSettingsForm(f => ({ ...f, instanceName: e.target.value }))}
                    className="input-cozy w-full"
                    placeholder="QuestForge VTT"
                  />
                  <p className="text-xs text-warm-gray mt-1">
                    {t('admin.settings.instanceNameHint')}
                  </p>
                </div>

                {/* Allow Registration */}
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-stone-gray">{t('admin.settings.registration')}</p>
                    <p className="text-xs text-warm-gray mt-0.5">
                      {t('admin.settings.registrationHint')}
                    </p>
                  </div>
                  <button
                    onClick={() => setSettingsForm(f => ({ ...f, allowRegistration: !f.allowRegistration }))}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                      settingsForm.allowRegistration ? 'bg-moss-green' : 'bg-warm-gray/40'
                    }`}
                    role="switch"
                    aria-checked={settingsForm.allowRegistration}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                        settingsForm.allowRegistration ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                {/* Require Admin Approval */}
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-stone-gray">{t('admin.settings.approval')}</p>
                    <p className="text-xs text-warm-gray mt-0.5">
                      {t('admin.settings.approvalHint')}
                    </p>
                  </div>
                  <button
                    onClick={() => setSettingsForm(f => ({ ...f, requireAdminApproval: !f.requireAdminApproval }))}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                      settingsForm.requireAdminApproval ? 'bg-moss-green' : 'bg-warm-gray/40'
                    }`}
                    role="switch"
                    aria-checked={settingsForm.requireAdminApproval}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                        settingsForm.requireAdminApproval ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                <div className="pt-2 border-t border-warm-gray/20 flex items-center gap-3">
                  {settingsError && (
                    <p className="text-sm text-danger-ink flex-1">{settingsError}</p>
                  )}
                  <Button
                    onClick={handleSaveSettings}
                    disabled={settingsSaving}
                    className="flex items-center gap-2 ml-auto"
                  >
                    {settingsSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                    {t('admin.settings.save')}
                  </Button>
                </div>

              </section>
            )}

            {/* ---- SMTP Configuration (read-only) ---- */}
            <section className="glass-panel p-6 space-y-4">
              <div className="flex items-center gap-2 pb-2 border-b border-warm-gray/20">
                <Mail className="w-4 h-4 text-accent-ink" />
                <h3 className="font-semibold text-brand-ink text-sm">{t('admin.smtp.title')}</h3>
                <span className="ml-auto text-xs text-warm-gray">{t('admin.readOnly')}</span>
              </div>

              {configLoading ? (
                <div className="flex items-center gap-2 text-sm text-warm-gray">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {t('admin.loading')}
                </div>
              ) : serverConfig ? (
                <div className="space-y-3">
                  <div className="flex items-center gap-3">
                    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${
                      serverConfig.smtp.configured
                        ? 'bg-success/10 text-success-ink'
                        : 'bg-warning/10 text-warning-ink'
                    }`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${serverConfig.smtp.configured ? 'bg-success' : 'bg-warning'}`} />
                      {serverConfig.smtp.configured ? t('admin.smtp.on') : t('admin.smtp.off')}
                    </span>
                    {serverConfig.smtp.configured && (
                      <span className="text-xs text-warm-gray">
                        {serverConfig.smtp.host}:{serverConfig.smtp.port}
                        {serverConfig.smtp.secure ? ' (TLS)' : ' (STARTTLS)'}
                        {serverConfig.smtp.user ? ` · ${serverConfig.smtp.user}` : ''}
                      </span>
                    )}
                  </div>

                  {serverConfig.smtp.configured && (
                    <div className="flex items-center gap-3">
                      <button
                        onClick={handleSmtpTest}
                        disabled={smtpTesting}
                        className="flex items-center gap-2 text-sm py-1.5 px-3 rounded-lg border border-moss-green/30 text-brand-ink hover:bg-moss-green/10 transition-colors disabled:opacity-50"
                      >
                        {smtpTesting
                          ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          : <Mail className="w-3.5 h-3.5" />
                        }
                        {t('admin.smtp.test')}
                      </button>
                      {smtpTestResult && (
                        <span className={`text-xs ${smtpTestResult.ok ? 'text-success-ink' : 'text-danger-ink'}`}>
                          {smtpTestResult.ok ? '✓' : '✗'} {smtpTestResult.message}
                        </span>
                      )}
                    </div>
                  )}

                  {!serverConfig.smtp.configured && (
                    <p className="text-xs text-warm-gray">
                      <Trans
                        i18nKey="admin.smtp.howTo"
                        components={{ code: <code className="font-mono bg-warm-gray/10 px-1 rounded-sm" /> }}
                      />
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-xs text-warm-gray">{t('admin.smtp.loadFailed')}</p>
              )}
            </section>

            {/* ---- Upload Size Limits (read-only) ---- */}
            <section className="glass-panel p-6 space-y-4">
              <div className="flex items-center gap-2 pb-2 border-b border-warm-gray/20">
                <FolderOpen className="w-4 h-4 text-accent-ink" />
                <h3 className="font-semibold text-brand-ink text-sm">{t('admin.uploads.title')}</h3>
                <span className="ml-auto text-xs text-warm-gray">{t('admin.readOnly')}</span>
              </div>

              {configLoading ? (
                <div className="flex items-center gap-2 text-sm text-warm-gray">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {t('admin.loading')}
                </div>
              ) : serverConfig ? (
                <div>
                  <table className="w-full text-sm">
                    <tbody>
                      {(Object.entries(serverConfig.uploadLimits) as [keyof ServerUploadLimits, number][]).map(([type, bytes]) => (
                        <tr key={type} className="border-b border-warm-gray/10 last:border-0">
                          <td className="py-1.5 text-stone-gray font-medium w-24">{t(`admin.typeTag.${type}`)}</td>
                          <td className="py-1.5 text-warm-gray">{formatFileSize(bytes, ADMIN_SIZES)}</td>
                          <td className="py-1.5 text-right text-xs text-warm-gray/60">
                            <code className="font-mono">MAX_{type}_SIZE_MB</code>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="text-xs text-warm-gray/70 mt-3">
                    <Trans
                      i18nKey="admin.uploads.proxy"
                      values={{ size: requiredProxyBodyMB(serverConfig.uploadLimits) }}
                      components={{
                        strong: <strong />,
                        code: <code className="font-mono bg-warm-gray/10 px-1 rounded-sm" />,
                      }}
                    />
                  </p>
                </div>
              ) : (
                <p className="text-xs text-warm-gray">{t('admin.uploads.loadFailed')}</p>
              )}
            </section>

            {/* ---- Session Timeouts (read-only) ---- */}
            <section className="glass-panel p-6 space-y-4">
              <div className="flex items-center gap-2 pb-2 border-b border-warm-gray/20">
                <Clock className="w-4 h-4 text-accent-ink" />
                <h3 className="font-semibold text-brand-ink text-sm">{t('admin.timeouts.title')}</h3>
                <span className="ml-auto text-xs text-warm-gray">{t('admin.readOnly')}</span>
              </div>

              {configLoading ? (
                <div className="flex items-center gap-2 text-sm text-warm-gray">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {t('admin.loading')}
                </div>
              ) : serverConfig ? (
                <table className="w-full text-sm">
                  <tbody>
                    <tr className="border-b border-warm-gray/10">
                      <td className="py-1.5 text-stone-gray font-medium">{t('admin.timeouts.session')}</td>
                      <td className="py-1.5 text-warm-gray">
                        {formatDuration(serverConfig.sessionTimeoutMs, 'largest')}
                      </td>
                      <td className="py-1.5 text-right text-xs text-warm-gray/60">
                        <code className="font-mono">SESSION_MAX_AGE</code>
                      </td>
                    </tr>
                    <tr>
                      <td className="py-1.5 text-stone-gray font-medium">{t('admin.timeouts.remember')}</td>
                      <td className="py-1.5 text-warm-gray">
                        {formatDuration(serverConfig.rememberMeTimeoutMs, 'largest')}
                      </td>
                      <td className="py-1.5 text-right text-xs text-warm-gray/60">
                        <code className="font-mono">REMEMBER_ME_MAX_AGE</code>
                      </td>
                    </tr>
                  </tbody>
                </table>
              ) : (
                <p className="text-xs text-warm-gray">{t('admin.timeouts.loadFailed')}</p>
              )}
            </section>
          </div>
        )}

        {/* ===== APPEARANCE TAB ===== */}
        {activeTab === 'appearance' && (
          <div role="tabpanel" id="tabpanel-appearance" aria-labelledby="tab-appearance" className="max-w-3xl space-y-6">
            <div>
              <h2 className="text-xl font-semibold text-brand-ink">{t('admin.look.title')}</h2>
              <p className="text-sm text-warm-gray mt-1">
                <Trans i18nKey="admin.look.intro" components={{ profile: <span className="font-medium" /> }} />
              </p>
            </div>

            {settingsLoading && !settings ? (
              <div className="flex items-center justify-center py-20">
                <Loader2 className="w-8 h-8 text-brand-ink animate-spin" />
              </div>
            ) : !settings ? (
              <SettingsLoadFailed message={settingsLoadError} onRetry={loadSettings} />
            ) : (
              <>
                <ThemePicker
                  themeId={appearanceForm.themeId}
                  fontId={appearanceForm.fontId}
                  customColors={appearanceForm.customColors}
                  onChange={(next) => {
                    setAppearanceForm(f => ({
                      ...f,
                      themeId: next.themeId,
                      fontId: next.fontId,
                      customColors: next.customColors,
                    }));
                  }}
                />
                {/* Save Appearance */}
                <div className="flex items-center gap-3">
                  {appearanceError && (
                    <p className="text-sm text-danger-ink flex-1">{appearanceError}</p>
                  )}
                  <Button
                    onClick={async () => {
                    setAppearanceSaving(true);
                    setAppearanceError('');
                    try {
                    const updateData: Record<string, unknown> = {
                    themeId: appearanceForm.themeId,
                    fontId: appearanceForm.fontId,
                    };
                    if (appearanceForm.themeId === 'custom') {
                    updateData.customThemeColors = appearanceForm.customColors;
                    }
                    await adminService.updateSettings(updateData);
                    await refreshAppearance();
                    showToast(t('admin.look.saved'), 'success');
                    } catch (err: unknown) {
                    setAppearanceError(apiErrorMessage(err) || t('admin.look.saveFailed'));
                    } finally {
                    setAppearanceSaving(false);
                    }
                    }}
                    disabled={appearanceSaving}
                    className="flex items-center gap-2 ml-auto"
                  >
                    {appearanceSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                    {t('admin.look.save')}
                  </Button>
                  <Button
                    onClick={() => {
                    const defaultTheme = PRESET_THEMES[0];
                    setAppearanceForm(f => ({ ...f, themeId: 'cozy-default', fontId: 'default' }));
                    applyThemeColors(defaultTheme.colors);
                    applyFont(FONT_OPTIONS[0]);
                    }}
                    variant="secondary" className="text-sm"
                  >
                    {t('admin.look.reset')}
                  </Button>
                </div>
              </>
            )}
          </div>
        )}

        {/* ===== BACKUPS TAB ===== */}
        {activeTab === 'backups' && (
          <div role="tabpanel" id="tabpanel-backups" aria-labelledby="tab-backups" className="max-w-3xl space-y-6">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-semibold text-brand-ink">{t('admin.backups.title')}</h2>
              <div className="flex items-center gap-2">
                <Button
                  onClick={handleCreateBackup}
                  disabled={creatingBackup}
                  className="flex items-center gap-2 text-sm py-1.5 px-3"
                >
                  {creatingBackup
                    ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    : <HardDrive className="w-3.5 h-3.5" />
                  }
                  {t('admin.backups.create')}
                </Button>
                <Button
                  onClick={loadBackups}
                  disabled={backupsLoading}
                  variant="secondary" className="flex items-center gap-2 text-sm py-1.5 px-3"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${backupsLoading ? 'animate-spin' : ''}`} />
                  {t('admin.refresh')}
                </Button>
              </div>
            </div>

            {backupCreateError && (
              <div className="bg-danger/10 border border-danger/30 text-danger-ink rounded-lg p-4 text-sm flex items-start gap-2">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{backupCreateError}</span>
              </div>
            )}

            {backupsError && (
              <div className="bg-danger/10 border border-danger/30 text-danger-ink rounded-lg p-4 text-sm">
                {backupsError}
              </div>
            )}

            <section className="glass-panel overflow-hidden">
              <div className="px-4 py-3 border-b border-warm-gray/20 flex items-center gap-2">
                <Database className="w-4 h-4 text-brand-ink" />
                <h3 className="font-semibold text-brand-ink text-sm">{t('admin.backups.available')}</h3>
                {backups.length > 0 && (
                  <span className="ml-auto text-xs text-warm-gray">{t('admin.backups.count', { count: backups.length })}</span>
                )}
              </div>

              {backupsLoading && backups.length === 0 ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="w-6 h-6 text-brand-ink animate-spin" />
                </div>
              ) : backups.length === 0 ? (
                <div className="text-center py-10 text-warm-gray">
                  <HardDrive className="w-8 h-8 mx-auto mb-2 opacity-30" />
                  <p className="text-sm">{t('admin.backups.none')}</p>
                  <p className="text-xs mt-1"><Trans i18nKey="admin.backups.first" components={{ strong: <strong /> }} /></p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-warm-gray/10 bg-moss-green/5">
                        <th className="text-left px-4 py-2 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.backups.filename')}</th>
                        <th className="text-left px-4 py-2 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.size')}</th>
                        <th className="text-left px-4 py-2 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.backups.created')}</th>
                        <th className="text-right px-4 py-2 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.actions')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {backups.map(b => (
                        <tr key={b.filename} className="border-b border-warm-gray/10 hover:bg-moss-green/5">
                          <td className="px-4 py-2.5 font-mono text-xs text-stone-gray">{b.filename}</td>
                          <td className="px-4 py-2.5 text-warm-gray text-xs">{formatFileSize(b.sizeBytes, ADMIN_SIZES)}</td>
                          <td className="px-4 py-2.5 text-warm-gray text-xs">{formatRelativeTime(b.createdAt)}</td>
                          <td className="px-4 py-2.5">
                            <div className="flex items-center justify-end gap-1.5">
                              <a
                                href={adminService.getBackupDownloadUrl(b.filename)}
                                download={b.filename}
                                className="text-xs py-1 px-2 flex items-center gap-1 rounded-sm border border-moss-green/30 text-brand-ink hover:bg-moss-green/10 transition-colors"
                              >
                                <Download className="w-3 h-3" />
                                {t('admin.backups.download')}
                              </a>
                              <button
                                onClick={() => setBackupToDelete(b.filename)}
                                disabled={deletingBackupFile === b.filename}
                                className="text-xs py-1 px-2 flex items-center gap-1 rounded-sm border border-danger/30 text-danger-ink hover:bg-danger/10 transition-colors disabled:opacity-50"
                                title={t('admin.backups.delete')}
                                aria-label={t('admin.backups.deleteAria', { name: b.filename })}
                              >
                                {deletingBackupFile === b.filename
                                  ? <Loader2 className="w-3 h-3 animate-spin" />
                                  : <Trash2 className="w-3 h-3" />
                                }
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="glass-panel overflow-hidden border border-danger/40">
              <div className="px-4 py-3 border-b border-danger/30 flex items-center gap-2 bg-danger/10">
                <RotateCcw className="w-4 h-4 text-danger-ink" />
                <h3 className="font-semibold text-danger-ink text-sm">{t('admin.restore.title')}</h3>
              </div>
              <div className="p-5 space-y-4">
                {restoreResult ? (
                  <div className="bg-moss-green/10 border border-moss-green/30 rounded-lg p-4 text-center space-y-2">
                    <p className="text-sm font-semibold text-brand-ink">{t('admin.restore.done')}</p>
                    <p className="text-xs text-warm-gray">
                      <Trans
                        i18nKey="admin.restore.doneBody"
                        components={{ file: <span className="font-mono">{restoreResult.safetyBackup}</span> }}
                      />
                    </p>
                    {/* A full page load: this session went with the old database. */}
                    <a
                      href="/auth/login"
                      className="inline-block text-xs py-1.5 px-4 rounded-lg bg-moss-green text-brand-text hover:bg-brand-hover transition-colors font-medium"
                    >
                      {t('admin.restore.toLogin')}
                    </a>
                  </div>
                ) : (
                  <>
                    <div className="bg-danger/10 border border-danger/60 rounded-lg p-3 flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-danger-ink mt-0.5 shrink-0" />
                      <p className="text-xs text-danger-ink">
                        <Trans i18nKey="admin.restore.warning" components={{ strong: <strong /> }} />
                      </p>
                    </div>

                    <div>
                      <input
                        ref={restoreInputRef}
                        type="file"
                        accept=".zip"
                        className="hidden"
                        onChange={(e) => {
                          setRestoreFile(e.target.files?.[0] ?? null);
                          setRestoreError('');
                        }}
                      />
                      <Button
                        onClick={() => restoreInputRef.current?.click()}
                        variant="secondary" className="flex items-center gap-2 text-sm py-1.5 px-3"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        {restoreFile ? t('admin.restore.changeFile') : t('admin.restore.selectFile')}
                      </Button>
                      {restoreFile && (
                        <p className="text-xs text-warm-gray mt-1.5 font-mono">
                          {restoreFile.name} ({formatFileSize(restoreFile.size, ADMIN_SIZES)})
                        </p>
                      )}
                    </div>

                    {restoreError && (
                      <div className="bg-danger/10 border border-danger/30 text-danger-ink rounded-lg p-3 text-xs flex items-start gap-2">
                        <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                        {restoreError}
                      </div>
                    )}

                    {restoreFile && (
                      <button
                        onClick={handleRestoreBackup}
                        disabled={restoring}
                        className="flex items-center gap-2 text-sm py-1.5 px-4 rounded-lg bg-danger-fill text-white hover:bg-danger-fill disabled:opacity-50 transition-colors font-medium"
                      >
                        {restoring
                          ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> {t('admin.restore.busy')}</>
                          : <><RotateCcw className="w-3.5 h-3.5" /> {t('admin.restore.button')}</>
                        }
                      </button>
                    )}
                  </>
                )}
              </div>
            </section>
          </div>
        )}

        {/* ===== ACTIVITY TAB ===== */}
        {activeTab === 'compendium' && (
          <div role="tabpanel" id="tabpanel-compendium" aria-labelledby="tab-compendium">
            <CompendiumPanel />
          </div>
        )}

        {activeTab === 'activity' && (
          <div role="tabpanel" id="tabpanel-activity" aria-labelledby="tab-activity">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-xl font-semibold text-brand-ink">{t('admin.activity.title')}</h2>
              <Button
                onClick={loadActivity}
                disabled={activityLoading}
                variant="secondary" className="flex items-center gap-2 text-sm py-1.5 px-3"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${activityLoading ? 'animate-spin' : ''}`} />
                {t('admin.refresh')}
              </Button>
            </div>

            {activityError && (
              <div className="bg-danger/10 border border-danger/30 text-danger-ink rounded-lg p-4 mb-6 text-sm">
                {activityError}
              </div>
            )}

            {activityLoading && !activity ? (
              <div className="space-y-4">
                {[...Array(3)].map((_, i) => (
                  <div key={i} className="glass-panel overflow-hidden">
                    <TableSkeleton rows={4} columns={4} />
                  </div>
                ))}
              </div>
            ) : (
              <div className="space-y-8">

                {/* Currently Online */}
                <section className="glass-panel overflow-hidden">
                  <div className="px-4 py-3 border-b border-warm-gray/20 flex items-center gap-2">
                    <Wifi className="w-4 h-4 text-success-ink" />
                    <h3 className="font-semibold text-brand-ink text-sm">{t('admin.activity.online')}</h3>
                    {activity?.onlineUsers && (
                      <span className="ml-auto text-xs font-medium text-success-ink">
                        {t('admin.activity.sessions', { count: activity.onlineUsers.length })}
                      </span>
                    )}
                  </div>
                  {!activity?.onlineUsers?.length ? (
                    <p className="text-sm text-warm-gray text-center py-6">{t('admin.activity.noOnline')}</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-warm-gray/10 bg-moss-green/5">
                            <th className="text-left px-4 py-2 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.user')}</th>
                            <th className="text-left px-4 py-2 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.email')}</th>
                            <th className="text-left px-4 py-2 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.roleHeading')}</th>
                            <th className="text-left px-4 py-2 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.lastLogin')}</th>
                            <th className="text-left px-4 py-2 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.activity.expires')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {activity.onlineUsers.map((u: AdminOnlineUser) => (
                            <tr key={u.id} className="border-b border-warm-gray/10 hover:bg-moss-green/5">
                              <td className="px-4 py-2">
                                <div className="flex items-center gap-2">
                                  <span className="inline-block w-2 h-2 rounded-full bg-success shrink-0" />
                                  <span className="font-medium text-stone-gray">{u.displayName}</span>
                                </div>
                              </td>
                              <td className="px-4 py-2 text-warm-gray">{u.email}</td>
                              <td className="px-4 py-2">
                                <span className={`text-xs px-1.5 py-0.5 rounded-full ${
                                  u.platformRole === PlatformRole.ADMIN
                                    ? 'bg-moss-green/15 text-brand-ink'
                                    : 'bg-warm-gray/20 text-warm-gray'
                                }`}>
                                  {t(`admin.role.${u.platformRole}`)}
                                </span>
                              </td>
                              <td className="px-4 py-2 text-warm-gray text-xs">{u.lastLoginAt ? formatRelativeTime(u.lastLoginAt) : '\u2014'}</td>
                              <td className="px-4 py-2 text-xs text-warm-gray">{formatExpiry(u.sessionExpiry)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>

                {/* Recent Admin Actions */}
                <section className="glass-panel overflow-hidden">
                  <div className="px-4 py-3 border-b border-warm-gray/20 flex items-center gap-2">
                    <Clock className="w-4 h-4 text-accent-ink" />
                    <h3 className="font-semibold text-brand-ink text-sm">{t('admin.activity.actions')}</h3>
                    <span className="text-xs text-warm-gray ml-auto">{t('admin.activity.last100')}</span>
                  </div>
                  {!activity?.recentLogs?.length ? (
                    <p className="text-sm text-warm-gray text-center py-6">{t('admin.activity.noActions')}</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-warm-gray/10 bg-moss-green/5">
                            <th className="text-left px-4 py-2 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.activity.time')}</th>
                            <th className="text-left px-4 py-2 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.activity.level')}</th>
                            <th className="text-left px-4 py-2 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.activity.by')}</th>
                            <th className="text-left px-4 py-2 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.activity.action')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {activity.recentLogs.map((log: AdminSystemLog) => (
                            <tr key={log.id} className="border-b border-warm-gray/10 hover:bg-moss-green/5">
                              <td className="px-4 py-2 text-warm-gray text-xs whitespace-nowrap">{formatRelativeTime(log.createdAt)}</td>
                              <td className="px-4 py-2">
                                <span className={`text-xs px-1.5 py-0.5 rounded-full ${LOG_LEVEL_COLORS[log.level] ?? 'bg-warm-gray/20 text-warm-gray'}`}>
                                  {t(`admin.level.${log.level as 'INFO'}`, { defaultValue: log.level })}
                                </span>
                              </td>
                              <td className="px-4 py-2 text-sm"><LogActor log={log} /></td>
                              <td className="px-4 py-2 text-stone-gray">
                                {serverText(log.message)}
                                <LogChanges context={log.context} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>

                {/* Recent Registrations */}
                <section className="glass-panel overflow-hidden">
                  <div className="px-4 py-3 border-b border-warm-gray/20 flex items-center gap-2">
                    <Users className="w-4 h-4 text-brand-ink" />
                    <h3 className="font-semibold text-brand-ink text-sm">{t('admin.activity.registrations')}</h3>
                    <span className="text-xs text-warm-gray ml-auto">{t('admin.activity.recent50')}</span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-warm-gray/10 bg-moss-green/5">
                          <th className="text-left px-4 py-2 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.user')}</th>
                          <th className="text-left px-4 py-2 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.email')}</th>
                          <th className="text-left px-4 py-2 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.roleHeading')}</th>
                          <th className="text-left px-4 py-2 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.mfa')}</th>
                          <th className="text-left px-4 py-2 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.joined')}</th>
                          <th className="text-left px-4 py-2 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.lastLogin')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {!activity?.recentUsers.length ? (
                          <tr>
                            <td colSpan={6} className="text-center py-8 text-warm-gray">{t('admin.activity.noUsers')}</td>
                          </tr>
                        ) : (
                          activity.recentUsers.map(u => (
                            <tr key={u.id} className="border-b border-warm-gray/10 hover:bg-moss-green/5">
                              <td className="px-4 py-2 font-medium text-stone-gray">{u.displayName}</td>
                              <td className="px-4 py-2 text-warm-gray">{u.email}</td>
                              <td className="px-4 py-2">
                                <span className={`text-xs px-1.5 py-0.5 rounded-full ${
                                  u.platformRole === PlatformRole.ADMIN
                                    ? 'bg-moss-green/15 text-brand-ink'
                                    : 'bg-warm-gray/20 text-warm-gray'
                                }`}>
                                  {t(`admin.role.${u.platformRole}`)}
                                </span>
                              </td>
                              <td className="px-4 py-2">
                                <span className={`text-xs ${u.mfaEnabled ? 'text-success-ink' : 'text-warm-gray'}`}>
                                  {u.mfaEnabled ? t('admin.on') : t('admin.off')}
                                </span>
                              </td>
                              <td className="px-4 py-2 text-warm-gray text-xs">{formatDate(u.createdAt)}</td>
                              <td className="px-4 py-2 text-warm-gray text-xs">{formatDate(u.lastLoginAt)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>

                {/* Recent Game Sessions */}
                <section className="glass-panel overflow-hidden">
                  <div className="px-4 py-3 border-b border-warm-gray/20 flex items-center gap-2">
                    <CalendarDays className="w-4 h-4 text-info-ink" />
                    <h3 className="font-semibold text-brand-ink text-sm">{t('admin.activity.games')}</h3>
                    <span className="text-xs text-warm-gray ml-auto">{t('admin.activity.recent20')}</span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-warm-gray/10 bg-moss-green/5">
                          <th className="text-left px-4 py-2 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.campaign')}</th>
                          <th className="text-left px-4 py-2 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.activity.sessionNumber')}</th>
                          <th className="text-left px-4 py-2 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.activity.started')}</th>
                          <th className="text-left px-4 py-2 text-xs font-semibold text-warm-gray uppercase tracking-wide">{t('admin.activity.ended')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {!activity?.recentSessions.length ? (
                          <tr>
                            <td colSpan={4} className="text-center py-8 text-warm-gray">{t('admin.activity.noGames')}</td>
                          </tr>
                        ) : (
                          activity.recentSessions.map(s => (
                            <tr key={s.id} className="border-b border-warm-gray/10 hover:bg-moss-green/5">
                              <td className="px-4 py-2 font-medium text-stone-gray">{s.campaign.name}</td>
                              <td className="px-4 py-2 text-warm-gray">#{s.sessionNumber}</td>
                              <td className="px-4 py-2 text-warm-gray text-xs">{formatDate(s.startedAt)}</td>
                              <td className="px-4 py-2 text-xs">
                                {s.endedAt
                                  ? <span className="text-warm-gray">{formatDate(s.endedAt)}</span>
                                  : <span className="text-success-ink font-medium">{t('admin.activity.inProgress')}</span>
                                }
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>

              </div>
            )}
          </div>
        )}

      </main>

      {/* ===== CREATE USER MODAL ===== */}
      {/* While the temporary password is on screen it closes only with Done,
          so nobody loses the one look they get at it. */}
      <Modal
        open={createUserOpen}
        onClose={closeCreateUserModal}
        title={createUserMode === 'invite' ? t('admin.inviteUser') : t('admin.createUser')}
        icon={createUserMode === 'invite' ? Mail : UserPlus}
        closeDisabled={!!newUserPassword || creatingUser}
      >
        {createUserSuccess ? (
          /* Invited, or created with the details emailed — no password to show */
          <div className="space-y-4">
            <div className="flex items-start gap-2">
              <Check className="w-4 h-4 text-success-ink mt-0.5 shrink-0" />
              <p className="text-sm text-success-ink font-medium">{createUserSuccess}</p>
            </div>
            <p className="text-xs text-warm-gray">
              {t('admin.create.ownPassword')}
            </p>
            <Button onClick={closeCreateUserModal} className="w-full">
              {t('admin.done')}
            </Button>
          </div>
        ) : newUserPassword ? (
          /* Success — show temp password */
          <div>
            <p className="text-sm text-success-ink font-medium mb-1">{t('admin.create.done')}</p>
            <p className="text-xs text-warm-gray mb-4">
              {t('admin.create.share')}
            </p>
            <div className="flex items-center gap-2 mb-4">
              <code className="flex-1 bg-warm-amber/10 border border-warm-amber/30 rounded-sm px-3 py-2 text-sm font-mono text-stone-gray select-all">
                {newUserPassword}
              </code>
              <Button
                onClick={() => handleCopyToClipboard(newUserPassword, setNewUserPasswordCopied)}
                variant="secondary" className="flex items-center gap-1 text-xs py-2 px-3"
              >
                {newUserPasswordCopied ? <Check className="w-3.5 h-3.5 text-success-ink" /> : <Copy className="w-3.5 h-3.5" />}
                {newUserPasswordCopied ? t('admin.copied') : t('admin.copy')}
              </Button>
            </div>
            <Button onClick={closeCreateUserModal} className="w-full">
              {t('admin.done')}
            </Button>
          </div>
        ) : (
          /* Form */
          <div className="space-y-4">
            <p className="text-xs text-warm-gray">
              {createUserMode === 'invite'
                ? t('admin.create.inviteHint')
                : serverConfig?.smtp.configured
                  ? t('admin.create.emailedHint')
                  : t('admin.create.passOnHint')}
            </p>

            {createUserError && (
              <div className="bg-danger/10 border border-danger/30 text-danger-ink rounded-lg p-3 text-sm">
                {createUserError}
              </div>
            )}

            <div>
              <label htmlFor="create-user-email" className="block text-sm font-medium text-stone-gray mb-1">
                {t('admin.email')} <span className="text-danger-ink">*</span>
              </label>
              <input
                id="create-user-email"
                type="email"
                value={createUserForm.email}
                onChange={e => setCreateUserForm(f => ({ ...f, email: e.target.value }))}
                className="input-cozy w-full"
                placeholder={t('admin.create.emailExample')}
                data-autofocus
              />
            </div>

            <div>
              <label htmlFor="create-user-name" className="block text-sm font-medium text-stone-gray mb-1">
                {t('admin.create.name')} <span className="text-warm-gray text-xs">{t('admin.create.optional')}</span>
              </label>
              <input
                id="create-user-name"
                type="text"
                value={createUserForm.displayName}
                onChange={e => setCreateUserForm(f => ({ ...f, displayName: e.target.value }))}
                className="input-cozy w-full"
                placeholder={t('admin.create.nameExample')}
                maxLength={50}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-stone-gray mb-2">{t('admin.create.role')}</label>
              <div className="flex gap-2">
                {(['USER', 'ADMIN'] as const).map(role => (
                  <button
                    key={role}
                    type="button"
                    onClick={() => setCreateUserForm(f => ({ ...f, platformRole: role }))}
                    className={`flex-1 py-2 rounded-lg text-sm font-medium border transition-colors ${
                      createUserForm.platformRole === role
                        ? role === 'ADMIN'
                          ? 'bg-moss-green text-brand-text border-moss-green'
                          : 'bg-stone-gray/20 text-stone-gray border-stone-gray/40'
                        : 'border-warm-gray/30 text-warm-gray hover:border-warm-gray/60'
                    }`}
                  >
                    {t(`admin.role.${role}`)}
                  </button>
                ))}
              </div>
            </div>

            <div className="pt-2 flex gap-2">
              <Button
                onClick={handleCreateUser}
                disabled={creatingUser || !createUserForm.email.trim()}
                className="flex-1 flex items-center justify-center gap-2"
              >
                {creatingUser && <Loader2 className="w-4 h-4 animate-spin" />}
                {createUserMode === 'invite' ? t('admin.create.sendInvite') : t('admin.createUser')}
              </Button>
              <Button
                onClick={closeCreateUserModal}
                disabled={creatingUser}
                variant="secondary" className="flex-1"
              >
                {t('admin.cancel')}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Delete asset confirmation; the in-use question follows if the server asks it */}
      <ConfirmDialog
        isOpen={assetToDelete !== null}
        title={t('admin.deleteAsset.title')}
        message={
          assetToDelete
            ? t(assetToDelete.campaign ? 'admin.deleteAsset.bodyInCampaign' : 'admin.deleteAsset.body', {
                name: assetToDelete.name,
                scope: assetScopeLabel(assetToDelete.scope),
                type: t(`admin.typeTag.${assetToDelete.type}`).toLowerCase(),
                uploader: assetToDelete.uploadedBy?.displayName ?? t('admin.deleteAsset.deletedAccount'),
                campaign: assetToDelete.campaign?.name,
              })
            : ''
        }
        confirmLabel={t('admin.delete')}
        variant="danger"
        onConfirm={handleAdminDeleteAsset}
        onCancel={() => setAssetToDelete(null)}
      />
      {assetDelete.inUseDialog}

      {/* Delete backup confirmation */}
      <ConfirmDialog
        isOpen={backupToDelete !== null}
        title={t('admin.deleteBackup.title')}
        message={t('admin.deleteBackup.body', { name: backupToDelete ?? '' })}
        confirmLabel={t('admin.deleteBackup.title')}
        variant="danger"
        onConfirm={() => backupToDelete && handleDeleteBackup(backupToDelete)}
        onCancel={() => setBackupToDelete(null)}
      />

      {/* Role change confirmation */}
      <ConfirmDialog
        isOpen={roleChangeTarget !== null}
        title={roleChangeTarget?.platformRole === PlatformRole.ADMIN ? t('admin.roleChange.removeTitle') : t('admin.roleChange.makeTitle')}
        message={
          roleChangeTarget?.platformRole === PlatformRole.ADMIN
            ? t('admin.roleChange.removeBody', { name: roleChangeTarget.displayName })
            : t('admin.roleChange.makeBody', { name: roleChangeTarget?.displayName ?? '' })
        }
        confirmLabel={roleChangeTarget?.platformRole === PlatformRole.ADMIN ? t('admin.roleChange.remove') : t('admin.roleChange.make')}
        variant="warning"
        onConfirm={() => roleChangeTarget && handleRoleChange(roleChangeTarget)}
        onCancel={() => setRoleChangeTarget(null)}
      />

      {/* Clear sign-in lock confirmation */}
      <ConfirmDialog
        isOpen={lockToClear !== null}
        title={t('admin.clearLock.title')}
        message={
          lockToClear?.signInLockedUntil
            ? t('admin.clearLock.body', { name: lockToClear.displayName, email: lockToClear.email, time: formatLockTime(lockToClear.signInLockedUntil) })
            : ''
        }
        confirmLabel={t('admin.lock.clear')}
        variant="warning"
        isLoading={clearingLock}
        onConfirm={() => lockToClear && handleClearSignInLock(lockToClear)}
        onCancel={() => setLockToClear(null)}
      />

      {/* Restore backup confirmation */}
      <ConfirmDialog
        isOpen={showRestoreConfirm}
        title={t('admin.restore.confirmTitle')}
        message={t('admin.restore.confirmBody')}
        confirmLabel={t('admin.restore.confirmTitle')}
        variant="danger"
        isLoading={restoring}
        onConfirm={handleRestoreBackupConfirmed}
        onCancel={() => setShowRestoreConfirm(false)}
      />
    </div>
  );
}

// ============================================
// Status card
// ============================================

type PartState = 'working' | 'polling only' | 'down' | 'not known' | 'checking';

const PART_KEY = {
  working: 'admin.health.working',
  'polling only': 'admin.health.pollingOnly',
  down: 'admin.health.down',
  'not known': 'admin.health.notKnown',
  checking: 'admin.health.checking',
} as const satisfies Record<PartState, string>;

const PART_COLOUR: Record<PartState, string> = {
  working: 'text-success-ink',
  'polling only': 'text-warning-ink',
  down: 'text-danger-ink',
  'not known': 'text-warm-gray',
  checking: 'text-warm-gray',
};

/** The deployment guide, where the card's hints send a self-hoster. */
const DEPLOYMENT_GUIDE = 'https://github.com/CheekyChinchilla/CozyVTT/blob/main/docs/DEPLOYMENT.md';

/**
 * The dashboard's status card. API and DB are as GET /api/admin/health says;
 * when that could not be asked, the API is down if the request never reached
 * the server, and the database is not known. WS is this browser's own check
 * of live connections, made after each of those answers: the server can only
 * say that its live-connection service runs, which stays true behind a proxy
 * that refuses WebSocket connections.
 */
function HealthCard({ health, failed, answers }: { health: AdminHealth | null; failed: { reachedServer: boolean } | null; answers: number }) {
  const { t } = useTranslation();
  const live = useLiveConnectionCheck(answers);
  const api: PartState = health || failed?.reachedServer ? 'working' : failed ? 'down' : 'not known';
  const database = health?.services.database;
  const parts: [string, PartState][] = [
    ['API', api],
    ['DB', database === 'ok' ? 'working' : database === 'error' ? 'down' : 'not known'],
    ['WS', live],
  ];
  const status = !health
    ? failed ? 'unknown' : 'checking'
    : health.status === 'degraded' || live === 'down' || live === 'polling only'
      ? 'degraded'
      : live === 'checking' ? 'checking' : 'healthy';
  const tone = status === 'healthy' ? 'text-success-ink' : status === 'degraded' ? 'text-danger-ink' : 'text-warm-gray';
  // The last answer of the WS check, kept while the next one runs, so a
  // screen reader hears it once and not again when a check ends the same.
  const [heard, setHeard] = useState<PartState | null>(null);
  if (live !== 'checking' && live !== heard) setHeard(live);

  return (
    <div className="glass-panel p-5 flex flex-col items-center text-center">
      <p role="status" className="sr-only">{heard ? `WS: ${t(PART_KEY[heard])}` : ''}</p>
      <Shield className={`w-7 h-7 mb-2 ${tone}`} aria-hidden="true" />
      <p className={`text-sm font-bold ${tone}`}>{t(`admin.health.${status}`)}</p>
      <p className="text-xs text-warm-gray mt-1">{t('admin.health.status')}</p>
      <dl className="mt-2 space-y-1 text-left w-full">
        {parts.map(([label, state]) => (
          <div key={label} className="flex items-center justify-between gap-2 text-xs">
            <dt className="text-stone-gray">{label}</dt>
            <dd className={`font-medium text-right ${PART_COLOUR[state]}`}>{t(PART_KEY[state])}</dd>
          </div>
        ))}
      </dl>
      {health && (
        <p className="text-[10px] text-warm-gray mt-1">
          {t('admin.health.connections', { count: health.connections })}
        </p>
      )}
      {live === 'polling only' && (
        <p className="text-[11px] text-warm-gray mt-2 text-left w-full">
          {t('admin.health.slower')}{' '}
          <GuideLink section="minimum-proxy-requirements">{t('admin.health.checkProxy')}</GuideLink>
        </p>
      )}
      {live === 'down' && (
        <p className="text-[11px] text-warm-gray mt-2 text-left w-full">
          {t('admin.health.cannotConnect')}{' '}
          <GuideLink section="live-features-dont-work-dice-token-movement-chat">{t('admin.health.troubleshoot')}</GuideLink>
        </p>
      )}
    </div>
  );
}

/** A link to a section of the deployment guide, opened in a new tab. */
function GuideLink({ section, children }: { section: string; children: React.ReactNode }) {
  const { t } = useTranslation();
  return (
    <a href={`${DEPLOYMENT_GUIDE}#${section}`} target="_blank" rel="noopener noreferrer" className="underline hover:text-brand-ink">
      {children}
      <span className="sr-only"> {t('admin.health.newTab')}</span>
    </a>
  );
}

/** What the Settings and Appearance tabs show when the settings could not be loaded. */
function SettingsLoadFailed({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <section className="glass-panel p-6 space-y-3">
      <div className="bg-danger/10 border border-danger/30 text-danger-ink rounded-lg p-4 text-sm flex items-start gap-2">
        <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
        <span>{message || t('admin.fail.settings')}</span>
      </div>
      <p className="text-xs text-warm-gray">{t('admin.settings.notLoaded')}</p>
      <Button onClick={onRetry} variant="secondary" className="flex items-center gap-2 text-sm">
        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
        {t('admin.retry')}
      </Button>
    </section>
  );
}

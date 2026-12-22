/**
 * Who wrote a line of the admins' activity log, and what it changed, for the
 * Activity tab's Recent Admin Actions.
 */
import type { ParseKeys } from 'i18next';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import type { AdminSystemLog } from '@/types';

/** The names the Admin Panel gives the fields a line's changes can list; any other is shown as stored. */
const FIELD_KEYS = new Map<string, ParseKeys>([
  ['globalAssetManager', 'admin.globalAssets'],
  ['templateEditor', 'admin.templates'],
  ['email', 'admin.email'],
  ['displayName', 'admin.log.displayName'],
  ['avatarUrl', 'admin.log.avatar'],
  ['bio', 'admin.log.bio'],
  ['instanceName', 'admin.settings.instanceName'],
  ['timezone', 'admin.log.timezone'],
  ['allowRegistration', 'admin.settings.registration'],
  ['requireAdminApproval', 'admin.settings.approval'],
  ['themeId', 'admin.log.theme'],
  ['fontId', 'admin.log.font'],
  ['customThemeColors', 'admin.log.colours'],
  ['customLogoUrl', 'admin.log.logo'],
  ['customFaviconUrl', 'admin.log.favicon'],
  ['customMascotUrl', 'admin.log.mascot'],
]);

function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return i18n.t('admin.log.none');
  if (typeof value === 'boolean') return i18n.t(value ? 'admin.log.yes' : 'admin.log.no');
  if (typeof value === 'string') return `"${value}"`;
  if (typeof value === 'number') return String(value);
  return JSON.stringify(value);
}

function isBeforeAndAfter(value: unknown): value is { from: unknown; to: unknown } {
  return typeof value === 'object' && value !== null && 'from' in value && 'to' in value;
}

/** A change that says only that the field changed, as the bio's does: the log keeps none of its text. */
function isChangedOnly(value: unknown): value is { changed: true } {
  return typeof value === 'object' && value !== null && (value as { changed?: unknown }).changed === true && !('from' in value);
}

/**
 * A line's changes in words. An account change and a settings change store
 * each field as `{ from, to }`, except a bio, which is stored as
 * `{ changed: true }` with none of its text. A settings change, and a bio
 * change, written by an earlier version stored the new value of every setting
 * sent and the bio's text before and after, and still read that way.
 */
export function changeLines(context: AdminSystemLog['context']): string[] {
  const changes = context?.changes;
  if (typeof changes !== 'object' || changes === null || Array.isArray(changes)) return [];
  return Object.entries(changes as Record<string, unknown>).map(([field, value]) => {
    const key = FIELD_KEYS.get(field);
    const label = key ? i18n.t(key) : field;
    if (isChangedOnly(value)) return i18n.t('admin.log.changed', { label });
    return isBeforeAndAfter(value)
      ? i18n.t('admin.log.wasNow', { label, from: formatValue(value.from), to: formatValue(value.to) })
      : i18n.t('admin.log.now', { label, to: formatValue(value) });
  });
}

/** The administrator who acted; a line keeps only the account's id, so a deleted account names no one. */
export function LogActor({ log }: { log: Pick<AdminSystemLog, 'userId' | 'actor'> }) {
  const { t } = useTranslation();
  if (log.actor) {
    return (
      <>
        <div className="text-stone-gray">{log.actor.displayName}</div>
        <div className="text-xs text-warm-gray break-all">{log.actor.email}</div>
      </>
    );
  }
  if (log.userId) return <span className="text-xs text-warm-gray italic">{t('admin.log.deletedAccount')}</span>;
  return <span className="text-xs text-warm-gray">{t('admin.log.instance')}</span>;
}

/** The values before and after, folded away under the message. */
export function LogChanges({ context }: { context: AdminSystemLog['context'] }) {
  const { t } = useTranslation();
  const lines = changeLines(context);
  if (lines.length === 0) return null;
  return (
    <details className="mt-1">
      <summary className="text-xs text-warm-gray cursor-pointer">{t('admin.log.whatChanged')}</summary>
      <ul className="mt-1 space-y-0.5 text-xs text-stone-gray">
        {lines.map((text) => (
          <li key={text} className="wrap-break-word whitespace-pre-wrap">{text}</li>
        ))}
      </ul>
    </details>
  );
}

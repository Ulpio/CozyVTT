/**
 * What the server and the socket layer say in English, in the app's language.
 *
 * The server answers with a sentence, not a code. The sentences a player or a
 * GM can meet are listed under `serverText` in the locale files, and those
 * only an administrator meets, the activity log's lines included, under
 * `admin.server`. The English column is the server's own wording and is what
 * an answer is looked up by, `{{name}}` standing for the part that varies. A
 * sentence not listed there, one the server already wrote in Portuguese
 * included, is shown as it came. Where two patterns fit, the first one wins.
 */
import i18n from '@/i18n';
import en from '@/i18n/locales/en';

type ServerTextKey = `serverText.${keyof typeof en.serverText}` | `admin.server.${keyof typeof en.admin.server}`;

const listed = [
  ...Object.entries(en.serverText).map(([key, english]) => [`serverText.${key}`, english]),
  ...Object.entries(en.admin.server).map(([key, english]) => [`admin.server.${key}`, english]),
] as [ServerTextKey, string][];

const exact = new Map<string, ServerTextKey>();
const patterns: { regex: RegExp; key: ServerTextKey }[] = [];
for (const [key, english] of listed) {
  if (!english.includes('{{')) {
    exact.set(english, key);
    continue;
  }
  const source = english
    .split(/(\{\{\w+\}\})/)
    .map((part) => {
      const name = /^\{\{(\w+)\}\}$/.exec(part)?.[1];
      return name ? `(?<${name}>.+)` : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('');
  patterns.push({ regex: new RegExp(`^${source}$`), key });
}

export function serverText(text: string): string {
  if (i18n.language.startsWith('en')) return text;
  const key = exact.get(text);
  if (key) return i18n.t(key);
  for (const pattern of patterns) {
    const found = pattern.regex.exec(text);
    if (!found) continue;
    // A sentence that carries another as its reason has both put in the app's language.
    const parts = { ...found.groups };
    if (parts.reason) parts.reason = serverText(parts.reason);
    // The activity log names a role as it is stored.
    if (parts.role === 'ADMIN' || parts.role === 'USER') parts.role = i18n.t(`admin.role.${parts.role}`);
    // An account change in the activity log is a list of them.
    if (parts.changes) parts.changes = parts.changes.split('; ').map(serverText).join('; ');
    return i18n.t(pattern.key as 'serverText.fileType', parts as { types: string });
  }
  return text;
}

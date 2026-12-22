/**
 * Item and spell icons a table keeps for itself, outside the repository.
 *
 * When `public/icons/local/map.json` exists (the folder is git-ignored), it
 * names a picture for a compendium slug ("espada-longa": "longsword.png") or
 * for a whole category ("category:ammo": "arrows.png"). The sheet and the bar
 * show that picture instead of the built-in game-icons.net one. A spell has
 * keys of its own: its slug ("spell:bola-de-fogo") or what it does
 * ("spell-damage:fogo", "spell-damage:cura"). Without the folder nothing changes.
 */

import { itemCategory } from './itemIcons';
import type { CompendiumRef } from '../types/game-systems/fifthEdition';

const FOLDER = '/icons/local/';

type IconItem = { name: string; compendiumRef?: CompendiumRef };
type FetchLike = (url: string) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

let files: Record<string, string> = {};
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

/** A plain file name inside the folder: no path, no scheme. */
const isPlainFile = (name: unknown): name is string =>
  typeof name === 'string' && /^[\w][\w .()'-]*\.(png|webp|jpg|jpeg|svg)$/i.test(name);

/** Reads the map once; any failure leaves the built-in icons in place. */
export function loadLocalItemIcons(fetchFn: FetchLike = (url) => fetch(url)): Promise<void> {
  if (loading) return loading;
  loading = (async () => {
    try {
      const res = await fetchFn(`${FOLDER}map.json`);
      if (!res.ok) return;
      const body = await res.json();
      if (!body || typeof body !== 'object') return;
      files = Object.fromEntries(Object.entries(body as Record<string, unknown>).filter(([, f]) => isPlainFile(f))) as Record<string, string>;
      listeners.forEach((l) => l());
    } catch {
      // No local folder, or the dev server is down: keep the built-in icons.
    }
  })();
  return loading;
}

/** "Cota de Malha (20)" → "cota de malha": lower case, no accents, no bundle size. */
const plainName = (name: string): string =>
  name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s*\(\d+\)\s*$/, '').trim().toLowerCase();

/**
 * The local picture for this item: by its slug, then by its whole name ("name:longsword"),
 * then by the first word of its name ("prefix:espada", for magic items), then by its category.
 */
export function localItemIconUrl(item: IconItem, entryType?: string, entryData?: unknown): string | undefined {
  const slug = item.compendiumRef?.slug;
  const plain = plainName(item.name);
  const file = (slug && files[slug])
    || files[`name:${plain}`]
    || files[`prefix:${plain.split(/\s+/)[0]}`]
    || files[`category:${itemCategory(item, entryType, entryData)}`];
  return file ? `${FOLDER}${file}` : undefined;
}

/** The local pictures for a spell, best first: its own, then the one of what it does (a damage type or "cura"). */
export function localSpellIconUrls(slug: string | undefined, effect: string | undefined): string[] {
  return [slug && files[`spell:${slug}`], effect && files[`spell-damage:${effect}`]].flatMap((file) => (file ? [`${FOLDER}${file}`] : []));
}

/** Whether a key of the map is for a spell, not an item. */
export const isSpellIconKey = (key: string): boolean => /^spell(-damage)?:/.test(key);

/** The picture a library item names as `local:<file>`; undefined for anything else. */
export function libraryIconUrl(icon: string | null | undefined): string | undefined {
  if (!icon?.startsWith('local:')) return undefined;
  const file = icon.slice('local:'.length);
  return isPlainFile(file) ? `${FOLDER}${file}` : undefined;
}

/** For React: re-render when the map arrives. */
export function subscribeLocalItemIcons(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const localItemIconsVersion = (): Record<string, string> => files;

/** Tests only. */
export function resetLocalItemIcons(): void {
  files = {};
  loading = null;
}

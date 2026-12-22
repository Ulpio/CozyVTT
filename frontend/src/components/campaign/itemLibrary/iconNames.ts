/**
 * The names the table's own item pictures go by in the icon picker. The
 * folder's map (utils/localItemIcons.ts) says what each picture is for, and
 * that names it better than its file does: "espada-longa" is "Espada longa".
 */

import { comparePt } from '@/utils/comparePt';
import { isSpellIconKey } from '@/utils/localItemIcons';
import { readableSlug } from './readableSlug';

export interface LocalIconChoice {
  file: string;
  label: string;
  /** Everything the picture can be found by, as `plain` writes it. */
  search: string;
}

const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

/** Whether what is typed is in the text; nothing typed is in every text. */
export const matchesSearch = (text: string, query: string): boolean => plain(text).includes(plain(query));

const afterColon = (key: string) => key.slice(key.indexOf(':') + 1);

/** "Item_FOOD_Apple_Red_A_0_result.png" → "Apple Red": no extension, codes or numbering. */
function fromFileName(file: string): string {
  const words = file.replace(/\.\w+$/, '').split(/[_\s-]+/).filter((w) => w.length > 1 && !/^(item|result|gen|\d+)$/i.test(w) && !/^[A-Z]{2,}$/.test(w));
  const name = words.join(' ') || file;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function labelOf(file: string, keys: string[]): string {
  const slug = keys.find((k) => !k.includes(':'));
  if (slug) return readableSlug(slug.replace(/-\d+$/, ''));
  const prefix = keys.find((k) => k.startsWith('prefix:'));
  if (prefix) return readableSlug(afterColon(prefix));
  const name = keys.find((k) => k.startsWith('name:'));
  if (name) return readableSlug(afterColon(name));
  return fromFileName(file);
}

/** Each picture for items once, by name; those of spells are left out. `files` is the map: what a picture is for → its file. */
export function localIconChoices(files: Record<string, string>): LocalIconChoice[] {
  const keysOf = new Map<string, string[]>();
  for (const [key, file] of Object.entries(files)) if (!isSpellIconKey(key)) keysOf.set(file, [...(keysOf.get(file) ?? []), key]);
  return [...keysOf]
    .map(([file, keys]) => {
      const label = labelOf(file, keys);
      const names = keys.filter((k) => !k.startsWith('category:')).map((k) => afterColon(k).replace(/-/g, ' '));
      return { file, label, search: plain([label, ...names].join(' · ')) };
    })
    .sort((a, b) => comparePt(a.label, b.label));
}

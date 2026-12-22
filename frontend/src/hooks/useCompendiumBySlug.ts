/**
 * The compendium entries of one type a sheet points at, with their text and
 * data, by slug. Nothing is asked for an empty list, and a sheet is shown
 * without them until they come, or when they do not.
 */

import { useEffect, useState } from 'react';
import { api } from '@/services/api';
import type { CompendiumEntry } from '@/types';
import { cleanCompendiumEntry } from '@/utils/guidedCreation/compendiumText';

/** The most the server answers at a time. */
const PAGE_SIZE = 200;
const NONE: ReadonlyMap<string, CompendiumEntry> = new Map();

async function entriesOf(type: string, slugs: string): Promise<Map<string, CompendiumEntry>> {
  const found = new Map<string, CompendiumEntry>();
  for (let page = 1; ; page++) {
    const { items, total } = await api.searchCompendium({ type, slugs, full: true, page, pageSize: PAGE_SIZE });
    for (const item of items) found.set(item.slug, cleanCompendiumEntry(item));
    if (page * PAGE_SIZE >= total) return found;
  }
}

export function useCompendiumBySlug(type: string, slugs: (string | undefined)[]): ReadonlyMap<string, CompendiumEntry> {
  const wanted = [...new Set(slugs.filter(Boolean))].sort().join(',');
  const [entries, setEntries] = useState(NONE);
  useEffect(() => {
    let live = true;
    if (!wanted) return;
    entriesOf(type, wanted).then(
      (found) => { if (live) setEntries(found); },
      () => { /* the names on the sheet stand on their own */ },
    );
    return () => { live = false; };
  }, [type, wanted]);
  return entries;
}

/**
 * One compendium entry of one type, searched in the campaign's books the way
 * GiveItemDialog searches: the base weapon, the base armour, a granted spell.
 */

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { api } from '@/services/api';
import type { CompendiumEntrySummary } from '@/types';
import { readableSlug } from './readableSlug';

const MIN_LETTERS = 2;
const SEARCH_DELAY_MS = 250;
const PAGE_SIZE = 15;
const LOOK_UP_SIZE = 50;

export interface PickedEntry {
  bookId: string;
  slug: string;
  /** Known once chosen here; an item loaded from the server has only the reference. */
  name?: string;
}

interface CompendiumPickerProps {
  label: string;
  type: 'weapon' | 'armor' | 'spell';
  campaignId: string;
  value: PickedEntry | null;
  onChange: (entry: (PickedEntry & { name: string }) | null) => void;
}

/**
 * The entry's own name, looked up when only its reference is known. Until it
 * comes, or when the campaign's books do not have it, the slug is made readable.
 */
function useEntryName(value: PickedEntry | null, type: CompendiumPickerProps['type'], campaignId: string): string {
  const [found, setFound] = useState<{ key: string; name: string } | null>(null);
  const key = value ? `${value.bookId}/${value.slug}` : '';
  const lookUp = value !== null && value.name === undefined;
  const bookId = value?.bookId;
  const slug = value?.slug;
  useEffect(() => {
    if (!lookUp || !slug) return;
    let alive = true;
    const words = slug.split('-');
    void (async () => {
      // The whole slug finds most names; one with punctuation is found by its first word.
      for (const q of new Set([words.join(' '), words[0]])) {
        const page = await api.searchCompendium({ q, type, campaignId, pageSize: LOOK_UP_SIZE });
        const entry = page.items.find((e) => e.bookId === bookId && e.slug === slug);
        if (!alive) return;
        if (entry) {
          setFound({ key: `${bookId}/${slug}`, name: entry.name });
          return;
        }
      }
    })().catch(() => {
      // The readable slug stays.
    });
    return () => {
      alive = false;
    };
  }, [lookUp, bookId, slug, type, campaignId]);
  if (!value) return '';
  return value.name ?? (found?.key === key ? found.name : readableSlug(value.slug));
}

export default function CompendiumPicker({ label, type, campaignId, value, onChange }: CompendiumPickerProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CompendiumEntrySummary[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [failed, setFailed] = useState(false);

  const chosenName = useEntryName(value, type, campaignId);

  const typed = query.trim();
  useEffect(() => {
    if (typed.length < MIN_LETTERS) {
      setResults(null);
      setSearching(false);
      setFailed(false);
      return;
    }
    let alive = true;
    setSearching(true);
    const timer = setTimeout(() => {
      void api
        .searchCompendium({ q: typed, type, campaignId, pageSize: PAGE_SIZE })
        .then((page) => {
          if (!alive) return;
          setResults(page.items);
          setFailed(false);
        })
        .catch(() => {
          if (alive) setFailed(true);
        })
        .finally(() => {
          if (alive) setSearching(false);
        });
    }, SEARCH_DELAY_MS);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [typed, type, campaignId]);

  return (
    <div className="space-y-1">
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className="input-cozy w-full text-xs"
      />
      {value && (
        <p className="flex items-center gap-1 text-xs font-medium text-brand-ink">
          {t('items.editor.chosen', { name: chosenName })}
          <button
            type="button"
            onClick={() => onChange(null)}
            aria-label={t('items.editor.clearChoice')}
            title={t('items.editor.clearChoice')}
            className="p-0.5 text-stone-gray hover:text-danger-ink"
          >
            <X className="w-3 h-3" />
          </button>
        </p>
      )}
      {typed.length > 0 && typed.length < MIN_LETTERS && <p className="text-[10px] text-stone-gray">{t('items.editor.baseHint')}</p>}
      {searching && <p className="text-[10px] text-stone-gray">{t('items.editor.searching')}</p>}
      {failed && <p role="alert" className="text-[10px] text-danger-ink">{t('items.editor.searchFailed')}</p>}
      {!searching && !failed && results && results.length === 0 && <p className="text-[10px] text-stone-gray">{t('items.editor.noResults')}</p>}
      {results && results.length > 0 && (
        <ul className="max-h-40 space-y-1 overflow-y-auto">
          {results.map((entry) => (
            <li key={entry.id}>
              <button
                type="button"
                aria-pressed={value?.bookId === entry.bookId && value.slug === entry.slug}
                onClick={() => {
                  onChange({ bookId: entry.bookId, slug: entry.slug, name: entry.name });
                  setQuery('');
                }}
                className="w-full text-left px-2 py-1 rounded-lg border border-moss-green/20 text-xs hover:bg-moss-green/10"
              >
                <span className="font-medium text-ink">{entry.name}</span>
                {entry.nameEn && <span className="text-stone-gray"> · {entry.nameEn}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

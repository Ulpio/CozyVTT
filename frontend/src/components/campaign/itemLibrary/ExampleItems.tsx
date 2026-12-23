/**
 * The example items (utils/exampleItems.ts), in the library's place: each with
 * its effects in sentences and a button that copies it into the library as an
 * item like any other. The one that grants a spell looks for it in the
 * campaign's books; when they do not have it, it says so and opens in the
 * editor for another to be chosen.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft } from 'lucide-react';
import { api } from '@/services/api';
import { apiErrorMessage } from '@/utils/errors';
import { describeEffect, kindLabel, rarityLabel } from '@/utils/itemEffectText';
import { EXAMPLE_ITEMS, exampleInput, type BookSpell, type ExampleItem } from '@/utils/exampleItems';
import Button from '@/components/ui/Button';
import type { CampaignItem, CampaignItemInput } from '@/types/campaignItems';
import { ItemGlyph } from './ItemGlyph';

const SPELL_SLUGS = EXAMPLE_ITEMS.flatMap((example) => example.spellSlugs ?? []);

interface ExampleItemsProps {
  campaignId: string;
  onBack: () => void;
  onCopied: (item: CampaignItem) => void;
  /** Opens the editor on a new item that starts as this one. */
  onEdit: (start: CampaignItemInput) => void;
}

/** The spells the examples grant, by slug, as the campaign's books have them. */
function useBookSpells(campaignId: string) {
  const [spells, setSpells] = useState<Map<string, BookSpell> | 'loading' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    setSpells('loading');
    api
      .searchCompendium({ type: 'spell', slugs: SPELL_SLUGS.join(','), campaignId })
      .then(({ items }) => {
        if (alive) setSpells(new Map(items.map(({ bookId, slug, name }) => [slug, { bookId, slug, name }])));
      })
      .catch(() => {
        if (alive) setSpells('failed');
      });
    return () => {
      alive = false;
    };
  }, [campaignId, attempt]);
  return { spells, retry: useCallback(() => setAttempt((n) => n + 1), []) };
}

export default function ExampleItems({ campaignId, onBack, onCopied, onEdit }: ExampleItemsProps) {
  const { t } = useTranslation();
  const { spells, retry } = useBookSpells(campaignId);
  const [copying, setCopying] = useState(false);
  /** The same, at once: a second click can come before the buttons are drawn off. */
  const pending = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  const copy = async (input: CampaignItemInput) => {
    if (pending.current) return;
    pending.current = true;
    setCopying(true);
    setError(null);
    try {
      const { item } = await api.createCampaignItem(campaignId, input);
      onCopied(item);
    } catch (err) {
      setError(apiErrorMessage(err) || t('items.library.failed'));
      pending.current = false;
      setCopying(false);
    }
  };

  return (
    <>
      <div className="px-4 py-3 border-b border-moss-green/10 space-y-1">
        <button type="button" onClick={onBack} disabled={copying} className="flex items-center gap-1 text-xs text-brand-ink hover:text-brand-ink/80">
          <ArrowLeft className="w-3 h-3" aria-hidden="true" />
          {t('items.examples.back')}
        </button>
        <h3 ref={heading} tabIndex={-1} className="text-sm font-semibold text-brand-ink focus:outline-hidden">{t('items.examples.title')}</h3>
        <p className="text-xs text-stone-gray">{t('items.examples.intro')}</p>
      </div>
      {error && <p role="alert" className="mx-4 mt-2 text-xs text-danger-ink bg-danger/10 border border-danger/20 rounded-cozy px-3 py-2">{error}</p>}
      <ul className="flex-1 overflow-y-auto divide-y divide-moss-green/10">
        {EXAMPLE_ITEMS.map((example) => (
          <ExampleRow key={example.key} example={example} spells={spells} retry={retry} copying={copying} onCopy={(input) => void copy(input)} onEdit={onEdit} />
        ))}
      </ul>
    </>
  );
}

function ExampleRow({ example, spells, retry, copying, onCopy, onEdit }: {
  example: ExampleItem;
  spells: ReturnType<typeof useBookSpells>['spells'];
  retry: () => void;
  copying: boolean;
  onCopy: (input: CampaignItemInput) => void;
  onEdit: (start: CampaignItemInput) => void;
}) {
  const { t } = useTranslation();
  const { spellSlugs } = example;
  const spell = useMemo(
    () => (spellSlugs && spells instanceof Map ? spellSlugs.map((slug) => spells.get(slug)).find((s) => s !== undefined) ?? null : null),
    [spellSlugs, spells],
  );
  const input = exampleInput(example, t, spell);
  const spellName = t('items.examples.spell');
  // The sentence names the spell even while no book gives it.
  const shown = spellSlugs && !spell ? exampleInput(example, t, { bookId: '', slug: '', name: spellName }) : input;
  const looking = !!spellSlugs && spells === 'loading';
  const failed = !!spellSlugs && spells === 'failed';
  const missing = !!spellSlugs && spells instanceof Map && !spell;
  const traits = [kindLabel(input.kind, t), rarityLabel(input.rarity, t), ...(input.requiresAttunement ? [t('items.examples.attunement')] : [])];
  return (
    <li aria-label={input.name} className="px-4 py-2.5 flex items-start gap-3">
      <ItemGlyph icon={input.icon ?? null} />
      <div className="flex-1 min-w-0 lg:flex lg:items-start lg:gap-4">
        <div className="lg:flex-1 lg:min-w-0">
          <div className="text-sm font-medium text-ink-black break-words">{input.name}</div>
          <div className="text-[10px] lg:text-xs text-stone-gray/70">{traits.join(' · ')}</div>
          {shown.effects.map((effect) => <p key={effect.id} className="mt-0.5 text-xs text-ink-secondary break-words">{describeEffect(effect, t)}</p>)}
          <p className="mt-0.5 text-xs italic text-ink-muted">{input.description}</p>
          {missing && <p className="mt-0.5 text-xs text-warning-ink">{t('items.examples.spellMissing', { name: spellName })}</p>}
          {failed && <p className="mt-0.5 text-xs text-warning-ink">{t('items.examples.spellFailed', { name: spellName })}</p>}
        </div>
        <div className="mt-1.5 lg:mt-0 lg:shrink-0">
          {missing ? (
            <Button size="sm" variant="secondary" className="whitespace-nowrap" disabled={copying} onClick={() => onEdit(input)}>{t('items.examples.chooseSpell')}</Button>
          ) : failed ? (
            <Button size="sm" variant="secondary" className="whitespace-nowrap" onClick={retry}>{t('items.examples.retry')}</Button>
          ) : (
            <Button size="sm" className="whitespace-nowrap" disabled={copying || looking} onClick={() => onCopy(input)}>{t('items.examples.copy')}</Button>
          )}
        </div>
      </div>
    </li>
  );
}

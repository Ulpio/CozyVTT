/**
 * The features and traits of the sheet. One the guided creation made (it
 * keeps where it came from) shows the class's first and leaves out the texts
 * that only served to make the character; one written by hand is shown as it is.
 */

import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useCompendiumBySlug } from '@/hooks/useCompendiumBySlug';
import type { FifthEditionCharacterData } from '@/types/game-systems';
import { collectSheetFeatures } from '@/utils/featureEntries';
import { shownFeatures } from '@/utils/sheetFeatures';

interface Origins {
  traits?: { name: string }[];
  feature?: { name: string };
}

export function FeaturesList({ data }: { data: FifthEditionCharacterData }) {
  const { t } = useTranslation();
  const { origin } = data;
  const race = useCompendiumBySlug('race', [origin?.race?.slug]);
  const subrace = useCompendiumBySlug('subrace', [origin?.subrace?.slug]);
  const background = useCompendiumBySlug('background', [origin?.background?.slug]);
  const features = useMemo(() => {
    const stored = collectSheetFeatures(data);
    if (!origin?.race) return stored;
    const later = new Set<string>();
    for (const entry of [...race.values(), ...subrace.values(), ...background.values()]) {
      const from = entry.data as Origins;
      for (const trait of from.traits ?? []) later.add(trait.name);
      if (from.feature) later.add(from.feature.name);
    }
    return shownFeatures(stored, later);
  }, [data, origin, race, subrace, background]);

  if (features.length === 0) return null;
  return (
    <div className="bg-ink/5 border border-ink/10 rounded-lg p-4">
      <h3 className="text-lg font-semibold text-ink mb-3">{t('sheet5e.featuresAndTraits')}</h3>
      <ul className="space-y-2">
        {features.map((feature, idx) => (
          <li key={idx} className="flex items-start space-x-2">
            <span className="text-accent-ink mt-1">•</span>
            <div className="text-ink-secondary">
              <span className={feature.description ? 'font-semibold' : undefined}>{feature.name}</span>
              {feature.description && <p className="text-sm text-ink-secondary whitespace-pre-wrap mt-0.5">{feature.description}</p>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

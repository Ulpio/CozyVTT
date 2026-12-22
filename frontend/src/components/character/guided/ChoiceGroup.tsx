// ============================================
// One choice of any kind (skills, languages, tools, an option, expertise,
// the feat, weapons, cantrips or spells), its picks written where the kind
// stores them. Option and feat texts come from the compendium.
// ============================================

import { useTranslation } from 'react-i18next';
import type { Messages } from '@/i18n/locales/en';
import { comparePt } from '@/utils/comparePt';
import type { CreationData } from '@/utils/guidedCreation/buildSheet';
import type { ChoiceState } from '@/utils/guidedCreation/collectEffects';
import { LANGUAGES } from '@/utils/guidedCreation/languageRules';
import { availableSpells } from '@/utils/guidedCreation/spellRules';
import { SKILL_KEYS, type CreationChoices, type SkillKey } from '@/utils/guidedCreation/types';
import { kindLabel, optionLabel } from './choiceLabels';
import { optionTexts } from './optionText';
import { PickGroup, type PickOption } from './parts';
import { picksPatch } from './stepModels';
import SpellPicker from './SpellPicker';

type Source = keyof Messages['guidedCreation']['choices']['source'];

const LEVEL = 3;

export interface ChoiceGroupProps {
  state: ChoiceState;
  /** Every choice: background picks share one list, and nested choices name their option. */
  states: ChoiceState[];
  data: CreationData;
  choices: CreationChoices;
  update: (patch: Partial<CreationChoices>) => void;
  /** Languages the character speaks without picking. */
  known: string[];
  /** Tools the character has (ownedTools): not offered again, except as this choice's own picks. */
  tools: string[];
}

/** The feature texts an option's paragraph can be cut from: race, class, subclass and the picked feat. */
export function featureSources(data: CreationData, choices: CreationChoices): string[] {
  const race = data.races.find((r) => r.slug === choices.raceSlug);
  const subrace = data.subraces.find((s) => s.slug === choices.subraceSlug);
  const cls = data.classes.find((c) => c.slug === choices.classSlug);
  const subclass = data.subclasses.find((s) => s.slug === choices.subclassSlug);
  const feat = data.feats.find((f) => f.slug === choices.optionPicks.feat?.[0]);
  return [
    ...(race?.data.traits ?? []),
    ...(subrace?.data.traits ?? []),
    ...(cls?.data.features ?? []).filter((f) => f.level <= LEVEL),
    ...(subclass?.data.features ?? []).filter((f) => f.level <= LEVEL),
  ]
    .map((n) => n.description)
    .concat(feat?.text ? [feat.text] : []);
}

export default function ChoiceGroup({ state, states, data, choices, update, known, tools }: ChoiceGroupProps) {
  const { t, i18n } = useTranslation();
  const { effect } = state;
  // Each option's paragraph from the feature that lists them (a fighting style, an invocation...).
  const texts =
    effect.type === 'option'
      ? // Every option of the feature bounds the paragraphs, offered or not; only offered ones are shown.
        optionTexts(featureSources(data, choices), effect.options.map((o) => o.name))
      : new Map<string, string>();
  const onChange = (next: string[]) => update(picksPatch(choices, states, state, next));
  const skillName = (id: string) =>
    (SKILL_KEYS as readonly string[]).includes(id) ? t(`guidedCreation.skill.${id as SkillKey}`) : undefined;

  // Where the choice comes from: the race, the class... or the option it sits under.
  const { scope } = state;
  const sourceOf = () => {
    if (scope.includes('.')) {
      const [optionId, pick] = scope.split('.');
      const parent = states.find((s) => s.id === optionId);
      return `${optionLabel(optionId, t, i18n)}: ${parent?.options?.find((o) => o.id === pick)?.name ?? pick}`;
    }
    return i18n.exists(`guidedCreation.choices.source.${scope}`) ? t(`guidedCreation.choices.source.${scope as Source}`) : scope;
  };
  const source = sourceOf();

  const legend = `${kindLabel(effect, t, i18n)} · ${source}`;

  if (effect.type === 'cantripChoice' || effect.type === 'spellChoice') {
    const level = effect.type === 'cantripChoice' ? 0 : effect.level;
    const spells = availableSpells(data.spells, effect.list, level).filter((s) => s.data.level === level);
    return (
      <SpellPicker
        legend={legend}
        spells={spells as typeof data.spells}
        count={state.count}
        picks={state.picks}
        onChange={onChange}
      />
    );
  }

  let options: PickOption[];
  if (effect.type === 'languageChoice') {
    // Languages already spoken, or picked in another choice, are not offered again.
    const taken = new Set([
      ...known,
      ...states.filter((s) => s.kind === 'languageChoice' && s.id !== state.id).flatMap((s) => s.picks),
    ]);
    options = LANGUAGES.filter((l) => !taken.has(l) || state.picks.includes(l)).map((l) => ({ id: l, label: l }));
  } else if (effect.type === 'featChoice') {
    options = (state.options ?? []).map((o) => ({
      id: o.id,
      label: o.name,
      // A feat's text is long: only the picked one's is shown.
      description: state.picks.includes(o.id) ? data.feats.find((f) => f.slug === o.id)?.text || undefined : undefined,
    }));
  } else {
    const toolSlugs = new Set(data.tools.map((x) => x.slug));
    // A tool the character already has is not a new proficiency (expertise is, of a tool it has).
    const picksTools = effect.type === 'toolChoice' || effect.type === 'skillChoice';
    const taken = (id: string) => picksTools && toolSlugs.has(id) && tools.includes(id) && !state.picks.includes(id);
    options = (state.options ?? []).filter((o) => !taken(o.id)).map((o) => ({
      id: o.id,
      label: skillName(o.id) ?? o.name,
      description: effect.type === 'option' ? texts.get(o.name) : undefined,
    }));
  }

  options.sort((a, b) => comparePt(a.label, b.label));
  return <PickGroup legend={legend} count={state.count} options={options} picks={state.picks} onChange={onChange} />;
}

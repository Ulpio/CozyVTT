import { hitDieExpression, hitDiceMaximum } from '@/utils/hitDice';
/**
 * FifthEditionCharacterEditor Component
 *
 * Editable 5E character sheet with auto-calculation, validation,
 * color customization, and token upload functionality.
 */

import React, { useState, useEffect, useMemo, useRef, useId } from 'react';
import {
  Swords,
  Package,
  Sparkles,
  User,
  BookOpen,
  Target,
  Save,
  X,
  Upload,
  Palette,
} from 'lucide-react';
import { useTranslation, Trans } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Character } from '../../../types';
import type { CharacterData } from '../../../types';
import type {
  FifthEditionCharacterData,
  FifthEditionStats,
  FifthEditionSavingThrows,
  FifthEditionSkills,
  FifthEditionSpellcasting,
  FifthEditionSpellSlots,
} from '../../../types/game-systems';
import { apiErrorMessage, errorSummary } from '@/utils/errors';
import { FIFTH_EDITION_CONDITIONS } from '@/utils/conditions';
import { collectSheetFeatures, readFeatureEntriesForEditing } from '@/utils/featureEntries';
import { useServerConfigQuery } from '@/hooks/queries';
import { useIsCampaignGm } from '@/hooks/useIsCampaignGm';
import { tokenPictureProblem, uploadTokenPicture } from '@/utils/tokenPicture';
import NumberField from '../../ui/NumberField';
import DistanceInput from '../../ui/DistanceInput';
import ListLimitNote, { ADD_BUTTON_OFF, listChangeAllowed, listIsFull } from '../ListLimitNote';
import PortraitNotes from '../PortraitNotes';
import {
  passiveScore,
  fifthEditionSpellSaveDC,
  fifthEditionSpellAttackBonus,
  fifthEditionBackfilledSpellSaveDCBonus,
  fifthEditionBackfilledSpellAttackBonus,
  spellcastingAbilityModifier,
  exhaustionLevel,
  exhaustionEffects,
  fifthEditionCustomSkillBonus,
  fifthEditionSkillBonus,
  fifthEditionBackfilledSkillOtherBonus,
  fifthEditionBackfilledSaveOtherBonus,
  proficiencyBonusForLevel,
  FIFTH_EDITION_ABILITY_NAMES,
  MIN_BONUS_OVERRIDE,
  MAX_BONUS_OVERRIDE,
} from '@/utils/rules/fifthEdition';
import {
  fifthEditionInitiativeModifier,
  fifthEditionBackfilledInitiativeBonus,
} from '@/utils/rules/initiative';
import { readProficiencyGroups, flattenProficiencyGroups } from '@/utils/proficiencies';
import {
  FIFTH_EDITION_WEAPON_PROPERTIES,
  hasWeaponProperty,
  toggleWeaponProperty,
  customWeaponProperties,
  addCustomWeaponProperty,
} from '@/utils/weaponProperties';
import { toStoredHexColor, hexColourHint, shouldUseWhiteText, headerInk } from '@/utils/themeColor';
import {
  FIFTH_EDITION_ATTACK_DAMAGE_ROLLS_MAX,
  FIFTH_EDITION_CUSTOM_SKILLS_MAX,
  FIFTH_EDITION_CUSTOM_SKILL_NAME_MAX,
  FIFTH_EDITION_DAMAGE_ROLL_TEXT_MAX,
  FIFTH_EDITION_DAMAGE_TYPE_MAX,
  FIFTH_EDITION_HIT_DIE_MAX,
  FIFTH_EDITION_PROFICIENCY_BOX_MAX,
  FIFTH_EDITION_WEAPON_PROPERTIES_MAX,
  FIFTH_EDITION_WEAPON_PROPERTY_LENGTH_MAX,
  SHEET_LIST_MAX,
  SHEET_NAME_MAX,
  SHEET_SHORT_TEXT_MAX,
  SPELL_SLOTS_MAX,
} from '@/constants/sheetLimits';
import { COLOR_PRESETS } from './colorPresets';
import ItemIcon from './components/ItemIcon';
import Button from '@/components/ui/Button';
import { SheetTabs, sheetTabPanel, type SheetTab } from '../SheetTabs';
import { sheetWord } from './sheetWords';

/**
 * The sheet as this editor holds it.
 *
 * `proficiencies` used to be redeclared here, because the game system's own
 * type did not describe it; it was saved only because the route then stored
 * the body as sent. The route stores the schema's parsed sheet now, and the
 * field is declared on both sides, so this adds nothing but the editor's own
 * chrome.
 */
type FifthEditionFormData = FifthEditionCharacterData;

interface FifthEditionCharacterEditorProps {
  onDirtyChange?: (dirty: boolean) => void;
  /**
   * Called once a save has gone through and nothing was typed while it was in
   * flight, so the editor holds nothing unsaved and its host can close it.
   * With something typed meanwhile, the editor stays open with it instead.
   */
  onDone?: () => void;
  character: Character;
  onSave: (data: CharacterData, showToast?: boolean, tokenImageUrl?: string) => Promise<void>;
  onCancel: () => void;
  /** Whether to offer a token picture to upload; see CharacterSheetProps. */
  allowTokenPicture?: boolean;
}

type TabId = 'stats' | 'combat' | 'spells' | 'inventory' | 'features' | 'bio';

/**
 * The tab a refused box is on, so Save can open it. The header's boxes are on
 * every tab.
 */
function tabOfError(key: string): TabId | null {
  if (key.startsWith('stats.') || key === 'passivePerceptionBonus') return 'stats';
  if (key === 'armorClass' || /^(hp|attacks|hitDice)\./.test(key)) return 'combat';
  if (key.startsWith('spellcasting.')) return 'spells';
  if (key.startsWith('inventory.')) return 'inventory';
  return null;
}

/**
 * Errors the list above the sheet leaves out: a failed save and a refused
 * picture are not about a box, and the colour's is shown in the colour picker,
 * which Save opens.
 */
const NOT_IN_SUMMARY = new Set(['submit', 'tokenImage', 'themeColor']);

/**
 * The columns of the hit dice rows and the labels over them, written once so
 * the two line up at every width. From `sm` up a row is one line: class, die,
 * left, a slash, at full and remove. Below it the class takes a line of its
 * own (`col-span-5 sm:col-span-1`) and the rest share the next, since the
 * fixed columns alone are about 280 px. The last column holds the remove
 * button, 44 px on a touch screen.
 */
const HIT_DICE_COLUMNS =
  'grid grid-cols-[minmax(0,1fr)_3.5rem_0.75rem_3.5rem_2.75rem] sm:grid-cols-[minmax(0,1fr)_5.5rem_3.5rem_0.75rem_3.5rem_1.75rem] sm:pointer-coarse:grid-cols-[minmax(0,1fr)_5.5rem_3.5rem_0.75rem_3.5rem_2.75rem] gap-2 items-center';

const TABS: SheetTab<TabId>[] = [
  { id: 'stats', label: 'Stats & Skills', icon: Target },
  { id: 'combat', label: 'Combat', icon: Swords },
  { id: 'spells', label: 'Spells', icon: Sparkles },
  { id: 'inventory', label: 'Inventory', icon: Package },
  { id: 'features', label: 'Features', icon: BookOpen },
  { id: 'bio', label: 'Biography', icon: User },
];

/**
 * Calculate ability modifier from ability score
 */
const calculateModifier = (score: number): number => {
  return Math.floor((score - 10) / 2);
};

/**
 * Format modifier for display (+3, -1, etc.)
 */
const formatModifier = (mod: number): string => {
  return mod >= 0 ? `+${mod}` : `${mod}`;
};

/**
 * Settle a sheet's features into one editable list, once, on load.
 *
 * Two fields can hold them: `featuresAndTraits`, which the sheet has always
 * displayed, and `features`, which the built-in templates wrote and nothing
 * read. Both are folded in here and the orphan dropped, so that from this point
 * on the form has exactly one list.
 *
 * Doing it on load rather than on every render matters twice over. The reader
 * discards entries with no name — correct for storage, wrong for an editor,
 * where a row you have just added and not yet typed into is nameless, so a
 * derived list threw away every new row the moment it appeared. And re-reading
 * `features` each render would resurrect a template feature the second after it
 * was deleted.
 */
function withoutOrphanFeatures(sheet: FifthEditionFormData): FifthEditionFormData {
  const settled = { ...sheet, featuresAndTraits: collectSheetFeatures(sheet) };
  delete (settled as Record<string, unknown>).features;
  return settled;
}

/**
 * Skills or saving throws with the other bonus a sheet saved before it existed
 * implies, so their totals do not change when the editor works them out.
 *
 * Run once, on the sheet as it was stored. Doing it in an effect would read a
 * total the editor had just worked out from a changed score as one typed by
 * hand, and record the change as a bonus.
 */
function withRecordedOtherBonuses<T extends object>(entries: T, backfill: (key: string) => number | null): T {
  const next = { ...entries } as Record<string, unknown>;
  for (const key of Object.keys(next)) {
    const entry = next[key];
    const other = backfill(key);
    if (other !== null && entry && typeof entry === 'object') next[key] = { ...entry, otherBonus: other };
  }
  return next as T;
}

/**
 * All nine spell slot levels, from whatever the sheet stored, each within
 * what the server stores: a total of at most SPELL_SLOTS_MAX, and no more used
 * than the total.
 *
 * The schema requires every level once `slots` is present, so a sheet stored
 * with none, or a block the editor makes up for a sheet with no spellcasting,
 * would have its first slot edit, or its first save, refused. A sheet stored
 * before the limits would have every save refused.
 */
function withAllSlotLevels(stored: unknown): FifthEditionSpellSlots {
  const source = typeof stored === 'object' && stored !== null ? (stored as Record<string, unknown>) : {};
  const count = (value: unknown, most: number) =>
    typeof value === 'number' && Number.isFinite(value) ? Math.min(most, Math.max(0, Math.trunc(value))) : 0;
  const levels = ['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((level) => {
    const slot = (typeof source[level] === 'object' && source[level] !== null ? source[level] : {}) as Record<string, unknown>;
    const total = count(slot.total, SPELL_SLOTS_MAX);
    return [level, { total, expended: count(slot.expended, total) }] as const;
  });
  return Object.fromEntries(levels) as unknown as FifthEditionSpellSlots;
}

/**
 * A manual bonus within the range the server stores (initiative, passive
 * Perception, the spellcasting adjustments). An older sheet's stored total is
 * read back into these as a bonus, and could be any number.
 */
function withinBonusRange(value: number): number {
  return Math.min(MAX_BONUS_OVERRIDE, Math.max(MIN_BONUS_OVERRIDE, value));
}

/** The same, for a bonus that may be absent; absent stays absent. */
function bonusWithinRange<T>(value: T): T | number {
  return typeof value === 'number' && Number.isFinite(value) ? withinBonusRange(value) : value;
}

/**
 * The numbers a stored sheet holds outside what a sheet stores, each as
 * "what (stored to shown)": the form brings them within range so the sheet can
 * be saved, and the next save stores them so. Worked out once, from the sheet
 * as it was stored, including a bonus an older sheet's total implies.
 */
function numbersBroughtWithinRange(sheet: FifthEditionFormData, t: TFunction): string[] {
  const changes: string[] = [];
  const note = (what: string, stored: unknown, shown: number) => {
    if (typeof stored === 'number' && Number.isFinite(stored) && stored !== shown) {
      changes.push(t('sheet5eEditor.changed', { what, stored, shown }));
    }
  };
  const noteBonus = (what: string, stored: number | null | undefined) => {
    if (stored != null) note(what, stored, withinBonusRange(stored));
  };

  const storedSlots = (sheet.spellcasting?.slots ?? {}) as Record<string, { total?: unknown; expended?: unknown } | undefined>;
  const shownSlots = withAllSlotLevels(sheet.spellcasting?.slots) as unknown as Record<string, { total: number; expended: number }>;
  for (const level of ['1', '2', '3', '4', '5', '6', '7', '8', '9']) {
    note(t('sheet5eEditor.rangeSlots', { level }), storedSlots[level]?.total, shownSlots[level].total);
    note(t('sheet5eEditor.rangeSlotsUsed', { level }), storedSlots[level]?.expended, shownSlots[level].expended);
  }

  noteBonus(t('sheet5eEditor.rangeInitiative'), sheet.initiativeBonus ?? fifthEditionBackfilledInitiativeBonus(sheet));
  noteBonus(
    t('sheet5eEditor.rangePassive'),
    sheet.passivePerceptionBonus ??
      (typeof sheet.passivePerception === 'number'
        ? sheet.passivePerception - passiveScore(fifthEditionSkillBonus(sheet, 'perception'))
        : null)
  );
  if (sheet.spellcasting) {
    noteBonus(t('sheet5eEditor.rangeDc'), sheet.spellcasting.spellSaveDCOtherBonus ?? fifthEditionBackfilledSpellSaveDCBonus(sheet));
    noteBonus(t('sheet5eEditor.rangeAttack'), sheet.spellcasting.spellAttackOtherBonus ?? fifthEditionBackfilledSpellAttackBonus(sheet));
  }
  return changes;
}

/**
 * Drop the separate `languages` list a sheet written before 1.3.0 carries.
 *
 * The form's proficiency boxes are read from the stored sheet, which puts
 * those languages in the Languages box, so from here on the box is the only
 * copy. Kept, it would put a language back on every save after the player
 * deleted it from the box.
 */
function withoutOrphanLanguages(sheet: FifthEditionFormData): FifthEditionFormData {
  const settled = { ...sheet };
  delete (settled as Record<string, unknown>).languages;
  return settled;
}

/** The ability each of the eighteen skills uses. */
const SKILL_ABILITIES: Record<keyof FifthEditionSkills, keyof FifthEditionStats> = {
  acrobatics: 'dexterity',
  animalHandling: 'wisdom',
  arcana: 'intelligence',
  athletics: 'strength',
  deception: 'charisma',
  history: 'intelligence',
  insight: 'wisdom',
  intimidation: 'charisma',
  investigation: 'intelligence',
  medicine: 'wisdom',
  nature: 'intelligence',
  perception: 'wisdom',
  performance: 'charisma',
  persuasion: 'charisma',
  religion: 'intelligence',
  sleightOfHand: 'dexterity',
  stealth: 'dexterity',
  survival: 'wisdom',
};

/**
 * The proficiency bonus a character of `level` has (SRD 5.1, "Character
 * Advancement"), held to level 20 while a larger level is being typed.
 */
function levelProficiencyBonus(level: number | undefined): number {
  return proficiencyBonusForLevel(Math.min(20, level ?? 1));
}

/**
 * One entry for each of `keys`: what the sheet stored, with a blank entry for
 * any it left out. The server takes the six saving throws and the eighteen
 * skills all together or not at all, so a sheet stored with some or none of
 * them would have its next save refused.
 */
function withEveryEntry<T>(stored: unknown, keys: readonly string[], blank: () => Record<string, unknown>): T {
  const source = typeof stored === 'object' && stored !== null ? (stored as Record<string, unknown>) : {};
  return Object.fromEntries(
    keys.map((key) => {
      const entry = source[key];
      return [key, { ...blank(), ...(typeof entry === 'object' && entry !== null ? entry : {}) }];
    })
  ) as T;
}

/**
 * FifthEditionCharacterEditor - Editable 5E character sheet
 */
export const FifthEditionCharacterEditor: React.FC<FifthEditionCharacterEditorProps> = ({
  character,
  onSave,
  onCancel,
  onDirtyChange,
  onDone,
  allowTokenPicture = true,
}) => {
  const { t, i18n } = useTranslation();
  const [activeTab, setActiveTab] = useState<TabId>('stats');
  const sheetTabsId = useId();
  const isGm = useIsCampaignGm(character.campaignId);
  const [isSaving, setIsSaving] = useState(false);
  const [showColorPicker, setShowColorPicker] = useState(false);
  // Set when the last change to the cantrips box was turned away for adding one entry too many.
  const [cantripsTurnedAway, setCantripsTurnedAway] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  // Rows made by an add button and not edited since. Any edit replaces a row
  // with a copy, so a row still here has not been typed in, and one with no
  // name is left out of the save: the server refuses an attack, item or spell
  // with none, and pressing an add button by mistake made a sheet that could
  // not be saved.
  const untouchedRows = useRef(new WeakSet<object>());
  // A sheet stored without hit points gets a blank block in the form. Left at
  // nothing, it stays out of the save: its maximum of 0 is one the server
  // refuses, and the sheet was saveable without it.
  const storedWithoutHitPoints = character.data == null || (character.data as FifthEditionFormData).hp == null;
  const hitPointsLeftOut = (hp: FifthEditionFormData['hp']) =>
    storedWithoutHitPoints && !!hp && hp.maximum === 0 && hp.current === 0 && hp.temporary === 0;
  const newRow = <T extends object>(row: T): T => {
    untouchedRows.current.add(row);
    return row;
  };
  const { data: serverConfig } = useServerConfigQuery();

  // Type assertion for 5E character data
  const data = character.data as FifthEditionFormData;
  // Said once, above the sheet, for as long as it is open.
  const [broughtWithinRange] = useState(() => numbersBroughtWithinRange(data ?? ({} as FifthEditionFormData), t));


  // Form state, initialised from the editor's own copy of the sheet. The
  // effects below write derived numbers into the form, and with the stored
  // sheet's inner objects shared they wrote them into the character the host,
  // the sheet behind and the Characters page's list are holding, before
  // anything was saved.
  const [formData, setFormData] = useState<FifthEditionFormData>(() => {
    const own = JSON.parse(JSON.stringify(data ?? {})) as FifthEditionFormData;
    return {
      ...withoutOrphanLanguages(withoutOrphanFeatures(own)),
      // Held to the range the server stores, so a sheet stored with more can
      // still be saved. Left out when absent, which is what makes the effects
      // below read an older sheet's totals back into them.
      ...(own.initiativeBonus != null ? { initiativeBonus: bonusWithinRange(own.initiativeBonus) } : {}),
      ...(own.passivePerceptionBonus != null
        ? { passivePerceptionBonus: bonusWithinRange(own.passivePerceptionBonus) }
        : {}),
      // Ensure nested objects exist.
      stats: own.stats || {},
      // Every saving throw and skill, so the effects below and the next save
      // have all of them. A stored total that differs from what the scores
      // give keeps the difference as its other bonus, so the total survives
      // the effects below.
      savingThrows: withRecordedOtherBonuses(
        withEveryEntry<FifthEditionSavingThrows>(own.savingThrows, FIFTH_EDITION_ABILITY_NAMES, () => ({ proficient: false, bonus: 0 })),
        (ability) => fifthEditionBackfilledSaveOtherBonus(own, ability)
      ),
      skills: withRecordedOtherBonuses(
        withEveryEntry<FifthEditionSkills>(own.skills, Object.keys(SKILL_ABILITIES), () => ({
          proficient: false,
          expertise: false,
          bonus: 0,
        })),
        (skill) => fifthEditionBackfilledSkillOtherBonus(own, skill)
      ),
      hp: own.hp || { maximum: 0, current: 0, temporary: 0 },
      deathSaves: own.deathSaves || { successes: 0, failures: 0 },
      // The spell save DC and attack bonus are worked out from here on, each
      // with an other bonus. A sheet saved before that existed has its typed
      // totals read into one (see the effect below), here, once: read later, a
      // total this editor had worked out was taken as typed.
      spellcasting: own.spellcasting
        ? {
            ...own.spellcasting,
            slots: withAllSlotLevels(own.spellcasting.slots),
            spellSaveDCOtherBonus:
              own.spellcasting.spellSaveDCOtherBonus != null
                ? withinBonusRange(own.spellcasting.spellSaveDCOtherBonus)
                : withinBonusRange(fifthEditionBackfilledSpellSaveDCBonus(own) ?? 0),
            spellAttackOtherBonus:
              own.spellcasting.spellAttackOtherBonus != null
                ? withinBonusRange(own.spellcasting.spellAttackOtherBonus)
                : withinBonusRange(fifthEditionBackfilledSpellAttackBonus(own) ?? 0),
          }
        : {
            ability: '',
            spellSaveDC: 0,
            spellAttackBonus: 0,
            spellSaveDCOtherBonus: 0,
            spellAttackOtherBonus: 0,
            cantrips: [],
            slots: withAllSlotLevels(undefined),
            spells: [],
          },
      currency: own.currency || { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 },
      inventory: own.inventory || [],
      attacks: own.attacks || [],
      hitDice: own.hitDice || [],
      conditions: own.conditions || [],
      proficienciesAndLanguages: own.proficienciesAndLanguages || [],
      // Always four strings, so the textareas are controlled from the first
      // render. The shared reader settles where they come from: the stored boxes
      // when the sheet has them, otherwise a one-time guess from the flat list a
      // sheet written before the boxes existed carries.
      proficiencies: readProficiencyGroups(own),
      // featuresAndTraits is not defaulted here: the spread above has already
      // settled it, folding in the template-era `features` field. Re-reading
      // `data` would throw that away.
      appearance: own.appearance || {},
      personality: own.personality || {},
      alliesAndOrganizations: own.alliesAndOrganizations || { name: '', description: '' },
    };
  });

  // Report unsaved work up to whoever is hosting this sheet, so leaving with
  // pending edits can be caught. One effect over the whole form rather than a
  // call in each of the ~40 field handlers: it cannot be forgotten when a field
  // is added, and it catches changes made any way at all.
  //
  // Two conditions, both required, because either alone gets it wrong.
  //
  // These editors recompute derived values from effects that run as the sheet
  // mounts, so `formData` changes identity — and often value — before anyone
  // has touched anything. Reporting on identity alone marked every sheet dirty
  // on open, and comparing values alone still did, because those effects
  // genuinely write different numbers to a sheet whose stored values had
  // drifted.
  //
  // So: until the first real interaction the baseline simply follows the form,
  // absorbing that settling. From the first interaction onwards the baseline is
  // frozen and edits are measured against it — which also means typing a value
  // and putting it back reads as clean, as it should.
  const dirtyRef = useRef(false);
  const hasInteractedRef = useRef(false);
  const cleanSnapshotRef = useRef<string | null>(null);

  // Capture-phase, so it runs before the field's own handler updates state.
  // Pointer events are included because plenty of edits here are button
  // presses (add an item, adjust a track) rather than typing.
  const noteInteraction = () => { hasInteractedRef.current = true; };

  // Token image state (file will be uploaded on save)
  const [tokenImageFile, setTokenImageFile] = useState<File | null>(null);
  const [tokenImagePreview, setTokenImagePreview] = useState<string | null>(
    character.tokenImageUrl
  );

  // Color customization state
  const [selectedColor, setSelectedColor] = useState(COLOR_PRESETS[0]); // Default to Classic Red
  const [customColorHex, setCustomColorHex] = useState('');
  const [isCustomColor, setIsCustomColor] = useState(false);

  // The header colour and a newly chosen token picture are kept outside the
  // form, and are unsaved changes too.
  const snapshotOf = (form: typeof formData, theme: string, picture: File | null) => JSON.stringify({
    formData: form,
    themeColor: theme,
    tokenImage: picture ? `${picture.name}:${picture.size}:${picture.lastModified}` : null,
  });
  const themeChoice = isCustomColor ? customColorHex : selectedColor.name;
  const sheetSnapshot = snapshotOf(formData, themeChoice, tokenImageFile);
  if (cleanSnapshotRef.current === null) {
    cleanSnapshotRef.current = sheetSnapshot;
  }
  // Always the current state, for reading inside async callbacks.
  const latestSnapshotRef = useRef(sheetSnapshot);
  latestSnapshotRef.current = sheetSnapshot;

  useEffect(() => {
    if (!hasInteractedRef.current) {
      cleanSnapshotRef.current = sheetSnapshot;
      return;
    }
    const dirty = sheetSnapshot !== cleanSnapshotRef.current;
    if (dirty !== dirtyRef.current) {
      dirtyRef.current = dirty;
      onDirtyChange?.(dirty);
    }
  }, [sheetSnapshot, onDirtyChange]);

  // The sheet's saved colour, read once as the editor opens. The character
  // handed in is refreshed while the editor is open, and following it put a
  // colour saved elsewhere over the one the user had picked.
  useEffect(() => {
    if (data.themeColor) {
      const savedColor = COLOR_PRESETS.find(c => c.name === data.themeColor);
      if (savedColor) {
        setSelectedColor(savedColor);
        setIsCustomColor(false);
      } else {
        // Custom hex colour, a three-digit one expanded, so it opens as itself
        // rather than as the default preset.
        const hex = toStoredHexColor(data.themeColor);
        if (hex) {
          setCustomColorHex(hex);
          setIsCustomColor(true);
        }
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- reads the saved colour once, as the editor opens
  }, []);

  // Handle custom color change
  const handleCustomColorChange = (hex: string) => {
    setCustomColorHex(hex);
    setIsCustomColor(true);
    setErrors((prev) => ({ ...prev, themeColor: '' }));
  };

  // Handle preset color selection
  const handlePresetColorSelect = (color: typeof COLOR_PRESETS[0]) => {
    setSelectedColor(color);
    setIsCustomColor(false);
    setShowColorPicker(false);
  };

  // The derived-number effects below each build their update from `prev`,
  // replacing every entry they change rather than writing into it. Running in
  // order within one commit, each sees what the one before it settled: the
  // saving throws are worked out from the modifiers just corrected.

  // Auto-calculate modifiers when ability scores change
  useEffect(() => {
    setFormData((prev) => {
      if (!prev.stats) return prev;
      const updatedStats = { ...prev.stats };
      let hasChanges = false;

      (Object.keys(updatedStats) as (keyof FifthEditionStats)[]).forEach(ability => {
        const newModifier = calculateModifier(updatedStats[ability].score);
        if (updatedStats[ability].modifier !== newModifier) {
          updatedStats[ability] = { ...updatedStats[ability], modifier: newModifier };
          hasChanges = true;
        }
      });

      return hasChanges ? { ...prev, stats: updatedStats } : prev;
    });
  }, [
    formData.stats?.strength?.score,
    formData.stats?.dexterity?.score,
    formData.stats?.constitution?.score,
    formData.stats?.intelligence?.score,
    formData.stats?.wisdom?.score,
    formData.stats?.charisma?.score,
  ]);

  // Auto-calculate saving throws when proficiency or stats change
  useEffect(() => {
    setFormData((prev) => {
      if (!prev.stats || !prev.savingThrows || prev.proficiencyBonus === undefined) return prev;
      const updatedSavingThrows = { ...prev.savingThrows };
      let hasChanges = false;

      (Object.keys(updatedSavingThrows) as (keyof FifthEditionSavingThrows)[]).forEach(ability => {
        const abilityMod = prev.stats[ability]?.modifier || 0;
        const proficient = updatedSavingThrows[ability].proficient;
        const other = updatedSavingThrows[ability].otherBonus ?? 0;
        const newBonus = abilityMod + (proficient ? prev.proficiencyBonus : 0) + other;

        if (updatedSavingThrows[ability].bonus !== newBonus) {
          updatedSavingThrows[ability] = { ...updatedSavingThrows[ability], bonus: newBonus };
          hasChanges = true;
        }
      });

      return hasChanges ? { ...prev, savingThrows: updatedSavingThrows } : prev;
    });
  }, [
    formData.proficiencyBonus,
    formData.stats?.strength?.modifier,
    formData.stats?.dexterity?.modifier,
    formData.stats?.constitution?.modifier,
    formData.stats?.intelligence?.modifier,
    formData.stats?.wisdom?.modifier,
    formData.stats?.charisma?.modifier,
    formData.savingThrows?.strength?.proficient,
    formData.savingThrows?.dexterity?.proficient,
    formData.savingThrows?.constitution?.proficient,
    formData.savingThrows?.intelligence?.proficient,
    formData.savingThrows?.wisdom?.proficient,
    formData.savingThrows?.charisma?.proficient,
    formData.savingThrows?.strength?.otherBonus,
    formData.savingThrows?.dexterity?.otherBonus,
    formData.savingThrows?.constitution?.otherBonus,
    formData.savingThrows?.intelligence?.otherBonus,
    formData.savingThrows?.wisdom?.otherBonus,
    formData.savingThrows?.charisma?.otherBonus,
  ]);

  // Each skill's proficient and expertise flags and its other bonus, as one
  // value the effect below can depend on.
  const skillInputs = (Object.keys(SKILL_ABILITIES) as (keyof FifthEditionSkills)[])
    .map((skill) => {
      const entry = formData.skills?.[skill];
      return `${entry?.proficient}|${entry?.expertise}|${entry?.otherBonus}`;
    })
    .join(',');

  // Auto-calculate skill bonuses when ability scores, proficiency, or expertise change
  useEffect(() => {
    setFormData((prev) => {
      if (!prev.stats || !prev.skills || prev.proficiencyBonus === undefined) return prev;
      const updatedSkills = { ...prev.skills };
      let hasChanges = false;

      (Object.keys(updatedSkills) as (keyof FifthEditionSkills)[]).forEach(skill => {
        const ability = SKILL_ABILITIES[skill];
        const abilityMod = prev.stats[ability]?.modifier || 0;
        const proficient = updatedSkills[skill].proficient;
        const expertise = updatedSkills[skill].expertise;

        let newBonus = abilityMod + (updatedSkills[skill].otherBonus ?? 0);
        if (expertise) {
          newBonus += prev.proficiencyBonus * 2; // Expertise = double proficiency
        } else if (proficient) {
          newBonus += prev.proficiencyBonus;
        }

        if (updatedSkills[skill].bonus !== newBonus) {
          updatedSkills[skill] = { ...updatedSkills[skill], bonus: newBonus };
          hasChanges = true;
        }
      });

      // Keep the stored passive Perception in step with the Perception bonus.
      // Both sheets now *display* a derived value, so this is not what makes
      // them agree — but the field is part of the saved character and is read
      // by exports and by anything else consuming the blob, so leaving it at a
      // stale number would just move the same lie somewhere less visible.
      //
      // A sheet that carries a total but no `passivePerceptionBonus` predates
      // that field, so the difference is read back as the bonus. Without this a
      // character imported with a feat's +5 to passive Perception would lose it
      // the first time the sheet was saved.
      const perceptionBonus = updatedSkills.perception?.bonus ?? 0;
      const storedTotal = prev.passivePerception;
      const backfilledPassiveBonus =
        prev.passivePerceptionBonus === undefined || prev.passivePerceptionBonus === null
          ? (typeof storedTotal === 'number' && Number.isFinite(storedTotal)
              ? withinBonusRange(storedTotal - passiveScore(perceptionBonus))
              : 0)
          : null;
      const passiveBonus = backfilledPassiveBonus ?? prev.passivePerceptionBonus ?? 0;
      const newPassivePerception = passiveScore(perceptionBonus + passiveBonus);

      const passiveChanged =
        prev.passivePerception !== newPassivePerception || backfilledPassiveBonus !== null;

      if (!hasChanges && !passiveChanged) return prev;
      return {
        ...prev,
        skills: updatedSkills,
        passivePerceptionBonus: passiveBonus,
        passivePerception: newPassivePerception,
      };
    });
  }, [
    formData.proficiencyBonus,
    formData.stats?.strength?.modifier,
    formData.stats?.dexterity?.modifier,
    formData.stats?.constitution?.modifier,
    formData.stats?.intelligence?.modifier,
    formData.stats?.wisdom?.modifier,
    formData.stats?.charisma?.modifier,
    skillInputs,
  ]);

  /**
   * The initiative modifier shown on the sheet: Dexterity plus the manual bonus.
   * Derived on every render rather than read from storage, so what is displayed
   * is always what will be rolled.
   */
  const initiativeModifier = fifthEditionInitiativeModifier(formData);

  /** What the character's level gives, offered beside a bonus set otherwise. */
  const levelBonus = levelProficiencyBonus(formData.level);

  // Spell save DC and attack bonus, derived the way the rules define them.
  // Both were hand-typed boxes, which is why the templates could ship DC 8 —
  // a number no character can legitimately have, since the lowest at level 1
  // is 10.
  const exhaustion = exhaustionLevel(formData.exhaustionLevel);
  const spellAbilityModifier = spellcastingAbilityModifier(formData);
  const spellSaveDC = fifthEditionSpellSaveDC(formData);
  // The server stores a DC, and a passive Perception, of at least 1, so each
  // other bonus stops where the rest would leave it at 1.
  const passiveOtherBonusMin = Math.max(MIN_BONUS_OVERRIDE, 1 - passiveScore(formData.skills?.perception?.bonus ?? 0));
  const dcOtherBonusMin = Math.max(
    MIN_BONUS_OVERRIDE,
    1 - (spellSaveDC - (formData.spellcasting?.spellSaveDCOtherBonus ?? 0))
  );
  const spellAttackBonus = fifthEditionSpellAttackBonus(formData);

  /**
   * The feature rows, straight from form state.
   *
   * Deliberately not derived: `withoutOrphanFeatures` has already settled both
   * stored shapes into this one list when the form was created, so what is here
   * is exactly what the user is editing — including rows they have added and
   * not yet named. Blank rows are dropped on save, not while typing.
   */
  const featureRows = useMemo(
    () => readFeatureEntriesForEditing(formData.featuresAndTraits),
    [formData.featuresAndTraits]
  );

  /**
   * Convert a character saved before `initiativeBonus` existed, and keep the
   * stored total in step afterwards.
   *
   * Initiative used to be one hand-typed number. Someone with a feat worth +5 and
   * Dexterity 14 typed `7`; now that the total is derived, that has to be read
   * back as "Dexterity +2, other +5" or their character would quietly lose five
   * points. The conversion runs once, only where the new field is absent.
   *
   * The stored `initiative` is then maintained as the derived total. Nothing
   * displays it any more, but it is part of the saved character and is read by
   * exports, so leaving it stale would just hide the same inconsistency
   * somewhere less visible.
   */
  useEffect(() => {
    const read = fifthEditionBackfilledInitiativeBonus(formData);
    const backfilled = read === null ? null : withinBonusRange(read);
    const bonus = backfilled ?? formData.initiativeBonus ?? 0;
    const total = fifthEditionInitiativeModifier({ ...formData, initiativeBonus: bonus });

    const needsBonus = backfilled !== null;
    const needsTotal = formData.initiative !== total;
    if (!needsBonus && !needsTotal) return;

    setFormData((prev) => ({
      ...prev,
      ...(needsBonus ? { initiativeBonus: bonus } : {}),
      initiative: total,
    }));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- recomputes when Dexterity or a bonus listed here changes, not on every edit to the form
  }, [
    formData.stats?.dexterity?.score,
    formData.stats?.dexterity?.modifier,
    formData.initiativeBonus,
    formData.initiative,
  ]);

  /**
   * Keep the stored spell save DC and attack bonus in step with the formulas.
   *
   * Both used to be typed by hand, so a caster with a Robe of the Archmagi
   * had a DC two higher than the formula gives. The form's initial state read
   * that point into the other bonus, so deriving does not take it away.
   */
  useEffect(() => {
    if (!formData.spellcasting) return;

    const dcTotal = fifthEditionSpellSaveDC(formData);
    const attackTotal = fifthEditionSpellAttackBonus(formData);
    if (formData.spellcasting.spellSaveDC === dcTotal && formData.spellcasting.spellAttackBonus === attackTotal) return;

    setFormData((prev) => ({
      ...prev,
      spellcasting: {
        ...prev.spellcasting,
        spellSaveDC: dcTotal,
        spellAttackBonus: attackTotal,
      } as FifthEditionSpellcasting,
    }));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- recomputes when a value listed here changes, not on every edit to the form
  }, [
    formData.proficiencyBonus,
    formData.level,
    formData.stats,
    formData.spellcasting?.ability,
    formData.spellcasting?.spellSaveDCOtherBonus,
    formData.spellcasting?.spellAttackOtherBonus,
    formData.spellcasting?.spellSaveDC,
    formData.spellcasting?.spellAttackBonus,
  ]);

  // The spell save DC and passive Perception are worked out from boxes all
  // over the sheet, so what Save said about either goes once the total is at
  // least 1, whichever box fixed it.
  const passivePerception = passiveScore((formData.skills?.perception?.bonus ?? 0) + (formData.passivePerceptionBonus ?? 0));
  useEffect(() => {
    setErrors((prev) => {
      const fixed = [
        ...(prev['spellcasting.spellSaveDCOtherBonus'] && spellSaveDC >= 1 ? ['spellcasting.spellSaveDCOtherBonus'] : []),
        ...(prev.passivePerceptionBonus && passivePerception >= 1 ? ['passivePerceptionBonus'] : []),
      ];
      if (fixed.length === 0) return prev;
      const next = { ...prev };
      for (const key of fixed) delete next[key];
      return next;
    });
  }, [spellSaveDC, passivePerception]);

  // Handle token image upload
  const handleTokenImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const problem = tokenPictureProblem(file, serverConfig);
      if (problem) {
        setErrors((prev) => ({ ...prev, tokenImage: problem }));
        return;
      }
      setTokenImageFile(file);
      setErrors((prev) => ({ ...prev, tokenImage: '' }));
      // Create preview
      const reader = new FileReader();
      reader.onloadend = () => {
        setTokenImagePreview(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  // Validate form data: what the server would refuse and typing cannot
  // prevent, keyed by the box it is about.
  const validateForm = (): Record<string, string> => {
    const newErrors: Record<string, string> = {};
    const blank = (value: string | undefined) => (value ?? '').trim() === '';

    // Validate level (1-20)
    if (!formData.level || formData.level < 1 || formData.level > 20) {
      newErrors.level = t('sheet5eEditor.errors.level');
    }

    // Validate ability scores (1-30)
    if (formData.stats) {
      Object.entries(formData.stats).forEach(([ability, data]) => {
        if (!data.score || data.score < 1 || data.score > 30) {
          newErrors[`stats.${ability}`] = t('sheet5eEditor.errors.abilityScore');
        }
      });
    }

    // Validate character name
    if (!formData.characterName || formData.characterName.trim() === '') {
      newErrors.characterName = t('sheet5eEditor.errors.characterName');
    }
    if (blank(formData.race)) newErrors.race = t('sheet5eEditor.errors.race');
    if (blank(formData.class)) newErrors.class = t('sheet5eEditor.errors.class');

    if (!hitPointsLeftOut(formData.hp) && (formData.hp?.maximum ?? 0) < 1) {
      newErrors['hp.maximum'] = t('sheet5eEditor.errors.hpMaximum');
    }
    if (formData.armorClass != null && formData.armorClass < 1) {
      newErrors.armorClass = t('sheet5eEditor.errors.armorClass');
    }

    // A row added and never typed in is left out of the save; one that was
    // typed in and has no name is the player's to finish or remove.
    const kept = (row: object) => !untouchedRows.current.has(row);
    (formData.attacks ?? []).forEach((row, i) => {
      if (kept(row) && blank(row.name)) newErrors[`attacks.${i}.name`] = t('sheet5eEditor.errors.attackName');
    });
    (formData.hitDice ?? []).forEach((row, i) => {
      if (kept(row) && blank(row.class)) newErrors[`hitDice.${i}.class`] = t('sheet5eEditor.errors.hitDieClass');
    });
    (formData.inventory ?? []).forEach((row, i) => {
      if (kept(row) && blank(row.name)) newErrors[`inventory.${i}.name`] = t('sheet5eEditor.errors.itemName');
    });
    (formData.spellcasting?.spells ?? []).forEach((row, i) => {
      if (kept(row) && blank(row.name)) newErrors[`spellcasting.spells.${i}.name`] = t('sheet5eEditor.errors.spellName');
    });
    if (passivePerception < 1) {
      newErrors.passivePerceptionBonus = t('sheet5eEditor.errors.passive');
    }
    if (formData.spellcasting && spellSaveDC < 1) {
      newErrors['spellcasting.spellSaveDCOtherBonus'] = t('sheet5eEditor.errors.spellDc');
    }

    // The server refuses a colour it cannot read, and the whole save with it.
    if (isCustomColor && customColorHex !== '' && !toStoredHexColor(customColorHex)) {
      newErrors.themeColor = hexColourHint();
      setShowColorPicker(true);
    }

    setErrors(newErrors);
    return newErrors;
  };

  // Parse comma-separated string into array
  const parseCommaSeparated = (value: string | string[] | undefined): string[] => {
    if (Array.isArray(value)) return value;
    if (!value || typeof value !== 'string') return [];
    return value.split(',').map(i => i.trim()).filter(i => i);
  };

  // Handle form submission
  const handleSubmit = async () => {
    // A completed save means nothing is pending any more — unless the sheet was
    // edited again while the save was in flight, which the recheck preserves.
    const savedSnapshot = sheetSnapshot;
    const savedForm = formData;
    const savedTheme = themeChoice;
    const uploadedPicture = tokenImageFile;
    const markClean = () => {
      const stillDirty = latestSnapshotRef.current !== savedSnapshot;
      // A picture that went up with this save is on the character now, so the
      // next save must not upload it again. One chosen while saving stays.
      if (uploadedPicture) {
        setTokenImageFile((current) => (current === uploadedPicture ? null : current));
        cleanSnapshotRef.current = snapshotOf(savedForm, savedTheme, null);
      } else {
        cleanSnapshotRef.current = savedSnapshot;
      }
      dirtyRef.current = stillDirty;
      onDirtyChange?.(stillDirty);
      // Typed while the save was in flight: the editor keeps it, unsaved.
      if (!stillDirty) onDone?.();
    };
    const refused = Object.keys(validateForm());
    if (refused.length > 0) {
      // The first refused box that is on a tab, so the player sees it.
      const onTab = refused.map(tabOfError).find((tab): tab is TabId => tab !== null);
      if (onTab) setActiveTab(onTab);
      return;
    }

    setIsSaving(true);
    try {
      // Include color customization in saved data
      const updatedData = {
        ...formData,
        // TODO(sheets): a stored preset name the list does not have is saved as
        // the first preset's name, so opening and saving the sheet changes it.
        // Save it back as it was until another colour is picked, as the
        // Fantasy d20 editor does.
        themeColor: isCustomColor ? (toStoredHexColor(customColorHex) ?? '') : selectedColor.name,
      };

      // Proficiencies.
      //
      // The four boxes are stored as typed, under `proficiencies`, and that is
      // what both this editor and the read-only view display. The flattened
      // array is written alongside purely for older readers — it loses which
      // box an entry came from, which is what used to leave a player's
      // Thieves' Cant filed under Weapons.
      const proficiencyGroups = readProficiencyGroups(updatedData);
      updatedData.proficiencies = proficiencyGroups;
      updatedData.proficienciesAndLanguages = flattenProficiencyGroups(proficiencyGroups);

      // Features & Traits.
      //
      // Normalised through the shared reader rather than split on commas, so a
      // sheet that arrives holding strings, or holding the separate field the
      // built-in templates used to write, is saved back as one list of named
      // entries. Rows left completely blank are dropped rather than saved as
      // nameless features.
      //
      // `features` goes with it: the templates' copy has been folded into the
      // list above, and leaving it behind would mean the same features were
      // recorded twice, in two shapes, drifting apart from here on.
      updatedData.featuresAndTraits = collectSheetFeatures(updatedData);
      delete (updatedData as Record<string, unknown>).features;

      if (hitPointsLeftOut(updatedData.hp)) delete updatedData.hp;

      // Rows added and never typed in, which the server would refuse.
      const filledIn = <T extends object>(rows: T[] | undefined, named: (row: T) => string | undefined) =>
        rows?.filter((row) => !untouchedRows.current.has(row) || (named(row) ?? '').trim() !== '');
      updatedData.attacks = filledIn(updatedData.attacks, (row) => row.name);
      updatedData.inventory = filledIn(updatedData.inventory, (row) => row.name);
      updatedData.hitDice = filledIn(updatedData.hitDice, (row) => row.class)?.map((row) =>
        typeof row.maximum === 'number' && row.remaining > row.maximum ? { ...row, remaining: row.maximum } : row
      );

      // Cantrips, parsed into a new spellcasting block. Written into the one
      // the form holds, the array showed up in the form while the save was in
      // flight, so the sheet still counted as changed once it had gone through.
      // Slots too: a total lowered below the slots used leaves the used count
      // as it was while the player types, and it is brought down here.
      if (updatedData.spellcasting) {
        updatedData.spellcasting = {
          ...updatedData.spellcasting,
          spells: filledIn(updatedData.spellcasting.spells, (row) => row.name),
          cantrips: parseCommaSeparated(updatedData.spellcasting.cantrips),
          slots: withAllSlotLevels(updatedData.spellcasting.slots),
        };
      }

      // Upload token image if a new one was selected
      let newTokenImageUrl: string | undefined = undefined;
      if (tokenImageFile) {
        try {
          newTokenImageUrl = await uploadTokenPicture(tokenImageFile, formData.characterName || 'Character', character.campaignId);
        } catch (uploadError: unknown) {
          console.error('Error uploading token image:', errorSummary(uploadError));
          setErrors((prev) => ({ ...prev, tokenImage: apiErrorMessage(uploadError) || t('sheet5eEditor.errors.uploadFailed') }));
          setIsSaving(false);
          return;
        }
      }

      // Pass the tokenImageUrl as a separate parameter if it was uploaded
      await onSave(updatedData, true, newTokenImageUrl);
      markClean();
    } catch (error) {
      console.error('Error saving character:', errorSummary(error));
      setErrors((prev) => ({ ...prev, submit: t('sheet5eEditor.errors.saveFailed') }));
    } finally {
      setIsSaving(false);
    }
  };

  /**
   * Set a value at a dotted path, cloning each level on the way down.
   *
   * The walk is untyped on purpose: the path is a runtime string, so no type
   * can describe what it lands on. The `Record<string, unknown>` view says
   * exactly that — this is indexing an object by a name only known at runtime —
   * rather than `any`, which would also have silenced the *call sites*.
   */
  /**
   * What has been typed into each attack's "add your own property" box, keyed
   * by that attack's index. Draft text only — nothing reaches the sheet until
   * it is committed, so a half-typed word is never stored.
   */
  const [customPropertyDrafts, setCustomPropertyDrafts] = useState<Record<number, string>>({});

  /** Whether an attack carries as many properties as a sheet keeps. */
  const propertiesFull = (properties: readonly string[] | undefined) =>
    listIsFull(properties, FIFTH_EDITION_WEAPON_PROPERTIES_MAX);

  /** Move a typed property onto the attack and clear the box. */
  const commitCustomProperty = (index: number, properties: string[]) => {
    if (propertiesFull(properties)) return;
    const draft = customPropertyDrafts[index] ?? '';
    const next = addCustomWeaponProperty(properties, draft);
    // Refused (blank, too long, already there) — leave the text so it can be
    // corrected rather than silently discarding what was typed.
    if (next.length === properties.length) return;
    updateField(`attacks.${index}.properties`, next);
    setCustomPropertyDrafts((prev) => ({ ...prev, [index]: '' }));
  };

  /**
   * Drop one attack's draft and shift the rest down.
   *
   * The drafts are keyed by position in the attacks array, so deleting a weapon
   * renumbers every weapon after it. Without this, half-typed text moved to
   * whichever weapon inherited the deleted one's index.
   */
  const removeCustomPropertyDraft = (removed: number) => {
    setCustomPropertyDrafts((prev) => {
      const next: Record<number, string> = {};
      for (const [key, draft] of Object.entries(prev)) {
        const at = Number(key);
        if (at === removed) continue;
        next[at > removed ? at - 1 : at] = draft;
      }
      return next;
    });
  };

  /**
   * Whether the bonus follows Level, settled as the Level box is entered. The
   * box reports each keystroke, so a level of 10 or more passes through level
   * 1, whose +2 a bonus set by hand may equal.
   */
  const levelBonusFollows = useRef<boolean | null>(null);

  /**
   * Set the level, moving the proficiency bonus with it when the bonus was the
   * old level's. A bonus set by hand to something else is the player's, and
   * the box offers the level's beside it.
   */
  const changeLevel = (level: number) => {
    clearErrorsAt('level');
    const follows = levelBonusFollows.current;
    setFormData((prev) => ({
      ...prev,
      level,
      ...((follows ?? prev.proficiencyBonus === levelProficiencyBonus(prev.level))
        ? { proficiencyBonus: levelProficiencyBonus(level) }
        : {}),
    }));
  };

  /** Drop what Save said about a box, and any box inside it, once it changes. */
  const clearErrorsAt = (path: string) => {
    setErrors((prev) => {
      const stale = Object.keys(prev).filter((key) => prev[key] && (path === key || path.startsWith(`${key}.`) || key.startsWith(`${path}.`)));
      if (stale.length === 0) return prev;
      const next = { ...prev };
      for (const key of stale) delete next[key];
      return next;
    });
  };

  /** What Save said about a box, under it. */
  const fieldError = (key: string) =>
    errors[key] ? <p className="mt-1 text-xs text-danger-ink">{errors[key]}</p> : null;

  const updateField = (path: string, value: unknown) => {
    clearErrorsAt(path);
    setFormData((prev) => {
      const newData = { ...prev } as unknown as Record<string, unknown>;
      const keys = path.split('.');
      let current = newData;
      for (let i = 0; i < keys.length - 1; i++) {
        // CRITICAL: Preserve array types when cloning nested structures
        const branch = current[keys[i]];
        if (Array.isArray(branch)) {
          current[keys[i]] = [...branch];
        } else if (typeof branch === 'object' && branch !== null) {
          current[keys[i]] = { ...(branch as Record<string, unknown>) };
        } else {
          current[keys[i]] = {};
        }
        current = current[keys[i]] as Record<string, unknown>;
      }
      current[keys[keys.length - 1]] = value;
      return newData as unknown as FifthEditionFormData;
    });
  };

  /**
   * Rename a spell, attack or item by hand. A compendium pointer describes the
   * entry the row was made from, so a row given another name no longer has one.
   */
  const renameRow = (list: 'attacks' | 'inventory' | 'spellcasting.spells', index: number, name: string) => {
    updateField(`${list}.${index}.name`, name);
    setFormData((prev) => {
      const rows = list === 'spellcasting.spells' ? prev.spellcasting?.spells : prev[list];
      const row = rows?.[index];
      if (!row || !('compendiumRef' in row)) return prev;
      const { compendiumRef: _dropped, ...rest } = row;
      const next = rows.map((r, i) => (i === index ? rest : r));
      return list === 'spellcasting.spells'
        ? { ...prev, spellcasting: { ...prev.spellcasting!, spells: next as NonNullable<typeof prev.spellcasting>["spells"] } }
        : { ...prev, [list]: next };
    });
  };

  // Render character header with token upload and color picker
  const renderHeader = () => {
    // Determine the current background style
    const headerStyle = isCustomColor
      ? { background: `linear-gradient(to right, ${customColorHex}, ${customColorHex}dd)` }
      : {};

    // Text and buttons on the header follow its colour.
    const ink = headerInk(isCustomColor ? customColorHex : selectedColor.hex);
    const headerTextColor = ink.text;
    // Hints under the token picture, a little softer than the header text.
    const headerHintColor = ink.soft;

    const headerClasses = isCustomColor
      ? `${headerTextColor} p-3 sm:p-6 rounded-t-lg relative`
      : `bg-linear-to-r/srgb ${selectedColor.from} ${selectedColor.to} ${headerTextColor} p-3 sm:p-6 rounded-t-lg relative`;

    return (
      <div data-sheet-header className={headerClasses} style={headerStyle}>
        {/* Save and Cancel Buttons */}
        <div className="flex justify-end items-center space-x-2 mb-4 mr-12 sm:absolute sm:top-4 sm:right-16 sm:mb-0 sm:mr-0">
          {/* Fixed colours: the header is the player's colour, not the theme's. */}
          <button
            type="button"
            onClick={handleSubmit}
            disabled={isSaving}
            className="px-4 py-2 bg-white text-black hover:bg-white/90 rounded-lg transition-colors flex items-center space-x-2 font-medium shadow-lg disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Save className="w-4 h-4" />
            <span>{isSaving ? t('sheet5eEditor.saving') : t('sheet5eEditor.save')}</span>
          </button>
          <button
            onClick={onCancel}
            className={`px-4 py-2 ${ink.button} rounded-lg transition-colors flex items-center space-x-2 font-medium shadow-lg`}
          >
            <X className="w-4 h-4" />
            <span>{t('sheet5eEditor.cancel')}</span>
          </button>
        </div>

        {/* Color Picker Button */}
        <button
          onClick={() => setShowColorPicker(!showColorPicker)}
          className={`absolute top-4 right-4 p-2 ${ink.button} rounded-lg transition-colors`}
          title={t('sheet5eEditor.changeTheme')}
        >
          <Palette className="w-5 h-5" />
        </button>

        {/* Color Picker Dropdown */}
        {showColorPicker && (
          <div className="absolute top-16 right-4 bg-paper text-ink rounded-lg shadow-xl p-4 z-10 border-2 border-ink/10 max-w-md">
            <h4 className="font-semibold mb-3">{t('sheet5eEditor.themeColor')}</h4>

            {/* Preset Colors */}
            <div className="grid grid-cols-3 gap-2 mb-4">
              {COLOR_PRESETS.map((color) => (
                <button
                  key={color.name}
                  onClick={() => handlePresetColorSelect(color)}
                  className={`px-2 py-2 rounded-lg text-sm font-medium transition-all ${
                    !isCustomColor && selectedColor.name === color.name
                      ? 'ring-2 ring-brand bg-ink/10'
                      : 'hover:bg-ink/5'
                  }`}
                >
                  <div className={`w-full h-6 rounded-sm mb-1 bg-linear-to-r/srgb ${color.from} ${color.to}`} />
                  <div className="text-xs">{t(`sheet5eEditor.colors.${color.name.replace(/ /g, '')}` as never)}</div>
                </button>
              ))}
            </div>

            {/* Custom Color Section */}
            <div className="border-t border-ink/10 pt-4 space-y-3">
              <h5 className="text-sm font-semibold text-ink-secondary">{t('sheet5eEditor.customColor')}</h5>

              <div className="flex items-center space-x-2">
                {/* Native Color Picker */}
                <input
                  type="color"
                  value={customColorHex || '#b91c1c'}
                  onChange={(e) => handleCustomColorChange(e.target.value)}
                  className="w-12 h-12 rounded-sm cursor-pointer border-2 border-ink/20"
                  title={t('sheet5eEditor.pickCustomColor')}
                />

                {/* Hex Code Input */}
                <div className="flex-1">
                  <input
                    type="text"
                    value={customColorHex}
                    onChange={(e) => {
                      const hex = e.target.value;
                      // Validate hex format
                      if (hex === '' || /^#[0-9A-Fa-f]{0,6}$/.test(hex)) {
                        handleCustomColorChange(hex);
                      }
                    }}
                    placeholder="#b91c1c"
                    aria-label={t('sheet5eEditor.hexAria')}
                    className="w-full px-3 py-2 border border-ink/20 rounded-lg text-sm focus:outline-hidden focus:ring-2 focus:ring-brand"
                  />
                  <div className="text-xs text-ink-muted mt-1">{t('sheet5eEditor.hexHint')}</div>
                  {errors.themeColor && <div className="text-xs text-danger-ink mt-1">{errors.themeColor}</div>}
                </div>
              </div>

              {/* Custom Color Preview */}
              {isCustomColor && customColorHex && /^#[0-9A-Fa-f]{6}$/.test(customColorHex) && (
                <div className="flex items-center space-x-2 p-2 bg-ink/5 rounded-sm">
                  <div
                    className="w-8 h-8 rounded-sm"
                    style={{ background: `linear-gradient(to right, ${customColorHex}, ${customColorHex}dd)` }}
                  />
                  <span className="text-sm font-medium">{t('sheet5eEditor.customPreview', { hex: customColorHex })}</span>
                </div>
              )}
            </div>
          </div>
        )}

      {/* From sm up, pr-64 reserves the strip the absolutely-positioned
          Save/Cancel cluster and palette button occupy above. Without it the
          Experience Points field sits underneath them. On a phone the cluster
          is in the flow above this row instead, where a tap reaches it, and
          the portrait, the name and the experience are one column. */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between sm:gap-0 sm:pr-64">
        {/* min-w-0 so this column can shrink. Flex children default to
            min-width:auto, which lets the character-name input push out past
            the reserved padding on a narrow window and back under the
            buttons. */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start min-w-0">
          {/* Token Image Upload. As wide as the portrait, so its caption
              wraps under it. */}
          {allowTokenPicture && (
          <div className="shrink-0 relative group w-24 sm:w-40">
            <input
              type="file"
              id="token-upload"
              accept="image/*"
              onChange={handleTokenImageChange}
              className="hidden"
            />
            <label
              htmlFor="token-upload"
              className="cursor-pointer block relative"
            >
              {tokenImagePreview ? (
                <img
                  src={tokenImagePreview}
                  alt={formData.characterName || t('sheet5e.character')}
                  className="w-24 h-24 sm:w-40 sm:h-40 rounded-full border-4 border-white/20 object-cover"
                />
              ) : (
                <div className="w-24 h-24 sm:w-40 sm:h-40 rounded-full border-4 border-white/20 bg-black/70 flex items-center justify-center">
                  <User className="w-12 h-12 sm:w-20 sm:h-20 text-white/40" />
                </div>
              )}
              <div className="absolute inset-0 rounded-full bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                <Upload className="w-8 h-8 sm:w-12 sm:h-12 text-white" />
              </div>
            </label>
            <PortraitNotes error={errors.tokenImage} personal={!character.campaignId} errorClassName={headerHintColor} noteClassName={headerHintColor} />
          </div>
          )}

          {/* Character Info */}
          <div className="space-y-2 min-w-0">
            <input
              type="text"
              value={formData.characterName || ''}
              onChange={(e) => updateField('characterName', e.target.value)}
              maxLength={SHEET_NAME_MAX}
              placeholder={t('sheet5eEditor.characterNamePlaceholder')}
              aria-label={t('sheet5eEditor.characterNameAria')}
              className={`w-full text-3xl font-bold bg-white/10 border-2 ${
                errors.characterName ? 'border-white' : 'border-white/20'
              } rounded px-3 py-1 ${headerTextColor} placeholder-current/50 focus:outline-hidden focus:border-white/40`}
            />
            {/* Player name is who owns this character, not free text — it is
                filled from their display name when the character is created
                and is shown rather than edited. */}
            <div className={`flex items-center space-x-3 opacity-80`}>
              <span className={`text-sm ${headerTextColor}`}>
                {formData.playerName || '—'}
              </span>
            </div>
            <div className={`flex items-center flex-wrap gap-2 opacity-80`}>
              <div className="flex items-center space-x-2">
                <label htmlFor="fifth-edition-level" className="text-xs">{t('sheet5eEditor.level')}</label>
                <span
                  className="contents"
                  onFocus={() => {
                    levelBonusFollows.current = formData.proficiencyBonus === levelProficiencyBonus(formData.level);
                  }}
                  onBlur={() => {
                    levelBonusFollows.current = null;
                  }}
                >
                <NumberField
                  id="fifth-edition-level"
                  min={1}
                  max={20}
                  value={formData.level}
                  onChange={changeLevel}
                  className={`w-16 bg-white/10 border ${
                    errors.level ? 'border-white border-2' : 'border-white/20'
                  } rounded px-2 py-0.5 text-sm ${headerTextColor} focus:outline-hidden focus:border-white/40`}
                fallback={1}
                />
                </span>
              </div>
              <input
                type="text"
                value={formData.race || ''}
                onChange={(e) => updateField('race', e.target.value)}
                placeholder={t('sheet5eEditor.race')}
                aria-label={t('sheet5eEditor.race')}
                maxLength={SHEET_SHORT_TEXT_MAX}
                aria-invalid={!!errors.race}
                className={`bg-white/10 border ${errors.race ? 'border-white border-2' : 'border-white/20'} rounded-sm px-2 py-0.5 text-sm ${headerTextColor} placeholder-current/50 focus:outline-hidden focus:border-white/40`}
              />
              <input
                type="text"
                value={formData.class || ''}
                onChange={(e) => updateField('class', e.target.value)}
                placeholder={t('sheet5eEditor.class')}
                aria-label={t('sheet5eEditor.class')}
                maxLength={SHEET_SHORT_TEXT_MAX}
                aria-invalid={!!errors.class}
                className={`bg-white/10 border ${errors.class ? 'border-white border-2' : 'border-white/20'} rounded-sm px-2 py-0.5 text-sm ${headerTextColor} placeholder-current/50 focus:outline-hidden focus:border-white/40`}
              />
            </div>
          </div>
        </div>

        <div className="sm:text-right space-y-1">
          <label htmlFor="fifth-edition-experience" className="block text-xs opacity-70">{t('sheet5eEditor.experiencePoints')}</label>
          <NumberField
            id="fifth-edition-experience"
            min={0}
            value={formData.experiencePoints}
            onChange={(v: number) => updateField('experiencePoints', v)}
            className={`w-24 text-xl font-bold bg-white/10 border border-white/20 rounded-sm px-2 py-1 ${headerTextColor} text-right focus:outline-hidden focus:border-white/40`}
          fallback={0}
          />
        </div>
      </div>
    </div>
    );
  };

  // Render Stats & Skills tab
  const renderStatsTab = () => (
    <div className="space-y-6">
      {/* Character Details */}
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label htmlFor="fifth-edition-alignment" className="block text-sm font-semibold text-ink-secondary mb-1">{t('sheet5eEditor.alignment')}</label>
          <input
            id="fifth-edition-alignment"
            maxLength={SHEET_SHORT_TEXT_MAX}
            type="text"
            value={formData.alignment || ''}
            onChange={(e) => updateField('alignment', e.target.value)}
            placeholder={t('sheet5eEditor.alignmentPlaceholder')}
            className="w-full px-3 py-2 border border-ink/20 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-brand"
          />
        </div>
        <div>
          <label htmlFor="fifth-edition-background" className="block text-sm font-semibold text-ink-secondary mb-1">{t('sheet5eEditor.background')}</label>
          <input
            id="fifth-edition-background"
            maxLength={SHEET_SHORT_TEXT_MAX}
            type="text"
            value={formData.background || ''}
            onChange={(e) => updateField('background', e.target.value)}
            placeholder={t('sheet5eEditor.backgroundPlaceholder')}
            className="w-full px-3 py-2 border border-ink/20 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-brand"
          />
        </div>
      </div>

      {/* Proficiency Bonus and Inspiration */}
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label htmlFor="fifth-edition-proficiency-bonus" className="block text-sm font-semibold text-ink-secondary mb-1">{t('sheet5e.proficiencyBonus')}</label>
          <NumberField
            id="fifth-edition-proficiency-bonus"
            min={2}
            max={6}
            value={formData.proficiencyBonus}
            onChange={(v: number) => updateField('proficiencyBonus', v)}
            className="w-full px-3 py-2 border border-ink/20 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-brand"
          fallback={2}
          />
          {formData.proficiencyBonus !== levelBonus && (
            <p className="mt-1 text-xs text-ink-secondary">
              {t('sheet5eEditor.levelGives', { level: formData.level, bonus: formatModifier(levelBonus) })}{' '}
              <button
                type="button"
                onClick={() => updateField('proficiencyBonus', levelBonus)}
                className="font-semibold text-accent-ink hover:text-ink underline"
              >
                {t('sheet5eEditor.useBonus', { bonus: formatModifier(levelBonus) })}
              </button>
            </p>
          )}
        </div>
        <div className="flex items-center space-x-2 pt-6">
          <input
            type="checkbox"
            id="inspiration"
            checked={formData.inspiration || false}
            onChange={(e) => updateField('inspiration', e.target.checked)}
            className="w-5 h-5 accent-accent border-ink/20 rounded-sm focus:ring-2 focus:ring-brand"
          />
          <label htmlFor="inspiration" className="text-sm font-semibold text-ink-secondary">
            {t('sheet5e.inspiration')}
          </label>
        </div>
      </div>

      {/* Ability Scores */}
      <div className="bg-ink/5 border-2 border-ink/20 rounded-lg p-4">
        <h3 className="text-lg font-semibold text-ink mb-4">{t('sheet5e.abilityScores')}</h3>
        <div className="grid grid-cols-3 md:grid-cols-6 gap-4">
          {(['strength', 'dexterity', 'constitution', 'intelligence', 'wisdom', 'charisma'] as const).map((ability) => {
            const abilityData = formData.stats?.[ability] || { score: 10, modifier: 0 };
            const error = errors[`stats.${ability}`];

            // Determine circle style and text color
            const circleStyle = isCustomColor
              ? { background: `linear-gradient(to bottom right, ${customColorHex}, ${customColorHex}dd)` }
              : {};
            const circleClasses = isCustomColor
              ? 'w-12 h-12 rounded-full flex items-center justify-center shadow-lg border-2'
              : `w-12 h-12 rounded-full bg-linear-to-br/srgb ${selectedColor.from} ${selectedColor.to} flex items-center justify-center shadow-lg border-2`;

            // Determine border color based on theme
            const borderColor = isCustomColor ? customColorHex : selectedColor.hex;
            const borderStyle = { borderColor: borderColor };

            // Determine text color based on background luminance
            const textColor = isCustomColor
              ? (shouldUseWhiteText(customColorHex) ? 'text-white' : 'text-black')
              : 'text-white';

            return (
              <div key={ability} className="flex flex-col items-center space-y-1">
                <div className="text-xs font-semibold text-ink-secondary uppercase tracking-wide">
                  {t(`sheet5e.abbreviations.${ability}`).toLowerCase()}
                </div>
                <div className={circleClasses} style={{ ...circleStyle, ...borderStyle }}>
                  <span className={`text-xl font-bold ${textColor}`}>
                    {formatModifier(abilityData.modifier)}
                  </span>
                </div>
                <NumberField
                  aria-label={t('sheet5eEditor.abilityScore', { ability: t(`sheet5e.abilities.${ability}`) })}
                  min={1}
                  max={30}
                  value={abilityData.score}
                  onChange={(v: number) => updateField(`stats.${ability}.score`, v)
                  }
                  className={`w-16 px-2 py-1 text-center font-semibold border-2 ${
                    error ? 'border-danger' : 'border-ink/20'
                  } rounded focus:outline-hidden focus:ring-2 focus:ring-brand`}
                fallback={10}
                />
                {error && <div className="text-xs text-danger-ink">{error}</div>}
              </div>
            );
          })}
        </div>
      </div>

      {/* Saving Throws */}
      <div className="bg-ink/5 border border-ink/10 rounded-lg p-4">
        <h3 className="text-lg font-semibold text-ink mb-1">{t('sheet5e.savingThrows')}</h3>
        <p className="text-xs text-ink-muted mb-3">
          {t('sheet5eEditor.savesHint')}
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {(['strength', 'dexterity', 'constitution', 'intelligence', 'wisdom', 'charisma'] as const).map((ability) => {
            const saveData = formData.savingThrows?.[ability] || { proficient: false, bonus: 0 };
            return (
              <div key={ability} className="flex items-center justify-between p-2 hover:bg-ink/10 rounded-sm">
                <div className="flex items-center space-x-2">
                  <input
                    type="checkbox"
                    id={`save-${ability}`}
                    checked={saveData.proficient}
                    onChange={(e) =>
                      updateField(`savingThrows.${ability}.proficient`, e.target.checked)
                    }
                    className="w-4 h-4 accent-accent border-ink/20 rounded-sm focus:ring-2 focus:ring-brand"
                  />
                  <label htmlFor={`save-${ability}`} className="text-sm font-medium text-ink capitalize">
                    {sheetWord(i18n, 'saveNames', ability)}
                  </label>
                </div>
                <div className="flex items-center gap-2">
                  <NumberField
                    value={saveData.otherBonus ?? 0}
                    onChange={(v: number) => updateField(`savingThrows.${ability}.otherBonus`, v)}
                    aria-label={t('sheet5eEditor.otherBonusToSaves', { ability: t(`sheet5e.abilities.${ability}`) })}
                    title={t('sheet5eEditor.otherBonus')}
                    className="w-12 px-1 py-0.5 text-xs border border-ink/20 rounded-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand"
                    fallback={0}
                  />
                  <span className={`w-8 text-right text-sm font-semibold ${saveData.proficient ? 'text-accent-ink' : 'text-ink-secondary'}`}>
                    {formatModifier(saveData.bonus)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Skills */}
      <div className="bg-ink/5 border border-ink/10 rounded-lg p-4">
        <h3 className="text-lg font-semibold text-ink mb-1">{t('sheet5e.skills')}</h3>
        <p className="text-xs text-ink-muted mb-3">
          {t('sheet5eEditor.skillsHint')}
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-1">
          {(Object.keys(SKILL_ABILITIES) as (keyof FifthEditionSkills)[]).map((skill) => {
            const skillData = formData.skills?.[skill] || { proficient: false, expertise: false, bonus: 0 };
            const skillLabel = t(`guidedCreation.skill.${skill}`);
            const ability = SKILL_ABILITIES[skill];
            const abilityAbbr = t(`sheet5e.abbreviations.${ability}`);

            return (
              <div key={skill} className="flex items-center justify-between p-2 hover:bg-ink/10 rounded-sm">
                <div className="flex items-center space-x-2">
                  {/* Proficiency Checkbox */}
                  <input
                    type="checkbox"
                    id={`skill-prof-${skill}`}
                    checked={skillData.proficient}
                    onChange={(e) => {
                      updateField(`skills.${skill}.proficient`, e.target.checked);
                      // If unchecking proficiency, also uncheck expertise
                      if (!e.target.checked) {
                        updateField(`skills.${skill}.expertise`, false);
                      }
                    }}
                    className="w-4 h-4 accent-accent border-ink/20 rounded-sm focus:ring-2 focus:ring-brand"
                  />
                  {/* Expertise Checkbox (double circle) */}
                  <input
                    type="checkbox"
                    id={`skill-exp-${skill}`}
                    checked={skillData.expertise}
                    disabled={!skillData.proficient}
                    onChange={(e) => updateField(`skills.${skill}.expertise`, e.target.checked)}
                    className="w-4 h-4 accent-accent border-ink/20 rounded-full focus:ring-2 focus:ring-brand disabled:opacity-30"
                    title={t('sheet5eEditor.expertiseTitle')}
                  />
                  <label
                    htmlFor={`skill-prof-${skill}`}
                    className="text-sm font-medium text-ink cursor-pointer"
                  >
                    {skillLabel}
                    {/* Where the row is narrow the ability goes under the
                        name; with nothing between them the two never broke
                        apart and pushed the bonus box out of line. */}
                    <wbr />
                    <span className="text-xs text-ink-muted ml-1">({abilityAbbr})</span>
                  </label>
                </div>
                <div className="flex items-center gap-2">
                  <NumberField
                    value={skillData.otherBonus ?? 0}
                    onChange={(v: number) => updateField(`skills.${skill}.otherBonus`, v)}
                    aria-label={t('sheet5eEditor.otherBonusTo', { name: skillLabel })}
                    title={t('sheet5eEditor.otherBonus')}
                    className="w-12 px-1 py-0.5 text-xs border border-ink/20 rounded-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand"
                    fallback={0}
                  />
                  <span
                    className={`w-8 text-right text-sm font-semibold ${
                      skillData.expertise
                        ? 'text-spirit-ink'
                        : skillData.proficient
                        ? 'text-accent-ink'
                        : 'text-ink-secondary'
                    }`}
                  >
                    {formatModifier(skillData.bonus)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Skills of your own.
          Tool proficiencies mostly: "proficiency with a tool allows you to add
          your proficiency bonus to any ability check you make using that tool"
          (SRD 5.1, "Tools"). Same arithmetic as a skill, so the bonus is
          derived here too rather than typed in. */}
      <div className="bg-ink/5 border border-ink/10 rounded-lg p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 sm:flex-nowrap mb-1">
          <h3 className="text-lg font-semibold text-ink">{t('sheet5e.yourOwnSkills')}</h3>
          <Button
            variant="primary"
            size="sm"
            type="button"
            onClick={() =>
              updateField('customSkills', [
                ...(formData.customSkills || []),
                { name: '', ability: 'dexterity', proficient: true, expertise: false },
              ])
            }
            disabled={listIsFull(formData.customSkills, FIFTH_EDITION_CUSTOM_SKILLS_MAX)}
          >
            {t('sheet5eEditor.addSkill')}
          </Button>
        </div>
        <ListLimitNote full={listIsFull(formData.customSkills, FIFTH_EDITION_CUSTOM_SKILLS_MAX)} max={FIFTH_EDITION_CUSTOM_SKILLS_MAX} />
        <p className="text-xs text-ink-muted mb-3">
          {t('sheet5eEditor.customSkillsHint')}
        </p>

        <div className="space-y-2">
          {(formData.customSkills || []).map((custom, index) => {
            const bonus = fifthEditionCustomSkillBonus(formData, {
              name: custom.name,
              ability: custom.ability,
              proficient: !!custom.proficient,
              expertise: !!custom.expertise,
              ...(custom.otherBonus !== undefined ? { otherBonus: custom.otherBonus } : {}),
            });

            return (
              <div key={index} className="flex flex-wrap items-center gap-2 bg-paper border border-ink/20 rounded-lg p-2">
                <input
                  type="text"
                  value={custom.name || ''}
                  onChange={(e) => updateField(`customSkills.${index}.name`, e.target.value)}
                  placeholder={t('sheet5eEditor.customSkillPlaceholder')}
                  aria-label={t('sheet5eEditor.nameOfSkill', { n: index + 1 })}
                  maxLength={FIFTH_EDITION_CUSTOM_SKILL_NAME_MAX}
                  className="flex-1 min-w-36 px-2 py-1 text-sm border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand"
                />

                <select
                  value={custom.ability}
                  onChange={(e) => updateField(`customSkills.${index}.ability`, e.target.value)}
                  aria-label={t('sheet5eEditor.abilityUsedBy', { name: custom.name || t('sheet5eEditor.thisSkill') })}
                  className="px-2 py-1 text-sm border border-ink/20 rounded-sm bg-paper focus:outline-hidden focus:ring-2 focus:ring-brand"
                >
                  {FIFTH_EDITION_ABILITY_NAMES.map((ability) => (
                    <option key={ability} value={ability}>
                      {t(`sheet5e.abbreviations.${ability}`)}
                    </option>
                  ))}
                </select>

                <label className="flex items-center gap-1 text-xs text-ink-secondary">
                  <input
                    type="checkbox"
                    checked={!!custom.proficient}
                    onChange={(e) => {
                      updateField(`customSkills.${index}.proficient`, e.target.checked);
                      if (!e.target.checked) {
                        updateField(`customSkills.${index}.expertise`, false);
                      }
                    }}
                    className="w-4 h-4 accent-accent border-ink/20 rounded-sm focus:ring-2 focus:ring-brand"
                  />
                  {t('sheet5eEditor.prof')}
                </label>

                <label className="flex items-center gap-1 text-xs text-ink-secondary">
                  <input
                    type="checkbox"
                    checked={!!custom.expertise}
                    disabled={!custom.proficient}
                    onChange={(e) => updateField(`customSkills.${index}.expertise`, e.target.checked)}
                    className="w-4 h-4 accent-accent border-ink/20 rounded-full focus:ring-2 focus:ring-brand disabled:opacity-30"
                    title={t('sheet5eEditor.expertiseTitle')}
                  />
                  {t('sheet5eEditor.exp')}
                </label>

                <div className="flex items-center gap-1">
                  <label htmlFor={`custom-skill-${index}-other`} className="text-xs text-ink-muted">{t('sheet5eEditor.other')}</label>
                  <NumberField
                    id={`custom-skill-${index}-other`}
                    aria-label={t('sheet5eEditor.otherBonusTo', { name: custom.name || t('sheet5eEditor.skillN', { n: index + 1 }) })}
                    min={MIN_BONUS_OVERRIDE}
                    max={MAX_BONUS_OVERRIDE}
                    value={custom.otherBonus ?? 0}
                    onChange={(v: number) => updateField(`customSkills.${index}.otherBonus`, v)}
                    className="w-14 px-1 py-1 text-sm border border-ink/20 rounded-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand"
                    fallback={0}
                  />
                </div>

                <span
                  className={`text-sm font-semibold w-10 text-right ${
                    custom.expertise ? 'text-spirit-ink' : custom.proficient ? 'text-accent-ink' : 'text-ink-secondary'
                  }`}
                >
                  {formatModifier(bonus)}
                </span>

                <button
                  type="button"
                  onClick={() =>
                    updateField(
                      'customSkills',
                      (formData.customSkills || []).filter((_, i) => i !== index)
                    )
                  }
                  aria-label={t('sheet5eEditor.removeNamed', { name: custom.name || t('sheet5eEditor.skillWord') })}
                  className="touch-target inline-flex items-center justify-center px-2 text-danger-ink hover:bg-danger/10 font-bold"
                >
                  ×
                </button>
              </div>
            );
          })}

          {(formData.customSkills || []).length === 0 && (
            <p className="text-sm text-ink-muted italic">{t('sheet5eEditor.noneYet')}</p>
          )}
        </div>
      </div>

      {/* Passive Perception — derived from the Perception bonus plus anything
          that is not the skill itself, never from the stored field, so this
          matches the view exactly. */}
      <div className="bg-ink/5 border border-ink/10 rounded-lg p-4">
        <h3 className="text-lg font-semibold text-ink mb-2">{t('sheet5e.passivePerception')}</h3>
        <div className="flex items-end gap-4">
          <div className="text-2xl font-bold text-ink">
            {passiveScore(
              (formData.skills?.perception?.bonus ?? 0) + (formData.passivePerceptionBonus ?? 0)
            )}
          </div>
          <div>
            <label htmlFor="passive-perception-other-bonus" className="block text-xs font-semibold text-ink-secondary mb-1">
              {t('sheet5eEditor.otherBonus')}
            </label>
            <NumberField
              id="passive-perception-other-bonus"
              aria-label={t('sheet5eEditor.passiveOtherAria')}
              min={passiveOtherBonusMin}
              max={MAX_BONUS_OVERRIDE}
              value={formData.passivePerceptionBonus ?? 0}
              onChange={(v: number) => updateField('passivePerceptionBonus', v)}
              className="w-20 px-2 py-1 border border-ink/20 rounded-sm text-center font-bold focus:outline-hidden focus:ring-2 focus:ring-brand"
              fallback={0}
            />
            {fieldError('passivePerceptionBonus')}
          </div>
        </div>
        <p className="mt-2 text-xs text-ink-muted">
          {t('sheet5eEditor.passiveHint')}
        </p>
      </div>
    </div>
  );

  // The 5e conditions, shared with the token editor so the two cannot drift.
  //
  // Exhaustion is left out of the checkboxes here because this sheet tracks it
  // properly, in its six levels, just below. A tick box beside the level picker
  // would be the same fact recorded twice and free to disagree with itself. The
  // token editor keeps it in its list, since a token has no level to track.
  //
  // TODO(sheets): a sheet saved before exhaustion had levels (before 1.3.0) can
  // still hold 'exhausted' in its conditions. The read-only sheet shows it and
  // this list gives no box to clear it. Read it into exhaustionLevel (at least
  // 1) when the sheet opens and drop it from the conditions.
  const conditions = FIFTH_EDITION_CONDITIONS.filter((c) => c !== 'Exhausted');

  // Render Combat tab
  const renderCombatTab = () => (
    <div className="space-y-6">
      {/* Combat Stats */}
      <div className="grid grid-cols-3 gap-4">
        <div>
          <label htmlFor="fifth-edition-armor-class" className="block text-sm font-semibold text-ink-secondary mb-1">{t('sheet5e.armorClass')}</label>
          <NumberField
            id="fifth-edition-armor-class"
            min={1}
            value={formData.armorClass}
            onChange={(v: number) => updateField('armorClass', v)}
            className="w-full px-3 py-2 border border-ink/20 rounded-lg text-center text-xl font-bold focus:outline-hidden focus:ring-2 focus:ring-brand"
          fallback={10}
          />
          {fieldError('armorClass')}
        </div>
        <div>
          {/* Derived, not typed. Initiative is the Dexterity modifier plus the
              "Other bonus" below — it used to be a single hand-typed number
              that nothing kept in step with Dexterity, and that the roll then
              ignored entirely. */}
          <div id="fifth-edition-initiative-label" className="block text-sm font-semibold text-ink-secondary mb-1">{t('sheet5e.initiative')}</div>
          <output
            aria-labelledby="fifth-edition-initiative-label"
            className="block w-full px-3 py-2 border border-ink/20 rounded-lg text-center text-xl font-bold bg-ink/10 text-ink"
            title={
              formData.initiativeBonus
                ? t('sheet5eEditor.initiativeTitleOther', { dex: formatModifier(formData.stats?.dexterity?.modifier ?? 0), other: formatModifier(formData.initiativeBonus) })
                : t('sheet5eEditor.initiativeTitle', { dex: formatModifier(formData.stats?.dexterity?.modifier ?? 0) })
            }
          >
            {formatModifier(initiativeModifier)}
          </output>
        </div>
        <div>
          <label htmlFor="fifth-edition-speed" className="block text-sm font-semibold text-ink-secondary mb-1">{t('sheet5eEditor.speedFt')}</label>
          <DistanceInput
            id="fifth-edition-speed"
            min={0}
            value={formData.speed}
            onChange={(v: number) => updateField('speed', v)}
            className="w-full px-3 py-2 border border-ink/20 rounded-lg text-center text-xl font-bold focus:outline-hidden focus:ring-2 focus:ring-brand"
          fallback={30}
          />
        </div>
      </div>

      {/* Everything that is not Dexterity. Kept as one box rather than a list of
          toggles because the sources are open-ended: a feat's flat +5, Jack
          of All Trades and Remarkable Athlete's share of the proficiency bonus,
          subclasses that swap in Wisdom or Intelligence. */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div>
          <label htmlFor="initiative-other-bonus" className="block text-sm font-semibold text-ink-secondary mb-1">
            {t('sheet5eEditor.initiativeOther')}
          </label>
          <NumberField
            id="initiative-other-bonus"
            min={MIN_BONUS_OVERRIDE}
            max={MAX_BONUS_OVERRIDE}
            value={formData.initiativeBonus ?? 0}
            onChange={(v: number) => updateField('initiativeBonus', v)}
            className="w-full px-3 py-2 border border-ink/20 rounded-lg text-center text-lg font-bold focus:outline-hidden focus:ring-2 focus:ring-brand"
            fallback={0}
          />
          <p className="mt-1 text-xs text-ink-muted">
            {t('sheet5eEditor.initiativeOtherHint')}
          </p>
        </div>
        <div className="sm:col-span-2 sm:pt-7">
          <div className="flex items-center space-x-2">
            <input
              type="checkbox"
              id="initiative-advantage"
              checked={formData.initiativeAdvantage === true}
              onChange={(e) => updateField('initiativeAdvantage', e.target.checked)}
              className="w-5 h-5 accent-accent border-ink/20 rounded-sm focus:ring-2 focus:ring-brand"
            />
            <label htmlFor="initiative-advantage" className="text-sm font-semibold text-ink-secondary">
              {t('sheet5eEditor.advantageOnInitiative')}
            </label>
          </div>
          <p className="mt-1 text-xs text-ink-muted">
            {t('sheet5eEditor.advantageHint')}
          </p>
        </div>
      </div>

      {/* Hit Points */}
      <div className="bg-ink/5 border-2 border-ink/20 rounded-lg p-4">
        <h3 className="text-lg font-semibold text-ink mb-3">{t('sheet5e.hitPoints')}</h3>
        <div className="grid grid-cols-3 gap-4">
          <div>
            <label htmlFor="fifth-edition-hp-maximum" className="block text-xs font-semibold text-ink-secondary mb-1">{t('sheet5eEditor.hpMaximum')}</label>
            <NumberField
              id="fifth-edition-hp-maximum"
              aria-label={t('sheet5eEditor.hpMaximumAria')}
              min={1}
              value={formData.hp?.maximum}
              onChange={(v: number) => updateField('hp.maximum', v)}
              className="w-full px-3 py-2 border border-ink/20 rounded-lg text-center text-lg font-bold focus:outline-hidden focus:ring-2 focus:ring-brand"
            fallback={1}
            />
            {fieldError('hp.maximum')}
          </div>
          <div>
            <label htmlFor="fifth-edition-hp-current" className="block text-xs font-semibold text-ink-secondary mb-1">{t('sheet5eEditor.hpCurrent')}</label>
            <NumberField
              id="fifth-edition-hp-current"
              aria-label={t('sheet5eEditor.hpCurrentAria')}
              min={0}
              value={formData.hp?.current}
              onChange={(v: number) => updateField('hp.current', v)}
              className="w-full px-3 py-2 border border-ink/20 rounded-lg text-center text-lg font-bold text-danger-ink focus:outline-hidden focus:ring-2 focus:ring-brand"
            fallback={0}
            />
          </div>
          <div>
            <label htmlFor="fifth-edition-hp-temporary" className="block text-xs font-semibold text-ink-secondary mb-1">{t('sheet5eEditor.hpTemporary')}</label>
            <NumberField
              id="fifth-edition-hp-temporary"
              aria-label={t('sheet5eEditor.hpTemporaryAria')}
              min={0}
              value={formData.hp?.temporary}
              onChange={(v: number) => updateField('hp.temporary', v)}
              className="w-full px-3 py-2 border border-ink/20 rounded-lg text-center text-lg font-bold text-info-ink focus:outline-hidden focus:ring-2 focus:ring-brand"
            fallback={0}
            />
          </div>
        </div>
      </div>

      {/* Hit Dice */}
      <div className="bg-ink/5 border border-ink/10 rounded-lg p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 sm:flex-nowrap mb-3">
          <h3 className="text-lg font-semibold text-ink">{t('sheet5e.hitDice')}</h3>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              const newHitDice = [
                ...(formData.hitDice || []),
                newRow({ class: formData.class || '', die: 'd6', maximum: 1, remaining: 1 }),
              ];
              updateField('hitDice', newHitDice);
            }}
            disabled={listIsFull(formData.hitDice)}
          >
            {t('sheet5eEditor.addHitDie')}
          </Button>
        </div>
        <ListLimitNote full={listIsFull(formData.hitDice)} />
        <div className={`${HIT_DICE_COLUMNS} mb-1`}>
          <span aria-hidden="true" className="col-span-5 sm:col-span-1 text-xs font-semibold text-ink-secondary">{t('sheet5eEditor.colClass')}</span>
          <span aria-hidden="true" className="text-xs font-semibold text-ink-secondary text-center">{t('sheet5eEditor.colDie')}</span>
          <span aria-hidden="true" className="text-xs font-semibold text-ink-secondary text-center">{t('sheet5eEditor.colLeft')}</span>
          <span aria-hidden="true" />
          <span aria-hidden="true" className="text-xs font-semibold text-ink-secondary text-center">{t('sheet5eEditor.colMax')}</span>
          <span aria-hidden="true" />
        </div>
        <div className="space-y-2">
          {(formData.hitDice || []).map((die, index) => (
            <div key={index} className={HIT_DICE_COLUMNS}>
              <input
                type="text"
                value={die.class || ''}
                onChange={(e) => updateField(`hitDice.${index}.class`, e.target.value)}
                placeholder={t('sheet5eEditor.hitDieClassPlaceholder')}
                aria-label={t('sheet5eEditor.hitDieClassAria', { n: index + 1 })}
                maxLength={SHEET_SHORT_TEXT_MAX}
                aria-invalid={!!errors[`hitDice.${index}.class`]}
                className="col-span-5 sm:col-span-1 min-w-0 px-2 py-1 border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand"
              />
              <input
                type="text"
                value={die.die ?? (die.total ? hitDieExpression(die, formData.stats?.constitution?.modifier ?? 0) ?? '' : '')}
                onChange={(e) => updateField(`hitDice.${index}.die`, e.target.value)}
                placeholder="d10"
                aria-label={t('sheet5eEditor.hitDieAria', { n: index + 1 })}
                maxLength={FIFTH_EDITION_HIT_DIE_MAX}
                title={t('sheet5eEditor.hitDieTitle')}
                className="min-w-0 px-2 py-1 border border-ink/20 rounded-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand"
              />
              {/* Shown no higher than the pool holds, and brought down on save,
                  as a spell slot's used count is. */}
              <NumberField
                min={0}
                max={die.maximum ?? hitDiceMaximum(die) ?? undefined}
                value={Math.min(die.remaining, die.maximum ?? hitDiceMaximum(die) ?? die.remaining)}
                onChange={(v: number) => updateField(`hitDice.${index}.remaining`, v)}
                aria-label={t('sheet5eEditor.hitDiceLeftAria', { n: index + 1 })}
                title={t('sheet5eEditor.hitDiceLeftTitle')}
                className="min-w-0 px-1 py-1 border border-ink/20 rounded-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand"
                fallback={0}
              />
              <span className="text-ink-muted select-none" aria-hidden="true">/</span>
              <NumberField
                min={0}
                value={die.maximum ?? hitDiceMaximum(die) ?? 0}
                onChange={(v: number) => updateField(`hitDice.${index}.maximum`, v)}
                aria-label={t('sheet5eEditor.hitDiceFullAria', { n: index + 1 })}
                title={t('sheet5eEditor.hitDiceFullTitle')}
                className="min-w-0 px-1 py-1 border border-ink/20 rounded-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand"
                fallback={0}
              />
              <button
                onClick={() => {
                  const newHitDice = formData.hitDice!.filter((_, i) => i !== index);
                  updateField('hitDice', newHitDice);
                }}
                aria-label={t('sheet5eEditor.removeHitDice', { name: die.class || t('sheet5eEditor.thisOne') })}
                title={t('sheet5eEditor.remove')}
                className="touch-target inline-flex items-center justify-center text-danger-ink hover:bg-danger/10 font-bold leading-none"
              >
                ×
              </button>
              {errors[`hitDice.${index}.class`] && (
                <p className="col-span-5 sm:col-span-6 text-xs text-danger-ink">{errors[`hitDice.${index}.class`]}</p>
              )}
            </div>
          ))}
          {(!formData.hitDice || formData.hitDice.length === 0) && (
            <div className="text-sm text-ink-muted italic">
              {t('sheet5eEditor.noHitDice')}
            </div>
          )}
        </div>
        <p className="mt-2 text-xs text-ink-muted">
          <Trans i18nKey="sheet5eEditor.hitDiceHelp" components={{ bold: <strong /> }} />
        </p>
      </div>

      {/* Death Saves */}
      <div className="bg-ink/5 border border-ink/10 rounded-lg p-4">
        <h3 className="text-lg font-semibold text-ink mb-3">{t('sheet5e.deathSaves')}</h3>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-semibold text-success-ink mb-2">{t('sheet5e.successes')}</label>
            <div className="flex space-x-2">
              {[1, 2, 3].map((i) => (
                <input
                  key={`success-${i}`}
                  type="checkbox"
                  aria-label={t('sheet5eEditor.deathSaveSuccess', { n: i })}
                  checked={(formData.deathSaves?.successes || 0) >= i}
                  onChange={(e) => {
                    if (e.target.checked) {
                      updateField('deathSaves.successes', i);
                    } else {
                      updateField('deathSaves.successes', i - 1);
                    }
                  }}
                  className="w-6 h-6 accent-success border-ink/20 rounded-sm focus:ring-2 focus:ring-brand"
                />
              ))}
            </div>
          </div>
          <div>
            <label className="block text-sm font-semibold text-danger-ink mb-2">{t('sheet5e.failures')}</label>
            <div className="flex space-x-2">
              {[1, 2, 3].map((i) => (
                <input
                  key={`failure-${i}`}
                  type="checkbox"
                  aria-label={t('sheet5eEditor.deathSaveFailure', { n: i })}
                  checked={(formData.deathSaves?.failures || 0) >= i}
                  onChange={(e) => {
                    if (e.target.checked) {
                      updateField('deathSaves.failures', i);
                    } else {
                      updateField('deathSaves.failures', i - 1);
                    }
                  }}
                  className="w-6 h-6 accent-danger border-ink/20 rounded-sm focus:ring-2 focus:ring-brand"
                />
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Conditions */}
      <div className="bg-ink/5 border border-ink/10 rounded-lg p-4">
        <h3 className="text-lg font-semibold text-ink mb-3">{t('sheet5e.conditions')}</h3>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {conditions.map((condition) => (
            <label key={condition} className="flex items-center space-x-2 cursor-pointer hover:bg-ink/10 p-1 rounded-sm">
              <input
                type="checkbox"
                checked={(formData.conditions || []).includes(condition.toLowerCase())}
                onChange={(e) => {
                  const currentConditions = formData.conditions || [];
                  if (e.target.checked) {
                    updateField('conditions', [...currentConditions, condition.toLowerCase()]);
                  } else {
                    updateField('conditions', currentConditions.filter((c: string) => c !== condition.toLowerCase()));
                  }
                }}
                className="w-4 h-4 accent-accent border-ink/20 rounded-sm focus:ring-2 focus:ring-brand"
              />
              <span className="text-sm text-ink-secondary">{sheetWord(i18n, 'conditionNames', condition)}</span>
            </label>
          ))}
        </div>
      </div>

      {/* Exhaustion.
          SRD 5.1, "Exhaustion": six cumulative levels, not something you
          either have or do not. It used to be one checkbox in the list above,
          which could not tell disadvantage on ability checks apart from death. */}
      <div className="bg-ink/5 border border-ink/10 rounded-lg p-4">
        <h3 className="text-lg font-semibold text-ink mb-1">{t('sheet5e.exhaustion')}</h3>
        <p className="text-xs text-ink-secondary mb-3">
          {t('sheet5eEditor.exhaustionHint')}
        </p>
        <div className="flex flex-wrap gap-2 mb-3">
          {[0, 1, 2, 3, 4, 5, 6].map((level) => {
            const active = exhaustion === level;
            return (
              <button
                key={level}
                onClick={() => updateField('exhaustionLevel', level)}
                aria-label={level === 0 ? t('sheet5eEditor.noExhaustion') : t('sheet5eEditor.exhaustionLevelAria', { level })}
                aria-pressed={active}
                className={`px-3 py-1 rounded-cozy border text-sm transition-all ${
                  !active
                    ? 'bg-paper text-ink-secondary border-ink/20 hover:bg-ink/10'
                    : level === 0
                      ? 'bg-accent text-accent-text border-accent font-semibold'
                      // A level of exhaustion in the danger colour, as the sheet shows it.
                      : 'bg-danger/15 text-danger-ink border-danger font-semibold'
                }`}
              >
                {level === 0 ? t('sheet5eEditor.none') : level}
              </button>
            );
          })}
        </div>
        {exhaustionEffects(exhaustion).length > 0 && (
          <ul className="text-sm text-ink-secondary space-y-0.5">
            {exhaustionEffects(exhaustion).map((_effect, idx) => (
              <li key={idx} className="flex items-start space-x-2">
                <span className="text-danger-ink">•</span>
                <span>
                  <span className="text-ink-muted mr-1">{idx + 1}.</span>
                  {t(`sheet5e.exhaustionEffects.${idx + 1}` as never)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Attacks */}
      <div className="bg-ink/5 border-2 border-ink/20 rounded-lg p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 sm:flex-nowrap mb-3">
          <h3 className="text-lg font-semibold text-ink">{t('sheet5eEditor.attacksHeading')}</h3>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              const newAttacks = [
                ...(formData.attacks || []),
                newRow({ name: '', attackBonus: 0, damageRoll: '', damageType: '', range: 0, properties: [], notes: '' }),
              ];
              updateField('attacks', newAttacks);
            }}
            disabled={listIsFull(formData.attacks)}
          >
            {t('sheet5eEditor.addAttack')}
          </Button>
        </div>
        <ListLimitNote full={listIsFull(formData.attacks)} />
        <div className="space-y-4">
          {(formData.attacks || []).map((attack, index) => (
            <div key={index} className="bg-paper border border-ink/20 rounded-lg p-3 space-y-2">
              <div className="flex items-start justify-between">
                <input
                  type="text"
                  value={attack.name || ''}
                  onChange={(e) => renameRow('attacks', index, e.target.value)}
                  placeholder={t('sheet5eEditor.attackNamePlaceholder')}
                  aria-label={t('sheet5eEditor.nameOfAttack', { n: index + 1 })}
                  maxLength={SHEET_SHORT_TEXT_MAX}
                  aria-invalid={!!errors[`attacks.${index}.name`]}
                  className="min-w-0 flex-1 px-2 py-1 border border-ink/20 rounded-sm font-semibold focus:outline-hidden focus:ring-2 focus:ring-brand"
                />
                <button
                  onClick={() => {
                    const newAttacks = formData.attacks!.filter((_, i) => i !== index);
                    updateField('attacks', newAttacks);
                    removeCustomPropertyDraft(index);
                  }}
                  aria-label={t('sheet5eEditor.removeNamed', { name: attack.name || t('sheet5eEditor.attackWord') })}
                  className="touch-target inline-flex items-center justify-center ml-2 px-2 py-1 text-danger-ink hover:bg-danger/10 font-bold"
                >
                  ×
                </button>
              </div>
              {fieldError(`attacks.${index}.name`)}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor={`attack-${index}-bonus`} className="block text-xs font-semibold text-ink-secondary mb-1">{t('sheet5eEditor.attackBonus')}</label>
                  <NumberField
                    id={`attack-${index}-bonus`}
                    value={attack.attackBonus}
                    onChange={(v: number) => updateField(`attacks.${index}.attackBonus`, v)}
                    className="w-full px-2 py-1 border border-ink/20 rounded-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand"
                  fallback={0}
                  />
                </div>
                <div>
                  <label htmlFor={`attack-${index}-damage`} className="block text-xs font-semibold text-ink-secondary mb-1">{t('sheet5eEditor.damageRoll')}</label>
                  <input
                    id={`attack-${index}-damage`}
                    maxLength={SHEET_SHORT_TEXT_MAX}
                    type="text"
                    value={attack.damageRoll || ''}
                    onChange={(e) => updateField(`attacks.${index}.damageRoll`, e.target.value)}
                    placeholder={t('sheet5eEditor.damageRollPlaceholder')}
                    className="w-full px-2 py-1 border border-ink/20 rounded-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand"
                  />
                </div>
                <div>
                  <label htmlFor={`attack-${index}-damage-type`} className="block text-xs font-semibold text-ink-secondary mb-1">{t('sheet5eEditor.damageType')}</label>
                  <input
                    id={`attack-${index}-damage-type`}
                    maxLength={SHEET_SHORT_TEXT_MAX}
                    type="text"
                    value={attack.damageType || ''}
                    onChange={(e) => updateField(`attacks.${index}.damageType`, e.target.value)}
                    placeholder={t('sheet5eEditor.damageTypePlaceholder')}
                    className="w-full px-2 py-1 border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand"
                  />
                </div>
                <div>
                  <label htmlFor={`attack-${index}-range`} className="block text-xs font-semibold text-ink-secondary mb-1">{t('sheet5eEditor.rangeFt')}</label>
                  <DistanceInput
                    id={`attack-${index}-range`}
                    min={0}
                    value={attack.range}
                    onChange={(v: number) => updateField(`attacks.${index}.range`, v)}
                    className="w-full px-2 py-1 border border-ink/20 rounded-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand"
                  fallback={0}
                  />
                </div>
              </div>
              {/* Properties.
                  These draw as badges on the read-only sheet, but until now
                  only the built-in templates could set them — the editor's only
                  offer was a note reading "e.g., Versatile, Finesse", which
                  stored prose nothing could read. */}
              <div>
                <label className="block text-xs font-semibold text-ink-secondary mb-1">{t('sheet5eEditor.properties')}</label>
                <div className="flex flex-wrap gap-1.5">
                  {FIFTH_EDITION_WEAPON_PROPERTIES.map((property) => {
                    const on = hasWeaponProperty(attack.properties || [], property);
                    return (
                      <button
                        key={property}
                        type="button"
                        aria-pressed={on}
                        disabled={!on && propertiesFull(attack.properties)}
                        onClick={() =>
                          updateField(
                            `attacks.${index}.properties`,
                            toggleWeaponProperty(attack.properties || [], property)
                          )
                        }
                        className={`px-2 py-0.5 text-xs rounded-full border capitalize transition-colors ${ADD_BUTTON_OFF} ${
                          on
                            ? 'bg-accent border-accent text-accent-text'
                            : 'bg-paper border-ink/20 text-ink-secondary hover:border-accent'
                        }`}
                      >
                        {sheetWord(i18n, 'weaponProperties', property).toLowerCase()}
                      </button>
                    );
                  })}
                </div>
                {/* Anything the rules do not name — homebrew, or whatever an
                    import brought in. Shown so it is visible and removable
                    rather than silently kept. */}
                {customWeaponProperties(attack.properties || []).length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {customWeaponProperties(attack.properties || []).map((property) => (
                      <button
                        key={property}
                        type="button"
                        onClick={() =>
                          updateField(
                            `attacks.${index}.properties`,
                            toggleWeaponProperty(attack.properties || [], property)
                          )
                        }
                        title={t('sheet5eEditor.removeProperty', { property })}
                        className="touch-target inline-flex items-center justify-center px-2 py-0.5 text-xs rounded-full border border-warning/30 bg-warning/10 text-warning-ink hover:bg-warning/15"
                      >
                        {property} ×
                      </button>
                    ))}
                  </div>
                )}
                {/* The eleven are the common case, not the limit. A homebrew
                    game may name any number more, and both storage and the
                    sheet's badges have always allowed them. */}
                <div className="mt-1.5 flex gap-2">
                  <input
                    type="text"
                    value={customPropertyDrafts[index] ?? ''}
                    onChange={(e) =>
                      setCustomPropertyDrafts((prev) => ({ ...prev, [index]: e.target.value }))
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitCustomProperty(index, attack.properties || []);
                      }
                    }}
                    maxLength={FIFTH_EDITION_WEAPON_PROPERTY_LENGTH_MAX}
                    placeholder={t('sheet5eEditor.addOwnProperty')}
                    aria-label={t('sheet5eEditor.addCustomPropertyAria')}
                    className="min-w-0 flex-1 px-2 py-1 text-sm border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand"
                  />
                  <button
                    type="button"
                    onClick={() => commitCustomProperty(index, attack.properties || [])}
                    disabled={propertiesFull(attack.properties)}
                    className={`px-3 py-1 text-sm font-medium text-accent-ink hover:text-ink ${ADD_BUTTON_OFF}`}
                  >
                    {t('sheet5eEditor.add')}
                  </button>
                </div>
                <ListLimitNote full={propertiesFull(attack.properties)} max={FIFTH_EDITION_WEAPON_PROPERTIES_MAX} />
              </div>
              {/* Further damage lines.
                  A spear is 1d6 in one hand and 1d8 in two; one damage box
                  cannot say that, so the two-handed die used to be typed into
                  the note where nothing could roll it. */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 sm:flex-nowrap mb-1">
                  <label className="block text-xs font-semibold text-ink-secondary">
                    {t('sheet5eEditor.otherDamageRolls')}
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      updateField(`attacks.${index}.additionalDamage`, [
                        ...(attack.additionalDamage || []),
                        { label: '', damageRoll: '', damageType: '' },
                      ])
                    }
                    disabled={listIsFull(attack.additionalDamage, FIFTH_EDITION_ATTACK_DAMAGE_ROLLS_MAX)}
                    className={`px-2 py-0.5 text-xs font-medium text-accent-ink hover:text-ink ${ADD_BUTTON_OFF}`}
                  >
                    {t('sheet5eEditor.addDamageRoll')}
                  </button>
                </div>
                <ListLimitNote
                  full={listIsFull(attack.additionalDamage, FIFTH_EDITION_ATTACK_DAMAGE_ROLLS_MAX)}
                  max={FIFTH_EDITION_ATTACK_DAMAGE_ROLLS_MAX}
                />
                {(attack.additionalDamage || []).map((entry, dmgIndex) => (
                  <div key={dmgIndex} className="flex flex-wrap gap-2 mb-1 sm:flex-nowrap">
                    <input
                      type="text"
                      value={entry.label || ''}
                      onChange={(e) =>
                        updateField(
                          `attacks.${index}.additionalDamage.${dmgIndex}.label`,
                          e.target.value
                        )
                      }
                      placeholder={t('sheet5eEditor.whenPlaceholder')}
                      aria-label={t('sheet5eEditor.whenAria', { n: dmgIndex + 1 })}
                      maxLength={FIFTH_EDITION_DAMAGE_ROLL_TEXT_MAX}
                      className="min-w-0 flex-1 basis-full sm:basis-0 px-2 py-1 text-sm border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand"
                    />
                    <input
                      type="text"
                      value={entry.damageRoll || ''}
                      onChange={(e) =>
                        updateField(
                          `attacks.${index}.additionalDamage.${dmgIndex}.damageRoll`,
                          e.target.value
                        )
                      }
                      placeholder="1d10+3"
                      aria-label={t('sheet5eEditor.damageRollAria', { n: dmgIndex + 1 })}
                      maxLength={FIFTH_EDITION_DAMAGE_ROLL_TEXT_MAX}
                      className="min-w-0 flex-1 sm:flex-initial w-28 px-2 py-1 text-sm border border-ink/20 rounded-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand"
                    />
                    <input
                      type="text"
                      value={entry.damageType || ''}
                      onChange={(e) =>
                        updateField(
                          `attacks.${index}.additionalDamage.${dmgIndex}.damageType`,
                          e.target.value
                        )
                      }
                      placeholder={t('sheet5eEditor.additionalTypePlaceholder')}
                      aria-label={t('sheet5eEditor.damageTypeOfRoll', { n: dmgIndex + 1 })}
                      maxLength={FIFTH_EDITION_DAMAGE_TYPE_MAX}
                      className="min-w-0 flex-1 sm:flex-initial w-28 px-2 py-1 text-sm border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        updateField(
                          `attacks.${index}.additionalDamage`,
                          (attack.additionalDamage || []).filter((_, i) => i !== dmgIndex)
                        )
                      }
                      aria-label={t('sheet5eEditor.removeDamageRoll', { n: dmgIndex + 1 })}
                      className="touch-target inline-flex items-center justify-center px-2 text-danger-ink hover:bg-danger/10 font-bold"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
              <div>
                <label htmlFor={`attack-${index}-notes`} className="block text-xs font-semibold text-ink-secondary mb-1">{t('sheet5eEditor.notes')}</label>
                <input
                  id={`attack-${index}-notes`}
                  type="text"
                  value={attack.notes || ''}
                  onChange={(e) => updateField(`attacks.${index}.notes`, e.target.value)}
                  placeholder={t('sheet5eEditor.attackNotesPlaceholder')}
                  className="w-full px-2 py-1 border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand"
                />
              </div>
            </div>
          ))}
          {(!formData.attacks || formData.attacks.length === 0) && (
            <div className="text-sm text-ink-muted italic">{t('sheet5eEditor.noAttacksYet')}</div>
          )}
        </div>
      </div>
    </div>
  );

  // Render Spells tab
  // The cantrips box as typed. It holds a string while the sheet is open and
  // becomes a list when it is saved.
  const cantripsText =
    typeof formData.spellcasting?.cantrips === 'string'
      ? formData.spellcasting.cantrips
      : (formData.spellcasting?.cantrips || []).join(', ');

  const renderSpellsTab = () => (
    <div className="space-y-6">
      {/* Spellcasting class and ability */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-semibold text-ink-secondary mb-1">{t('sheet5eEditor.spellcastingClass')}</label>
          <input
            type="text"
            value={formData.spellcasting?.class || ''}
            onChange={(e) => updateField('spellcasting.class', e.target.value)}
            placeholder={t('sheet5eEditor.spellcastingClassPlaceholder')}
            aria-label={t('sheet5eEditor.spellcastingClass')}
            maxLength={SHEET_SHORT_TEXT_MAX}
            className="w-full px-3 py-2 border border-ink/20 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-brand"
          />
          <p className="mt-1 text-xs text-ink-secondary">
            {t('sheet5eEditor.spellcastingClassHint')}
          </p>
        </div>
        <div>
          <label className="block text-sm font-semibold text-ink-secondary mb-1">{t('sheet5e.spellcastingAbility')}</label>
          <input
            type="text"
            value={formData.spellcasting?.ability || ''}
            onChange={(e) => updateField('spellcasting.ability', e.target.value)}
            placeholder={t('sheet5eEditor.spellAbilityPlaceholder')}
            aria-label={t('sheet5e.spellcastingAbility')}
            maxLength={SHEET_SHORT_TEXT_MAX}
            className="w-full px-3 py-2 border border-ink/20 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-brand"
          />
        </div>
      </div>

      {/* Save DC and attack bonus, both derived. SRD 5.1, "Spellcasting
          Ability": DC is 8 + proficiency + ability modifier, attack is the same
          without the 8. Each keeps a manual box for the things that change it
          without changing either input — and they are separate, because a Wand
          of the War Mage raises the attack roll and not the DC. */}
      <div className="grid grid-cols-2 gap-4">
        <div className="bg-ink/5 border border-ink/10 rounded-lg p-3">
          <div id="fifth-edition-spell-dc-label" className="block text-sm font-semibold text-ink-secondary mb-1">{t('sheet5e.spellSaveDc')}</div>
          <output
            aria-labelledby="fifth-edition-spell-dc-label"
            className="block w-full px-3 py-2 bg-paper border border-ink/20 rounded-lg text-center text-xl font-bold text-ink"
            title={t('sheet5eEditor.spellDcTitle', { prof: formatModifier(formData.proficiencyBonus ?? 0), ability: formatModifier(spellAbilityModifier) })}
          >
            {spellSaveDC}
          </output>
          <label className="block text-xs font-semibold text-ink-secondary mt-2 mb-1">{t('sheet5eEditor.otherBonus')}</label>
          <NumberField
            min={dcOtherBonusMin}
            max={MAX_BONUS_OVERRIDE}
            value={formData.spellcasting?.spellSaveDCOtherBonus}
            onChange={(v: number) => updateField('spellcasting.spellSaveDCOtherBonus', v)}
            aria-label={t('sheet5eEditor.spellDcOtherAria')}
            className="w-full px-2 py-1 border border-ink/20 rounded-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand"
            fallback={0}
          />
          {fieldError('spellcasting.spellSaveDCOtherBonus')}
        </div>
        <div className="bg-ink/5 border border-ink/10 rounded-lg p-3">
          <div id="fifth-edition-spell-attack-label" className="block text-sm font-semibold text-ink-secondary mb-1">{t('sheet5eEditor.spellAttackBonus')}</div>
          <output
            aria-labelledby="fifth-edition-spell-attack-label"
            className="block w-full px-3 py-2 bg-paper border border-ink/20 rounded-lg text-center text-xl font-bold text-ink"
            title={t('sheet5eEditor.spellAttackTitle', { prof: formatModifier(formData.proficiencyBonus ?? 0), ability: formatModifier(spellAbilityModifier) })}
          >
            {formatModifier(spellAttackBonus)}
          </output>
          <label className="block text-xs font-semibold text-ink-secondary mt-2 mb-1">{t('sheet5eEditor.otherBonus')}</label>
          <NumberField
            min={MIN_BONUS_OVERRIDE}
            max={MAX_BONUS_OVERRIDE}
            value={formData.spellcasting?.spellAttackOtherBonus}
            onChange={(v: number) => updateField('spellcasting.spellAttackOtherBonus', v)}
            aria-label={t('sheet5eEditor.spellAttackOtherAria')}
            className="w-full px-2 py-1 border border-ink/20 rounded-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand"
            fallback={0}
          />
        </div>
      </div>
      <p className="text-xs text-ink-secondary">
        {t('sheet5eEditor.spellBonusesHint')}
      </p>

      {/* Cantrips */}
      <div className="bg-ink/5 border border-ink/10 rounded-lg p-4">
        <h3 className="text-lg font-semibold text-ink mb-3">{t('sheet5e.cantrips')}</h3>
        <textarea
          value={cantripsText}
          onChange={(e) => {
            // The box is turned into a list when the sheet is saved, so the
            // count is held to the limit here, as a list's add button is.
            if (!listChangeAllowed(parseCommaSeparated(e.target.value).length, parseCommaSeparated(cantripsText).length)) {
              setCantripsTurnedAway(true);
              return;
            }
            setCantripsTurnedAway(false);
            updateField('spellcasting.cantrips', e.target.value);
            // A pointer for a cantrip the box no longer lists has nothing to point from.
            const listed = new Set(parseCommaSeparated(e.target.value));
            setFormData((prev) => {
              const refs = prev.spellcasting?.cantripRefs;
              if (!refs || refs.every((r) => listed.has(r.name.trim()))) return prev;
              return { ...prev, spellcasting: { ...prev.spellcasting!, cantripRefs: refs.filter((r) => listed.has(r.name.trim())) } };
            });
          }}
          placeholder={t('sheet5eEditor.cantripsPlaceholder')}
          aria-label={t('sheet5eEditor.cantripsAria')}
          rows={2}
          className="w-full px-3 py-2 border border-ink/20 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-brand"
        />
        <ListLimitNote full={cantripsTurnedAway || parseCommaSeparated(cantripsText).length >= SHEET_LIST_MAX} />
      </div>

      {/* Spell Slots */}
      <div className="bg-ink/5 border-2 border-ink/20 rounded-lg p-4">
        <h3 className="text-lg font-semibold text-ink mb-3">{t('sheet5e.spellSlots')}</h3>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {([1, 2, 3, 4, 5, 6, 7, 8, 9] as const).map((level) => {
            const slotData = formData.spellcasting?.slots?.[level] || { total: 0, expended: 0 };
            return (
              <div key={level} className="bg-paper border border-ink/20 rounded-lg p-3">
                <div className="text-sm font-semibold text-ink-secondary mb-2 text-center">{t('sheet5e.level', { level })}</div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor={`spell-slots-${level}-total`} className="block text-xs text-ink-secondary mb-1">{t('sheet5eEditor.total')}</label>
                    <NumberField
                      id={`spell-slots-${level}-total`}
                      min={0}
                      max={SPELL_SLOTS_MAX}
                      value={slotData.total}
                      onChange={(v: number) => updateField(`spellcasting.slots.${level}.total`, v)}
                      className="w-full px-2 py-1 border border-ink/20 rounded-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand"
                      fallback={0}
                    />
                  </div>
                  <div>
                    <label htmlFor={`spell-slots-${level}-used`} className="block text-xs text-ink-secondary mb-1">{t('sheet5eEditor.used')}</label>
                    {/* Shown no higher than the total. The stored count is
                        brought down on save, so typing a new total digit by
                        digit does not lose it. */}
                    <NumberField
                      id={`spell-slots-${level}-used`}
                      min={0}
                      max={slotData.total}
                      value={Math.min(slotData.expended, slotData.total)}
                      onChange={(v: number) => updateField(`spellcasting.slots.${level}.expended`, v)}
                      className="w-full px-2 py-1 border border-ink/20 rounded-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand"
                      fallback={0}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Spells List */}
      <div className="bg-ink/5 border-2 border-ink/20 rounded-lg p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 sm:flex-nowrap mb-3">
          <h3 className="text-lg font-semibold text-ink">{t('sheet5eEditor.spells')}</h3>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              const newSpells = [
                ...(formData.spellcasting?.spells || []),
                newRow({ level: 1, name: '', prepared: false, ritual: false, concentration: false }),
              ];
              updateField('spellcasting.spells', newSpells);
            }}
            disabled={listIsFull(formData.spellcasting?.spells)}
          >
            {t('sheet5eEditor.addSpell')}
          </Button>
        </div>
        <ListLimitNote full={listIsFull(formData.spellcasting?.spells)} />
        <div className="space-y-2">
          {(formData.spellcasting?.spells || []).map((spell, index) => (
            <React.Fragment key={index}>
            <div className="bg-paper border border-ink/20 rounded-lg p-3 flex flex-wrap items-center gap-3 sm:flex-nowrap">
              <NumberField
                min={0}
                max={9}
                value={spell.level}
                onChange={(v: number) => updateField(`spellcasting.spells.${index}.level`, v)}
                className="w-14 px-2 py-1 border border-ink/20 rounded-sm text-center font-semibold focus:outline-hidden focus:ring-2 focus:ring-brand"
                title={t('sheet5eEditor.spellLevelTitle')}
                aria-label={t('sheet5eEditor.levelOfSpell', { n: index + 1 })}
              fallback={0}
              />
              <input
                type="text"
                value={spell.name || ''}
                onChange={(e) => renameRow('spellcasting.spells', index, e.target.value)}
                placeholder={t('sheet5eEditor.spellNamePlaceholder')}
                aria-label={t('sheet5eEditor.nameOfSpell', { n: index + 1 })}
                maxLength={SHEET_SHORT_TEXT_MAX}
                aria-invalid={!!errors[`spellcasting.spells.${index}.name`]}
                // Below sm the name fills the line beside the level box
                // (3.5 rem and the 0.75 rem gap), so the tick boxes go under.
                className="min-w-0 flex-1 basis-[calc(100%-4.25rem)] sm:basis-0 px-2 py-1 border border-ink/20 rounded-sm font-medium focus:outline-hidden focus:ring-2 focus:ring-brand"
              />
              <label className="flex items-center space-x-1 cursor-pointer" title={t('sheet5eEditor.preparedTitle')}>
                <input
                  type="checkbox"
                  checked={spell.prepared || false}
                  onChange={(e) => updateField(`spellcasting.spells.${index}.prepared`, e.target.checked)}
                  className="w-4 h-4 accent-accent border-ink/20 rounded-sm focus:ring-2 focus:ring-brand"
                />
                <span className="text-xs text-ink-secondary">{t('sheet5eEditor.prep')}</span>
              </label>
              <label className="flex items-center space-x-1 cursor-pointer" title={t('sheet5eEditor.ritualTitle')}>
                <input
                  type="checkbox"
                  checked={spell.ritual || false}
                  onChange={(e) => updateField(`spellcasting.spells.${index}.ritual`, e.target.checked)}
                  className="w-4 h-4 accent-info border-ink/20 rounded-sm focus:ring-2 focus:ring-brand"
                />
                <span className="text-xs text-ink-secondary">{t('sheet5eEditor.rit')}</span>
              </label>
              <label className="flex items-center space-x-1 cursor-pointer" title={t('sheet5eEditor.concentrationTitle')}>
                <input
                  type="checkbox"
                  checked={spell.concentration || false}
                  onChange={(e) => updateField(`spellcasting.spells.${index}.concentration`, e.target.checked)}
                  className="w-4 h-4 accent-spirit border-ink/20 rounded-sm focus:ring-2 focus:ring-brand"
                />
                <span className="text-xs text-ink-secondary">{t('sheet5eEditor.con')}</span>
              </label>
              <button
                onClick={() => {
                  const newSpells = (formData.spellcasting?.spells ?? []).filter((_, i) => i !== index);
                  updateField('spellcasting.spells', newSpells);
                }}
                aria-label={t('sheet5eEditor.removeNamed', { name: spell.name || t('sheet5eEditor.spellWord') })}
                className="touch-target inline-flex items-center justify-center px-2 py-1 text-danger-ink hover:bg-danger/10 font-bold"
              >
                ×
              </button>
            </div>
            {fieldError(`spellcasting.spells.${index}.name`)}
            </React.Fragment>
          ))}
          {(!formData.spellcasting?.spells || formData.spellcasting.spells.length === 0) && (
            <div className="text-sm text-ink-muted italic">{t('sheet5eEditor.noSpellsYet')}</div>
          )}
        </div>
      </div>
    </div>
  );

  /**
   * The most of an item the box takes, when it is one of the campaign's library
   * and the viewer is not its GM: what is stored, which the server holds a
   * save to. How many there are is how many uses the GM gave.
   */
  const mostOf = (item: NonNullable<FifthEditionFormData['inventory']>[number]): number | undefined => {
    if (isGm || !item.campaignItemId) return undefined;
    const stored = data?.inventory?.find((i) => i.id === item.id);
    return (stored ?? item).quantity ?? 1;
  };

  // Render Inventory tab
  const renderInventoryTab = () => (
    <div className="space-y-6">
      {/* Currency */}
      <div className="bg-ink/5 border-2 border-ink/20 rounded-lg p-4">
        <h3 className="text-lg font-semibold text-ink mb-3">{t('sheet5e.currency')}</h3>
        <div className="grid grid-cols-3 sm:grid-cols-5 gap-3">
          {([
            { key: 'cp', label: t('sheet5eEditor.coins.cp') },
            { key: 'sp', label: t('sheet5eEditor.coins.sp') },
            { key: 'ep', label: t('sheet5eEditor.coins.ep') },
            { key: 'gp', label: t('sheet5eEditor.coins.gp') },
            { key: 'pp', label: t('sheet5eEditor.coins.pp') },
          ] as const).map((currency) => (
            <div key={currency.key}>
              <label htmlFor={`currency-${currency.key}`} className="block text-xs font-semibold text-ink mb-1">
                {currency.label}
              </label>
              <NumberField
                id={`currency-${currency.key}`}
                min={0}
                value={formData.currency?.[currency.key]}
                onChange={(v: number) => updateField(`currency.${currency.key}`, v)}
                className="w-full px-2 py-2 border border-ink/20 rounded-lg text-center font-bold focus:outline-hidden focus:ring-2 focus:ring-brand"
              fallback={0}
              />
            </div>
          ))}
        </div>
      </div>

      {/* Inventory Items */}
      <div className="bg-ink/5 border-2 border-ink/20 rounded-lg p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 sm:flex-nowrap mb-3">
          <h3 className="text-lg font-semibold text-ink">{t('sheet5e.tabs.inventory')}</h3>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              const newInventory = [
                ...(formData.inventory || []),
                newRow({
                  name: '',
                  quantity: 1,
                  weight: 0,
                  notes: '',
                  equipped: false,
                  requiresAttunement: false,
                  attuned: false,
                  value: 0,
                }),
              ];
              updateField('inventory', newInventory);
            }}
            disabled={listIsFull(formData.inventory)}
          >
            {t('sheet5eEditor.addItem')}
          </Button>
        </div>
        <ListLimitNote full={listIsFull(formData.inventory)} />
        <div className="space-y-3">
          {(formData.inventory || []).map((item, index) => {
            const most = mostOf(item);
            return (
            <div key={index} className="bg-paper border border-ink/20 rounded-lg p-3 space-y-2">
              <div className="flex items-start justify-between">
                <span className="mr-2 mt-0.5"><ItemIcon item={item} size={28} /></span>
                <input
                  type="text"
                  value={item.name || ''}
                  onChange={(e) => renameRow('inventory', index, e.target.value)}
                  placeholder={t('sheet5eEditor.itemNamePlaceholder')}
                  aria-label={t('sheet5eEditor.nameOfItem', { n: index + 1 })}
                  maxLength={SHEET_SHORT_TEXT_MAX}
                  aria-invalid={!!errors[`inventory.${index}.name`]}
                  className="min-w-0 flex-1 px-2 py-1 border border-ink/20 rounded-sm font-semibold focus:outline-hidden focus:ring-2 focus:ring-brand"
                />
                <button
                  onClick={() => {
                    const newInventory = formData.inventory!.filter((_, i) => i !== index);
                    updateField('inventory', newInventory);
                  }}
                  aria-label={t('sheet5eEditor.removeNamed', { name: item.name || t('sheet5eEditor.itemWord') })}
                  className="touch-target inline-flex items-center justify-center ml-2 px-2 py-1 text-danger-ink hover:bg-danger/10 font-bold"
                >
                  ×
                </button>
              </div>
              {fieldError(`inventory.${index}.name`)}
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label htmlFor={`item-${index}-quantity`} className="block text-xs font-semibold text-ink-secondary mb-1">{t('sheet5eEditor.quantity')}</label>
                  <NumberField
                    id={`item-${index}-quantity`}
                    min={0}
                    max={most}
                    aria-describedby={most === undefined ? undefined : `item-${index}-quantity-most`}
                    value={item.quantity}
                    onChange={(v: number) => updateField(`inventory.${index}.quantity`, Math.min(v, most ?? v))}
                    className="w-full px-2 py-1 border border-ink/20 rounded-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand"
                  fallback={Math.min(1, most ?? 1)}
                  />
                  {most !== undefined && <p id={`item-${index}-quantity-most`} className="mt-1 text-xs text-ink-muted">{t('sheet5eEditor.onlyGmRaises')}</p>}
                </div>
                <div>
                  <label htmlFor={`item-${index}-weight`} className="block text-xs font-semibold text-ink-secondary mb-1">{t('sheet5eEditor.weightLb')}</label>
                  <NumberField
                    id={`item-${index}-weight`}
                    min={0}
                    step="0.1"
                    // The one genuinely fractional field on the sheet: half a
                    // pound of rations is a real weight.
                    integer={false}
                    value={item.weight}
                    onChange={(v: number) => updateField(`inventory.${index}.weight`, v)}
                    className="w-full px-2 py-1 border border-ink/20 rounded-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand"
                  fallback={0}
                  />
                </div>
                <div>
                  <label htmlFor={`item-${index}-value`} className="block text-xs font-semibold text-ink-secondary mb-1">{t('sheet5eEditor.valueGp')}</label>
                  <NumberField
                    id={`item-${index}-value`}
                    min={0}
                    step="0.01"
                    // Prices run to silver and copper: 5 sp is 0.5 gp.
                    integer={false}
                    value={item.value}
                    onChange={(v: number) => updateField(`inventory.${index}.value`, v)}
                    className="w-full px-2 py-1 border border-ink/20 rounded-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand"
                  fallback={0}
                  />
                </div>
              </div>
              <div>
                <label htmlFor={`item-${index}-notes`} className="block text-xs font-semibold text-ink-secondary mb-1">{t('sheet5eEditor.notes')}</label>
                <input
                  id={`item-${index}-notes`}
                  type="text"
                  value={item.notes || ''}
                  onChange={(e) => updateField(`inventory.${index}.notes`, e.target.value)}
                  placeholder={t('sheet5eEditor.itemNotesPlaceholder')}
                  className="w-full px-2 py-1 border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand"
                />
              </div>
              {/* On an item from the campaign library both are the server's:
                  the library says whether it needs attunement, and attuning
                  goes through the sheet (three items at most). */}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm sm:flex-nowrap">
                <label className={`flex items-center space-x-1 ${item.campaignItemId ? 'opacity-70' : 'cursor-pointer'}`}>
                  <input
                    type="checkbox"
                    checked={item.requiresAttunement || false}
                    disabled={!!item.campaignItemId}
                    onChange={(e) => {
                      if (item.campaignItemId) return;
                      updateField(`inventory.${index}.requiresAttunement`, e.target.checked);
                      // An item that needs no attunement is not attuned, and
                      // would otherwise go on taking one of the three slots.
                      if (!e.target.checked) updateField(`inventory.${index}.attuned`, false);
                    }}
                    className="w-4 h-4 accent-spirit border-ink/20 rounded-sm focus:ring-2 focus:ring-brand"
                  />
                  <span className="text-ink-secondary">{t('sheet5e.requiresAttunement')}</span>
                </label>
                {/* Also on an item stored attuned without requiring it, so
                    that can be cleared. */}
                {(item.requiresAttunement || item.attuned) && (
                  <label className={`flex items-center space-x-1 ${item.campaignItemId ? 'opacity-70' : 'cursor-pointer'}`}>
                    <input
                      type="checkbox"
                      checked={item.attuned || false}
                      disabled={!!item.campaignItemId}
                      onChange={(e) => { if (!item.campaignItemId) updateField(`inventory.${index}.attuned`, e.target.checked); }}
                      className="w-4 h-4 accent-spirit border-ink/20 rounded-sm focus:ring-2 focus:ring-brand"
                    />
                    <span className="text-ink-secondary">{t('sheet5e.attuned')}</span>
                  </label>
                )}
              </div>
            </div>
            );
          })}
          {(!formData.inventory || formData.inventory.length === 0) && (
            <div className="text-sm text-ink-muted italic">{t('sheet5eEditor.noItemsYet')}</div>
          )}
        </div>
      </div>
    </div>
  );

  /**
   * The four proficiency boxes, as the player typed them.
   *
   * This used to hold a second, separately-written copy of the read-only view's
   * guess-the-category heuristic — with a different list of language names, so
   * the two disagreed about where an entry belonged. Both now read the same
   * function, and neither guesses unless the sheet predates the boxes being
   * stored separately.
   */
  const getProficienciesByCategory = () => readProficiencyGroups(formData);

  // Render Features tab
  const renderFeaturesTab = () => {
    const profs = getProficienciesByCategory();

    return (
      <div className="space-y-6">
        {/* Proficiencies */}
        <div className="bg-ink/5 border-2 border-ink/20 rounded-lg p-4">
          <h3 className="text-lg font-semibold text-ink mb-4">{t('sheet5e.proficienciesAndTraining')}</h3>

          <div className="space-y-4">
            {/* Armor */}
            <div>
              <label htmlFor="fifth-edition-proficiencies-armor" className="block text-sm font-bold text-ink-secondary mb-2 uppercase tracking-wide">{t('sheet5e.armor')}</label>
              <textarea
                id="fifth-edition-proficiencies-armor"
                maxLength={FIFTH_EDITION_PROFICIENCY_BOX_MAX}
                value={profs.armor}
                onChange={(e) => updateField('proficiencies.armor', e.target.value)}
                placeholder={t('sheet5eEditor.armorPlaceholder')}
                rows={2}
                className="w-full px-3 py-2 border border-ink/20 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-brand text-sm"
              />
            </div>

            {/* Weapons */}
            <div>
              <label htmlFor="fifth-edition-proficiencies-weapons" className="block text-sm font-bold text-ink-secondary mb-2 uppercase tracking-wide">{t('sheet5e.weapons')}</label>
              <textarea
                id="fifth-edition-proficiencies-weapons"
                maxLength={FIFTH_EDITION_PROFICIENCY_BOX_MAX}
                value={profs.weapons}
                onChange={(e) => updateField('proficiencies.weapons', e.target.value)}
                placeholder={t('sheet5eEditor.weaponsPlaceholder')}
                rows={2}
                className="w-full px-3 py-2 border border-ink/20 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-brand text-sm"
              />
            </div>

            {/* Tools */}
            <div>
              <label htmlFor="fifth-edition-proficiencies-tools" className="block text-sm font-bold text-ink-secondary mb-2 uppercase tracking-wide">{t('sheet5e.tools')}</label>
              <textarea
                id="fifth-edition-proficiencies-tools"
                maxLength={FIFTH_EDITION_PROFICIENCY_BOX_MAX}
                value={profs.tools}
                onChange={(e) => updateField('proficiencies.tools', e.target.value)}
                placeholder={t('sheet5eEditor.toolsPlaceholder')}
                rows={2}
                className="w-full px-3 py-2 border border-ink/20 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-brand text-sm"
              />
            </div>

            {/* Languages */}
            <div>
              <label htmlFor="fifth-edition-proficiencies-languages" className="block text-sm font-bold text-ink-secondary mb-2 uppercase tracking-wide">{t('sheet5e.languages')}</label>
              <textarea
                id="fifth-edition-proficiencies-languages"
                maxLength={FIFTH_EDITION_PROFICIENCY_BOX_MAX}
                value={profs.languages}
                onChange={(e) => updateField('proficiencies.languages', e.target.value)}
                placeholder={t('sheet5eEditor.languagesPlaceholder')}
                rows={2}
                className="w-full px-3 py-2 border border-ink/20 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-brand text-sm"
              />
            </div>
          </div>
        </div>

        {/* Features & Traits */}
        <div className="bg-ink/5 border-2 border-ink/20 rounded-lg p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 sm:flex-nowrap mb-3">
            <h3 className="text-lg font-semibold text-ink">{t('sheet5e.featuresAndTraits')}</h3>
            <Button
              variant="primary"
              size="sm"
              onClick={() =>
                updateField('featuresAndTraits', [...featureRows, { name: '', description: '' }])
              }
              disabled={listIsFull(featureRows)}
            >
              {t('sheet5eEditor.addFeature')}
            </Button>
          </div>
          <ListLimitNote full={listIsFull(featureRows)} />
          <p className="text-xs text-ink-secondary mb-3">
            {t('sheet5eEditor.featuresHint')}
          </p>
          {featureRows.length === 0 ? (
            <p className="text-sm text-ink-muted italic">{t('sheet5eEditor.noFeaturesYet')}</p>
          ) : (
            <div className="space-y-3">
              {featureRows.map((feature, index) => (
                <div key={index} className="bg-paper border border-ink/20 rounded-lg p-3 space-y-2">
                  <div className="flex items-start justify-between">
                    <input
                      type="text"
                      value={feature.name}
                      onChange={(e) =>
                        updateField(
                          'featuresAndTraits',
                          featureRows.map((f, i) =>
                            i === index ? { ...f, name: e.target.value } : f
                          )
                        )
                      }
                      placeholder={t('sheet5eEditor.featureNamePlaceholder')}
                      aria-label={t('sheet5eEditor.featureNameAria', { n: index + 1 })}
                      className="min-w-0 flex-1 px-2 py-1 border border-ink/20 rounded-sm font-semibold focus:outline-hidden focus:ring-2 focus:ring-brand"
                    />
                    <button
                      onClick={() =>
                        updateField(
                          'featuresAndTraits',
                          featureRows.filter((_, i) => i !== index)
                        )
                      }
                      aria-label={t('sheet5eEditor.removeNamed', { name: feature.name || t('sheet5eEditor.featureWord') })}
                      className="touch-target inline-flex items-center justify-center ml-2 px-2 py-1 text-danger-ink hover:bg-danger/10 font-bold"
                    >
                      ×
                    </button>
                  </div>
                  <textarea
                    value={feature.description}
                    onChange={(e) =>
                      updateField(
                        'featuresAndTraits',
                        featureRows.map((f, i) =>
                          i === index ? { ...f, description: e.target.value } : f
                        )
                      )
                    }
                    placeholder={t('sheet5eEditor.descriptionOptional')}
                    aria-label={t('sheet5eEditor.featureDescriptionAria', { n: index + 1 })}
                    rows={2}
                    className="w-full px-2 py-1 text-sm border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand"
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Additional Features & Traits */}
        <div className="bg-ink/5 border border-ink/10 rounded-lg p-4">
          <h3 className="text-lg font-semibold text-ink mb-3">
            <label htmlFor="fifth-edition-additional-features">{t('sheet5eEditor.additionalFeaturesHeading')}</label>
          </h3>
          <p className="text-xs text-ink-secondary mb-3">{t('sheet5eEditor.additionalFeaturesHint')}</p>
          <textarea
            id="fifth-edition-additional-features"
            value={formData.additionalFeaturesAndTraits || ''}
            onChange={(e) => updateField('additionalFeaturesAndTraits', e.target.value)}
            placeholder={t('sheet5eEditor.additionalFeaturesPlaceholder')}
            rows={8}
            className="w-full px-3 py-2 border border-ink/20 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-brand"
          />
        </div>
      </div>
    );
  };

  // Render Biography tab
  const renderBiographyTab = () => (
    <div className="space-y-6">
      {/* Appearance */}
      <div className="bg-ink/5 border-2 border-ink/20 rounded-lg p-4">
        <h3 className="text-lg font-semibold text-ink mb-3">{t('sheet5e.appearance')}</h3>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          <div>
            <label htmlFor="fifth-edition-appearance-age" className="block text-xs font-semibold text-ink-secondary mb-1">{t('sheet5e.age')}</label>
            <input
              id="fifth-edition-appearance-age"
              maxLength={SHEET_SHORT_TEXT_MAX}
              type="text"
              value={formData.appearance?.age || ''}
              onChange={(e) => updateField('appearance.age', e.target.value)}
              className="w-full px-2 py-1 border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand"
            />
          </div>
          <div>
            <label htmlFor="fifth-edition-appearance-height" className="block text-xs font-semibold text-ink-secondary mb-1">{t('sheet5e.height')}</label>
            <input
              id="fifth-edition-appearance-height"
              maxLength={SHEET_SHORT_TEXT_MAX}
              type="text"
              value={formData.appearance?.height || ''}
              onChange={(e) => updateField('appearance.height', e.target.value)}
              placeholder={t('sheet5eEditor.heightPlaceholder')}
              className="w-full px-2 py-1 border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand"
            />
          </div>
          <div>
            <label htmlFor="fifth-edition-appearance-weight" className="block text-xs font-semibold text-ink-secondary mb-1">{t('sheet5e.weight')}</label>
            <input
              id="fifth-edition-appearance-weight"
              maxLength={SHEET_SHORT_TEXT_MAX}
              type="text"
              value={formData.appearance?.weight || ''}
              onChange={(e) => updateField('appearance.weight', e.target.value)}
              placeholder={t('sheet5eEditor.weightPlaceholder')}
              className="w-full px-2 py-1 border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand"
            />
          </div>
          <div>
            <label htmlFor="fifth-edition-appearance-eyes" className="block text-xs font-semibold text-ink-secondary mb-1">{t('sheet5e.eyes')}</label>
            <input
              id="fifth-edition-appearance-eyes"
              maxLength={SHEET_SHORT_TEXT_MAX}
              type="text"
              value={formData.appearance?.eyes || ''}
              onChange={(e) => updateField('appearance.eyes', e.target.value)}
              className="w-full px-2 py-1 border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand"
            />
          </div>
          <div>
            <label htmlFor="fifth-edition-appearance-skin" className="block text-xs font-semibold text-ink-secondary mb-1">{t('sheet5e.skin')}</label>
            <input
              id="fifth-edition-appearance-skin"
              maxLength={SHEET_SHORT_TEXT_MAX}
              type="text"
              value={formData.appearance?.skin || ''}
              onChange={(e) => updateField('appearance.skin', e.target.value)}
              className="w-full px-2 py-1 border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand"
            />
          </div>
          <div>
            <label htmlFor="fifth-edition-appearance-hair" className="block text-xs font-semibold text-ink-secondary mb-1">{t('sheet5e.hair')}</label>
            <input
              id="fifth-edition-appearance-hair"
              maxLength={SHEET_SHORT_TEXT_MAX}
              type="text"
              value={formData.appearance?.hair || ''}
              onChange={(e) => updateField('appearance.hair', e.target.value)}
              className="w-full px-2 py-1 border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand"
            />
          </div>
        </div>
      </div>

      {/* Personality */}
      <div className="bg-ink/5 border-2 border-ink/20 rounded-lg p-4">
        <h3 className="text-lg font-semibold text-ink mb-3">{t('sheet5e.personality')}</h3>
        <div className="space-y-3">
          <div>
            <label htmlFor="fifth-edition-personality-traits" className="block text-sm font-semibold text-ink-secondary mb-1">{t('sheet5eEditor.personalityTraits')}</label>
            <textarea
              id="fifth-edition-personality-traits"
              value={formData.personality?.traits || ''}
              onChange={(e) => updateField('personality.traits', e.target.value)}
              placeholder={t('sheet5eEditor.traitsPlaceholder')}
              rows={2}
              className="w-full px-3 py-2 border border-ink/20 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-brand"
            />
          </div>
          <div>
            <label htmlFor="fifth-edition-personality-ideals" className="block text-sm font-semibold text-ink-secondary mb-1">{t('sheet5e.ideals')}</label>
            <textarea
              id="fifth-edition-personality-ideals"
              value={formData.personality?.ideals || ''}
              onChange={(e) => updateField('personality.ideals', e.target.value)}
              placeholder={t('sheet5eEditor.idealsPlaceholder')}
              rows={2}
              className="w-full px-3 py-2 border border-ink/20 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-brand"
            />
          </div>
          <div>
            <label htmlFor="fifth-edition-personality-bonds" className="block text-sm font-semibold text-ink-secondary mb-1">{t('sheet5e.bonds')}</label>
            <textarea
              id="fifth-edition-personality-bonds"
              value={formData.personality?.bonds || ''}
              onChange={(e) => updateField('personality.bonds', e.target.value)}
              placeholder={t('sheet5eEditor.bondsPlaceholder')}
              rows={2}
              className="w-full px-3 py-2 border border-ink/20 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-brand"
            />
          </div>
          <div>
            <label htmlFor="fifth-edition-personality-flaws" className="block text-sm font-semibold text-ink-secondary mb-1">{t('sheet5e.flaws')}</label>
            <textarea
              id="fifth-edition-personality-flaws"
              value={formData.personality?.flaws || ''}
              onChange={(e) => updateField('personality.flaws', e.target.value)}
              placeholder={t('sheet5eEditor.flawsPlaceholder')}
              rows={2}
              className="w-full px-3 py-2 border border-ink/20 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-brand"
            />
          </div>
        </div>
      </div>

      {/* Backstory */}
      <div className="bg-ink/5 border border-ink/10 rounded-lg p-4">
        <h3 className="text-lg font-semibold text-ink mb-3">
          <label htmlFor="fifth-edition-backstory">{t('sheet5e.backstory')}</label>
        </h3>
        <textarea
          id="fifth-edition-backstory"
          value={formData.backstory || ''}
          onChange={(e) => updateField('backstory', e.target.value)}
          placeholder={t('sheet5eEditor.backstoryPlaceholder')}
          rows={6}
          className="w-full px-3 py-2 border border-ink/20 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-brand"
        />
      </div>

      {/* Allies & Organizations */}
      <div className="bg-ink/5 border border-ink/10 rounded-lg p-4">
        <h3 className="text-lg font-semibold text-ink mb-3">{t('sheet5e.alliesAndOrganizations')}</h3>
        <div className="space-y-2">
          <div>
            <label htmlFor="fifth-edition-allies-name" className="block text-xs font-semibold text-ink-secondary mb-1">{t('sheet5eEditor.name')}</label>
            <input
              id="fifth-edition-allies-name"
              type="text"
              value={formData.alliesAndOrganizations?.name || ''}
              onChange={(e) => updateField('alliesAndOrganizations.name', e.target.value)}
              placeholder={t('sheet5eEditor.alliesNamePlaceholder')}
              className="w-full px-2 py-1 border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand"
            />
          </div>
          <div>
            <label htmlFor="fifth-edition-allies-description" className="block text-xs font-semibold text-ink-secondary mb-1">{t('sheet5eEditor.description')}</label>
            <textarea
              id="fifth-edition-allies-description"
              value={formData.alliesAndOrganizations?.description || ''}
              onChange={(e) => updateField('alliesAndOrganizations.description', e.target.value)}
              placeholder={t('sheet5eEditor.alliesDescriptionPlaceholder')}
              rows={3}
              className="w-full px-2 py-1 border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand"
            />
          </div>
        </div>
      </div>

      {/* Treasure */}
      <div className="bg-ink/5 border border-ink/10 rounded-lg p-4">
        <h3 className="text-lg font-semibold text-ink mb-3">
          <label htmlFor="fifth-edition-treasure">{t('sheet5eEditor.treasureHeading')}</label>
        </h3>
        <textarea
          id="fifth-edition-treasure"
          value={formData.treasure || ''}
          onChange={(e) => updateField('treasure', e.target.value)}
          placeholder={t('sheet5eEditor.treasurePlaceholder')}
          rows={4}
          className="w-full px-3 py-2 border border-ink/20 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-brand"
        />
      </div>
    </div>
  );

  // Each message once: six ability scores out of range say the same thing.
  const refusals = [...new Set(Object.entries(errors).filter(([key, message]) => message && !NOT_IN_SUMMARY.has(key)).map(([, message]) => message))];

  return (
    <div
      className="bg-paper border-2 border-ink/10 rounded-lg overflow-hidden shadow-lg"
      onInputCapture={noteInteraction}
      onChangeCapture={noteInteraction}
      onPointerDownCapture={noteInteraction}
    >
      {renderHeader()}
      <SheetTabs id={sheetTabsId} tabs={TABS.map((tab) => ({ ...tab, label: t(`sheet5e.tabs.${tab.id}`) }))} active={activeTab} onSelect={setActiveTab} underline={isCustomColor ? customColorHex : selectedColor.hex} />
      {refusals.length > 0 && (
        <div role="alert" className="mx-3 sm:mx-6 mt-4 px-3 py-2 text-sm text-danger-ink bg-danger/10 border border-danger/30 rounded-lg">
          <p className="font-semibold">{t('sheet5eEditor.cantSave')}</p>
          <ul className="list-disc pl-5">
            {refusals.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </div>
      )}
      {broughtWithinRange.length > 0 && (
        <p role="status" className="mx-3 sm:mx-6 mt-4 px-3 py-2 text-sm text-warning-ink bg-warning/10 border border-warning/30 rounded-lg">
          {t('sheet5eEditor.outOfRange', { changes: broughtWithinRange.join(', ') })}
        </p>
      )}
      <div data-sheet-body {...sheetTabPanel(sheetTabsId, activeTab)} className="p-3 sm:p-6">
        {activeTab === 'stats' && renderStatsTab()}
        {activeTab === 'combat' && renderCombatTab()}
        {activeTab === 'spells' && renderSpellsTab()}
        {activeTab === 'inventory' && renderInventoryTab()}
        {activeTab === 'features' && renderFeaturesTab()}
        {activeTab === 'bio' && renderBiographyTab()}
      </div>
      {errors.submit && (
        <div className="px-3 sm:px-6 pb-4 text-sm text-danger-ink">{errors.submit}</div>
      )}
    </div>
  );
};

export default FifthEditionCharacterEditor;

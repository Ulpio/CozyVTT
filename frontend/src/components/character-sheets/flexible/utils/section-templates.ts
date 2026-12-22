/**
 * Flexible Character Sheet Section Templates
 */

import i18n from '@/i18n';
import type {
  SectionTemplate,
  StatsSection,
  ListSection,
  TextSection,
  TableSection,
} from '../../../../types/flexible-character-sheet';
import { generateId } from './section-helpers';

/**
 * All available section templates
 */
export const SECTION_TEMPLATES: SectionTemplate[] = [
  // Common Templates
  {
    id: 'attributes',
    get name() { return i18n.t('flexTemplates.attributes'); },
    get description() { return i18n.t('flexTemplates.attributesHint'); },
    icon: 'Target',
    create: (): StatsSection => ({
      id: generateId(),
      title: i18n.t('flexTemplates.attributes'),
      type: 'stats',
      fields: [
        { id: generateId(), name: i18n.t('guidedCreation.ability.str'), value: 10, modifier: 0 },
        { id: generateId(), name: i18n.t('guidedCreation.ability.dex'), value: 10, modifier: 0 },
        { id: generateId(), name: i18n.t('guidedCreation.ability.con'), value: 10, modifier: 0 },
        { id: generateId(), name: i18n.t('guidedCreation.ability.int'), value: 10, modifier: 0 },
        { id: generateId(), name: i18n.t('guidedCreation.ability.wis'), value: 10, modifier: 0 },
        { id: generateId(), name: i18n.t('guidedCreation.ability.cha'), value: 10, modifier: 0 },
      ],
    }),
  },
  {
    id: 'skills',
    get name() { return i18n.t('flexTemplates.skills'); },
    get description() { return i18n.t('flexTemplates.skillsHint'); },
    icon: 'Target',
    create: (): StatsSection => ({
      id: generateId(),
      title: i18n.t('flexTemplates.skills'),
      type: 'stats',
      fields: [],
    }),
  },
  {
    id: 'inventory',
    get name() { return i18n.t('flexTemplates.inventory'); },
    get description() { return i18n.t('flexTemplates.inventoryHint'); },
    icon: 'Package',
    create: (): ListSection => ({
      id: generateId(),
      title: i18n.t('flexTemplates.inventory'),
      type: 'list',
      items: [],
    }),
  },
  {
    id: 'spells',
    get name() { return i18n.t('flexTemplates.spells'); },
    get description() { return i18n.t('flexTemplates.spellsHint'); },
    icon: 'Sparkles',
    create: (): ListSection => ({
      id: generateId(),
      title: i18n.t('flexTemplates.spells'),
      type: 'list',
      items: [],
    }),
  },
  {
    id: 'equipment',
    get name() { return i18n.t('flexTemplates.equipment'); },
    get description() { return i18n.t('flexTemplates.equipmentHint'); },
    icon: 'Sword',
    create: (): TableSection => ({
      id: generateId(),
      title: i18n.t('flexTemplates.equipment'),
      type: 'table',
      columns: [
        { id: generateId(), name: i18n.t('flexTemplates.item'), width: '30%' },
        { id: generateId(), name: i18n.t('flexTemplates.type'), width: '20%' },
        { id: generateId(), name: i18n.t('flexTemplates.damageAc'), width: '20%' },
        { id: generateId(), name: i18n.t('flexTemplates.notes'), width: '30%' },
      ],
      rows: [],
    }),
  },
  {
    id: 'background',
    get name() { return i18n.t('flexTemplates.background'); },
    get description() { return i18n.t('flexTemplates.backgroundHint'); },
    icon: 'BookOpen',
    create: (): TextSection => ({
      id: generateId(),
      title: i18n.t('flexTemplates.background'),
      type: 'text',
      value: '',
    }),
  },
  {
    id: 'notes',
    get name() { return i18n.t('flexTemplates.notes'); },
    get description() { return i18n.t('flexTemplates.notesHint'); },
    icon: 'FileText',
    create: (): TextSection => ({
      id: generateId(),
      title: i18n.t('flexTemplates.notes'),
      type: 'text',
      value: '',
    }),
  },

  // Blank Templates
  {
    id: 'blank-stats',
    get name() { return i18n.t('flexTemplates.blankStats'); },
    get description() { return i18n.t('flexTemplates.blankStatsHint'); },
    icon: 'Hash',
    create: (): StatsSection => ({
      id: generateId(),
      title: i18n.t('flexTemplates.newStats'),
      type: 'stats',
      fields: [],
    }),
  },
  {
    id: 'blank-list',
    get name() { return i18n.t('flexTemplates.blankList'); },
    get description() { return i18n.t('flexTemplates.blankListHint'); },
    icon: 'List',
    create: (): ListSection => ({
      id: generateId(),
      title: i18n.t('flexTemplates.newList'),
      type: 'list',
      items: [],
    }),
  },
  {
    id: 'blank-text',
    get name() { return i18n.t('flexTemplates.blankText'); },
    get description() { return i18n.t('flexTemplates.blankTextHint'); },
    icon: 'FileText',
    create: (): TextSection => ({
      id: generateId(),
      title: i18n.t('flexTemplates.newText'),
      type: 'text',
      value: '',
    }),
  },
  {
    id: 'blank-table',
    get name() { return i18n.t('flexTemplates.blankTable'); },
    get description() { return i18n.t('flexTemplates.blankTableHint'); },
    icon: 'Table',
    create: (): TableSection => ({
      id: generateId(),
      title: i18n.t('flexTemplates.newTable'),
      type: 'table',
      columns: [
        { id: generateId(), name: i18n.t('flexTemplates.column1'), width: '50%' },
        { id: generateId(), name: i18n.t('flexTemplates.column2'), width: '50%' },
      ],
      rows: [],
    }),
  },
];

/**
 * Get templates by category
 */
export const getCommonTemplates = (): SectionTemplate[] => {
  return SECTION_TEMPLATES.filter((t) => !t.id.startsWith('blank'));
};

export const getBlankTemplates = (): SectionTemplate[] => {
  return SECTION_TEMPLATES.filter((t) => t.id.startsWith('blank'));
};

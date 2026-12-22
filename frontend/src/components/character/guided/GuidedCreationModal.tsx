// ============================================
// Guided character creation (D&D 5e, 3rd level): a full-screen wizard fed by
// the compendium of the campaign's books (every book outside a campaign).
// Steps on the left, the current step in the middle, a live summary on the
// right; on a narrow screen the steps run across the top and the summary
// opens from a button.
// ============================================

import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ClipboardList, Wand2, X } from 'lucide-react';
import { Modal } from '@/components/ui';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import Button from '@/components/ui/Button';
import type { Campaign, Character } from '@/types';
import type { CreationData } from '@/utils/guidedCreation/buildSheet';
import type { CreationChoices } from '@/utils/guidedCreation/types';
import { cn } from '@/utils/cn';
import SheetSummary from './SheetSummary';
import { stepsFor, type StepId } from './steps';
import { missingText } from './missingText';
import { availableMethods, defaultScores, pointsUnspent, rollTotals } from './stepRules';
import { useAbilityRoll, type AbilityRollState } from './useAbilityRoll';
import { useCreationData } from './useCreationData';
import { emptyChoices, useCreationState } from './useCreationState';

export interface GuidedCreationModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** The character was created (the review step calls it). */
  onCreated: (character: Character) => void;
  /** The campaign the character is made for: its books and ability-score methods. */
  campaign?: Campaign;
}

export default function GuidedCreationModal({ isOpen, onClose, onCreated, campaign }: GuidedCreationModalProps) {
  const { t } = useTranslation();
  // Whether closing now loses a choice, and whether the player is being asked.
  const [chosen, setChosen] = useState(false);
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (isOpen) return;
    setChosen(false);
    setAsking(false);
  }, [isOpen]);

  // The X and Escape close at once while nothing is chosen, and ask once
  // something is, as the sheet editor does. A click beside the window never
  // closes it (Modal), and an Escape typed in a field is the field's.
  const requestClose = () => (chosen ? setAsking(true) : onClose());

  return (
    <>
      <Modal
        open={isOpen}
        onClose={requestClose}
        title={t('guidedCreation.title')}
        icon={Wand2}
        size="full"
        fitViewport
        escapeStaysInFields
      >
        <Wizard campaign={campaign} onCreated={onCreated} onChosenChange={setChosen} />
      </Modal>
      <ConfirmDialog
        isOpen={asking}
        title={t('guidedCreation.discard.title')}
        message={t('guidedCreation.discard.message')}
        confirmLabel={t('guidedCreation.discard.confirm')}
        cancelLabel={t('guidedCreation.discard.cancel')}
        variant="warning"
        onConfirm={onClose}
        onCancel={() => setAsking(false)}
      />
    </>
  );
}

interface WizardProps {
  campaign?: Campaign;
  onCreated: (character: Character) => void;
  /** Whether any choice is made, which closing would lose. */
  onChosenChange: (chosen: boolean) => void;
}

/** Mounted while the dialog is open, so each opening starts afresh (a saved roll comes back from the server). */
function Wizard({ campaign, onCreated, onChosenChange }: WizardProps) {
  const { t } = useTranslation();
  const { data, loading, error, retry } = useCreationData(campaign?.id);
  const roll = useAbilityRoll(campaign?.id);

  if (loading) return <p className="text-sm text-warm-gray">{t('guidedCreation.loading')}</p>;
  if (error || !data) {
    return (
      <div role="alert" className="space-y-2">
        <p className="text-sm text-danger-ink">{t('guidedCreation.loadFailed')}</p>
        <Button type="button" variant="secondary" onClick={retry}>
          {t('common.tryAgain')}
        </Button>
      </div>
    );
  }
  if (!data.races.length || !data.classes.length) {
    return <p className="text-sm text-ink">{t(campaign ? 'guidedCreation.noBooks' : 'guidedCreation.noBooksOutsideCampaign')}</p>;
  }
  return <Steps data={data} campaign={campaign} roll={roll} onCreated={onCreated} onChosenChange={onChosenChange} />;
}

interface StepsProps {
  data: CreationData;
  campaign?: Campaign;
  roll: AbilityRollState;
  onCreated: (character: Character) => void;
  onChosenChange: (chosen: boolean) => void;
}

/** A value written with its object keys in order, so two equal choices write the same. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );

/**
 * Whether the player has chosen anything: the choices differ from a fresh
 * start with the same method (the method itself follows the campaign and the
 * saved roll, which the server keeps).
 */
function anyChosen(choices: CreationChoices, roll: AbilityRollState['roll']): boolean {
  const fresh: CreationChoices = {
    ...emptyChoices(choices.method),
    baseScores: defaultScores(choices.method, choices.method === 'ROLL' ? rollTotals(roll) : undefined),
    abilityRollId: choices.abilityRollId,
  };
  return canonical(choices) !== canonical(fresh);
}

function Steps({ data, campaign, roll, onCreated, onChosenChange }: StepsProps) {
  const { t, i18n } = useTranslation();
  const missingId = useId();
  const { choices, dispatch, cleared } = useCreationState(data, () => {
    const method = availableMethods(campaign, null)[0] ?? 'POINT_BUY';
    return { ...emptyChoices(method), baseScores: defaultScores(method) };
  });
  const [currentId, setCurrentId] = useState<StepId>('race');
  const [summaryOpen, setSummaryOpen] = useState(false);
  // Where the last step puts its Create, in the place of Next.
  const [finalSlot, setFinalSlot] = useState<HTMLElement | null>(null);
  const update = (patch: Partial<CreationChoices>) =>
    dispatch({ type: 'update', patch });

  const chosen = anyChosen(choices, roll.roll);
  useEffect(() => onChosenChange(chosen), [chosen, onChosenChange]);

  // Once a roll exists (saved earlier, or just made) it is the method, and the only one (ledger ruling).
  const rollId = roll.roll?.id;
  useEffect(() => {
    if (!roll.roll || (choices.method === 'ROLL' && choices.abilityRollId === roll.roll.id)) return;
    update({ method: 'ROLL', baseScores: defaultScores('ROLL', rollTotals(roll.roll)), abilityRollId: roll.roll.id });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follows the roll and the chosen method only
  }, [rollId, choices.method, choices.abilityRollId]);

  const check = { data, choices, campaign, roll: roll.roll, rollKnown: roll.known };
  // The steps that apply to these choices (no spells step for a non-caster).
  const steps = stepsFor(check);
  const current = Math.max(0, steps.findIndex((s) => s.id === currentId));
  const complete = steps.map((s) => s.isComplete(check));
  // A step can be opened once every step before it is done, and Next waits
  // until nothing is owed in this step or an earlier one.
  const firstOpen = complete.findIndex((done) => !done);
  const reachable = (i: number) => firstOpen === -1 || i <= firstOpen;
  const canGoOn = firstOpen === -1 || firstOpen > current;
  const step = steps[current];
  const isLast = current === steps.length - 1;

  // A screen reader and the keyboard land on the step just opened, not on the
  // button that opened it (the first step keeps the dialog's own focus).
  const headingRef = useRef<HTMLHeadingElement>(null);
  const stepListRef = useRef<HTMLOListElement>(null);
  const shownStep = useRef(current);
  useEffect(() => {
    if (shownStep.current === current) return;
    shownStep.current = current;
    headingRef.current?.focus();
    // On a narrow screen the steps run across the top in a bar wider than it
    // is: the current one is brought into sight as the player goes on.
    stepListRef.current?.children[current]?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, [current]);

  // Points left unspent are asked about on every way past the ability scores,
  // from their own step or over it from an earlier one.
  const unspent = pointsUnspent(choices);
  const [askingUnspent, setAskingUnspent] = useState<StepId | null>(null);
  const open = (id: StepId) => {
    setCurrentId(id);
    dispatch({ type: 'dismissCleared' });
  };
  const go = (i: number) => {
    const abilities = steps.findIndex((s) => s.id === 'abilities');
    if (unspent > 0 && current <= abilities && i > abilities) setAskingUnspent(steps[i].id);
    else open(steps[i].id);
  };
  // What holds Next: this step's own lack, or an earlier step left undone.
  const missing = canGoOn || isLast ? '' : firstOpen === current
    ? missingText(step.id, check, t, i18n)
    : t('guidedCreation.missing.earlier', { step: t(`guidedCreation.steps.${steps[firstOpen].id}`) });

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3 lg:grid lg:grid-cols-[12rem_minmax(0,1fr)_17rem] lg:gap-6">
      <nav aria-label={t('guidedCreation.stepList')} className="shrink-0 lg:overflow-y-auto lg:overflow-x-hidden">
        <ol ref={stepListRef} className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
          {steps.map((s, i) => (
            <li key={s.id} className="shrink-0">
              <button
                type="button"
                onClick={() => go(i)}
                disabled={!reachable(i)}
                aria-current={i === current ? 'step' : undefined}
                className={cn(
                  'w-full text-left rounded-cozy px-3 py-2 text-sm touch-target whitespace-nowrap lg:whitespace-normal',
                  i === current ? 'bg-moss-green/15 text-ink font-semibold' : 'text-stone-gray hover:bg-ink/5',
                  'disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-transparent',
                )}
              >
                <span aria-hidden="true">{i + 1}. </span>
                {t(`guidedCreation.steps.${s.id}`)}
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <section className="flex-1 min-h-0 flex flex-col">
        <div className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-4">
          {cleared.length > 0 && (
            <div role="status" className="flex items-start gap-2 rounded-cozy border border-warning/40 bg-warning/10 p-3 text-sm text-ink">
              <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
              <span className="flex-1">{t('guidedCreation.cleared')}</span>
              <button
                type="button"
                onClick={() => dispatch({ type: 'dismissCleared' })}
                aria-label={t('guidedCreation.dismiss')}
                className="p-1 rounded hover:bg-ink/10 touch-target"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}
          <h3 ref={headingRef} tabIndex={-1} className="text-xl font-semibold text-brand-ink font-heading focus:outline-hidden">
            {t(`guidedCreation.steps.${step.id}`)}
          </h3>
          <step.Component data={data} choices={choices} update={update} campaign={campaign} roll={roll} onCreated={onCreated} finalSlot={finalSlot} />
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-3 shrink-0">
          {missing && <p id={missingId} className="basis-full text-right text-sm font-medium text-accent-ink">{missing}</p>}
          <Button type="button" variant="secondary" icon={ClipboardList} className="lg:hidden" onClick={() => setSummaryOpen(true)}>
            {t('guidedCreation.summary.open')}
          </Button>
          <div className="ml-auto flex gap-2">
            <Button type="button" variant="secondary" onClick={() => go(current - 1)} disabled={current === 0}>
              {t('guidedCreation.back')}
            </Button>
            {isLast ? (
              <div ref={setFinalSlot} />
            ) : (
              <Button type="button" onClick={() => go(current + 1)} disabled={!canGoOn} aria-describedby={missing ? missingId : undefined}>
                {t('guidedCreation.next')}
              </Button>
            )}
          </div>
        </div>
      </section>

      <aside className="hidden lg:block min-h-0 overflow-y-auto">
        <SheetSummary data={data} choices={choices} />
      </aside>

      <Modal open={summaryOpen} onClose={() => setSummaryOpen(false)} title={t('guidedCreation.summary.title')} layer="overlay">
        <SheetSummary data={data} choices={choices} />
      </Modal>

      <ConfirmDialog
        isOpen={askingUnspent !== null}
        title={t('guidedCreation.unspent.title')}
        message={t('guidedCreation.unspent.message', { count: unspent })}
        confirmLabel={t('guidedCreation.unspent.confirm')}
        cancelLabel={t('guidedCreation.unspent.cancel')}
        variant="warning"
        onConfirm={() => {
          if (askingUnspent) open(askingUnspent);
          setAskingUnspent(null);
        }}
        onCancel={() => {
          setAskingUnspent(null);
          open('abilities');
        }}
      />
    </div>
  );
}

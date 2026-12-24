// ============================================
// A bar action's card in the chat
//
// Drawn from the message's metadata, never from its Portuguese content: the
// header "Actor → Target · Action", each target's attack, damage and healing,
// then its hit points (or its state word, or nothing when no hit points are
// tracked). The GM's card also has AC, hit chance, HP before and after, the
// monster's extra text and Undo; a player's has none of them. The viewer's role
// decides which, not which fields arrived. A target's owner and the GM may roll
// its concentration check, once.
//
// A save card adds the save and its DC, the damage rolled once for all,
// "waiting for N saves" while any is pending, and per target passed or failed
// with the total when the card carries it (a monster's stays with the GM).
// The player whose save it is gets the roll buttons on the target; the GM
// gets Roll the rest, an Undo per target and Undo all.
//
// An item that fired and costs a use asks on the card, with its buttons for
// who may answer; once answered, a line says what became of it.
//
// What the players' cards leave out carries one short mark, "[GM]".
//
// Under each number, a line for each item that brought something to it. The server sends a reader only those they may know of.
// ============================================

import { Fragment, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useCampaign } from '@/contexts/CampaignContext';
import { useAuth } from '@/contexts/AuthContext';
import { useGameStore } from '@/stores/gameStore';
import { usePressGuard } from '@/hooks/usePressGuard';
import { actionsService } from '@/services/actions.service';
import { actionErrorKey } from '@/utils/actionTargeting';
import { cardHeader, cardName, conditionText, damageText, itemHealingText, modifierLines, modifierText, pendingSaves, promptOutcomeText, signed, spellEffectText, unusedOptionText, type CardTarget } from './actionCardText';
import Toast, { useToast } from '@/components/Toast';
import { SaveModeButtons, useRollSave } from './actionBar/SavePrompt';
import { EffectQuestion, useAnswerPrompt, useKeptFocus } from './actionBar/EffectPrompt';
import { promptKey, promptStanding, useEffectPromptStore } from '@/stores/effectPromptStore';
import type {
  ActionAbility,
  ActionAttackResult,
  ActionCard,
  ActionCardModifier,
  ActionCardTarget,
  ActionCardView,
  ActionMaskedName,
  ConcentrationCard,
  PlayerActionCard,
  RechargeCard,
} from '@/types/actions';

type Target = CardTarget;

function useDisplayName() {
  const { t } = useTranslation();
  return (name: string | undefined, masked: ActionMaskedName | undefined): string => cardName(t, name, masked);
}

const asGm = (target: Target): ActionCardTarget | null => ('ac' in target ? target : null);

const BUTTON = 'rounded-sm border border-spirit/40 bg-spirit/10 px-2 py-0.5 text-xs font-medium text-spirit-ink hover:bg-spirit/20 aria-disabled:opacity-50';

const DETAIL = 'text-xs opacity-80 wrap-break-word';

/** A line for each item that brought something to a number. */
function Modifiers({ list, on }: { list: ActionCardModifier[] | undefined; on?: 'ac' | 'dc' | 'save' }) {
  const { t } = useTranslation();
  return <>{list && modifierLines(t, list, on).map((line, i) => <p key={i} className={DETAIL}>{line}</p>)}</>;
}

/** What is on the target and not already told beside one of its attacks. */
function notOnAttacks(target: Target): ActionCardModifier[] | undefined {
  const told = new Set((target.attacks ?? []).flatMap((a) => a.numbers?.modifiers ?? []).map((m) => JSON.stringify(m)));
  return target.modifiers?.filter((m) => !told.has(JSON.stringify(m)));
}

/** Whether the record holds this target's hit points: temporary ones that took the damage leave the current ones as they were. */
const hpRecorded = (undo: unknown, tokenId: string) => {
  const hp = (undo as { hp?: unknown } | null | undefined)?.hp;
  return Array.isArray(hp) && hp.some((entry: { tokenId?: unknown } | null) => entry?.tokenId === tokenId);
};

/** Whether the GM's Undo would change this target: its hit points moved, or its save is still waited for. */
const targetChanged = (undo: unknown, tg: ActionCardTarget) =>
  tg.hpBefore !== tg.hpAfter || tg.save?.status === 'pending' || hpRecorded(undo, tg.tokenId);

/** Whether the record holds anything to give back beside hit points: a slot, an arrow, the turn's action. */
const spentSomething = (undo: unknown) =>
  typeof undo === 'object' && undo !== null
  && Object.entries(undo).some(([key, value]) => key !== 'mapId' && value !== undefined && value !== null && (Array.isArray(value) ? value.length > 0 : true));

export default function ActionCardMessage({ messageId, card }: { messageId: string; card: ActionCardView }) {
  const { t } = useTranslation();
  const name = useDisplayName();
  const { userRole, campaign } = useCampaign();
  const { user } = useAuth();
  // The characters of the card's own targets, as one string: another token that moves draws no card again.
  const characterIds = useGameStore((s) => card.targets.map((tg) => s.tokens[tg.tokenId]?.characterId ?? '').join());
  const { toast, showToast, hideToast } = useToast();
  const saves = useRollSave();
  const prompts = useAnswerPrompt();
  const { area, ...keptFocus } = useKeptFocus();
  const answers = useEffectPromptStore((s) => s.answers);
  const isGm = userRole === 'GM';
  const gmCard = isGm ? (card as ActionCard) : null;
  const undone = card.undoneAt !== undefined;
  const targets = card.targets as Target[];
  const perTarget = isGm && targets.length > 1;
  // A miss that spent nothing has nothing to take back.
  const undoable = gmCard !== null && (gmCard.targets.some((tg) => targetChanged(gmCard.undo, tg)) || spentSomething(gmCard.undo));

  const mine = new Set((campaign?.characters ?? []).filter((c) => c.userId === user?.id).map((c) => c.id));
  const targetCharacters = characterIds.split(',');

  const refused = (error: string | undefined) => showToast(t(actionErrorKey(error)), 'error');
  const waiting = pendingSaves(card);

  // Each button asks once: not again while its answer is on its way, nor
  // after it worked, until the card says so. Right after the card's buttons
  // change, a press meant for the one that stood there is dropped.
  const [asked, setAsked] = useState<ReadonlySet<string>>(new Set());
  const { left, strayed } = usePressGuard();
  const buttons = JSON.stringify([undone, waiting, targets.map((tg) => tg.undoneAt !== undefined)]);
  const buttonsWere = useRef(buttons);
  useLayoutEffect(() => {
    if (buttonsWere.current !== buttons) left('moved');
    buttonsWere.current = buttons;
  }, [left, buttons]);
  const ask = (key: string, send: () => Promise<{ ok: boolean; error?: string }>) => ({
    type: 'button' as const,
    'aria-disabled': asked.has(key) || undefined,
    onClick: async (event: MouseEvent) => {
      if (asked.has(key) || strayed(key, event)) return;
      setAsked((was) => new Set(was).add(key));
      const answer = await send();
      if (answer.ok) return;
      setAsked((was) => new Set([...was].filter((k) => k !== key)));
      refused(answer.error);
    },
  });

  const actor = name(card.actor.name, card.actor.maskedName);
  const header = cardHeader(t, card);

  const modeWord = card.mode === 'normal' ? null
    : card.mode === 'disadvantage' && card.disadvantageReason === 'long-range' ? t('actionCard.disadvantageLongRange')
    : t(`actionCard.${card.mode}`);

  const abilityName = (ability: ActionAbility) => t(`guidedCreation.ability.${ability}`);

  const attackLine = (attack: ActionAttackResult, gm: ActionCardTarget | null, key?: number) => (
    <Fragment key={key}>
      <p>
        {attack.d20s.length > 0 ? t('actionCard.attack', { total: attack.total, dice: attack.d20s.join(', ') }) : t('actionCard.attackTotal', { total: attack.total })}
        {' · '}
        <span className="font-medium">{attack.critical ? t('actionCard.critical') : attack.hit ? t('actionCard.hit') : t('actionCard.miss')}</span>
        {modeWord && <> · <span>{modeWord}</span></>}
        {gm && <> · <span title={t('actionCard.gmMarkTitle')}>{t('actionCard.gmMark')}</span> <span>{t('actionCard.againstAc', { ac: attack.numbers?.ac ?? gm.ac })}</span></>}
        {gm?.hitChance !== undefined && <> · <span>{t('actionCard.chance', { chance: Math.round((attack.numbers?.hitChance ?? gm.hitChance) * 100) })}</span></>}
      </p>
      {attack.critStoppedBy !== undefined && <p className="text-xs opacity-80">{t('actionCard.critStopped', { label: attack.critStoppedBy })}</p>}
      {/* With numbers of its own, the attack tells its armour class's items; else the target does, once. */}
      <Modifiers list={attack.numbers?.acModifiers} on="ac" />
      <Modifiers list={attack.numbers?.modifiers} />
    </Fragment>
  );

  /** "Mara: saved (17: 9, 14, advantage)"; the GM also reads the bonus, a player a monster's result alone. */
  const saveLine = (tg: Target, label: string) => {
    const save = tg.save;
    if (!save) return null;
    if (save.status === 'pending') return <p>{t('actionCard.saveWaiting', { name: label })}</p>;
    const result = save.success ? t('actionCard.saved') : t('actionCard.failed');
    const detail: string[] = [];
    if (save.d20s?.length) detail.push(save.d20s.join(', '));
    if (save.mode && save.mode !== 'normal') detail.push(t(`actionCard.${save.mode}`));
    if ('bonus' in save) detail.push(signed(save.bonus));
    if (save.total === undefined) return <p>{t('actionCard.saveResult', { name: label, result })}</p>;
    return <p>{t('actionCard.saveResultDetail', { name: label, result, detail: [String(save.total), detail.join(', ')].filter(Boolean).join(': ') })}</p>;
  };

  return (
    <div className="space-y-1 text-sm text-spirit-ink">
      <p className="font-semibold">{header}</p>
      {card.save && (
        <p>
          {t('actionCard.save', { ability: abilityName(card.save.ability), dc: card.save.dc })}
          {card.save.halfOnSave && <> · {t('actionCard.halfOnSave')}</>}
          {card.save.fullOnSave && <> · {t('actionCard.fullOnSave')}</>}
        </p>
      )}
      <Modifiers list={card.save?.modifiers} on="dc" />
      {card.damageRoll && card.damageRoll.length > 0 && <p>{t('actionCard.damageRoll', { parts: damageText(t, card.damageRoll) })}</p>}
      <Modifiers list={card.modifiers} />
      {card.spellEffect && <p>{spellEffectText(t, card.spellEffect)}</p>}
      {card.spellEffect?.until === 'turn' && <p>{t('actionCard.spellEffect.compareAgain')}</p>}
      {waiting > 0 && <p className="font-medium">{t('actionCard.waitingSaves', { count: waiting })}</p>}
      {targets.map((tg, at) => {
        const gm = asGm(tg);
        const label = name(tg.name, tg.maskedName);
        const targetUndone = tg.undoneAt !== undefined;
        const hp = 'hp' in tg ? tg.hp : gm && gm.hpMax > 0 ? { current: gm.hpAfter, max: gm.hpMax, temp: gm.temp } : undefined;
        const state = 'state' in tg ? tg.state : undefined;
        const dc = tg.concentrationCheckDc;
        const canRoll = dc !== undefined && !tg.concentrationRolledAt && !undone && !targetUndone && (isGm || mine.has(targetCharacters[at]));
        const yourSave = !isGm && !undone && !targetUndone && 'yourSave' in tg && tg.yourSave === true && tg.save?.status === 'pending';
        return (
          <div key={tg.tokenId} className="space-y-0.5">
            {tg.rays !== undefined && tg.rays > 1 && <p className="text-xs opacity-80">{t('actionCard.rays', { count: tg.rays })}</p>}
            {tg.attacks && tg.attacks.length > 0
              ? tg.attacks.map((attack, i) => attackLine(attack, gm, i))
              : tg.attack && attackLine(tg.attack, gm)}
            {!tg.attacks?.some((a) => a.numbers) && <Modifiers list={gm?.acModifiers} on="ac" />}
            <Modifiers list={notOnAttacks(tg)} />
            {saveLine(tg, label)}
            <Modifiers list={tg.save?.modifiers} on="save" />
            {gm?.save?.advantageReason === 'magic-resistance' && <p className="text-xs opacity-80">{t('actionCard.magicResistance')}</p>}
            {yourSave && tg.save && (
              <div role="group" aria-label={t('actionCard.saveGroup', { name: label, ability: abilityName(tg.save.ability), dc: tg.save.dc })} className="flex flex-wrap gap-1.5">
                <SaveModeButtons disabled={saves.isRolling(messageId, tg.tokenId)} onRoll={(mode, event) => void saves.roll(messageId, tg.tokenId, mode, event)} />
              </div>
            )}
            {tg.damage && tg.damage.length > 0 && <p>{t('actionCard.damage', { parts: damageText(t, tg.damage) })}</p>}
            {tg.conditions?.map((c, i) => <p key={i} className="wrap-break-word">{conditionText(t, c)}</p>)}
            {tg.healing !== undefined && <p>{t('actionCard.healing', { amount: tg.healing })}</p>}
            {tg.temporaryHealing !== undefined && <p>{t('actionCard.temporaryHealing', { amount: tg.temporaryHealing })}</p>}
            {tg.boon && <p>{t(tg.boon === 'given' ? 'actionCard.spellEffect.given' : 'actionCard.spellEffect.table', { name: label })}</p>}
            {hp ? (
              <p>{hp.temp ? t('actionCard.targetHpTemp', { name: label, current: hp.current, max: hp.max, temp: hp.temp }) : t('actionCard.targetHp', { name: label, current: hp.current, max: hp.max })}</p>
            ) : state ? (
              <p>{t('actionCard.targetState', { name: label, state: t(`actionCard.states.${state}`) })}</p>
            ) : null}
            {gm && gm.hpMax > 0 && gm.hpBefore !== gm.hpAfter && <p className="text-xs opacity-80"><span title={t('actionCard.gmMarkTitle')}>{t('actionCard.gmMark')}</span> <span>{t('actionCard.hpChange', { before: gm.hpBefore, after: gm.hpAfter })}</span></p>}
            {targetUndone && !undone && <p className="text-xs italic">{t('actionCard.targetUndone', { name: label })}</p>}
            {canRoll && (
              <button {...ask(`concentration ${tg.tokenId}`, () => actionsService.concentration(messageId, tg.tokenId))} className={BUTTON}>
                {t('actionCard.concentration', { dc })}
              </button>
            )}
            {perTarget && gm && targetChanged(gmCard?.undo, gm) && !undone && !targetUndone && (
              <button {...ask(`undo ${tg.tokenId}`, () => actionsService.undoTarget(messageId, tg.tokenId))} className={BUTTON} aria-label={t('actionCard.undoTarget', { name: label })}>
                {t('actionCard.undo')}
              </button>
            )}
          </div>
        );
      })}
      {card.selfHealing !== undefined && <p>{t('actionCard.selfHealing', { name: actor, amount: card.selfHealing })}</p>}
      {card.itemHealing?.map((h, i) => <p key={i} className="wrap-break-word">{itemHealingText(t, actor, h)}</p>)}
      {card.ridersUnused && card.ridersUnused.length > 0 && <p className="text-xs opacity-80">{t('actionCard.ridersUnused', { names: card.ridersUnused.join(', ') })}</p>}
      {card.itemOptionsUnused?.map((o) => <p key={o.key} className={DETAIL}>{unusedOptionText(t, o)}</p>)}
      {gmCard?.gmItemOptionsUnused?.map((o) => <p key={o.key} className={DETAIL}>{t('actionCard.gmOnly', { text: unusedOptionText(t, o) })}</p>)}
      {card.notes?.map((note, i) => <p key={i} className="wrap-break-word">{note}</p>)}
      {gmCard?.gmNotes?.map((note, i) => <p key={i} className="wrap-break-word">{t('actionCard.gmOnly', { text: note })}</p>)}
      {card.byTable && <p>{card.byTable.kind === 'preserve-life' ? t('actionCard.byTable.preserveLife', { pool: card.byTable.pool }) : t('actionCard.byTable.spell')}</p>}
      {gmCard?.extraText && <p className="text-xs opacity-80">{gmCard.extraText}</p>}
      {card.extraText && !gmCard && <p className="text-xs opacity-80">{(card as PlayerActionCard).extraText}</p>}
      {card.prompts && card.prompts.length > 0 && (
        <div ref={area} tabIndex={-1} className="space-y-1.5 rounded-sm focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand" {...keptFocus}>
          {card.prompts.map((prompt) => {
            const standing = promptStanding(prompt, answers[promptKey(messageId, prompt.id)], undone);
            const outcome = promptOutcomeText(t, prompt.itemName, standing);
            if (outcome) return <p key={prompt.id} className={DETAIL}>{outcome}</p>;
            // A player is sent only the questions of their own characters.
            if (userRole !== 'GM' && userRole !== 'PLAYER') return null;
            return <EffectQuestion key={prompt.id} messageId={messageId} prompt={prompt} onAnswer={(use, event) => void prompts.press(messageId, prompt, use, event)} />;
          })}
        </div>
      )}
      {undone ? (
        <p className="text-xs italic">{gmCard?.undoPartialByItems ? t('actionCard.undonePartialByItems') : card.undoPartial ? t('actionCard.undonePartial') : t('actionCard.undone')}</p>
      ) : (
        isGm && (
          <div className="flex flex-wrap gap-1.5">
            {waiting > 0 && <button {...ask(`rest ${waiting}`, () => actionsService.saveRemaining(messageId))} className={BUTTON}>{t('actionCard.rollTheRest')}</button>}
            {undoable && <button {...ask('undo', () => actionsService.undo(messageId))} className={BUTTON}>{perTarget ? t('actionCard.undoAll') : t('actionCard.undo')}</button>}
          </div>
        )
      )}
      <Toast message={toast.message} type={toast.type} show={toast.show} onClose={hideToast} />
      {saves.toastElement}
      {prompts.toastElement}
    </div>
  );
}

/** A concentration roll's own small line. */
export function ConcentrationLine({ card }: { card: ConcentrationCard }) {
  const { t } = useTranslation();
  const name = useDisplayName();
  return (
    <>
      {t('actionCard.concentrationLine', {
        name: name(card.name, card.maskedName),
        dc: card.dc,
        total: card.total,
        result: card.kept ? t('actionCard.keeps') : t('actionCard.loses'),
      })}
      {card.mode && card.mode !== 'normal' && <> · {t(`actionCard.${card.mode}`)}</>}
      {card.modifiers?.map((m, i) => <Fragment key={i}> · {modifierText(t, m)}</Fragment>)}
    </>
  );
}

/** A recharge roll's own small line ("Dragon: recharge of Fire Breath (5–6): 6, recharged"). */
export function RechargeLine({ card }: { card: RechargeCard }) {
  const { t } = useTranslation();
  const name = useDisplayName();
  return (
    <>
      {t('actionCard.rechargeLine', {
        name: name(card.name, card.maskedName),
        action: card.actionName,
        range: card.min < 6 ? `${card.min}–6` : '6',
        d6: card.d6,
        result: card.recharged ? t('actionCard.recharged') : t('actionCard.stillSpent'),
      })}
    </>
  );
}

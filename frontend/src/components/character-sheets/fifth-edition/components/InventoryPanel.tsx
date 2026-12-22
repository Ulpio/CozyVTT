/**
 * The 5E sheet's inventory: four body slots over a backpack grid.
 *
 * The slots say what the character holds, wears and shoots; the grid holds
 * the rest. Clicking an item opens its detail with what the viewer may do
 * (equip, stow, open a pack) and dragging an item to a slot or back does the
 * same. Every change is sent to the server, which holds the hand rules, the
 * AC and the fight's costs; its refusal is shown here as it comes, and so is
 * what an equip leaves to know: the items put away to make room, and that an
 * item still has to be attuned to.
 *
 * An item given from the campaign library shows the library's icon, rarity,
 * effect sentences and charges left, goes in the body slots its kind allows
 * and, when it needs it, can be attuned. One the library no longer has keeps
 * its stored name and says so. A compendium magic item goes in the body slot
 * its name says and carries on itself whether it needs attunement, since
 * players do not read magic item entries.
 */

import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Coins } from 'lucide-react';
import { useOptionalWebSocket } from '@/contexts/WebSocketContext';
import { useCombatState } from '@/stores/gameStore';
import { useCampaignItems, type CampaignItemLookup } from '@/hooks/useCampaignItems';
import { slotsForKind } from '@/utils/itemEffects';
import { describeEffect, rarityLabel } from '@/utils/itemEffectText';
import { carryingCapacity } from '@/utils/rules/fifthEdition';
import { itemCategory } from '@/utils/itemIcons';
import { wornSlotsForSlug, type InventorySlot } from '@/utils/inventory';
import { serverText } from '@/utils/serverText';
import { kilograms } from '@/utils/weightUnit';
import type { FifthEditionInventoryItem as InventoryItem, FifthEditionCurrency as Currency } from '@/types/game-systems';
import ItemIcon from './ItemIcon';
import UseConsumable from './UseConsumable';
import type { CharacterHpInfo } from '@/utils/characterHp';

interface InventoryPanelProps {
  characterId: string;
  /** The character's campaign, where its library items live; without one they show as plain items. */
  campaignId?: string | null;
  inventory?: InventoryItem[];
  currency?: Currency;
  strengthScore?: number;
  ammoToRecover?: Record<string, number>;
  detailLevel?: 'FAITHFUL' | 'FLEXIBLE';
  /** The viewer is the character's owner or the GM: only they get the actions. */
  canAct?: boolean;
  /** The character's hit points, for a consumable that heals. */
  hp?: CharacterHpInfo | null;
  /** A consumable was picked to use: whoever shows the sheet leaves it for the map. */
  onUse?: () => void;
}

const DRAG_TYPE = 'text/plain';

const isPack = (item: InventoryItem) => /^pacote-/.test(item.compendiumRef?.slug ?? '') || /^pacote\b/i.test(item.name.trim());

const BULLSEYE = /furta[\s-]?fogo|bullseye/i;

/** The slots worth offering for an item; the server is the authority and refuses the rest. */
function slotsFor(item: InventoryItem): InventorySlot[] {
  const worn = wornSlotsForSlug(item.compendiumRef?.slug);
  if (worn.length > 0) return worn;
  switch (itemCategory(item)) {
    case 'meleeWeapon':
    case 'rangedWeapon':
      // The item's own text says two-handed (the action bar reads it the same way); the server puts a two-hander dropped on a hand in both.
      return /duas m[aã]os|two-handed/i.test(item.notes ?? '') ? ['both'] : ['main', 'off', 'both'];
    case 'shield':
      return ['off'];
    case 'armor':
      return ['armor'];
    case 'ammo':
      return ['ammo'];
    case 'light':
      // A torch, candle or lamp goes in a hand; the bullseye lantern throws a cone the table has no light for, and the server refuses it.
      return BULLSEYE.test(`${item.compendiumRef?.slug ?? ''} ${item.name}`) ? [] : ['main', 'off'];
    default:
      return item.equippable ? ['main', 'off'] : [];
  }
}

type HandSlot = 'main' | 'off' | 'armor' | 'ammo';
const WORN_SLOTS = ['head', 'neck', 'cloak', 'hands', 'feet', 'waist', 'ring1', 'ring2'] as const;
type WornSlot = (typeof WORN_SLOTS)[number];

export function InventoryPanel({ characterId, campaignId, inventory = [], currency, strengthScore, ammoToRecover, detailLevel, canAct = false, hp, onUse }: InventoryPanelProps) {
  const { t, i18n } = useTranslation();
  const socket = useOptionalWebSocket()?.socket;
  const inFight = useCombatState().active;
  const faithful = detailLevel !== 'FLEXIBLE';
  const [openId, setOpenId] = useState<string | null>(null);
  const [report, setReport] = useState<{ text: string; inDetail: boolean; refusal: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const number = (n: number) => n.toLocaleString(i18n.language, { maximumFractionDigits: 2 });
  const mayAct = canAct && !!socket;
  const libraryItems = useCampaignItems(campaignId, inventory.map((i) => i.campaignItemId));
  const libraryOf = (item: InventoryItem): CampaignItemLookup | undefined => (item.campaignItemId ? libraryItems[item.campaignItemId] : undefined);
  const iconOf = (item: InventoryItem): string | null | undefined => {
    const found = libraryOf(item);
    return found && found !== 'removed' ? found.icon : undefined;
  };

  const inSlot = (slot: HandSlot | WornSlot) =>
    inventory.find((i) => i.slot === slot || (i.slot === 'both' && (slot === 'main' || slot === 'off')));
  const showWorn = inventory.some((i) => i.campaignItemId || wornSlotsForSlug(i.compendiumRef?.slug).length > 0 || (WORN_SLOTS as readonly string[]).includes(i.slot ?? ''));
  const backpack = inventory.filter((i) => i.slot === undefined);
  const opened = inventory.find((i) => i.id !== undefined && i.id === openId);

  /**
   * Whether an item is attuned as the library stands now: a copy left attuned
   * to an item that no longer needs it is not.
   */
  const isAttuned = (item: InventoryItem): boolean => {
    const found = libraryOf(item);
    return !!item.attuned && !(found && found !== 'removed' && !found.requiresAttunement);
  };
  /** Whether an item needs attunement it does not have. A library item needs it if the library says so now. */
  const lacksAttunement = (item: InventoryItem): boolean => {
    const found = libraryOf(item);
    return !item.attuned && !!(found && found !== 'removed' ? found.requiresAttunement : item.requiresAttunement);
  };

  // One request at a time: a second click or drop before the answer would send it twice.
  const run = async (
    send: () => Promise<{ ok: boolean; error?: string; acUnknown?: boolean; stowed?: string[] }>,
    closeOnDone: boolean,
    inDetail = true,
    /** An item that has just been equipped and is not attuned: it is shown, with the way to attune it. */
    toAttune?: string,
  ) => {
    if (pending.current || !socket) return;
    pending.current = true;
    setBusy(true);
    setReport(null);
    try {
      const answer = await send();
      if (!answer.ok) {
        setReport({ text: answer.error === undefined ? t('inventoryPanel.failed') : serverText(answer.error), inDetail, refusal: true });
        return;
      }
      const told = [
        answer.acUnknown && t('inventoryPanel.acUnknown'),
        answer.stowed?.length && t('inventoryPanel.stowed', { names: answer.stowed.join(', ') }),
        toAttune && t('inventoryPanel.attuneToo'),
      ].filter(Boolean);
      if (told.length > 0) setReport({ text: told.join(' '), inDetail: true, refusal: false });
      if (toAttune) setOpenId(toAttune);
      else if (closeOnDone && !answer.acUnknown) setOpenId(null);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const equip = (itemId: string, slot: InventorySlot | null, inDetail = true) => {
    const item = inventory.find((i) => i.id === itemId);
    return run(() => socket!.equipItem({ characterId, itemId, slot }), true, inDetail, slot !== null && item && lacksAttunement(item) ? itemId : undefined);
  };
  const attune = (itemId: string, attuned: boolean) => run(() => socket!.attuneItem({ characterId, itemId, attuned }), false);
  const openPack = (itemId: string) => run(() => socket!.openPack({ characterId, itemId }), true);
  const recover = () => run(() => socket!.recoverAmmo({ characterId }), false, false);

  const dropOn = (slot: InventorySlot | null) => (e: React.DragEvent) => {
    if (!mayAct) return;
    e.preventDefault();
    const itemId = e.dataTransfer.getData(DRAG_TYPE);
    if (itemId) void equip(itemId, slot, false);
  };
  const allowDrop = (e: React.DragEvent) => {
    if (mayAct) e.preventDefault();
  };
  const draggable = (item: InventoryItem) =>
    mayAct && item.id
      ? {
          draggable: true,
          onDragStart: (e: React.DragEvent) => {
            e.dataTransfer.setData(DRAG_TYPE, item.id as string);
            e.dataTransfer.effectAllowed = 'move';
          },
        }
      : {};

  const select = (item: InventoryItem) => { setReport(null); setOpenId((current) => (current === item.id ? null : (item.id ?? null))); };

  const toRecover = Object.values(ammoToRecover ?? {}).filter((n) => n > 0);
  const recoverTotal = toRecover.reduce((a, b) => a + b, 0);
  const recoverHalf = toRecover.reduce((a, b) => a + Math.floor(b / 2), 0);
  const showRecover = mayAct && faithful && !inFight && recoverTotal > 0;

  const totalLb = inventory.reduce((sum, i) => sum + (i.weight ?? 0) * (i.quantity ?? 1), 0);
  // A copy left attuned to a library item that no longer needs it takes none of the three.
  const attunedCount = inventory.filter(isAttuned).length;
  const openedLibrary = opened ? libraryOf(opened) : undefined;
  const openedFromLibrary = openedLibrary && openedLibrary !== 'removed' ? openedLibrary : undefined;
  // A library item goes where its kind is worn; the server checks it again.
  const offered = opened ? (openedFromLibrary ? (slotsForKind(openedFromLibrary.kind) as InventorySlot[]) : slotsFor(opened)) : [];
  const detailActions = opened && mayAct ? offered.filter((s) => s !== opened.slot) : [];
  // What is worn is used from the action bar; a consumable has its button here.
  const usedFromBar = !!opened && opened.slot !== undefined && !lacksAttunement(opened)
    && !!openedFromLibrary && openedFromLibrary.kind !== 'consumable' && openedFromLibrary.effects.some((e) => e.when.on === 'use' || e.do.do === 'grantSpell');
  // An attuned item can always end it.
  const needsAttunement = !!opened && (!!opened.attuned || lacksAttunement(opened));

  const tile = 'relative flex shrink-0 items-center justify-center rounded-md border border-[#5a5040] bg-[#2f2a22]';
  const spoken = (item: InventoryItem) => (isAttuned(item) ? t('inventoryPanel.attunedItem', { name: item.name }) : item.name);
  const attunedMark = (item: InventoryItem) =>
    isAttuned(item) && <span className="text-xs font-medium text-spirit-ink">{t('inventoryPanel.attuned')}</span>;
  const reportLine = report && (
    <p
      role={report.refusal ? 'alert' : 'status'}
      className={`rounded-sm border px-3 py-2 text-sm ${report.refusal ? 'border-danger/30 bg-danger/10 text-danger-ink' : 'border-moss-green/30 bg-moss-green/10 text-ink'}`}
    >
      {report.text}
    </p>
  );
  const slotBox = (key: HandSlot | WornSlot) => {
    const item = inSlot(key);
    const dim = item?.slot === 'both' && key === 'off';
    return (
      <div key={key} role="group" aria-label={t(`inventoryPanel.slots.${key}`)} onDragOver={allowDrop} onDrop={dropOn(key)} className="flex w-20 flex-col items-center gap-1 text-center">
        <span className="text-xs text-ink-secondary">{t(`inventoryPanel.slots.${key}`)}</span>
        {item ? (
          <button type="button" aria-label={spoken(item)} onClick={() => select(item)} {...draggable(item)} className={`${tile} h-16 w-16 ${dim ? 'opacity-50' : ''}`}>
            <ItemIcon item={item} icon={iconOf(item)} size={64} />
            {(item.quantity ?? 1) > 1 && <span className="absolute bottom-0.5 right-1 text-xs font-bold text-[#e8dcc0]">{item.quantity}</span>}
          </button>
        ) : (
          <span className={`${tile} h-16 w-16 border-dashed opacity-60`} />
        )}
        <span className="line-clamp-2 w-full text-xs text-ink wrap-break-word">{item ? item.name : t('inventoryPanel.empty')}</span>
        {item && attunedMark(item)}
        {item && lacksAttunement(item) && <span className="text-xs font-medium text-accent-ink">{t('inventoryPanel.notAttuned')}</span>}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-center gap-3 rounded-lg border border-ink/10 bg-ink/5 p-3">
        {slotBox('main')}
        {slotBox('off')}
        {slotBox('armor')}
        <div className="flex flex-col items-center gap-1">
          {slotBox('ammo')}
          {showRecover && (
            <button type="button" disabled={busy} onClick={() => void recover()} className="max-w-40 rounded-cozy border border-moss-green/30 px-2 py-1 text-xs text-ink-muted hover:bg-moss-green/10">
              {t('inventoryPanel.recover', { half: recoverHalf, total: recoverTotal })}
            </button>
          )}
        </div>
      </div>

      {showWorn && (
        <div role="group" aria-label={t('inventoryPanel.worn')} className="flex flex-wrap justify-center gap-3 rounded-lg border border-ink/10 bg-ink/5 p-3">
          {WORN_SLOTS.map((key) => slotBox(key))}
        </div>
      )}

      {!report?.inDetail && reportLine}

      <div role="group" aria-label={t('inventoryPanel.backpack')} onDragOver={allowDrop} onDrop={dropOn(null)} className="rounded-lg border border-ink/10 bg-ink/5 p-3">
        <h4 className="mb-2 font-semibold text-ink">{t('inventoryPanel.backpack')}</h4>
        {backpack.length === 0 ? (
          <p className="text-sm text-ink-muted">{t('inventoryPanel.emptyBackpack')}</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {backpack.map((item, index) => (
              <button key={item.id ?? index} type="button" aria-label={spoken(item)} title={item.name} onClick={() => select(item)} {...draggable(item)} className="flex w-20 flex-col items-center gap-1 text-center">
                <span className={`${tile} h-16 w-16`}>
                  <ItemIcon item={item} icon={iconOf(item)} size={64} />
                  {(item.quantity ?? 1) > 1 && <span className="absolute bottom-0.5 right-1 text-xs font-bold text-[#e8dcc0]">{item.quantity}</span>}
                </span>
                <span className="line-clamp-2 w-full text-xs text-ink wrap-break-word">{item.name}</span>
                {attunedMark(item)}
                {lacksAttunement(item) && <span className="text-xs text-ink-secondary">{t('inventoryPanel.needsAttunement')}</span>}
              </button>
            ))}
          </div>
        )}
        {faithful && strengthScore != null && (
          <div className="mt-3">
            <p className="text-xs text-ink-secondary">
              {t('inventoryPanel.load', { total: number(kilograms(totalLb)), capacity: number(kilograms(carryingCapacity(strengthScore).carry)) })}
            </p>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-ink/15">
              <div className="h-full bg-moss-green" style={{ width: `${Math.min(100, (totalLb / Math.max(1, carryingCapacity(strengthScore).carry)) * 100)}%` }} />
            </div>
          </div>
        )}
      </div>

      {/* Where the item's own panel was, which closes when the change is made. */}
      {!opened && report?.inDetail && reportLine}

      {opened && (
        <div className="space-y-2 rounded-lg border border-ink/20 bg-paper p-3">
          <div className="flex items-center gap-2">
            <ItemIcon item={opened} icon={iconOf(opened)} size={40} />
            <span className="font-semibold text-ink">{t('inventoryPanel.quantity', { count: opened.quantity ?? 1, name: opened.name })}</span>
            <button type="button" onClick={() => { setReport(null); setOpenId(null); }} className="ml-auto text-sm text-ink-muted hover:text-ink">{t('inventoryPanel.close')}</button>
          </div>
          {faithful && opened.weight != null && <p className="text-sm text-ink-secondary">{t('inventoryPanel.weight', { kg: number(kilograms(opened.weight * (opened.quantity ?? 1))) })}</p>}
          {openedLibrary === 'removed' && <p className="text-sm italic text-ink-muted">{t('inventoryPanel.libraryRemoved')}</p>}
          {openedFromLibrary && (
            <div className="space-y-1">
              <p className="text-xs font-medium text-spirit-ink">{rarityLabel(openedFromLibrary.rarity, t)}</p>
              {openedFromLibrary.effects.length > 0 && (
                <ul className="space-y-1 text-sm text-ink">
                  {openedFromLibrary.effects.map((effect) => (
                    <li key={effect.id}>
                      <span>{describeEffect(effect, t)}</span>
                      {effect.limit.kind === 'charges' && (
                        <span className="ml-2 text-xs font-semibold text-brand-ink">
                          {t('inventoryPanel.charges', {
                            left: Math.max(0, effect.limit.max - (opened.effectUses?.[effect.id] ?? 0)),
                            max: effect.limit.max,
                          })}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {opened.notes && <p className="text-sm text-ink-muted">{opened.notes}</p>}
          {opened.slot === undefined && lacksAttunement(opened) && <p className="text-sm text-ink-secondary">{t('inventoryPanel.attuneToo')}</p>}
          {mayAct && usedFromBar && <p className="text-sm text-ink-secondary">{t('inventoryPanel.whereUsed')}</p>}
          {report?.inDetail && reportLine}
          {mayAct && (
            <div role="group" aria-label={t('inventoryPanel.itemActions')} className="flex flex-wrap gap-2">
              {openedFromLibrary?.kind === 'consumable' && openedFromLibrary.effects.some((e) => e.when.on === 'use' || e.do.do === 'grantSpell') && (
                <UseConsumable characterId={characterId} campaignId={campaignId} item={opened} hp={hp} onUse={onUse} />
              )}
              {detailActions.map((slot) => (
                <button key={slot} type="button" disabled={busy} onClick={() => void equip(opened.id as string, slot)} className="min-h-9 rounded-cozy border border-moss-green/30 px-3 text-sm text-ink hover:bg-moss-green/10">
                  {t(`inventoryPanel.actions.${slot}`)}
                </button>
              ))}
              {opened.slot !== undefined && (
                <button type="button" disabled={busy} onClick={() => void equip(opened.id as string, null)} className="min-h-9 rounded-cozy border border-moss-green/30 px-3 text-sm text-ink hover:bg-moss-green/10">
                  {t('inventoryPanel.actions.stow')}
                </button>
              )}
              {needsAttunement && (
                <button type="button" aria-pressed={!!opened.attuned} disabled={busy} onClick={() => void attune(opened.id as string, !opened.attuned)} className="min-h-9 rounded-cozy border border-spirit/30 px-3 text-sm text-spirit-ink hover:bg-spirit/10">
                  {t(opened.attuned ? 'inventoryPanel.endAttunement' : 'inventoryPanel.attune')}
                </button>
              )}
              {isPack(opened) && (
                <button type="button" disabled={busy} onClick={() => void openPack(opened.id as string)} className="min-h-9 rounded-cozy border border-moss-green/30 px-3 text-sm text-ink hover:bg-moss-green/10">
                  {t('inventoryPanel.actions.openPack')}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {attunedCount > 0 && <p className="text-sm text-spirit-ink">{t('inventoryPanel.attunement', { used: attunedCount })}</p>}

      {currency && (
        <div className="rounded-lg border-2 border-ink/20 bg-ink/10 p-4">
          <div className="mb-3 flex items-center space-x-2">
            <Coins className="h-5 w-5 text-ink-secondary" />
            <h4 className="font-semibold text-ink">{t('inventoryPanel.currency')}</h4>
          </div>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            {(['pp', 'gp', 'ep', 'sp', 'cp'] as const).map((coin) => (
              <div key={coin} className="text-center">
                <div className="mb-1 text-xs text-ink-muted">{t(`inventoryPanel.coinShort.${coin}`)}</div>
                <div className="text-lg font-bold text-ink">{currency[coin]}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default InventoryPanel;

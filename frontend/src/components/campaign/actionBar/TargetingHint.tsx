// ============================================
// What a picked action waits for, with Cancel: "Choose a target", the count
// of a several-target pick ("2 of 3") and an area's aim, with Confirm for
// what is not sent by a click alone (several targets, an area aimed by a tap,
// and a spell with no target whose item effects can be chosen). Shown in the
// action bar (`variant="bar"`) and over the map while the bar is not on screen
// (the compact layout, `variant="sheet"`). A bar open over the map there, for
// its item effects, sends to the map (`onToMap`) for the target. Move first
// keeps the action, with what was ticked, while its token walks into range.
// ============================================

import { useTranslation } from 'react-i18next';
import { useCampaign } from '@/contexts/CampaignContext';
import { useActionStore, confirmsOnly, targetsNeeded } from '@/stores/actionStore';
import { useGameStore } from '@/stores/gameStore';
import { placeActionArea } from '@/utils/areaGeometry';
import { areaMapOf, centredOnCaster } from '@/utils/actionTargeting';
import Button from '@/components/ui/Button';

interface TargetingHintProps {
  /** In the bar, an area is placed with a click; in the compact layout, a tap aims it and Confirm casts. */
  variant?: 'bar' | 'sheet';
  /** Given where the bar covers the map: the target is picked after it is left. */
  onToMap?: () => void;
}

export default function TargetingHint({ variant = 'sheet', onToMap }: TargetingHintProps) {
  const { t } = useTranslation();
  const { currentMap } = useCampaign();
  const pending = useActionStore((s) => s.pending);
  const actor = useGameStore((s) => (pending ? s.tokens[pending.actorTokenId] : undefined));
  if (!pending) return null;

  const { option } = pending;
  const targeting = option.targeting;
  const count = targetsNeeded(pending);

  let label: string;
  let ready = false;
  let outOfRange = false;
  if (targeting?.kind === 'multi') {
    label = targeting.distinct ? t('actionBar.targeting.pickTargets', { name: option.name, count }) : t('actionBar.targeting.pickRays', { name: option.name });
    ready = targeting.distinct ? pending.picked.length > 0 : pending.picked.length === count;
  } else if (targeting?.kind === 'area') {
    label = centredOnCaster(option)
      ? t('actionBar.targeting.aroundCaster', { name: option.name })
      : t(variant === 'bar' ? 'actionBar.targeting.aimArea' : 'actionBar.targeting.aimAreaTouch', { name: option.name });
    // Out of range only where it can be measured here; the server measures again.
    if (pending.area && actor && currentMap) outOfRange = !placeActionArea(actor, targeting, pending.area, areaMapOf(currentMap)).inRange;
    ready = pending.area !== null && !outOfRange;
  } else if (confirmsOnly(option)) {
    label = t('actionBar.targeting.chooseItems', { name: option.name });
    ready = true;
  } else {
    label = t('actionBar.chooseTarget', { name: option.name });
  }
  const confirms = targeting?.kind === 'multi' || targeting?.kind === 'area' || confirmsOnly(option);

  const toMap = onToMap && !confirmsOnly(option) && !centredOnCaster(option) ? onToMap : undefined;
  if (toMap) label = t('actionBar.targeting.thenMap', { name: option.name });
  const moves = !toMap && !confirmsOnly(option);

  const body = pending.moving ? (
    <>
      <span>{t('actionBar.targeting.moving', { name: option.name })}</span>
      <Button size="sm" onClick={() => useActionStore.getState().pickAgain()}>{t('actionBar.targeting.pickAgain')}</Button>
      <Button size="sm" variant="ghost" onClick={() => useActionStore.getState().cancel()}>{t('actionBar.cancel')}</Button>
    </>
  ) : (
    <>
      <span>{label}</span>
      {targeting?.kind === 'multi' && <span className="font-semibold tabular-nums">{t('actionBar.targeting.pickCount', { picked: pending.picked.length, count })}</span>}
      {outOfRange && <span className="font-semibold text-danger-ink">{t('actionBar.targeting.outOfRange')}</span>}
      {toMap && <Button size="sm" onClick={toMap}>{t('actionBar.targeting.toMap')}</Button>}
      {confirms && !toMap && (
        <Button size="sm" disabled={!ready} onClick={() => void useActionStore.getState().confirmPending()}>{t('actionBar.targeting.confirm')}</Button>
      )}
      {moves && <Button size="sm" variant="ghost" onClick={() => useActionStore.getState().moveFirst()}>{t('actionBar.targeting.moveFirst')}</Button>}
      <Button size="sm" variant="ghost" onClick={() => useActionStore.getState().cancel()}>{t('actionBar.cancel')}</Button>
    </>
  );

  if (variant === 'bar') {
    return <div role="status" className="flex flex-wrap items-center gap-3 text-sm text-brand-ink">{body}</div>;
  }
  return (
    <div role="status" className="flex shrink-0 flex-wrap items-center justify-center gap-3 border-t border-brand/20 bg-parchment px-3 py-1.5 text-sm text-brand-ink">
      {body}
    </div>
  );
}

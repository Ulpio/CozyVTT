/**
 * What the library items a 5e character wears and the spells held on it (Mage
 * Armor, Shield of Faith) change on its sheet, as the server works it out (GET /api/characters/:id/effective).
 *
 * Gives a lookup: the change to a field of the sheet beside the value stored
 * there, or undefined where both leave it alone. It is asked for when a sheet
 * with either is shown, again when the character is updated, when the caster of
 * such a spell is (its own sheet says whether the spell still holds),
 * when an item it wears changes in the library and when the connection comes
 * back to the campaign. Until the first answer, and after one that failed, the
 * lookup finds nothing and the sheet shows its stored values. While a later
 * answer is on its way the last one stands, for the fields whose stored value
 * is still the one it started from.
 *
 * Two views of one character that ask at once share the request.
 *
 * A condition marked only on a token is not known here: the route reads the
 * sheet alone.
 */

import { useEffect, useMemo, useReducer, useState } from 'react';
import { useOptionalWebSocket } from '@/contexts/WebSocketContext';
import { api } from '@/services/api';
import type { Character } from '@/types';
import type { CampaignItemChanged, EffectiveChange, EffectiveRollMode, EffectiveSheet } from '@/types/campaignItems';
import type { FifthEditionCharacterData } from '@/types/game-systems';

/** The change to `field`, from its `stored` value; undefined when it is as stored. */
export interface ChangeOf {
  (field: string, stored: number): EffectiveChange | undefined;
  /** The first answer is on its way: what the lookup leaves alone may still change. */
  loading?: boolean;
  /** The advantage and disadvantage items give on a save or a skill (`savingThrows.dexterity`). */
  modesOf?: (field: string) => EffectiveRollMode[];
}

const listOf = (ids: string[]) => [...new Set(ids)].sort().join(',');

/** The library ids of what the character wears; an item in the backpack does nothing. */
function wornLibraryIds(character: Character): string {
  const inventory = (character.data as Partial<FifthEditionCharacterData> | null)?.inventory;
  if (!character.campaignId || !Array.isArray(inventory)) return '';
  return listOf(inventory.flatMap((i) => (i?.slot !== undefined && i.campaignItemId ? [i.campaignItemId] : [])));
}

/** Who cast the helping spells (Mage Armor, Bless) on the character's sheet. */
function casterIds(character: Character): string {
  const on = (character.data as Partial<FifthEditionCharacterData> | null)?.spellEffects;
  return character.campaignId && Array.isArray(on) ? listOf(on.map((c) => c.casterId)) : '';
}

/** What may change the sheet's numbers, as one string; empty when nothing does. */
function sourcesOf(character: Character): string {
  const [worn, casters] = [wornLibraryIds(character), casterIds(character)];
  return worn || casters ? `${worn}|${casters}` : '';
}

/** The requests out, by what they were asked for. */
const inflight = new Map<string, Promise<EffectiveSheet>>();

function ask(id: string, version: string): Promise<EffectiveSheet> {
  const key = `${id}|${version}`;
  const out = inflight.get(key);
  if (out) return out;
  const asked: Promise<EffectiveSheet> = api.getEffectiveSheet(id).finally(() => {
    if (inflight.get(key) === asked) inflight.delete(key);
  });
  inflight.set(key, asked);
  return asked;
}

/** An answer already on its way may be from before an item changed: the next to ask starts anew. */
function forget(id: string) {
  for (const key of inflight.keys()) if (key.startsWith(`${id}|`)) inflight.delete(key);
}

const versionOf = (character: Character, worn: string, joinedEpoch: number | undefined) => `${character.updatedAt}|${worn}|${joinedEpoch ?? ''}`;

/** The same lookup read once, for a list of characters no hook can follow; an answer that fails changes nothing. */
export async function readEffectiveSheet(character: Character, joinedEpoch?: number): Promise<ChangeOf> {
  const worn = sourcesOf(character);
  if (!worn) return () => undefined;
  const changes = await ask(character.id, versionOf(character, worn, joinedEpoch)).then((sheet) => sheet.changes, () => []);
  return (field, stored) => {
    const change = changes.find((c) => c.field === field);
    return change && change.to !== stored ? { ...change, from: stored } : undefined;
  };
}

/** For a character, or for none while there is no sheet to read. */
export function useEffectiveSheet(character: Character | null): ChangeOf {
  const ws = useOptionalWebSocket();
  const socket = ws?.socket;
  const joinedEpoch = ws?.joinedEpoch;
  const [changesElsewhere, changedElsewhere] = useReducer((n: number) => n + 1, 0);
  const [answer, setAnswer] = useState<{ id: string; key: string; changes: EffectiveChange[]; rollModes: EffectiveRollMode[] } | null>(null);
  const id = character?.id ?? '';
  const items = character ? wornLibraryIds(character) : '';
  const casters = character ? casterIds(character) : '';
  const worn = character ? sourcesOf(character) : '';
  const version = character ? versionOf(character, worn, joinedEpoch) : '';
  const key = `${id}|${version}|${changesElsewhere}`;

  useEffect(() => {
    if (!worn) return;
    let live = true;
    ask(id, version)
      .then(({ changes, rollModes = [] }) => { if (live) setAnswer({ id, key, changes, rollModes }); })
      .catch(() => { if (live) setAnswer({ id, key, changes: [], rollModes: [] }); });
    return () => { live = false; };
  }, [id, worn, version, key]);

  useEffect(() => {
    if (!socket || !worn) return;
    const again = () => {
      forget(id);
      changedElsewhere();
    };
    const onChanged = ({ campaignItemId }: CampaignItemChanged) => { if (items.split(',').includes(campaignItemId)) again(); };
    // The character's own update brings a new sheet, and so a new version.
    const onCaster = (data: { characterId?: string }) => {
      if (data?.characterId && data.characterId !== id && casters.split(',').includes(data.characterId)) again();
    };
    socket.on('campaign.item.changed', onChanged);
    socket.on('character.updated', onCaster);
    return () => {
      socket.off('campaign.item.changed', onChanged);
      socket.off('character.updated', onCaster);
    };
  }, [socket, worn, items, casters, id]);

  const loading = worn !== '' && answer?.id !== id;
  return useMemo(() => Object.assign((field: string, stored: number) => {
    if (!worn || answer?.id !== id) return undefined;
    const change = answer.changes.find((c) => c.field === field);
    if (!change || change.to === stored) return undefined;
    if (answer.key !== key && change.from !== stored) return undefined;
    return { ...change, from: stored };
  }, {
    loading,
    modesOf: (field: string) => (worn && answer?.id === id ? answer.rollModes.filter((m) => m.field === field) : []),
  }), [answer, id, key, worn, loading]);
}

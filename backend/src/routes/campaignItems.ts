// ============================================
// Campaign item library: the items a GM builds for one campaign.
//
// Mounted under /api/campaigns. Only the GM lists and edits the library; a
// player may read a single item by id once a character whose sheet they may
// read carries it, since the sheet shows its effects. Items are archived rather than deleted, so a character carrying one
// keeps it: archived items leave the list but stay readable by id. The GM
// lists them apart and may restore one.
// ============================================

import { Router, Response } from 'express';
import { Prisma } from '@prisma/client';
import { AuthenticatedRequest } from '../middleware/rbac';
import { campaignGM, campaignMember } from '../middleware/compose';
import { prisma } from '../config/database';
import { CampaignItemInputSchema, ITEM_INPUT_INVALID, ITEM_NAME_MAX } from '../validators/campaignItems';
import { searchKey } from '../compendium/searchKey';
import logger from '../utils/logger';
import { editLibraryItem, isCarried, mayReadLibraryItem } from '../services/inventory';
import { broadcastToCampaign, emitCharacterUpdated } from '../websocket/utils';

const router = Router();

const NOT_FOUND = { error: 'Not Found', message: 'Item não encontrado.' };

function failure(res: Response, what: string, error: unknown) {
  logger.error(`Error ${what} campaign item`, { err: error });
  return res.status(500).json({ error: 'Internal Server Error', message: 'Não foi possível processar o item.' });
}

/**
 * Tell the whole table that an item changed, by its id alone: what it is stays
 * in the library, where a page reads it again. One no character of the campaign
 * carries is on no sheet and is not named. The change stands whatever happens here.
 */
async function announceItem(campaignId: string, campaignItemId: string): Promise<void> {
  try {
    if (!(await isCarried(campaignId, campaignItemId))) return;
    broadcastToCampaign(campaignId, 'campaign.item.changed', { campaignItemId });
  } catch (error) {
    logger.warn('campaign.item.changed not broadcast; the change stands', { err: error, campaignId, campaignItemId });
  }
}

/** Send the table the sheets an item edit changed. The change stands whatever happens here. */
async function tellTable(campaignId: string, characterIds: string[], userId: string | undefined): Promise<void> {
  if (characterIds.length === 0) return;
  try {
    const characters = await prisma.character.findMany({ where: { id: { in: characterIds } } });
    for (const character of characters) {
      await emitCharacterUpdated(campaignId, character, { characterId: character.id, userId, tokensChanged: false });
    }
  } catch (error) {
    logger.warn('Sheets changed by an item edit not broadcast; the change stands', { err: error, campaignId });
  }
}

/** The item, only if it belongs to this campaign. */
function findInCampaign(campaignId: string, itemId: string) {
  return prisma.campaignItem.findFirst({ where: { id: itemId, campaignId } });
}

/** Optional input fields become explicit nulls, so an edit can clear them. */
function toData(input: ReturnType<typeof CampaignItemInputSchema.parse>) {
  return {
    name: input.name,
    description: input.description,
    kind: input.kind,
    rarity: input.rarity,
    requiresAttunement: input.requiresAttunement,
    icon: input.icon ?? null,
    weight: input.weight ?? null,
    value: input.value ?? null,
    baseWeaponRef: input.baseWeaponRef ?? Prisma.DbNull,
    baseArmorRef: input.baseArmorRef ?? Prisma.DbNull,
    effects: input.effects as unknown as Prisma.InputJsonValue,
  };
}

/**
 * GET /api/campaigns/:campaignId/items?q=&kind=&rarity=&archived=true
 * The library by name, without archived items; `archived=true` lists those
 * alone. Requires: GM.
 */
router.get('/:campaignId/items', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { q, kind, rarity, archived } = req.query;
    let items = await prisma.campaignItem.findMany({
      where: {
        campaignId: req.params.campaignId,
        archivedAt: archived === 'true' ? { not: null } : null,
        ...(typeof kind === 'string' && kind ? { kind } : {}),
        ...(typeof rarity === 'string' && rarity ? { rarity } : {}),
      },
      orderBy: { name: 'asc' },
    });

    // In memory: a library is small, and this ignores case and accents.
    const needle = typeof q === 'string' ? searchKey(q) : '';
    if (needle) items = items.filter((item) => searchKey(item.name).includes(needle));

    return res.status(200).json({ items });
  } catch (error) {
    return failure(res, 'listing', error);
  }
});

/**
 * GET /api/campaigns/:campaignId/items/:itemId
 * One item, archived or not. Requires: campaign membership. For anyone but the
 * GM an item no sheet they may read carries is answered as an unknown one, and
 * the description, which the GM writes for themselves, is left out.
 */
router.get('/:campaignId/items/:itemId', campaignMember, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const item = await findInCampaign(req.params.campaignId, req.params.itemId);
    if (item && req.campaignMembership?.role === 'GM') return res.status(200).json({ item });
    if (!item || !(await mayReadLibraryItem(item.campaignId, item.id, req.session.userId!))) return res.status(404).json(NOT_FOUND);
    const { description: _description, ...shown } = item;
    return res.status(200).json({ item: shown });
  } catch (error) {
    return failure(res, 'fetching', error);
  }
});

/** POST /api/campaigns/:campaignId/items. Requires: GM. */
router.post('/:campaignId/items', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const parsed = CampaignItemInputSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Validation Error', message: ITEM_INPUT_INVALID });
    }
    const item = await prisma.campaignItem.create({
      data: {
        ...toData(parsed.data),
        campaignId: req.params.campaignId,
        createdById: req.session.userId!,
      },
    });
    return res.status(201).json({ item });
  } catch (error) {
    return failure(res, 'creating', error);
  }
});

/** PUT /api/campaigns/:campaignId/items/:itemId. Requires: GM. */
router.put('/:campaignId/items/:itemId', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const parsed = CampaignItemInputSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Validation Error', message: ITEM_INPUT_INVALID });
    }
    const edited = await editLibraryItem(req.params.campaignId, req.params.itemId, toData(parsed.data));
    if (!edited) return res.status(404).json(NOT_FOUND);

    const { item, changed } = edited;
    await announceItem(item.campaignId, item.id);
    await tellTable(item.campaignId, changed, req.session.userId);
    return res.status(200).json({ item });
  } catch (error) {
    return failure(res, 'updating', error);
  }
});

const COPY_SUFFIX = ' (cópia)';

/** The name of a copy, the original's end cut (between whole characters) so that it can be saved. */
function copyName(name: string): string {
  const kept = name.slice(0, ITEM_NAME_MAX - COPY_SUFFIX.length).replace(/[\uD800-\uDBFF]$/, '').trimEnd();
  return `${kept}${COPY_SUFFIX}`;
}

/** POST /api/campaigns/:campaignId/items/:itemId/duplicate. Requires: GM. */
router.post('/:campaignId/items/:itemId/duplicate', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const source = await findInCampaign(req.params.campaignId, req.params.itemId);
    if (!source) return res.status(404).json(NOT_FOUND);

    const item = await prisma.campaignItem.create({
      data: {
        campaignId: source.campaignId,
        createdById: req.session.userId!,
        name: copyName(source.name),
        description: source.description,
        kind: source.kind,
        rarity: source.rarity,
        requiresAttunement: source.requiresAttunement,
        icon: source.icon,
        weight: source.weight,
        value: source.value,
        baseWeaponRef: source.baseWeaponRef ?? Prisma.DbNull,
        baseArmorRef: source.baseArmorRef ?? Prisma.DbNull,
        effects: source.effects as Prisma.InputJsonValue,
      },
    });
    return res.status(201).json({ item });
  } catch (error) {
    return failure(res, 'duplicating', error);
  }
});

/** DELETE /api/campaigns/:campaignId/items/:itemId: archives it. Requires: GM. */
router.delete('/:campaignId/items/:itemId', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const existing = await findInCampaign(req.params.campaignId, req.params.itemId);
    if (!existing) return res.status(404).json(NOT_FOUND);

    await prisma.campaignItem.update({ where: { id: existing.id }, data: { archivedAt: new Date() } });
    await announceItem(existing.campaignId, existing.id);
    return res.status(204).send();
  } catch (error) {
    return failure(res, 'archiving', error);
  }
});

/** POST /api/campaigns/:campaignId/items/:itemId/restore: back in the library. Requires: GM. */
router.post('/:campaignId/items/:itemId/restore', campaignGM, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const existing = await findInCampaign(req.params.campaignId, req.params.itemId);
    if (!existing) return res.status(404).json(NOT_FOUND);

    const item = await prisma.campaignItem.update({ where: { id: existing.id }, data: { archivedAt: null } });
    await announceItem(item.campaignId, item.id);
    return res.status(200).json({ item });
  } catch (error) {
    return failure(res, 'restoring', error);
  }
});

export default router;

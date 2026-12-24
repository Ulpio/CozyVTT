import { Router, Response } from 'express';
import { AuthenticatedRequest } from '../middleware/rbac';
import { authenticated } from '../middleware/compose';
import { prisma } from '../config/database';
import { ownerStillIn, mayReadCharacter } from '../utils/characterCampaign';
import { holdCharacter, addToMemberCharacters, removeFromMemberCharacters, removeFromEveryMemberCharacters } from '../utils/memberCharacters';
import type { Prisma } from '@prisma/client';
import { normalizeAssetUrl } from '../utils/asset-urls';
import { canReferenceAsset, isTokenPicture } from '../services/permissions';
import {
  GAME_SYSTEM_NOT_SUPPORTED, isSupportedGameSystem,
} from '../game-systems';
import {
  validateCharacterData,
  validateFlexibleSheet,
  sheetIssues,
  applyIdentityToSheet,
  sheetNameFor,
} from '../validators/game-systems';
import { CreateCharacterSchema, UpdateCharacterSchema } from '../validators/characters';
import { TOKEN_IMAGE_NOT_A_TOKEN_PICTURE_MESSAGE } from '../validators/tokens';
import { broadcastToCampaign, emitCharacterUpdated } from '../websocket/utils';
import {
  characterForReader, clearGmNotes, hasGmNotes, isGmOf, sheetKeepingGmNotes, sheetWithoutGmNotes,
} from '../utils/gmNotes';
import { resendInitiative } from '../websocket/handlers/initiative';
import { originChanged, syncDarkvision } from '../services/darkvision';
import { syncItemLight } from '../services/itemLight';
import logger from '../utils/logger';
import { cutText } from '../utils/cutText';
import { readTokens, toJson, readJsonObject } from '../utils/prisma-json';
import { extractCharacterHp, sameCharacterHp } from '../utils/characterHp';
import { deathSavesOver } from '../utils/deathSaves';
import { migrateLegacySheetFields } from '../utils/sheetFieldMigrations';
import { withMapsLocked } from '../utils/mapTokens';
import { systemsCompatible } from '../utils/gameSystemCompatibility';
import { holdOwnerCreates } from '../utils/ownerLimit';
import { getCharacterTemplate } from '../utils/character-templates';
import { FLEXIBLE_TEMPLATES } from '../utils/character-templates/flexible-templates';
import { normaliseGameSystem } from '../legacy/gameSystemAliases';
import { isHorrorD100, sheetAsRead, sheetAsSent, sheetKeepingConversionRecord } from '../legacy/sheetConversion';
import { NO_CAMPAIGN } from './abilityRolls';
import { ATTUNE_LIMIT, freedFromAttunement, normalizedSheet, ownLibraryIds } from '../services/inventory';
import type { SheetLike } from '../utils/inventory';
import { shownRollModes } from '../rules/effects/shownChanges';
import { effectiveView } from '../services/effectiveView';
import type { Sheet } from '../services/actionResolver/common';
import { fifthEditionSpellAttackBonus, fifthEditionSpellSaveDC, hasSpellcasting } from '../utils/rules/fifthEdition';
import { clearConcentrationMarks, sheetAtZero } from '../services/actionResolver/concentration';
import { endStatesAtZero } from '../services/actionResolver/features';
import { runTriggers } from '../services/actionResolver/triggered';
import { inBackground } from '../utils/backgroundWork';
import { keepCasts } from '../rules/actions/keptCasts';
import { endFreedAttunements, keepLibraryFields, tooManyAttuned } from '../rules/inventory/libraryFields';

/**
 * A 5e sheet written whole by `userId` in place of `stored` (none at creation):
 * the library links and what goes with them are as that person may write them
 * in that campaign (rules/inventory/libraryFields.ts).
 */
async function withLibraryLinks<T>(sheet: T, stored: unknown, campaignId: string | null, isGm: boolean): Promise<T> {
  const inventory = (sheet as SheetLike | null)?.inventory;
  if (!Array.isArray(inventory)) return sheet;
  return { ...sheet, inventory: keepLibraryFields(inventory, stored, isGm ? await ownLibraryIds(campaignId, inventory) : undefined) };
}

const router = Router();

/**
 * Tell a campaign's open pages that one of its characters came, went or was
 * deleted; they refetch the roster. Never throws: the change is saved.
 */
function announceCharacter(
  campaignId: string,
  action: 'character.assigned' | 'character.unassigned' | 'character.deleted',
  characterId: string,
  userId: string,
): void {
  try {
    // campaignId as every roster.updated carries it: a page follows the event
    // only for its own campaign.
    broadcastToCampaign(campaignId, 'roster.updated', { action, characterId, userId, campaignId });
  } catch (error) {
    logger.error('Failed to broadcast roster update', { err: error });
  }
}

/** What a refused Flexible sheet answers, beside the list of its problems. */
const FLEXIBLE_SHEET_REFUSED = 'Os dados do personagem não seguem o formato da ficha flexível.';

/**
 * The most characters one account may own, copies included. Each one can be
 * up to the 1 MB body limit. A player keeps a handful and a GM who builds
 * sheets for a table in advance a few dozen; 1,000 is far above either.
 */
export const MAX_CHARACTERS_PER_USER = 1000;
const CHARACTER_LIMIT_REACHED =
  `Você já tem ${MAX_CHARACTERS_PER_USER} personagens, o máximo que uma conta pode ter. ` +
  'Exclua um de que não precise mais para abrir espaço.';

/** Refused inside a create's transaction when the owner is at the ceiling. */
class CharacterLimitReached extends Error {}

/** Inside a create's transaction: refuse when the owner already has the most characters allowed. */
async function roomForCharacter(tx: Prisma.TransactionClient, userId: string): Promise<void> {
  await holdOwnerCreates(tx, 'characters', userId);
  if ((await tx.character.count({ where: { userId } })) >= MAX_CHARACTERS_PER_USER) {
    throw new CharacterLimitReached();
  }
}

/** The longest a character name may be, as the create and update schemas hold it. */
const MAX_CHARACTER_NAME_LENGTH = 200;
const COPY_SUFFIX = ' (Copy)';

/** A copy's name: the original's with " (Copy)", cut so the whole stays a name the editor can save. */
export function copyName(original: string): string {
  return `${cutText(original, MAX_CHARACTER_NAME_LENGTH - COPY_SUFFIX.length)}${COPY_SUFFIX}`;
}

/** The 400 body for a character of one game system joining a campaign of another. */
function gameSystemMismatch(characterSystem: string | null | undefined, campaignSystem: string | null | undefined) {
  return {
    error: 'Game System Mismatch',
    message: `Não é possível vincular um personagem ${characterSystem ?? 'flexível'} a uma campanha ${campaignSystem ?? 'flexível'}. ` +
      'Os sistemas de jogo do personagem e da campanha devem ser o mesmo.',
  };
}

/**
 * What the list returns for each character: everything but the sheet, which
 * GET /:id serves. The list is unpaged, and every sheet can be up to the 1 MB
 * body limit.
 */
const CHARACTER_SUMMARY_SELECT = {
  id: true,
  userId: true,
  campaignId: true,
  gameSystem: true,
  name: true,
  tokenImageUrl: true,
  createdAt: true,
  updatedAt: true,
  campaign: { select: { id: true, name: true } },
} as const;



/**
 * Character Management Routes
 * Character Management
 */

/**
 * POST /api/characters
 * Create a new character
 * Requires: Authentication
 */
router.post('/', authenticated, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.session.userId!;

    const parsed = CreateCharacterSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Validation Error',
        message: parsed.error.issues[0]?.message ?? 'Dados do personagem inválidos.',
      });
    }
    const { name, data, tokenImageUrl, gameSystem, campaignId, abilityRollId } = parsed.data;

    // Determine final gameSystem value
    let finalGameSystem = gameSystem;

    // Creating straight into a campaign. The membership has to be checked here
    // and updated below, because campaign membership is recorded in two places:
    // `Character.campaignId`, and the `characterIds` array on the member's
    // `CampaignMembership`. Nearly everything a player sees reads the second —
    // the roster is built from it, and services/permissions.ts asks it whether
    // a player may move a token. Writing only the column left a character that
    // was in the campaign but invisible in it, and whose own owner could not
    // move its token. POST /:id/assign has always written both; this mirrors it.
    let membershipToJoin: { userId: string } | null = null;

    if (campaignId) {
      const campaign = await prisma.campaign.findUnique({
        where: { id: campaignId },
        select: { gameSystem: true },
      });

      if (!campaign) {
        return res.status(404).json({
          error: 'Not Found',
          message: 'Campanha não encontrada.',
        });
      }

      membershipToJoin = await prisma.campaignMembership.findUnique({
        where: { userId_campaignId: { userId, campaignId } },
        select: { userId: true },
      });

      // A campaign the caller is not in answers as one that is not there.
      if (!membershipToJoin) {
        return res.status(404).json({
          error: 'Not Found',
          message: 'Campanha não encontrada.',
        });
      }

      const campaignSystem = campaign.gameSystem;
      if (!gameSystem) {
        finalGameSystem = campaignSystem;
      }

      // Created into a campaign, it joins it, so it is held to the rule that
      // assigning and accepting an invitation apply.
      if (!systemsCompatible(finalGameSystem, campaignSystem)) {
        return res.status(400).json(gameSystemMismatch(finalGameSystem, campaignSystem));
      }
    }

    const isGm = await isGmOf(userId, campaignId || null);

    // Put the name the user typed, and their display name, into the sheet
    // itself. The sheet blob carries its own name field separate from the
    // `name` column, and nothing joined the two — so a character created as
    // "Aldra" opened showing the factory placeholder "New Character" with an
    // empty player name. Done here rather than in the modal so it also covers
    // copying a template and any API client.
    const owner = await prisma.user.findUnique({
      where: { id: userId },
      select: { displayName: true },
    });
    // A Horror d100 sheet in the shape before 1.7.0, a character file an
    // older version exported among them, is converted to the rebuilt sheet.
    // A sheet in the shape of a version before 1.3.0 has its older fields
    // moved where the sheet reads them first, since validation drops them.
    const sent = sheetAsSent(finalGameSystem, data);
    const dataWithIdentity = applyIdentityToSheet(
      finalGameSystem,
      migrateLegacySheetFields(finalGameSystem, sent) as Record<string, unknown> | undefined,
      name,
      owner?.displayName ?? ''
    );
    // What gets stored: the schema's parsed output once validated, so a key
    // the sheet does not declare never reaches the database.
    let sheetData: unknown = dataWithIdentity;

    // Validate gameSystem if provided
    if (finalGameSystem !== undefined && finalGameSystem !== null) {
      // Validate character data against schema if gameSystem is specified
      const validationResult = validateCharacterData(finalGameSystem, dataWithIdentity);
      if (!validationResult.success) {
        return res.status(400).json({
          error: 'Validation Error',
          message: 'Os dados do personagem não seguem o esquema do sistema de jogo.',
          validationErrors: validationResult.errors.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
            code: issue.code,
          })),
        });
      }
      // A conversion record is kept as validated: the one this conversion
      // wrote, or the one the request carries, as a character file exported
      // from 1.7.0 does (legacy/sheetConversion.ts).
      sheetData = validationResult.data;
      // A 5e sheet is stored with every inventory item given an id and a
      // body slot, the shape the equip events read (services/inventory.ts).
      if (finalGameSystem === 'FIFTH_EDITION') {
        // Nobody has cast anything on or by a character just made, nor on a copy (below).
        const sheet = await withLibraryLinks(keepCasts(sheetData, null) as SheetLike, null, campaignId || null, isGm);
        if (tooManyAttuned(sheet.inventory)) return res.status(400).json({ error: 'Validation Error', message: ATTUNE_LIMIT });
        sheetData = await normalizedSheet(campaignId || null, sheet);
      }
    } else if (data !== undefined) {
      // A Flexible sheet, checked as sent: the identity step above would turn
      // a string or a list into an object before it could be refused.
      const flexible = validateFlexibleSheet(data);
      if (!flexible.success) {
        return res.status(400).json({
          error: 'Validation Error',
          message: FLEXIBLE_SHEET_REFUSED,
          validationErrors: sheetIssues(flexible.errors),
        });
      }
      sheetData = flexible.data;
    }

    // Normalize tokenImageUrl to full path if provided
    const normalizedTokenImageUrl = tokenImageUrl ? normalizeAssetUrl(tokenImageUrl, 'tokens') : null;

    // The image has to be one the caller may read. Storing an unchecked
    // reference is what let a member read a fellow member's private asset:
    // a character pointing at it counted as the campaign using it.
    if (!(await canReferenceAsset(normalizedTokenImageUrl, req.session.userId!))) {
      return res.status(403).json({ error: 'Forbidden', message: 'Você não tem acesso a essa imagem.' });
    }
    // And only a token picture, which is what the sheet editors upload (isTokenPicture).
    if (!(await isTokenPicture(normalizedTokenImageUrl))) {
      return res.status(400).json({ error: 'Validation Error', message: TOKEN_IMAGE_NOT_A_TOKEN_PICTURE_MESSAGE });
    }

    // GM's Notes are written only by the GM of the campaign
    // the character is created in. Anyone else's are not stored.
    if (!isGm) sheetData = sheetWithoutGmNotes(finalGameSystem ?? null, sheetData);

    // Both halves in one transaction. Written separately, a failure between
    // them would produce exactly the state this fixes: a character carrying a
    // campaignId that the campaign itself does not know about.
    const character = await prisma.$transaction(async (tx) => {
      await roomForCharacter(tx, userId);
      const created = await tx.character.create({
        data: {
          userId,
          name,
          data: toJson(sheetData),
          tokenImageUrl: normalizedTokenImageUrl,
          campaignId: campaignId || null,
          gameSystem: finalGameSystem || null,
        },
      });

      if (campaignId && membershipToJoin) await addToMemberCharacters(tx, userId, campaignId, created.id);

      // The roll this character was built from is spent, if it is the caller's
      // and made for where the character is made (a campaign, or none).
      if (abilityRollId) {
        await tx.abilityRoll.deleteMany({ where: { id: abilityRollId, userId, scope: campaignId || NO_CAMPAIGN } });
      }

      return created;
    });

    // The campaign's open pages bring the new character into their roster.
    if (campaignId) announceCharacter(campaignId, 'character.assigned', character.id, userId);

    return res.status(201).json({
      message: 'Personagem criado.',
      character: characterForReader(character, isGm),
    });
  } catch (error) {
    if (error instanceof CharacterLimitReached) {
      return res.status(400).json({ error: 'Validation Error', message: CHARACTER_LIMIT_REACHED });
    }
    logger.error('Error creating character', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Não foi possível criar o personagem.',
    });
  }
});

/**
 * GET /api/characters
 * List all characters owned by the authenticated user, without their sheets
 * (GET /:id returns one with its sheet).
 * Requires: Authentication
 */
router.get('/', authenticated, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.session.userId!;

    const characters = await prisma.character.findMany({
      where: { userId },
      select: CHARACTER_SUMMARY_SELECT,
      orderBy: {
        createdAt: 'desc',
      },
    });

    return res.status(200).json({ characters });
  } catch (error) {
    logger.error('Error fetching characters', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Não foi possível carregar os personagens.',
    });
  }
});

/**
 * GET /api/characters/templates/:gameSystem/:templateName
 * Get a specific character template for a game system
 * Requires: Authentication
 * NOTE: This route MUST come before GET /:id to avoid route conflicts
 */
router.get(
  '/templates/:gameSystem/:templateName',
  authenticated,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { templateName } = req.params;
      // A system's value from an older version is read as its new one.
      const gameSystem = normaliseGameSystem(req.params.gameSystem) ?? req.params.gameSystem;

      // Handle flexible templates (no game system)
      if (!gameSystem || gameSystem === 'null' || gameSystem === 'undefined') {
        // Only the names defined there: the list is a plain object, so
        // `constructor` or `__proto__` would otherwise find an inherited one.
        const template = Object.hasOwn(FLEXIBLE_TEMPLATES, templateName)
          ? FLEXIBLE_TEMPLATES[templateName]()
          : undefined;

        if (!template) {
          return res.status(404).json({
            error: 'Template Not Found',
            message: `Modelo '${templateName}' não encontrado para personagens flexíveis.`,
          });
        }

        return res.status(200).json({
          message: 'Modelo carregado.',
          ...template,
        });
      }

      // Validate game system
      if (!isSupportedGameSystem(gameSystem)) {
        return res.status(400).json({ error: 'Validation Error', message: GAME_SYSTEM_NOT_SUPPORTED });
      }

      // Get the template
      const template = getCharacterTemplate(gameSystem, templateName);

      return res.status(200).json({
        message: 'Modelo carregado.',
        ...template,
      });
    } catch (error) {
      logger.error('Error fetching character template', { err: error });
      return res.status(500).json({
        error: 'Internal Server Error',
        message: 'Não foi possível carregar o modelo de personagem.',
      });
    }
  }
);

/**
 * GET /api/characters/:id
 * Get a specific character
 * Requires: Authentication
 * Authorization: Character owner OR campaign GM (if character is in a campaign)
 */
router.get('/:id', authenticated, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.session.userId!;
    const { id } = req.params;

    const character = await prisma.character.findUnique({
      where: { id },
      include: {
        campaign: {
          select: {
            id: true,
            name: true,
          },
        },
        user: {
          select: {
            id: true,
            displayName: true,
            avatarUrl: true,
            // SECURITY: never embed `email` — this endpoint can be hit by
            // any campaign member viewing another player's character.
          },
        },
      },
    });

    if (!character) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Personagem não encontrado.',
      });
    }

    // The reader's place in the character's campaign: whether they may read
    // it there, and whether they are its GM, who alone is sent
    // the GM's Notes.
    const membership = character.campaignId
      ? await prisma.campaignMembership.findUnique({
          where: {
            userId_campaignId: {
              userId,
              campaignId: character.campaignId,
            },
          },
        })
      : null;
    const isGm = membership?.role === 'GM';

    // Check authorization: owner can always view
    if (character.userId === userId) {
      return res.status(200).json({ character: characterForReader(character, isGm) });
    }

    // If character is in a campaign, check if requester is a campaign member
    // All campaign members can VIEW characters, but only owner/GM can EDIT
    // Any campaign member (GM, player or spectator) can view characters in
    // the campaign, while the owner is still a member of it.
    if (character.campaignId && membership && (await ownerStillIn(character.userId, character.campaignId))) {
      return res.status(200).json({ character: characterForReader(character, isGm) });
    }

    // Anyone else is answered as if it were not there.
    return res.status(404).json({
      error: 'Not Found',
      message: 'Personagem não encontrado.',
    });
  } catch (error) {
    logger.error('Error fetching character', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Não foi possível carregar o personagem.',
    });
  }
});

/**
 * GET /api/characters/:id/effective
 * A 5e character's numbers with its library items' always-on effects, and what
 * each effect changed (`changes`: the sheet field, from, to and the items; an
 * attack row, a skill and the initiative count the bonuses their rolls always get), with
 * the advantage they give on saves and skills (`rollModes`).
 * Requires: Authentication
 * Authorization: whoever may read the sheet; anyone else is answered as if it were not there
 */
router.get('/:id/effective', authenticated, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const character = await prisma.character.findUnique({
      where: { id: req.params.id },
      select: { userId: true, gameSystem: true, campaignId: true, data: true },
    });
    if (!character || !(await mayReadCharacter(character, req.session.userId!))) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Personagem não encontrado.',
      });
    }
    if (character.gameSystem !== 'FIFTH_EDITION') {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Só fichas de D&D 5e têm efeitos de itens.',
      });
    }
    const stored = character.data as unknown as Sheet;
    // A library is its campaign's: a character out of the campaign has none.
    const { campaignId } = character;
    const { sheet, skills, changes, active } = campaignId && (await ownerStillIn(character.userId, campaignId))
      ? await effectiveView(campaignId, stored)
      : { sheet: stored, skills: stored.skills, changes: [], active: [] };
    const caster = hasSpellcasting(sheet);
    return res.status(200).json({
      armorClass: sheet.armorClass ?? null,
      speed: sheet.speed ?? null,
      stats: sheet.stats ?? {},
      savingThrows: sheet.savingThrows ?? {},
      skills: skills ?? {},
      spellSaveDc: caster ? fifthEditionSpellSaveDC(sheet) : null,
      spellAttackBonus: caster ? fifthEditionSpellAttackBonus(sheet) : null,
      changes,
      rollModes: shownRollModes(sheet, active),
    });
  } catch (error) {
    logger.error('Error reading a character with its item effects', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Não foi possível carregar o personagem.',
    });
  }
});

/**
 * GET /api/characters/:id/validate
 * Validate character data against game system schema
 * Requires: Authentication
 * Authorization: Character owner only
 */
router.get('/:id/validate', authenticated, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.session.userId!;
    const { id } = req.params;

    const character = await prisma.character.findUnique({
      where: { id },
      select: {
        id: true,
        userId: true,
        gameSystem: true,
        campaignId: true,
        data: true,
      },
    });

    if (!character) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Personagem não encontrado.',
      });
    }

    if (!(await mayReadCharacter(character, userId))) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Personagem não encontrado.',
      });
    }

    // Only character owner can validate (prevent info leakage)
    if (character.userId !== userId) {
      return res.status(403).json({
        error: 'Forbidden',
        message: 'Você não tem permissão para validar este personagem.',
      });
    }

    // The validator reports rather than throws; a bad sheet is a 200 with
    // the reasons, as documented, since asking is not an error.
    const system = character.gameSystem;
    // Judged on the sheet as its owner is sent it: a report on the GM's
    // Notes would tell a player something of what is written there, and a
    // Horror d100 sheet still in the shape before 1.7.0 is judged converted.
    // A Flexible character (no game system) is held to the Flexible layout.
    const sentSheet = sheetAsRead(system, character.data);
    const ownSheet = (await isGmOf(userId, character.campaignId))
      ? sentSheet
      : sheetWithoutGmNotes(system, sentSheet);
    const result = system
      ? validateCharacterData(system, ownSheet)
      : validateFlexibleSheet(ownSheet);
    if (result.success) {
      return res.status(200).json({ isValid: true });
    }
    return res.status(200).json({
      isValid: false,
      errors: result.errors.issues.map((issue) => ({
        path: issue.path.join('.') || 'root',
        message: issue.message,
        code: issue.code,
      })),
    });
  } catch (error) {
    logger.error('Error validating character', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Não foi possível validar o personagem.',
    });
  }
});

/** A save that, put on the sheet stored at the write, would leave more items attuned than the rules allow. */
class TooManyAttuned extends Error {}

/**
 * PUT /api/characters/:id
 * Update a character
 * Requires: Authentication
 * Authorization: Character owner OR campaign GM (if character is in a campaign)
 */
router.put('/:id', authenticated, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.session.userId!;
    const { id } = req.params;

    const parsed = UpdateCharacterSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Validation Error',
        message: parsed.error.issues[0]?.message ?? 'Dados do personagem inválidos.',
      });
    }
    const { name, data, tokenImageUrl, gameSystem, updatedAt: loadedAt } = parsed.data;

    // Find character first to check authorization
    const character = await prisma.character.findUnique({
      where: { id },
    });

    if (!character) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Personagem não encontrado.',
      });
    }

    if (!(await mayReadCharacter(character, userId))) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Personagem não encontrado.',
      });
    }

    // Check authorization: the owner, or the GM of the character's campaign.
    // A spectator in that campaign may not edit even their own character: a
    // token bound to it follows the sheet on every screen (its bar, its
    // downed fade, its picture), and spectators change nothing at the table.
    const membership = character.campaignId
      ? await prisma.campaignMembership.findUnique({
          where: { userId_campaignId: { userId, campaignId: character.campaignId } },
        })
      : null;
    if (membership?.role === 'SPECTATOR') {
      return res.status(403).json({
        error: 'Forbidden',
        message: 'Espectadores não podem editar um personagem desta campanha.',
      });
    }
    const isAuthorized =
      character.userId === userId ||
      (membership?.role === 'GM' && character.campaignId !== null && (await ownerStillIn(character.userId, character.campaignId)));
    // The GM of the character's campaign alone reads and writes
    // the GM's Notes.
    const isGm = membership?.role === 'GM';

    if (!isAuthorized) {
      return res.status(403).json({
        error: 'Forbidden',
        message: 'Você não tem permissão para editar este personagem.',
      });
    }

    // Prevent changing gameSystem after creation. Checked after the permission
    // check, so the answer tells a stranger nothing about the character.
    if (gameSystem !== undefined && gameSystem !== character.gameSystem) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Não é possível mudar o sistema de jogo depois de criar o personagem. Crie um novo personagem.',
      });
    }

    const sheetSystem = character.gameSystem;
    // A save by anyone but the GM keeps what only the server changes on a
    // library item's entry (which item it is, attunement, uses spent) as
    // stored and never raises its quantity, and the GM's does on what names another campaign's item;
    // rules/inventory/libraryFields.ts.
    const keepsLibraryFields = data !== undefined && sheetSystem === 'FIFTH_EDITION';
    let ownLibrary: Set<string> | undefined;
    const withLibraryFieldsKept = (sheet: unknown, storedData: unknown): unknown => {
      if (!keepsLibraryFields || !sheet || typeof sheet !== 'object' || !Array.isArray((sheet as SheetLike).inventory)) return sheet;
      return { ...(sheet as SheetLike), inventory: keepLibraryFields((sheet as SheetLike).inventory, storedData, ownLibrary) };
    };

    // Validate the sheet against its game system's schema, or the Flexible
    // layout when it has none. What gets stored is the schema's parsed output,
    // so a key the sheet does not declare never reaches the database. A sheet
    // still carrying fields from before 1.3.0 has them moved where the sheet
    // reads them first, or that would drop their content before
    // `migrate:sheet-fields` could move it.
    // A Horror d100 sheet in the shape before 1.7.0, from a tab opened
    // before the upgrade or a script, is converted to the rebuilt sheet first.
    let sheetData: unknown = data;
    // The library items that no longer need attunement: a copy left attuned to one is stored without it.
    let freed: Set<string> = new Set();
    const withFreedEnded = (sheet: unknown): unknown =>
      freed.size === 0 ? sheet : { ...(sheet as SheetLike), inventory: endFreedAttunements((sheet as SheetLike).inventory, freed) };
    const sent = sheetAsSent(sheetSystem, data);
    if (sheetSystem && data !== undefined) {
      const validationResult = validateCharacterData(
        sheetSystem,
        migrateLegacySheetFields(sheetSystem, sent)
      );
      if (!validationResult.success) {
        return res.status(400).json({
          error: 'Validation Error',
          message: 'Os dados do personagem não seguem o esquema do sistema de jogo.',
          validationErrors: validationResult.errors.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
            code: issue.code,
          })),
        });
      }
      sheetData = validationResult.data;
      if (sheetSystem === 'FIFTH_EDITION') {
        // Before normalising, which reads the library item an entry names.
        if (isGm) ownLibrary = await ownLibraryIds(character.campaignId, (sheetData as SheetLike).inventory);
        sheetData = withLibraryFieldsKept(sheetData, character.data);
        freed = await freedFromAttunement(character.campaignId, (sheetData as SheetLike).inventory);
        sheetData = withFreedEnded(sheetData);
        if (tooManyAttuned((sheetData as SheetLike).inventory)) {
          return res.status(400).json({ error: 'Validation Error', message: ATTUNE_LIMIT });
        }
        // Stored with every inventory item given an id and a body slot, as at creation.
        sheetData = await normalizedSheet(character.campaignId, sheetData as SheetLike);
      }
    } else if (data !== undefined) {
      const flexible = validateFlexibleSheet(data);
      if (!flexible.success) {
        return res.status(400).json({
          error: 'Validation Error',
          message: FLEXIBLE_SHEET_REFUSED,
          validationErrors: sheetIssues(flexible.errors),
        });
      }
      sheetData = flexible.data;
    }

    // Build update data
    const updateData: {
      name?: string;
      data?: Prisma.InputJsonValue;
      tokenImageUrl?: string | null;
    } = {};
    if (name !== undefined) updateData.name = name;
    // A save by anyone but the GM keeps the GM's Notes as stored,
    // whatever it sent for them.
    const keepsGmNotes = data !== undefined && !isGm && hasGmNotes(character.gameSystem);
    // And the spells in force on a 5e sheet (rules/actions/keptCasts.ts).
    const keepsStoredCasts = data !== undefined && !isGm && sheetSystem === 'FIFTH_EDITION';
    // Every save keeps the stored conversion record, whoever saves and
    // whatever the request sent for it, and writes none the stored sheet
    // does not have.
    const sheetToStore = (storedData: Prisma.JsonValue) => {
      const withRecord = sheetKeepingConversionRecord(sheetSystem, sheetData, storedData);
      const kept = keepsGmNotes ? sheetKeepingGmNotes(character.gameSystem, withRecord, storedData) : withRecord;
      // Again against the sheet stored at the write, for an attunement landing in between.
      const withCasts = keepsStoredCasts ? keepCasts(kept, storedData) : kept;
      const withLibrary = withFreedEnded(withLibraryFieldsKept(withCasts, storedData));
      if (keepsLibraryFields && tooManyAttuned((withLibrary as SheetLike).inventory)) throw new TooManyAttuned();
      // A 5e character saved at 0 hit points concentrates on nothing.
      const atZero = sheetAtZero(character.gameSystem, withLibrary);
      const [had, has] = [storedData, atZero].map((sheet) => extractCharacterHp(character.gameSystem, sheet as Record<string, unknown>)?.current);
      return had === undefined || has === undefined ? atZero : deathSavesOver(character.gameSystem, atZero, had, has);
    };
    if (data !== undefined) {
      updateData.data = toJson(sheetToStore(character.data));
    }

    // Keep the `name` column in step with the name typed on the sheet.
    //
    // A character carries its name twice — the column, which the gallery, the
    // roster and the editor's title bar read, and a field inside the sheet blob,
    // which is what the sheet's own input edits. Renaming on the sheet updated
    // only the blob, so everything outside the sheet went on showing the name
    // the character was created with. The sheet is the thing the user typed
    // into, so it wins; an explicit `name` in the request still takes priority.
    if (name === undefined && data !== undefined && character.gameSystem) {
      const sheetName = sheetNameFor(character.gameSystem, sheetData as Record<string, unknown>);
      if (sheetName && sheetName !== character.name) {
        updateData.name = sheetName;
      }
    }
    if (tokenImageUrl !== undefined) {
      // Normalize tokenImageUrl to full path (or null), and check what is stored
      const normalizedTokenImageUrl = tokenImageUrl ? normalizeAssetUrl(tokenImageUrl, 'tokens') : null;
      // The picture already on the sheet may be sent back as it is.
      if (!(await canReferenceAsset(normalizedTokenImageUrl, req.session.userId!, character.tokenImageUrl))) {
        return res.status(403).json({ error: 'Forbidden', message: 'Você não tem acesso a essa imagem.' });
      }
      if (!(await isTokenPicture(normalizedTokenImageUrl, character.tokenImageUrl))) {
        return res.status(400).json({ error: 'Validation Error', message: TOKEN_IMAGE_NOT_A_TOKEN_PICTURE_MESSAGE });
      }
      updateData.tokenImageUrl = normalizedTokenImageUrl;
    }

    const withCampaign = { campaign: { select: { id: true, name: true } } } as const;
    let updatedCharacter;
    if (loadedAt !== undefined) {
      // Saved only if the character is still the version the caller loaded.
      // Checked in the write itself, so a change landing after the read above
      // is caught too. Without it, a sheet open while the GM took hit points
      // put the old number back on its next save.
      const { count } = await prisma.character.updateMany({
        where: { id, updatedAt: new Date(loadedAt) },
        data: updateData,
      });
      if (count === 0) {
        return res.status(409).json({
          error: 'Conflict',
          code: 'CHARACTER_CHANGED',
          message: 'Este personagem foi alterado depois que você o abriu. Abra-o de novo e faça a mudança na versão nova.',
        });
      }
      updatedCharacter = await prisma.character.findUniqueOrThrow({ where: { id }, include: withCampaign });
    } else if (keepsGmNotes || keepsStoredCasts || (data !== undefined && isHorrorD100(sheetSystem))) {
      // Saved whatever changed in between, so the GM's notes, the casts and the
      // conversion record kept are the ones stored at the moment of the
      // write, under the row's lock: a GM's edit or the conversion of the
      // stored sheet landing after the read above is not put back.
      updatedCharacter = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Character" WHERE id = ${id} FOR UPDATE`;
        const fresh = await tx.character.findUniqueOrThrow({ where: { id }, select: { data: true } });
        return tx.character.update({
          where: { id },
          data: data === undefined ? updateData : { ...updateData, data: toJson(sheetToStore(fresh.data)) },
          include: withCampaign,
        });
      });
    } else {
      updatedCharacter = await prisma.character.update({
        where: { id },
        data: updateData,
        include: withCampaign,
      });
    }

    // A map token stores its own COPY of the character's image, taken when it
    // was placed — there is no Token table, tokens live as JSON on the map. So
    // changing the sheet's token image left every placed token showing the old
    // picture until the GM removed and re-added it.
    //
    // This has to happen here rather than from the client: `imageUrl` is a
    // GM-only field on PUT /maps/:id/tokens/:tokenId, so a player editing their
    // own character would be refused.
    //
    // Only the image is synced. A token's NAME is deliberately left alone: the
    // GM may have renamed it ("Aldra (charmed)", or A/B for duplicates) and
    // silently overwriting that on the player's next save would be its own bug.
    let tokensChanged = false;
    const campaignsWithChangedTokens = new Set<string>();
    if (
      updateData.tokenImageUrl !== undefined &&
      updateData.tokenImageUrl !== character.tokenImageUrl
    ) {
      try {
        // Maps are found by the binding itself — a token carrying this
        // `characterId` — rather than by the character's own `campaignId`.
        //
        // Scoping by campaignId silently missed most of the cases it needed to
        // cover, because a character reaches a mismatched state easily:
        // unassigning it nulls `campaignId` and leaves its tokens where they
        // were, a character with tokens in two campaigns can only point at one
        // of them, and a GM placing a player's character writes the token's
        // `characterId` without touching the character. In every one of those
        // the player saw their new picture on the sheet while the token kept the
        // old one, and only removing and re-adding the token helped.
        //
        // `@>` is jsonb containment, so this is one indexable query rather than
        // reading every map in the campaign.
        const boundMaps = await prisma.$queryRaw<
          Array<{ id: string; campaignId: string; tokens: Prisma.JsonValue }>
        >`
          SELECT id, "campaignId", tokens
          FROM "Map"
          WHERE tokens @> ${JSON.stringify([{ characterId: updatedCharacter.id }])}::jsonb
        `;

        // Whose tokens this edit may repaint. The owner's: every campaign
        // bound to the character, except one where the owner is only a
        // spectator, since spectators change nothing at the table and this is
        // the one write of theirs that would otherwise reach it. A GM editing
        // a player's character: only the campaigns that GM runs. The tokens a
        // character left in another campaign are that campaign's, and its GM
        // did not choose the picture.
        const editorRoles = new Map(
          (await prisma.campaignMembership.findMany({
            where: { userId, campaignId: { in: boundMaps.map((m) => m.campaignId) } },
            select: { campaignId: true, role: true },
          })).map((m) => [m.campaignId, m.role])
        );
        const isOwner = character.userId === userId;
        const mayRepaint = (campaignId: string) =>
          isOwner ? editorRoles.get(campaignId) !== 'SPECTATOR' : editorRoles.get(campaignId) === 'GM';

        for (const map of boundMaps) {
          if (!mayRepaint(map.campaignId)) continue;
          // Rewritten from the list as it is under the map's lock, like every
          // other write to a map's tokens; the list the query above returned
          // only says which maps to visit.
          const mapChanged = await withMapsLocked([map.id], async (tx) => {
            const fresh = await tx.map.findUniqueOrThrow({ where: { id: map.id }, select: { tokens: true } });
            let changed = false;
            const nextTokens = readTokens(fresh.tokens).map((token) => {
              if (token?.characterId !== updatedCharacter.id) return token;
              changed = true;
              return { ...token, imageUrl: updateData.tokenImageUrl ?? '' };
            });
            if (changed) await tx.map.update({ where: { id: map.id }, data: { tokens: toJson(nextTokens) } });
            return changed;
          });

          if (mapChanged) {
            tokensChanged = true;
            campaignsWithChangedTokens.add(map.campaignId);
          }
        }
      } catch (error) {
        // The character update itself already succeeded and is what the user
        // asked for; a failure to repaint tokens must not fail the request.
        logger.error('Failed to sync token images after character update', { err: error });
      }
    }

    // A new race or subrace gives the character's tokens that race's darkvision
    // (a range the GM set by hand stays). The sheet is saved by now.
    if (data !== undefined && originChanged(character.data, updatedCharacter.data)) {
      try {
        await syncDarkvision(updatedCharacter.id);
      } catch (error) {
        logger.error('Failed to sync darkvision after character update', { err: error });
      }
    }

    // The hands may have changed (a held torch deleted in the editor): the
    // tokens carry the light the sheet's hands now give.
    const inventoryOf = (d: unknown) => JSON.stringify((d as { inventory?: unknown } | null)?.inventory ?? null);
    if (data !== undefined && inventoryOf(character.data) !== inventoryOf(updatedCharacter.data)) {
      try {
        await syncItemLight(updatedCharacter.id);
      } catch (error) {
        logger.error('Failed to sync item light after character update', { err: error });
      }
    }

    // A combatant bound to this character shows the token's picture, which
    // the sync above may just have changed.
    for (const affectedCampaignId of campaignsWithChangedTokens) {
      await resendInitiative(affectedCampaignId);
    }

    // Broadcast character update to campaign if character is in a campaign,
    // and its owner is still a member there: a character a removal left
    // naming the campaign is not that table's to read.
    const sheetCampaignId =
      updatedCharacter.campaignId && (await ownerStillIn(updatedCharacter.userId, updatedCharacter.campaignId))
        ? updatedCharacter.campaignId
        : null;
    if (sheetCampaignId) {
      try {
        await emitCharacterUpdated(sheetCampaignId, updatedCharacter, {
          characterId: updatedCharacter.id,
          userId,
          // Lets the map refetch only when a token actually changed, rather
          // than on every sheet save — HP edits broadcast through here too.
          tokensChanged,
        });

        // Hit points additionally go out as `character.hp.updated`, the narrow
        // event the campaign screen's HP cache is built on — it feeds both the
        // roster cards and the HP bars drawn on map tokens.
        //
        // Until this was added, only the roster's own +/- control emitted it,
        // from a WebSocket handler. Editing HP on the sheet took this route
        // instead, so the new value reached the database and the broadcast above
        // but never the cache, and the campaign screen went on showing the old
        // number until the page was refreshed and the roster refetched.
        //
        // Sent only when the value really moved: every roster card and token bar
        // re-renders on this, and most sheet saves do not touch hit points.
        const previousHp = extractCharacterHp(
          updatedCharacter.gameSystem,
          readJsonObject(character.data)
        );
        const currentHp = extractCharacterHp(
          updatedCharacter.gameSystem,
          readJsonObject(updatedCharacter.data)
        );
        if (currentHp && !sameCharacterHp(previousHp, currentHp)) {
          broadcastToCampaign(sheetCampaignId, 'character.hp.updated', {
            characterId: updatedCharacter.id,
            hp: currentHp,
          });
        }
      } catch (error) {
        logger.error('Failed to broadcast character update', { err: error });
        // Don't fail the request if broadcast fails
      }
      // Saved down to 0 hit points: the tokens lose the Concentrating mark with the sheet's concentration.
      const hpOf = (sheet: Prisma.JsonValue) => extractCharacterHp(updatedCharacter.gameSystem, readJsonObject(sheet))?.current ?? 1;
      if (updatedCharacter.gameSystem === 'FIFTH_EDITION' && hpOf(character.data) > 0 && hpOf(updatedCharacter.data) <= 0) {
        try {
          await clearConcentrationMarks(sheetCampaignId, updatedCharacter.id, userId);
        } catch (error) {
          logger.warn('Concentration mark not taken off the tokens; the save stands', { err: error, characterId: updatedCharacter.id });
        }
      }
      // Rage ends there too, whatever the hit points were before: a page that still had it running may save it back.
      if (updatedCharacter.gameSystem === 'FIFTH_EDITION' && hpOf(updatedCharacter.data) <= 0) {
        try {
          await endStatesAtZero(sheetCampaignId, updatedCharacter.id, userId);
        } catch (error) {
          logger.warn('States not ended at 0 hit points; the save stands', { err: error, characterId: updatedCharacter.id });
        }
      }
      // Hit points the GM lowers on the sheet are damage, dealt by nobody the table knows. With another maximum, or on a player's own save, it is the sheet being edited.
      const [had, has] = [character.data, updatedCharacter.data].map((sheet) => extractCharacterHp(updatedCharacter.gameSystem, readJsonObject(sheet)));
      const lost = had && has && had.max === has.max && has.current < had.current ? had.current + had.temp - has.current - has.temp : 0;
      if (isGm && lost > 0) {
        inBackground('item effects on damage dealt on the sheet', () =>
          runTriggers(sheetCampaignId, [{ characterId: updatedCharacter.id, moment: { on: 'takeDamage', damageTypes: [], amount: lost } }], {}));
      }
    }

    // A campaign whose map holds a token for this character still needs to
    // repaint it, even when the character does not belong to that campaign —
    // which is the ordinary case once `campaignId` is null, and the reason the
    // token used to sit on the old picture until it was removed and re-added.
    //
    // The sheet itself is deliberately NOT sent here. Membership of the
    // character's campaign is what entitles someone to read it, and these
    // campaigns are by definition not that one; they get the id and the fact
    // that a token moved on, which is all a repaint needs.
    try {
      for (const affectedCampaignId of campaignsWithChangedTokens) {
        if (affectedCampaignId === sheetCampaignId) continue;
        broadcastToCampaign(affectedCampaignId, 'character.updated', {
          characterId: updatedCharacter.id,
          tokensChanged: true,
        });
      }
    } catch (error) {
      logger.error('Failed to broadcast token repaint', { err: error });
    }

    return res.status(200).json({
      message: 'Personagem atualizado.',
      character: characterForReader(updatedCharacter, isGm),
    });
  } catch (error) {
    if (error instanceof TooManyAttuned) {
      return res.status(400).json({ error: 'Validation Error', message: ATTUNE_LIMIT });
    }
    logger.error('Error updating character', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Não foi possível atualizar o personagem.',
    });
  }
});

/**
 * DELETE /api/characters/:id
 * Delete a character
 * Requires: Authentication
 * Authorization: Character owner only
 */
router.delete('/:id', authenticated, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.session.userId!;
    const { id } = req.params;

    const character = await prisma.character.findUnique({
      where: { id },
    });

    if (!character) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Personagem não encontrado.',
      });
    }

    if (!(await mayReadCharacter(character, userId))) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Personagem não encontrado.',
      });
    }

    // Only owner can delete
    if (character.userId !== userId) {
      return res.status(403).json({
        error: 'Forbidden',
        message: 'Só o dono do personagem pode excluí-lo.',
      });
    }

    // Off every member's list as it goes, so no list names a character that
    // is not there, and the campaign's open pages take it off their roster.
    const deletedFrom = await prisma.$transaction(async (tx) => {
      const held = await holdCharacter(tx, id);
      await removeFromEveryMemberCharacters(tx, id);
      await tx.character.delete({ where: { id } });
      return held?.campaignId ?? null;
    });
    if (deletedFrom) announceCharacter(deletedFrom, 'character.deleted', id, userId);

    return res.status(200).json({
      message: 'Personagem excluído.',
    });
  } catch (error) {
    logger.error('Error deleting character', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Não foi possível excluir o personagem.',
    });
  }
});

/**
 * POST /api/characters/:id/assign
 * Assign a character to a campaign (or unassign if campaignId is null/empty)
 * Requires: Authentication
 * Authorization: Character owner only
 * Validation: User must be a member of the target campaign (if assigning)
 */
router.post('/:id/assign', authenticated, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.session.userId!;
    const { id } = req.params;
    const { campaignId } = req.body;

    // A campaign id, or null, "" or nothing to unassign.
    if (campaignId !== undefined && campaignId !== null && typeof campaignId !== 'string') {
      return res.status(400).json({
        error: 'Validation Error',
        message: 'campaignId deve ser o ID de uma campanha, ou null para desvincular.',
      });
    }

    const character = await prisma.character.findUnique({
      where: { id },
    });

    if (!character) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Personagem não encontrado.',
      });
    }

    if (!(await mayReadCharacter(character, userId))) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Personagem não encontrado.',
      });
    }

    const unassigning = !campaignId || campaignId === '';

    // The owner assigns and unassigns their character. The GM of the
    // campaign it is in may also take it out of that campaign, as the GM
    // guide says; it stays with its owner. A character still naming a
    // campaign its owner has left is the owner's alone, as for reading and
    // editing it. Nobody else may do either.
    if (character.userId !== userId) {
      const runsItsCampaign = unassigning && character.campaignId !== null
        && (await prisma.campaignMembership.findUnique({
          where: { userId_campaignId: { userId, campaignId: character.campaignId } },
          select: { role: true },
        }))?.role === 'GM'
        && (await ownerStillIn(character.userId, character.campaignId));
      if (!runsItsCampaign) {
        return res.status(403).json({
          error: 'Forbidden',
          message: unassigning
            ? 'Só o dono do personagem, ou o mestre da campanha dele, pode tirá-lo de uma campanha.'
            : 'Só o dono do personagem pode vinculá-lo a uma campanha.',
        });
      }
    }
    const ownerId = character.userId;

    // Handle unassignment (campaignId is null, empty string, or undefined)
    if (unassigning) {
      // Out of the campaign the character is in as it stands under its lock,
      // and off the owner's list there, whoever asked.
      const { updatedCharacter, leftCampaignId } = await prisma.$transaction(async (tx) => {
        const held = await holdCharacter(tx, id);
        const leftCampaignId = held?.campaignId ?? null;
        if (leftCampaignId) await removeFromMemberCharacters(tx, ownerId, leftCampaignId, id);
        const updatedCharacter = await tx.character.update({
          where: { id },
          data: { campaignId: null },
          include: {
            campaign: {
              select: {
                id: true,
                name: true,
                gameSystem: true,
              },
            },
          },
        });
        return { updatedCharacter, leftCampaignId };
      });

      if (leftCampaignId) announceCharacter(leftCampaignId, 'character.unassigned', id, ownerId);

      return res.status(200).json({
        message: 'Personagem desvinculado da campanha.',
        character: characterForReader(updatedCharacter, false),
      });
    }

    // Handle assignment - validate campaign exists and user is a member
    const campaign = await prisma.campaign.findUnique({
      where: { id: campaignId },
      select: {
        id: true,
        name: true,
        gameSystem: true,
      },
    });

    if (!campaign) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Campanha não encontrada.',
      });
    }

    // Check if user is a member of the campaign
    const membership = await prisma.campaignMembership.findUnique({
      where: {
        userId_campaignId: {
          userId,
          campaignId,
        },
      },
    });

    // A campaign the caller is not in answers as one that is not there.
    if (!membership) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Campanha não encontrada.',
      });
    }

    // Enforce game system compatibility:
    // flexible character (null) only goes to flexible campaigns (null), and vice versa.
    // typed characters must match the campaign's game system exactly.
    const charSystem = character.gameSystem;
    const campSystem = campaign.gameSystem;

    if (!systemsCompatible(charSystem, campSystem)) {
      return res.status(400).json(gameSystemMismatch(charSystem, campSystem));
    }

    // Moved under the character's lock, from the campaign it is in as it
    // stands then: off the owner's list there, onto the new one's. Read
    // before the lock, a move made meanwhile left it listed in both. Coming
    // from another campaign, or from none, it leaves the GM's Notes
    // behind: they are the last GM's, and the owner may be this
    // campaign's GM.
    const { updatedCharacter, fromCampaignId } = await prisma.$transaction(async (tx) => {
      const held = await holdCharacter(tx, id);
      const fromCampaignId = held?.campaignId ?? null;
      if (fromCampaignId && fromCampaignId !== campaignId) await removeFromMemberCharacters(tx, userId, fromCampaignId, id);
      await addToMemberCharacters(tx, userId, campaignId, id);
      if (fromCampaignId !== campaignId) await clearGmNotes(tx, id);
      const updatedCharacter = await tx.character.update({
        where: { id },
        data: { campaignId },
        include: {
          campaign: {
            select: {
              id: true,
              name: true,
              gameSystem: true,
            },
          },
        },
      });
      return { updatedCharacter, fromCampaignId };
    });

    // Both campaigns' open pages follow: the one it left, and the one it joined.
    if (fromCampaignId && fromCampaignId !== campaignId) announceCharacter(fromCampaignId, 'character.unassigned', id, userId);
    announceCharacter(campaignId, 'character.assigned', id, userId);

    return res.status(200).json({
      message: 'Personagem vinculado à campanha.',
      character: characterForReader(updatedCharacter, membership.role === 'GM'),
    });
  } catch (error) {
    logger.error('Error assigning character to campaign', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Não foi possível vincular o personagem à campanha.',
    });
  }
});

/**
 * POST /api/characters/:id/copy
 * Create a copy of an existing character
 * Requires: Authentication
 * Authorization: Character owner only
 */
router.post('/:id/copy', authenticated, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.session.userId!;
    const { id } = req.params;

    // Fetch the original character
    const originalCharacter = await prisma.character.findUnique({
      where: { id },
    });

    if (!originalCharacter) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Personagem não encontrado.',
      });
    }

    if (!(await mayReadCharacter(originalCharacter, userId))) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Personagem não encontrado.',
      });
    }

    // Check ownership
    if (originalCharacter.userId !== userId) {
      return res.status(403).json({
        error: 'Forbidden',
        message: 'Você não tem permissão para copiar este personagem.',
      });
    }

    // Create a copy with modified name. Not the GM's Notes: they are the
    // GM's, and the copy is in no campaign. The copy's name goes into the
    // sheet too: a save takes the sheet's name for the record.
    // A Horror d100 sheet still in the shape before 1.7.0 is copied converted.
    const name = copyName(originalCharacter.name);
    const sheet = sheetWithoutGmNotes(originalCharacter.gameSystem, sheetAsRead(originalCharacter.gameSystem, originalCharacter.data));
    const stored = readJsonObject(sheet);
    const named = originalCharacter.gameSystem && stored
      ? applyIdentityToSheet(originalCharacter.gameSystem, stored, name, '')
      : sheet;
    // What the GM gave the original is not doubled: a player's copy has it as plain items.
    const copiedSheet = originalCharacter.gameSystem === 'FIFTH_EDITION'
      ? await withLibraryLinks(keepCasts(named, null), null, originalCharacter.campaignId, await isGmOf(userId, originalCharacter.campaignId))
      : named;
    const copiedCharacter = await prisma.$transaction(async (tx) => {
      await roomForCharacter(tx, userId);
      return tx.character.create({
        data: {
          userId,
          name,
          data: toJson(copiedSheet),
          tokenImageUrl: originalCharacter.tokenImageUrl,
          gameSystem: originalCharacter.gameSystem,
          campaignId: null, // Copies are unassigned by default
        },
      });
    });

    return res.status(201).json({
      message: 'Personagem copiado.',
      character: copiedCharacter,
    });
  } catch (error) {
    if (error instanceof CharacterLimitReached) {
      return res.status(400).json({ error: 'Validation Error', message: CHARACTER_LIMIT_REACHED });
    }
    logger.error('Error copying character', { err: error });
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Não foi possível copiar o personagem.',
    });
  }
});

export default router;

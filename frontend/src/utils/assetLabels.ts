/**
 * How an asset's name and tags are shown. A map drawn in the app is stored
 * under an English name and a tag of the server's own, both kept as they are;
 * the screen says them in the app's language.
 */

import i18n from '@/i18n';
import { DRAWN_MAP_TAG } from '@/constants/assetLimits';

/** The name services/drawnPicture gives every drawn map. */
export const DRAWN_PICTURE_NAME = 'Drawn map';

/** Only a picture the server tagged as drawn: an uploaded one keeps the name its owner gave it. */
export const assetNameLabel = (asset: { name: string; tags?: string[] }): string =>
  asset.name === DRAWN_PICTURE_NAME && asset.tags?.includes(DRAWN_MAP_TAG) ? i18n.t('assets.drawnMap') : asset.name;

export const assetTagLabel = (tag: string): string => (tag === DRAWN_MAP_TAG ? i18n.t('assets.drawnMapTag') : tag);

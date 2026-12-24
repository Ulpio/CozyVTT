import { ASSET_LIMITS } from '@/constants/assetLimits';

/**
 * A name for an upload made from other text, such as a file's name or a
 * character's: trimmed, and cut to the longest name the server keeps, so an
 * upload is never refused for the name the app gave it. A character whose two
 * halves would be split by the cut loses both.
 */
export function assetNameFrom(text: string, maxLength: number = ASSET_LIMITS.maxNameLength): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxLength) return trimmed;
  let end = maxLength;
  const code = trimmed.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return trimmed.slice(0, end);
}

/** A map's name from its picture's: no file extension, spaces for underscores. */
export function mapNameFrom(pictureName: string, maxLength: number): string {
  const words = pictureName.replace(/\.(png|jpe?g|webp|gif|avif|bmp)$/i, '').replace(/[_\s]+/g, ' ');
  return assetNameFrom(words, maxLength);
}

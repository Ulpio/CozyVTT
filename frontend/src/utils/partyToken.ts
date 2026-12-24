import type { Campaign, Token } from '@/types';
import { TokenType } from '@/types';

/** Whether a token is of the party: of type player, or bound to a character that a member who is not the GM owns. */
export function isPartyToken(token: Pick<Token, 'type' | 'characterId'>, campaign: Pick<Campaign, 'memberships' | 'characters'> | null | undefined): boolean {
  if (token.type === TokenType.PLAYER) return true;
  const owner = token.characterId ? campaign?.characters?.find((c) => c.id === token.characterId)?.userId : undefined;
  return owner !== undefined && campaign?.memberships?.some((m) => m.userId === owner && m.role !== 'GM') === true;
}

import { describe, it, expect } from 'vitest';
import { tokenDisplayName, tokenPublicName, characterRollPublicName } from '../tokenDisplayName';

describe('tokenDisplayName', () => {
  it('names a token this viewer was sent whole', () => {
    expect(tokenDisplayName({ name: 'Goblin', obscured: false })).toBe('Goblin');
  });

  it('calls a masked token an unknown creature', () => {
    // A player receives an obscured token with its name blanked
    expect(tokenDisplayName({ name: '', obscured: true })).toBe('Unknown creature');
  });

  it('shows the GM the real name of a token they obscured', () => {
    expect(tokenDisplayName({ name: 'Goblin', obscured: true })).toBe('Goblin');
  });
});

describe('tokenPublicName', () => {
  it('is the name in front of the whole table, so an obscured token is never named', () => {
    expect(tokenPublicName({ name: 'Goblin', obscured: true })).toBe('Unknown creature');
    expect(tokenPublicName({ name: 'Goblin', obscured: false })).toBe('Goblin');
    expect(tokenPublicName({ name: 'Goblin' })).toBe('Goblin');
  });

  it('never names a hidden token either, which players are not sent at all', () => {
    expect(tokenPublicName({ name: 'Ambusher', visible: false })).toBe('Unknown creature');
    expect(tokenPublicName({ name: 'Goblin', visible: true })).toBe('Goblin');
  });
});

describe('tokenPublicName on the spirit layer', () => {
  it('never names a spirit-plane token, which players on the material plane are not sent', () => {
    expect(tokenPublicName({ name: 'Wraith', layer: 'spirit' })).toBe('Unknown creature');
    expect(tokenPublicName({ name: 'Goblin', layer: 'token' })).toBe('Goblin');
  });
});


// A roll from a token bound to a character is filed under the token's name,
// as the server files its checks: a renamed token's attack told who it was.
// From a token players are not sent, or may not name, it must be filed under
// no name at all, as the stat-block roll already was.
describe('characterRollPublicName', () => {
  it('is the name of a token the table can see and name, whoever rolls', () => {
    expect(characterRollPublicName({ name: 'Guarda', visible: true, layer: 'token' }, 'dm')).toBe('Guarda');
    expect(characterRollPublicName({ name: 'Guarda', visible: true, layer: 'token', controlledBy: 'alice' }, 'alice')).toBe('Guarda');
  });

  it('is none for a roll made from no token', () => {
    expect(characterRollPublicName(undefined, 'dm')).toBeUndefined();
  });

  it('files a roll from an obscured, hidden or spirit-plane token under no name', () => {
    expect(characterRollPublicName({ name: 'Shadow Assassin', obscured: true }, 'dm')).toBe('Unknown creature');
    expect(characterRollPublicName({ name: 'Shadow Assassin', visible: false }, 'dm')).toBe('Unknown creature');
    expect(characterRollPublicName({ name: 'Shadow Assassin', layer: 'spirit' }, 'dm')).toBe('Unknown creature');
  });

  // The dice log already says who rolled, so a player's own token hides
  // nothing by going unnamed; a player who has crossed to the spirit plane
  // still rolls as their character.
  it('keeps the character name when the roller controls an unnamed token', () => {
    expect(characterRollPublicName({ name: 'Alice', layer: 'spirit', controlledBy: 'alice' }, 'alice')).toBeUndefined();
    expect(characterRollPublicName({ name: 'Alice', obscured: true, controlledBy: 'alice' }, 'alice')).toBeUndefined();
    expect(characterRollPublicName({ name: 'Alice', layer: 'spirit', controlledBy: 'alice' }, 'dm')).toBe('Unknown creature');
  });
});

describe('the unknown creature placeholder in Portuguese', () => {
  it('is shown as criatura desconhecida', async () => {
    const { inPortuguese } = await import('@/test/inPortuguese');
    await inPortuguese(() => {
      expect(tokenDisplayName({ name: '', obscured: true })).toBe('criatura desconhecida');
      expect(tokenPublicName({ name: 'Goblin', obscured: true })).toBe('criatura desconhecida');
      expect(characterRollPublicName({ name: 'X', layer: 'spirit' }, 'dm')).toBe('criatura desconhecida');
    });
  });
});

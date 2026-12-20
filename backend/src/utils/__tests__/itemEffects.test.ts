import { readFileSync } from 'fs';
import path from 'path';
import { slotsForKind } from '../itemEffects';

describe('slotsForKind', () => {
  it('gives a ring two slots', () => {
    expect(slotsForKind('ring')).toEqual(['ring1', 'ring2']);
  });

  it('gives a consumable no slot', () => {
    expect(slotsForKind('consumable')).toEqual([]);
  });

  it('lets a staff go in either hand or both', () => {
    expect(slotsForKind('staff')).toEqual(['main', 'off', 'both']);
  });
});

describe('parity with the frontend copy', () => {
  it('is byte-for-byte identical to frontend/src/utils/itemEffects.ts', () => {
    const backendCopy = readFileSync(path.resolve(__dirname, '../itemEffects.ts'), 'utf8');
    const frontendCopy = readFileSync(
      path.resolve(__dirname, '../../../../frontend/src/utils/itemEffects.ts'),
      'utf8'
    );
    expect(backendCopy).toBe(frontendCopy);
  });
});

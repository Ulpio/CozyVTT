/** Who was sent each target of a card, without the database. */

import { markSeenBy } from '../actionResolver/common';

it('works out nobody\'s sight for an action with no target', () => {
  const map = new Proxy({}, { get: () => { throw new Error('the map was read'); } });
  expect(() => markSeenBy([], map as Parameters<typeof markSeenBy>[1], [{ userId: 'u', role: 'PLAYER', spiritVisible: false }])).not.toThrow();
});

// ============================================
// The rests the rest buttons (RestControls) took and say themselves, so the
// toasts of action results do not say them again. The card and the answer to
// the request come in either order. A rest from anywhere else, like the
// initiative panel's for the whole party, is never claimed.
// ============================================

/** Rests asked for whose card has not come yet and whose message is not known. */
let asked = 0;
/** Rests answered before their card came, by message. */
const answered = new Set<string>();
/** Cards that came before their answer, by message. */
const claimed = new Set<string>();

/** Called as a rest is asked for; the function returned takes the answer's message id, or none when it was refused. */
export function expectOwnRest(): (messageId?: string) => void {
  asked += 1;
  return (messageId) => {
    // Its card came first and was claimed already.
    if (messageId !== undefined && claimed.delete(messageId)) return;
    asked = Math.max(0, asked - 1);
    if (messageId !== undefined) answered.add(messageId);
  };
}

/** Whether this rest's card is one the rest buttons say; it is claimed once. */
export function claimOwnRest(messageId: string): boolean {
  if (answered.delete(messageId)) return true;
  if (asked === 0) return false;
  asked -= 1;
  claimed.add(messageId);
  return true;
}

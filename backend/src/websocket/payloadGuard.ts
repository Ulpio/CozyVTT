/**
 * An event that came with null, nothing or a bare value where its payload
 * goes is handed to its handler with an empty payload instead.
 *
 * Most handlers take their payload apart at once, and null had them throw a
 * TypeError, which filled the log. With an empty one each answers as it
 * answers any payload missing its fields, after its own checks of campaign,
 * ceiling and role. The connection's middleware (events.ts) calls this for
 * every event, so a new one is covered by being registered.
 */

/** `packet` is the event's name and what the client sent after it, changed in place. */
export function givePayload(packet: unknown[]): void {
  const payload = packet[1];
  // An acknowledgement sent alone is first, where the events that carry no payload read it.
  if (typeof payload === 'function' || (typeof payload === 'object' && payload !== null)) return;
  packet[1] = {};
}

# CozyVTT WebSocket Documentation

**Last Updated:** 2026-10-31

> **This is not a public API.** These events are the ones CozyVTT's own web
> client sends and receives. They are not versioned, carry no compatibility
> promise, and may change shape or disappear in a point release. A program
> *can* use them: signing in with `POST /api/auth/login` returns a session
> cookie that authenticates the Socket.io connection as that user, with that
> user's permissions and no stability promise.

## Table of Contents

1. [Overview](#overview)
2. [Connection Setup](#connection-setup)
3. [Authentication](#authentication)
4. [Event Reference](#event-reference)
5. [Token Movement — a worked example](#token-movement--a-worked-example)
6. [Fog, lighting and explored memory](#fog-lighting-and-explored-memory)
7. [Drawings on the map](#drawings-on-the-map)
8. [Error Handling](#error-handling)
9. [Client Examples](#client-examples)
10. [Testing](#testing)
11. [Event Inventory](#event-inventory)

---

## Overview

CozyVTT uses Socket.io for real-time bidirectional communication between clients and server. WebSocket connections enable features like:

- Real-time token movement
- Dice roll synchronization (public and secret rolls)
- In-game chat, whispers to one member included
- Map switching (the GM's `map.change`)
- Wall segment management (add, remove, bulk operations) and doors
- Light sources, manual fog of war and explored memory
- Map pings
- Drawing on the map, the previews of strokes on their way and the laser pointer
- Spirit layer control and per-token visibility
- Initiative tracker (combat state, turn advancement)
- Announcements of the session lifecycle (`session.started`, `session.paused`, `session.resumed`, `session.ended`)
- Vibe tracker updates
- Atmosphere effects and ambient audio
- Character HP updates

Five things people expect on the socket are not there:

- **Creating, editing and deleting a token** are REST calls (`POST`, `PUT` and
  `DELETE` under `/api/campaigns/{campaignId}/maps/{id}/tokens`). There is no
  token event for them: when the map is the one the campaign is showing, each
  route sends every connected member `map.changed` with the map as they may see
  it (the event `map.change` sends), and the initiative order again while
  something is in it. The map goes up to 100 ms after the change, at most once
  in that time for each map and as it stands then, so a burst of changes
  arrives as one map. A script needs to send nothing more, and a player's edit
  to a token they control reaches the table the same way. Moving a token is the
  one token change with socket events of its own (below).
- **Starting, pausing, resuming and ending a session** are REST calls too
  (`POST /api/campaigns/{campaignId}/sessions`, then `PUT .../sessions/{sessionId}/pause`,
  `PUT /api/campaigns/{campaignId}/resume` and `PUT .../sessions/{sessionId}/end`). The
  socket only carries the `session.*` announcements the server broadcasts when
  one of them happens.
- **Saving the vibe periods** is a REST call (`PUT /api/campaigns/{campaignId}/vibe`,
  or `vibeSettings` in `PUT /api/campaigns/{campaignId}`, which saves them the same way);
  switching period is `vibe.update`. The save sends every connected member
  `vibe.settings.updated` with `campaignId`, the stored `vibeSettings`,
  `currentVibe`, `updatedBy` and `timestamp`. `currentVibe` is the period in
  force under the spelling it was saved with, or `null` once that period was
  renamed or deleted. When the period in force has a new track,
  `atmosphere.audio.updated` follows with it if the table was playing the old
  one or nothing; when the vibe ends while its track plays, with none. A track
  the GM put on over the vibe is left playing.
- **Saving Campaign Settings** is a REST call (`PUT /api/campaigns/{campaignId}`).
  When the save carries the name, description, game system, chat cooldown or
  **Players may draw**, changed or not, every connected member is sent
  `campaign.settings.updated` with `campaignId`, `name`, `description`,
  `gameSystem`, `chatCooldownEnabled`, `chatCooldownSeconds` and
  `playersMayDraw` as stored. A refused save sends nothing.
- **Changing the item library** is a set of REST calls
  (`/api/campaigns/{campaignId}/items`). Editing, archiving or restoring an
  item that a character of the campaign carries sends every connected member
  `campaign.item.changed` with `campaignItemId` and nothing else; a page that
  shows the item reads it again (`GET .../items/{itemId}`). Creating or
  duplicating an item, changing one nobody carries, and a refused change send
  nothing: no sheet shows the item. That read answers anyone but the GM `404`
  until a character whose sheet they may read carries the item. An edit that changed characters' sheets also sends
  `character.updated` for each.
- **Handing the GM's seat to another member** is a REST call
  (`PUT /api/campaigns/{campaignId}/gm`, also answered at `.../dm`, the path
  versions before 1.7.0 gave it). The campaign is then sent
  `campaign.gm.transferred` with `campaignId`, `previousGmId` and `newGmId`.
  For this release the same payload, which also carries the fields older
  versions read, `previousDmId` and `newDmId`, goes out a second time as
  `campaign.dm.transferred`, the name those versions listen for; it goes in
  the release after.

### Architecture

```
┌─────────────────┐         WebSocket         ┌─────────────────┐
│                 │ ◄─────────────────────────► │                 │
│  Client A (GM)  │         Socket.io          │  CozyVTT Server │
│                 │ ◄─────────────────────────► │                 │
└─────────────────┘                             └─────────────────┘
                                                         ▲
                                                         │
                                                         │
                                                         ▼
                                                ┌─────────────────┐
                                                │  Client B       │
                                                │  (Player)       │
                                                └─────────────────┘
```

### Room Structure

**User Rooms:**
- Each user has a personal room (userId), holding every socket of theirs in every campaign they have open
- The server uses it to reach all of them at once: `invitation.received` and `invitation.withdrawn`, a role change, a removal or a leave, an ended sign-in
- A whisper does not go through it: it goes to the sender's and the recipient's sockets in the campaign it was sent in

**Campaign Rooms:**
- Each campaign has a room (campaignId)
- Members join via `authenticate` event
- One campaign per connection: authenticating a connection into another
  campaign leaves every other campaign room first, and each of those gets
  `user.left` and a fresh `presence.state`. `authenticate` events on one
  connection are handled one at a time, so two sent together end with the
  connection in the last campaign only
- Every broadcast that reads a connection's role skips a connection whose
  campaign is not the room being broadcast to
- Deleting a campaign empties its room: every connection in it gets
  `campaign.access.revoked` with reason `campaign-deleted` ("This campaign was
  deleted.") and forgets the campaign
- Used for broadcasting game events. A map's own events reach only those who
  may read the map: every member for the campaign's current map, the GM's
  sockets for any other (see **A map a player may read is the campaign's
  current one** under Fog, lighting and explored memory)

---

## Connection Setup

### Client-Side Connection

```javascript
import io from 'socket.io-client';

// IMPORTANT: Must be logged in via REST API first
// Session cookie required for authentication

const socket = io('http://localhost:4000', {
  withCredentials: true,  // Send session cookie
  transports: ['websocket', 'polling']
});

// Connection established
socket.on('connect', () => {
  console.log('Connected:', socket.id);
});

// Server acknowledges connection
socket.on('connected', (data) => {
  console.log('User ID:', data.userId);
  console.log('Timestamp:', data.timestamp);
});

// Connection errors
socket.on('connect_error', (error) => {
  console.error('Connection failed:', error.message);
});

// Disconnection
socket.on('disconnect', (reason) => {
  console.log('Disconnected:', reason);
});
```

**The longest message the server reads is 1,000,000 bytes** (Socket.IO's `maxHttpBufferSize`, counted as the client sends the event: its packet types, then the event's name and payload as JSON). A longer one is not read: the connection closes, and the client has to connect and authenticate again. The web client sends a fog box that would be longer in parts (see **Manual fog of war** below).

### Prerequisites

1. **Login via REST API:**
```javascript
const response = await fetch('http://localhost:4000/api/auth/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  credentials: 'include', // Important!
  body: JSON.stringify({
    email: 'you@example.com',
    password: 'your-own-password'
  })
});
```

2. **Obtain session cookie:**
- Cookie name: `cozyvtt.sid`
- Automatically sent with WebSocket handshake if `withCredentials: true`

3. **Connect to WebSocket:**
```javascript
const socket = io('http://localhost:4000', {
  withCredentials: true
});
```

A handshake a browser marks as made from another site (`Sec-Fetch-Site` of
`same-site` or `cross-site`) is refused unless its `Origin` is exactly
`CORS_ORIGIN`, as the HTTP API refuses such a request. A program that is not
a browser sends no such header and connects as above. That refusal is what makes
the client's `connect_error` fire; a connection with no usable sign-in is
accepted and then ended, as the next paragraph says.

The handshake accepts a sign-in with no two-factor step left to finish, made
less than 30 days ago (`REMEMBER_ME_MAX_AGE`, 30 days unless set otherwise),
whose account still exists, has no password change due and is not an
administrator past their 7 days without two-factor authentication. Anything else is refused with
`error { message: 'Unauthorized' }` and disconnected: a session that has passed
the password step but not the code, a sign-in older than 30 days, one whose
account must set a new password, must set up two-factor authentication or no
longer exists, one that has ended, and a
connection with no session cookie at all. The connection itself is accepted
first: the client sees `connect`, then the `error` event, then `disconnect`
with the reason `io server disconnect`. It never sees `connected`. Every
`authenticate` reads the sign-in from the session store again (still there,
past the two-factor step, under 30 days old, and the same user's) and the
account's two-factor deadline, so a sign-in that ends later (signing out,
expiry, a password change elsewhere) cannot join a campaign, nor can an
administrator whose 7 days ran out while the connection was open. A database
error while the deadline is checked lets the connection through, as the HTTP
API lets the request through. An open connection is also checked on a timer:
every minute it is ended once its sign-in is past the 30 days, and every five
minutes once its sign-in has left the session store, or its administrator
has run out of days, each with `campaign.access.revoked` (reason `signed-out`)
and then a disconnect.

While an administrator restores a backup, from the moment the database starts
being replaced until the restore ends, every open connection is sent
`campaign.access.revoked` with reason `signed-out` and the message "The instance is being
restored from a backup. Sign in again once it has finished." and closed, and a new connection is sent `error` with the message "The instance
is being restored from a backup. Try again in a minute; everyone signs in again
once it has finished." and closed. A connection whose handshake was still
under way as the database began to be replaced, and that got in regardless, is
ended the same way once the backup is loaded, with the message "The instance was restored from
a backup. Sign in again." The restored database holds no sign-ins, so a client
signs in again afterwards, and the initiative order kept in memory is cleared.
The HTTP API answers 503 for the same span.

---

## Authentication

### Campaign Authentication

Before sending/receiving game events, authenticate to a campaign. Send
`authenticate` once `connected` has arrived: the server registers a
connection's event handlers only after the handshake's sign-in check, which
reads the database, so an `authenticate` sent on `connect` can reach it first
and is then dropped without an answer. The server sends `connected` on every
new connection, an automatic reconnect included, so that is also where a client
joins again.

```javascript
socket.on('connected', () => {
  socket.emit('authenticate', {
    campaignId: 'campaign-uuid-here'
  });
});

// Success
socket.on('authenticated', (data) => {
  console.log('Authenticated to campaign:', data.campaignId);
  console.log('Your role:', data.role); // GM, PLAYER, or SPECTATOR
});

// Error
socket.on('error', (data) => {
  console.error('Authentication failed:', data.message);
});
```

### Authentication Flow

```
1. Client emits 'authenticate' with campaignId
2. Server validates:
   - `campaignId` is given, as text ("Campaign ID required" otherwise)
   - The sign-in the connection was opened under is still signed in: still
     in the session store, past the two-factor step and under 30 days old
     (checked on every `authenticate`, not only when the connection opened);
     if not, the server answers `error` "Unauthorized" and closes the connection
   - The account is not an administrator past their 7 days without two-factor
     authentication; if it is, the same "Unauthorized" and close
   - The campaign exists and the user is a member of it. If not, the socket
     is sent 'campaign.access.revoked' (reason 'campaign-deleted', or
     'removed' or 'left' within a minute of a removal or a leave, otherwise
     'not-member'), leaves every campaign room it is in and gets no
     'authenticated'
3. In one step after that check, the socket leaves every other campaign room
   it is in, joins the campaign room and takes the campaignId and role
4. Each campaign left gets 'user.left' and a fresh 'presence.state'. A
   removal from the new campaign made meanwhile ends the join here: the
   socket is sent 'campaign.access.revoked' and no 'authenticated'
5. The server reads the membership once more: if it is gone the socket is
   sent 'campaign.access.revoked' (reason 'removed' or 'left', as the removal
   or the leave said, or 'not-member' when the server has no record of which
   from the last minute), leaves the campaign and gets no 'authenticated'; if
   the role changed, the socket takes the new one
6. Server emits 'authenticated' to client, with the role from step 5, so a
   state request sent on hearing it is answered for that role
7. If the socket was already in this campaign with the same role (a re-join),
   the server sends 'presence.state' to that socket alone; nobody else is
   told. Otherwise it broadcasts 'user.joined' to the other campaign members,
   then 'presence.state' to the whole campaign
```

### Permission Checks

All game events require campaign authentication:
- Token movement
- Dice rolls
- Chat messages
- Map changes

Specific events also check role:
- GM can move any token
- Player can only move tokens they control
- Player can end the turn of a combatant they play (`initiative.next`): its token is theirs, or its character is. Everything else about the order is the GM's, but for a player's own `initiative.roll` before the fight starts
- Spectator can send chat messages, whispers among them, and map pings but cannot roll dice, roll initiative, move tokens, open or close doors, draw on the map or erase a drawing, or change a character's hit points or hit dice

---

## Event Reference

The connection, authentication and presence events, with their payloads.
For every other event, see the [Event Inventory](#event-inventory).

### Connection Events

#### `connected`
**Direction:** Server → Client
**When:** After successful WebSocket connection, once the sign-in and the per-account connection limit have been checked; on every new connection, a reconnect included. Send `authenticate` after it
**Payload:**
```typescript
{
  userId: string;      // Your user ID
  timestamp: string;   // ISO 8601 timestamp
}
```

#### `disconnect`
**Direction:** Server → Client (automatic)
**When:** Connection lost
**Reason:** String explaining why (e.g., "transport close", "client namespace disconnect")

---

### Authentication Events

#### `authenticate`
**Direction:** Client → Server
**Purpose:** Join a campaign room
**Payload:**
```typescript
{
  campaignId: string;  // UUID of campaign to join
}
```
**Response:** `authenticated`, `campaign.access.revoked` or `error`. `error` "Unauthorized", followed by the server closing the connection, means the sign-in this connection was opened under has ended (signed out, expired, older than 30 days, or ended by a password change), or the account is an administrator past their 7 days without two-factor authentication, who must set it up first; sign in again. A campaign that does not exist, or one the user is not a member of, is answered with [`campaign.access.revoked`](#campaignaccessrevoked) (reason `campaign-deleted`; `removed` or `left` within a minute of the user's removal or leave; otherwise `not-member`), and the connection leaves every campaign room it was in. The other refusals are an `error` and leave the connection open: "Campaign ID required", and "Authentication failed" or "Internal server error" for a failure inside the server. A socket that joins the campaign it is already in, with the same role, is answered (`authenticated`, then `presence.state` to it alone) without the table being told again. Joins are under a flood ceiling; see [Flood ceilings](#fog-lighting-and-explored-memory).

#### `authenticated`
**Direction:** Server → Client
**When:** Successfully joined campaign
**Payload:**
```typescript
{
  userId: string;
  campaignId: string;
  role: 'GM' | 'PLAYER' | 'SPECTATOR';
  timestamp: string;
}
```

#### `campaign.access.revoked`
**Direction:** Server → Client
**When:** This connection may no longer use its campaign, or may not join the one it asked for: the GM removed the member, the member left the campaign (`POST /api/campaigns/:campaignId/leave`, every one of their connections to it, the one that asked included), the owner deleted the campaign, or the sign-in the connection was opened under ended (signed out, a password changed or reset, two-factor authentication turned on or off from another device, a platform role changed, the account deleted, or the instance restored from a backup), or an `authenticate` named a campaign that does not exist or one the user is not a member of. A sign-in that reaches its 30 days is told so within a minute ("Your sign-in has reached its 30-day limit. Sign in again.", or at once when a request of that sign-in is refused for it); one that expires, or is removed to keep the account at 20 sign-ins, within five minutes ("Your sign-in has ended. Sign in again."). Either way the server then closes the connection
**Payload:**
```typescript
{
  campaignId: string | null;  // the campaign the connection was in, or the one it asked to join; null if it had not joined one
  reason: 'removed' | 'left' | 'campaign-deleted' | 'signed-out' | 'not-member';
  message: string;            // a sentence for the person, e.g. "You were removed from this campaign."
}
```

What follows depends on the reason:

| `reason` | The connection afterwards | What a client should do |
| --- | --- | --- |
| `removed` | Stays open, but has left the campaign's room and is no longer authenticated to any campaign: it hears nothing from the table, and every campaign event it sends is refused. A connection that asks to join the campaign within a minute of the removal (one that was joining at the time, or reconnects) is answered the same way | Stop, show `message`, leave the campaign |
| `left` | The same as `removed`; `message` is "You left this campaign." The HTTP answer to the leave carries the same sentence, so the tab that asked may show whichever arrives first, once | The same |
| `campaign-deleted` | The same, for every connection that was in the campaign. A join of a campaign that does not exist is answered the same way, with "This campaign does not exist. It may have been deleted." | The same |
| `not-member` | The same, for a join of a campaign the user is not a member of: one they were never in, or one they left or were removed from more than a minute before. The minute is kept in the backend process's memory, so a restart starts it again with no record. `message` is "You are not a member of this campaign." and names no campaign | The same |
| `signed-out` | The server closes it straight after (`disconnect` with reason `io server disconnect`) | Do not reconnect: a new connection would be refused. Sign in again |

Before this event existed the server sent an `error` with the reason instead ("You are no longer a member of this campaign", "This campaign was deleted", or the sign-in's reason); it no longer does.

#### `user.joined`
**Direction:** Server → All Campaign Members (except sender)
**When:** User authenticates to campaign
**Payload:**
```typescript
{
  userId: string;
  timestamp: string;
}
```

#### `user.left`
**Direction:** Server → All Campaign Members
**When:** User disconnects, or authenticates the same connection into another campaign
**Payload:**
```typescript
{
  userId: string;
  timestamp: string;
}
```

> **Note:** neither `user.joined` nor `user.left` writes a chat message any more.
> They used to, and because they fire on every socket authentication and every
> disconnect — so on each page load, refresh and momentary drop — the chat log
> filled with notices. Presence is reported by `presence.state` instead.

#### `presence.state`
**Direction:** Server → All Campaign Members
**When:** Anyone joins or leaves, a member is removed or leaves the campaign, and in reply to `presence.request`
**Payload:**
```typescript
{
  campaignId: string;
  onlineUserIds: string[];   // distinct users with at least one live socket
}
```

The **whole set** is sent rather than a join/leave delta, so a client that missed
an event cannot drift out of step. A user may hold several sockets at once (two
tabs); they appear once in the list and stay in it until their last socket goes,
which is why this is derived from room membership rather than a counter.

#### `presence.request`
**Direction:** Client → Server
**Purpose:** Ask for the current set — for a view that mounted after the last
push and would otherwise show everyone offline until somebody moved.
**Payload:** None. The reply goes to the requesting socket alone.

---

### Heartbeat Events

The web client relies on Socket.io's own heartbeat and does not send `ping`. A script may send it to check that its connection still answers; the answer does not check the session. It is answered at most 10 times a second per user (see [Flood ceilings](#fog-lighting-and-explored-memory)).

#### `ping`
**Direction:** Client → Server
**Purpose:** Check connection health
**Payload:** None

#### `pong`
**Direction:** Server → Client
**Purpose:** Respond to ping
**Payload:**
```typescript
{
  timestamp: string;
}
```

---

### Error Events

#### `error`
**Direction:** Server → Client
**When:** Any operation fails
**Payload:**
```typescript
{
  message: string;  // Human-readable error message
}
```

**Common Errors:**
- "Unauthorized" - Not signed in, or the sign-in has ended or is older than 30 days, or the account is an administrator past the two-factor deadline; the server then closes the connection
- "Not authenticated to a campaign" - Must call `authenticate` first
- "You do not have permission to move this token" - Permission denied
- "Token position out of bounds" - Invalid coordinates
- "Map not found" - Invalid map ID
- "Too many … at once. …" - A flood ceiling was reached; sent once, then further refusals are silent for ten seconds (see [Flood ceilings](#fog-lighting-and-explored-memory))
- "Rate limit exceeded: too many dice rolls at once. Wait a few seconds, then roll again." - The `dice.roll` ceiling was reached; sent once in the same way
- "Too many CozyVTT tabs or devices are open on this account at once (the most is 40). Close one, then reload this page." - The user already holds 40 open sockets; the server then closes this connection
- "The instance is being restored from a backup. Try again in a minute; …" - A new connection made while a backup is being restored; the server closes it (see [Prerequisites](#prerequisites)). Connections already open are sent `campaign.access.revoked` instead
- "Text cannot contain the null character (U+0000)." - The event's payload holds U+0000 somewhere, in any text or key, which the database cannot store. Every event is checked before its handler reads it, and one holding the character is not carried out. An event sent with an acknowledgement is answered `{ ok: false, error }` with this message through it every time, and sends no `error`; without one, `error` is sent once in ten seconds for the connection, and further refusals are silent until then, as for a flood ceiling

An event sent with null, nothing or a bare value (text, a number) where its payload goes is read as one with an empty payload `{}`, and answered as any payload missing its fields is.

`error` only goes from the server to the client. Socket.io does not reserve the name, so a client can emit an event called `error`; the server ignores it, answers nothing, and writes none of its payload to the log.

---

## Token Movement — a worked example

The one subsystem documented end to end, kept because the three-event
start/move/end flow is the pattern the others follow. It is not the only
subsystem; see the [Event Inventory](#event-inventory) for the full list.

### Event Flow

```
┌─────────────────────────────────────────────────────────────┐
│                 Token Movement Lifecycle                     │
└─────────────────────────────────────────────────────────────┘

1. token.move.start
   ↓
   Client begins dragging token
   Server validates permission
   Server broadcasts to others

2. token.move (many times, throttled to 60fps)
   ↓
   Client sends position updates
   Server validates bounds
   Server broadcasts to others

3. token.move.end
   ↓
   Client finishes dragging
   Server validates permission & bounds
   Server updates database
   Server sends the final position as token.moved: on an unlit map to
   everyone the map fetch would send the token to; on a lit map to the GM
   and to each player who can see it, followed by token:appeared, while a
   player who cannot is sent token:disappeared; a hidden token's position
   reaches GMs only
```

### token.move.start

**Direction:** Client → Server
**Purpose:** Signal that user is starting to drag a token
**Payload:**
```typescript
{
  tokenId: string;  // UUID of token
  mapId: string;    // UUID of map
}
```

**Permission:**
- GM can move any token
- Player can move tokens where `controlledBy === userId`
- Spectator cannot move tokens, including one still named in a token's
  `controlledBy` from before they were demoted
- Nobody but the GM while the session is paused or has ended (campaign
  status `PAUSED` or `INACTIVE`): a player's `token.move.start` and
  `token.move.end` answer `error`, and their `token.move` frames are dropped.
  A refused `token.move.end` is also answered with a `token.moved` carrying
  the token's stored position and `movedBy: null`, to the sender and to
  everyone the drag's frames went to, since a pause can land mid-drag after
  those screens have drawn the frames and the drop. So is a drop refused
  because the sender may not move the token or act on its plane, whether
  that changed after the drag began or the drag's own `token.move.start`
  was refused too; when the sender has no accepted `token.move.start` for
  the token, only the sender is sent the correction. The correction goes
  only to those the map fetch would send the token to now, sight on a lit
  map included, so a token hidden or moved to the other plane since the
  drag began is not placed on anyone's screen. On a lit map, a screen whose
  frames took the token away is sent `token:appeared` with it first, and
  one whose frames brought the token into sight but cannot see where it
  stands is sent `token:disappeared`
- One connection's `token.move.start` and `token.move.end` for the same
  token are handled one after the other, in the order they arrive, so a
  drop sent right behind its pick-up (as the web client's arrow keys send
  the two) is judged after the pick-up, and the pick-up's broadcast reaches
  others before the drop's. Events for different tokens do not wait for
  each other

**Validation:**
- `tokenId` and `mapId` must be non-empty strings (`error` "tokenId and mapId required" otherwise)

**Broadcast:** `token.move.start` to the members the map fetch would send this token to (every GM; a player only if the token is visible and on a plane they can see), the sender excluded; on a lit map, only to those who can see the token where the drag begins. Who may be sent the drag at all, and on a lit map each player's line of sight, gets decided on this event or the first frame, and the drag's frames reuse it; it is decided again when the token is hidden, shown or moved to the other plane mid-drag, and at least once a second, so a player who changes plane or leaves the map the table is on stops receiving the frames within a second, and on a lit map a wall, door, light or token of theirs that changes counts within a second. Each frame's position is tested against the sight decided last. `movedBy` names the mover; while the token is obscured it is null for anyone but the GM and the mover, since its controller is part of what obscuring hides.
**Broadcast Payload:**
```typescript
{
  tokenId: string;
  mapId: string;
  movedBy: string | null;
}
```

**Example:**
```javascript
socket.emit('token.move.start', {
  tokenId: 'token-123',
  mapId: 'map-456'
});

// Other clients receive:
socket.on('token.move.start', (data) => {
  console.log(`${data.movedBy} started moving token ${data.tokenId}`);
  // Show drag indicator on UI
});
```

---

### token.move

**Direction:** Client → Server
**Purpose:** Update token position during drag
**Throttling:** the server passes on at most one `token.move` per 16 ms (about 60 a second) from each connection; frames that arrive inside that window are merged into the last one, without an answer. A user's frames are also held to 150 a second across all their connections, dropped without an answer past that (see [Flood ceilings](#fog-lighting-and-explored-memory)). The web client sends no more than one frame every 16 ms.
**Payload:**
```typescript
{
  tokenId: string;
  mapId: string;
  x: number;        // Grid column, in squares (the web client sends whole numbers)
  y: number;        // Grid row, in squares (the web client sends whole numbers)
}
```

**Permission:** the same as `token.move.start`, and checked again here on every
event. Nothing server-side ties a start event to the moves that follow it, so
the check on the start cannot stand in for this one.
- GM can move any token
- Player can move tokens where `controlledBy === userId`
- Spectator cannot move tokens

Once the position is on the map (see Validation), a move the sender is not
allowed to make is dropped without an `error`, because this fires up to 60 times
a second and one error per frame would be its own problem. `token.move.end`
answers properly.

**Validation:**
- Coordinates must be numbers, counted in grid squares
- X must be >= 0 and < map.width (the map's width in squares)
- Y must be >= 0 and < map.height (the map's height in squares)
- A position off the map is answered with `error` "Token position out of bounds" on every frame, and this check comes before the permission check, so a sender who may not move the token gets it too. Other invalid data (a missing id, a coordinate that is not a number, a map the sender may not read) is ignored without an answer

**Broadcast:** `token.moved` to the members the map fetch would send this token to (every GM; a player only if the token is visible and on a plane they can see), the sender excluded. On a lit map each frame goes to the GM and to the players whose tokens can see the token at that frame's position, tested against the line of sight decided for the drag (see `token.move.start`). A player who had the token and cannot see the frame's position is sent `token:disappeared` instead, once, and no frames while it stays out of their sight. A player who does not have the token and can see the frame's position is sent `token:appeared` first, with the token at that position and only the fields they may have, then the frame; this is also how a cancelled drag's last frame gives the token back to a player who lost sight of it on the way. The drop (`token.move.end`) then decides as before.
**Broadcast Payload:**
```typescript
{
  tokenId: string;
  mapId: string;
  x: number;
  y: number;
  dragging: true;          // always set on a frame; absent on the drop
  movedBy: string | null;
}
```

**Throttling Implementation:**

Frames sent faster than one every 16 ms are not all passed on: the first goes
out at once, then at most one every 16 ms, always the latest one sent, so the
last frame of a drag is never lost.

```typescript
// Server-side (utils/throttle.ts), one per connection
const handleTokenMove = throttle(async (socket, data) => {
  // Validate and broadcast
}, 16); // 16ms = ~60fps

socket.on('token.move', (data) => {
  handleTokenMove(socket, data);
});
```

**Client-Side Best Practice:**

> A frame is marked `dragging: true`, and the drop's `token.moved` is not. Treat a frame as where the token is being carried: draw it there, but keep the token's position, and so the sight, lighting and explored memory that follow from it, where it was until the drop arrives. A frame that returns the token to its own position ends the hold.
>
> A cancelled drag must send one more `token.move` back to the square the token was picked up from. The server writes nothing for a cancel, and without that frame every other client keeps showing the last position it received.

```javascript
// Positions are grid squares, not pixels. pointerToMapPixels stands for
// whatever undoes the canvas's pan and zoom; gridSize is pixels per square.
function toSquare(event) {
  const { px, py } = pointerToMapPixels(event);
  return { x: Math.floor(px / currentMap.gridSize), y: Math.floor(py / currentMap.gridSize) };
}

// Send updates as the pointer moves, at most one every 16 ms. The server
// passes on no more than that from one connection and merges the rest into
// the latest, so frames sent faster are bandwidth for nothing.
let lastFrameAt = 0;
function onMouseMove(event) {
  const now = performance.now();
  if (now - lastFrameAt < 16) return;
  lastFrameAt = now;

  const { x, y } = toSquare(event);

  socket.emit('token.move', {
    tokenId: currentToken.id,
    mapId: currentMap.id,
    x,
    y
  });
}

// Receive updates. The sender is left out of drag frames, so apply every
// token.moved: one naming yourself confirms your drop, and one after a refused
// drop puts the token back.
socket.on('token.moved', (data) => {
  updateTokenPosition(data.tokenId, data.x, data.y);
});
```

---

### token.move.end

**Direction:** Client → Server
**Purpose:** Finalize token position and save to database
**Payload:**
```typescript
{
  tokenId: string;
  mapId: string;
  x: number;        // Final grid column, a whole number of squares
  y: number;        // Final grid row, a whole number of squares
}
```

**Permission:**
- Same as `token.move.start`
- GM can move any token
- Player can only move assigned tokens

**Validation:**
- `tokenId` and `mapId` must be non-empty strings, and the coordinates whole numbers of grid squares (`error` "Invalid token move data" otherwise)
- Position must be within map bounds
- Token must exist
- User must have permission
- A drop whose footprint (the token's `size`) would hang off the far edge is moved back until it fits, as the client does before sending; the stored position and every `token.moved` carry the corrected `x` and `y`

**Database Update:**
- Updates `Map.tokens` JSON array
- Persists final position

**Broadcast:** `token.moved` to the members the map fetch would send this token to (every GM; a player only if the token is visible and on a plane they can see), the sender included. On a lit map the GM's sockets get `token.moved`, and each of those players is tested against their sight where the token stopped: one who sees it gets `token.moved` and then `token:appeared` (with the token as that player is sent it: never notes or a stat block, hit points only when its bar is on or the token is theirs, darkvision only for their own, and an obscured token as a shape with no identity), and one who does not gets `token:disappeared` if they had it (they saw it where it stood, or a frame of the drag gave it to them); one who never saw it is not told its id. When the token is one of that player's own, whoever moved it, their sight has moved with it, so they are also sent `token:appeared` or `token:disappeared` for every other token they may have, their own tokens apart, as their new sight decides. A hidden token's final position reaches GMs only. `movedBy` is null for anyone but the GM and the mover while the token is obscured.
**Broadcast Payload:**
```typescript
{
  tokenId: string;
  mapId: string;
  x: number;
  y: number;
  movedBy: string | null;
}
```

**Why broadcast to sender?**
Provides confirmation that database update succeeded. Client can use this to:
- Remove "saving..." indicator
- Revert if position doesn't match expected
- Handle optimistic UI updates

**Example:**
```javascript
// Client finishes drag
function onMouseUp(event) {
  const { x: finalX, y: finalY } = toSquare(event);  // whole squares, as above

  socket.emit('token.move.end', {
    tokenId: currentToken.id,
    mapId: currentMap.id,
    x: finalX,
    y: finalY
  });

  // Show "Saving..." indicator
  showSavingIndicator();
}

// Receive confirmation
socket.on('token.moved', (data) => {
  // Remove "Saving..." indicator
  hideSavingIndicator();

  // Update UI with final position
  setTokenPosition(data.tokenId, data.x, data.y);

  console.log('Token saved:', data);
});
```

A carried token's release comes from its carrier. When a socket disconnects
partway through a drag, or leaves the campaign while its connection stays open
(its member removed or leaving, or the socket authenticating into another campaign),
every socket its frames reached is sent `token.moved`
with the token's stored position and `movedBy: null`, or `token:disappeared`
where that socket would not be sent the token now (decided from the map as it
is then, so a token the GM has since hidden or moved to the other plane is not
given away), and no screen keeps drawing it at the last frame.

---

## Fog, lighting and explored memory

Three things decide what a player's map shows, and each has one source of truth.

**Flood ceilings.** Every event below has a per-user ceiling, counted across all of that user's sockets, so opening more connections does not multiply it. They are abuse ceilings. Every event whose row says "`error` once", and `exploration:reveal`, has a ceiling at least five times the busiest real use of that event, from the web client at a fast table or from the community MCP bridge, so nobody playing reaches one; a test plays that use and fails if one drops below five times it. The silent ceilings are not all held to that: `token.move` allows 150 frames a second against about 60 a second from one drag, `drawing:preview` 60 frames a second against the draw tool's 20, and `map.ping` is kept low on purpose, since a ping is a deliberate gesture. An event past its ceiling changes nothing. Where the table says "`error` once", the socket that sent it gets one `error` saying so (the text says what was refused and what to do: most start "Too many", and the dice refusal starts "Rate limit exceeded"), and any further refusals of that event on that socket in the next ten seconds are silent. Nothing is logged per refusal, so a flood fills neither the socket nor the log. A `dice.roll` is counted before its contents are checked, so a malformed roll, or one from a spectator, uses the allowance as a valid one does.

| Event | Ceiling per user | Past it |
| --- | --- | --- |
| `authenticate` | 50 every ten seconds; a page joins once per socket and again after each reconnect | `error` once |
| `chat.message` | 50 a second and 300 a minute; the campaign's chat cooldown, when the GM turns it on, applies as well | `error` once; a message sent with an acknowledgement is refused through it, every time |
| `character.hp.update` | 50 a second | `error` once |
| `character.hp.temporary` | 20 a second | `error` once |
| `character.hitdice.spend` | 50 a second | `error` once |
| `character.rest` | 5 a second and 60 a minute; each is a write under the characters' rows and the current map's lock | `error` once; through the acknowledgement when there is one |
| `character.item.give` | 5 a second and 60 a minute; each is a write under the character's row and a stored chat message | `error` once; through the acknowledgement when there is one |
| `gm.notice` | 10 a second and 120 a minute; each is a stored chat message | `error` once; through the acknowledgement when there is one |
| `gm.secretCheck` | 5 a second and 60 a minute; one call is one event, however many rolls (up to 20) it carries | `error` once; through the acknowledgement when there is one |
| `character.equip` | 15 a second and 300 a minute; each is a write under the character's row | `error` once; through the acknowledgement when there is one |
| `character.attune` | 10 a second and 200 a minute; each is a write under the character's row | `error` once; through the acknowledgement when there is one |
| `character.pack.open` | 5 a second and 60 a minute; each is a write under the character's row | `error` once; through the acknowledgement when there is one |
| `character.ammo.recover` | 5 a second and 60 a minute; each is a write under the character's row | `error` once; through the acknowledgement when there is one |
| `token.move.start` | 30 a second | `error` once |
| `token.move.end` | 30 a second, a budget of its own | `error` once |
| `token.light.set` | 10 a second and 120 a minute; each is a write under the map's lock and, on a lit map, line of sight for every player | `error` once; through the acknowledgement when there is one |
| The GM's events: `map.change`, `atmosphere.effect.set`, `atmosphere.audio.set`, `vibe.update`, `spirit_layer.toggle`, `spirit_layer.style_change`, `spirit_layer.token.toggle`, `initiative.add`, `initiative.remove`, `initiative.set`, `initiative.reorder`, `initiative.roll_missing`, `initiative.start`, `initiative.next`, `initiative.end`, `combat.restore`, the GM's own `initiative.roll`, `dice.clearHistory`, `exploration:reset` | 50 a second, each | `error` once |
| A player's `initiative.next` | 20 a second and 120 a minute; each reads the map to see whose the turn is | `error` once |
| `drawing:add` | 20 a second and 300 a minute; each is a write under the map's lock | `error` once; an add sent with an acknowledgement is refused through it, every time |
| `drawing:remove` | 20 a second | `error` once; through the acknowledgement when there is one |
| `drawing:clear_mine` | 5 every ten seconds | `error` once; through the acknowledgement when there is one |
| `drawing:clear` | 5 every ten seconds, a budget of its own | `error` once; through the acknowledgement when there is one |
| `token.move` (drag frames) | 150 a second; the server also passes on at most one frame per 16 ms per socket | dropped silently |
| `dice.roll` | 50 a second and 200 a minute; a spectator's roll is counted, then refused before its fields are read. A `check.roll` and a player's `initiative.roll` count against the same budget, before anything in it is checked | `error` once, starting "Rate limit exceeded"; a roll sent with an acknowledgement is refused through it, every time, which the web client's dice panel waits out |
| `action.list` | 20 a second and 300 a minute | `error` once; through the acknowledgement when there is one |
| `action.resolve` | 10 a second and 200 a minute; each is a write under the map's lock | `error` once; through the acknowledgement when there is one |
| `action.undo` | 10 a second | `error` once; through the acknowledgement when there is one |
| `action.concentration` | 10 a second | `error` once; through the acknowledgement when there is one |
| `action.save` | 10 a second and 200 a minute; each is a write under the map's lock | `error` once; through the acknowledgement when there is one |
| `action.saveRemaining` | 10 a second and 200 a minute; each is a write under the map's lock | `error` once; through the acknowledgement when there is one |
| `action.undoTarget` | 10 a second and 200 a minute; each is a write under the map's lock | `error` once; through the acknowledgement when there is one |
| `effect.answer` | 10 a second and 200 a minute; each is a write under the map's lock | `error` once; through the acknowledgement when there is one |
| `action.pendingSaves` | 20 a second and 300 a minute; a page asks once on joining and once per reconnect | `error` once; through the acknowledgement when there is one |
| `action.recharge` | 20 a second and 300 a minute | `error` once; through the acknowledgement when there is one |
| `action.rechargeReset` | 20 a second and 300 a minute | `error` once; through the acknowledgement when there is one |
| Wall and light edits (`wall:add`, `wall:remove`, `wall:update`, `walls:replace`, `light:add`, `light:remove`, `light:update`, `lights:replace`) | 40 a second between them; a player's edit is counted before it is refused as the GM's, so a player is told "Only GMs can …" at most 40 times a second | dropped silently; a `wall:add`, `walls:replace` or `light:add` sent with an acknowledgement is refused through it, every time |
| `fog:operation` | 10 a second | dropped silently |
| `exploration:reveal` | 65 a second, five times the 13 reports one sight of the largest map is sent in, so four tabs of one player seeing it at once are all taken; what they report is written at most once a second per map and user | dropped silently |
| `map.ping` | 10 every ten seconds | dropped silently |
| `ping` | 10 a second; the web client never sends it | `error` once |
| `drawing:preview` (preview frames and the laser pointer) | 60 a second, every stroke and socket together; the draw tool sends at most 20 | dropped silently |
| The requests a client makes when it opens a map or reconnects (`walls:request`, `lights:request`, `fog:request_state`, `exploration:request`, `drawings:request`, `presence.request`, `initiative.request_state`) | 5 a second, each; a client sends each once per load | dropped silently |

An `initiative.request_state` while nothing is in the order is answered from memory without any database work.

**Connections per user.** One user may hold at most 40 sockets open at once, in every campaign together; each campaign page is one, and a connection that dropped without closing counts until its heartbeat times out, up to 85 seconds later. The next one is answered with `error` ("Too many CozyVTT tabs or devices are open on this account at once …") and closed before it can join anything. Every fan-out to a campaign is worked out per socket, so this bounds how far one account can multiply what everyone else's events cost.

**Every event from one socket.** Besides each event's own ceiling, one socket may send at most 500 events a second, every event together, those no handler takes included; a page at a fast table sends under 80. Past that, an event is dropped before any handler reads it, and one sent with an acknowledgement is not answered; the socket gets one `error` ("Too many messages at once from this page, so some were dropped. …") and any further ones in the next ten seconds are silent. This is counted per socket, and the ceilings above per user. `authenticate` and the requests a page sends to load a map (`walls:request`, `lights:request`, `fog:request_state`, `exploration:request`, `drawings:request`, `presence.request`, `initiative.request_state`) are neither counted nor dropped, since socket.io sends them after whatever a page queued while its connection was down; their own ceilings bound them.

**A client that does not read.** The server holds what it cannot send yet to a socket whose client is not reading, and ends that connection once more than 10,000 packets, or 16 MiB of them, wait, or once the account has more than 32 MiB waiting over all its connections together; the connection whose send takes it past is the one ended. A page that far behind reconnects and asks for the table again, as after any dropped connection. A whole state (`fog:updated`, `fog:cells`, `walls:replaced`, `lights:replaced`, `drawings:state` and `exploration:state`, for one map, and one member's memory) still waiting for a socket, with nothing but other whole states queued after it, is dropped when a newer one of the same is sent: the page gets the newest alone. One with anything else queued after it stays, so the two arrive in order.

**A chat message can be answered.** `chat.message` takes `content` (text, up to 2000 characters before it is trimmed), `type` (`PLAYER` or `GM`, and `DM`, the GM's type as versions before 1.7.0 sent it, is read as `GM`; only the GM's choice counts, and a player's message is always `PLAYER`), `clientId` and `recipientId`. Pass an acknowledgement function as the last argument and the server answers it once: `{ ok: true, id }` with the stored message's id, or `{ ok: false, error }` with the refusal (`Message content required`, `Message too long. Maximum 2000 characters.`, `Rate limit: wait <n>s between messages.` from the campaign's cooldown, the flood ceiling's message, and the rest), and sends no `error` event for that message. Without one, a refusal is an `error` event, as for every other event. `clientId` is the sender's own name for the message, 1 to 64 letters, digits, hyphens or underscores: it comes back on the sender's own copy of the broadcast, so a client can match the copy it showed while sending, and a message sent again with the same `clientId` within 10 minutes is not stored or sent again, and is answered with the first message's id. The broadcast is sent to each member's sockets one by one; every member is sent a message to everyone.

**A whisper goes to two people.** `chat.message` with `recipientId`, the user id of a member of the campaign, is a whisper to them: it is stored as type `WHISPER` naming them, whatever `type` was sent, and the broadcast, which then carries `recipientId` and `recipientName` too, is sent to the sender's sockets and the recipient's sockets in this campaign and to nobody else. The GM is sent a whisper only when they are one of the two, and a connection the recipient has open to another campaign is not sent it. Any member may whisper, spectators too, to any current member but themselves. A whisper to yourself is refused with `You cannot whisper to yourself`; one to someone who is not a member of the campaign, or with a `recipientId` that names nobody or is not a user id, with `That person is not in this campaign`. Nothing is stored for a refused whisper, and it does not use up the sender's chat cooldown; a whisper that is sent counts against the cooldown and the flood ceiling as any message does. A resent `clientId` is answered with the first message's id even if the recipient has left since. The chat history (`GET /api/campaigns/:campaignId/messages`) follows the same rule.

**The action bar.** `action.list` `{ mapId, actorTokenId }` is answered `{ ok: true, options, combat? }` (an option's `summary` is the GM's alone; `combat` `{ yourTurn, spend, attacksPerAction, budgetFeet }` comes while the actor is in an active fight). In a fight, `action.resolve` refuses what the actor has already spent this turn ("Você já usou a ação neste turno.", "Você já usou a ação bônus neste turno.", "Você já usou a reação.", "Não é a sua vez.", and "Leva tempo demais para conjurar em combate." for a casting time of a minute or more) before anything is rolled; the GM's `action.undo` gives the spend back while that turn (for a reaction, that round) is still going. `action.resolve` `{ mapId, actorTokenId, actionId, targetTokenId?, targetTokenIds?, area?, mode, slotLevel?, grip?, replaceConcentration?, amount? }` is answered `{ ok: true, messageId }` or `{ ok: false, error, code? }`, where `code: 'needs-concentration-confirm'` asks to confirm dropping another concentration. A class feature option (`group: 'feature'`) spends its pool, refusing "Sem usos restantes." when it has too little left; `amount` (1 to 100) is how much a feature that heals from a pool spends (Lay on Hands), sent for that one only; a feature's unarmed strikes name one target each in `targetTokenIds` ("Use a ação Atacar antes." when they follow the Attack action and it was not taken); clicking a running state (`active`) ends it for nothing. A library item with "on use" effects gives one option for each cost (`item-use:<inventory entry>:<action|bonus|reaction>`, `group: 'items'`, `resolution: 'item'`), with its `effects` `{ key, effect, usesLeft }`, which all happen together, and `unavailable` (`charges`, `equip`, `attune` or `quantity`) when it cannot be used now, refused then with "Sem usos restantes.", "Equipe o item antes de usar.", "Sintonize o item antes de usar." or "Esse item acabou."; damage and conditions name one target within `reach`, healing the user (or no one) or a creature within 5 feet, and a note no one. A consumable is used from the backpack and one is taken away each time; an item of kind `other` is used from the backpack too and stays there. On a masked target, an effect that asks about it spends its use whether or not it applied, and only the GM's card and the target's own player tell which. Each spell an item grants is an option too (`item-spell:<inventory entry>:<effect>`, `group: 'items'`), with the fields of a spell, the `resolution` and targets of its own, `source` `{ itemId, itemName }`, `chargeCost` and the same `unavailable`, which may also be `conditions` ("As condições do item não valem agora."). It is cast at the spell's own level with no slot (`slotLevel` is ignored), costs what an "on use" effect says or else the spell's casting time, and asks before replacing a concentration like any spell; a spell of a book the campaign does not use is not offered. When its effect asks about the target, or about the mode of the attack roll, the spell does nothing to one that does not meet it and is spent all the same (a spell with no target, or no attack roll, is not asked); on a masked target the players' cards tell nothing of what became of it, and what the caster's items add once to a cast goes to the first target hit that is not masked. Ending the fight (`initiative.end`) ends every running state. `action.undo` `{ messageId }` and `action.concentration` `{ messageId, targetTokenId }` are answered `{ ok: true, ... }` or `{ ok: false, error }`; a refusal such as "GM only", "Not your token", "Already rolled" or "Spectators cannot use actions" comes the same way, and with no acknowledgement as `error`. The client sends only ids and choices; the bonus and dice come from the stored sheet or stat block. No answer holds the card. Each member is sent a `chat.message` of type `CHARACTER_ACTION` whose `metadata` is the action card as that member may read it, and `chat.message.updated` `{ id, metadata }` when a card changes (after an undo, and after a concentration roll, which also posts its own small `chat.message` card). Only the GM's copy holds a target's AC, hit chance, hidden hit points and the record that undoes the action; `GET /api/campaigns/:campaignId/messages` gives each reader the same projection.

**Saving throws, several targets and areas.** An action with several targets names them in `targetTokenIds` (1 to 20 ids; one per ray or dart, a target repeated for each ray it takes, and exactly as many as the cast has rays), and an area action sends `area` `{ anchor: { x, y }, aim?: { x, y } }` in map pixels, never target ids: an area sent with `targetTokenIds` or `targetTokenId`, or `area` sent for an action that is not one, is refused with "Invalid target", and a point area aimed beyond its range with "Out of range". The server places the area and decides who it catches, hidden tokens included. A save effect's damage is rolled once; a monster's save is rolled at once, and a player's character, or a token a player controls, waits on the card until its player rolls it. `action.save` `{ messageId, targetTokenId, mode }` rolls that pending save (the GM, or a player who controls the target; once: "Already rolled"; "Already undone" after an undo), `action.saveRemaining` `{ messageId }` is the GM's "roll the rest", and `action.undoTarget` `{ messageId, targetTokenId }` the GM's undo of one target (answered `{ ok: true, partial }`); each is answered `{ ok: true }` and sends each reader `chat.message.updated` with the card as they may read it. `action.pendingSaves`, sent with nothing but an acknowledgement (or `{}`), is answered `{ ok: true, pending: [{ messageId, card }] }`: every card with a save, or an open question of an item that fired (`prompts`), still waiting on the requester (the GM: on anyone, the questions whispered to the GM included, whoever was the GM then), projected, so a page that joins or reconnects shows a prompt older than the chat it loaded. A player's card never holds a target they are not sent (a hidden or other-plane token caught by an area is left out, from the count of saves waiting too), a save bonus, nor the total or the advantage of a monster's save. A monster action with a recharge is spent on its token when used (another use is refused with "This action is spent until it recharges"); `action.recharge` `{ mapId, tokenId, optionId }` is the GM's d6, answered `{ ok: true, messageId, recharged, d6 }`, which posts a small `chat.message` card of `kind: 'recharge'` (for a token players are not sent, a `WHISPER` from the GM to the GM, sent to nobody else and left out of everyone else's history), and `action.rechargeReset` with the same payload brings it back without a roll ("This action is not spent" when it is not).

**Item effects that fire by themselves.** A library item's effect may answer to damage its wearer took, to a creature it brought to 0 hit points, to the start of its turn and to the end of a rest. The server fires them once what caused them is stored and sent: the damage and kills of `action.resolve`, `action.save` and `action.saveRemaining`, hit points the GM takes with `character.hp.update` or by saving the sheet (dealt by nobody the table knows, so nothing strikes back), and the turn that `initiative.start`, `initiative.next`, `initiative.remove`, `initiative.roll_missing` or a deleted token begins, once a round for each character. A player's own change of their hit points, healing, an undo, and what another item's effect did fire nothing. One with no limit happens at once, on a `chat.message` card of its own (type `CHARACTER_ACTION`) that `action.undo` takes back; a rest's is part of the rest's card. One that costs a use asks first: the action's card goes out again as `chat.message.updated`, to the GM and to those who read the question, with `prompts` `[{ id, characterId, itemName, effect, status, reason? }]`, or a small card is posted when no action caused it (a `WHISPER` to the GM when no player may answer; its updates, and its place in `action.pendingSaves`, go to whoever is the GM at the time, not to who was when it was asked); `status` is `open`, `used`, `declined` or `closed`. Only the GM and the players who control the character are sent a prompt. `effect.answer` `{ messageId, promptId, use }` answers it, once ("Essa pergunta já foi respondida."), and is answered `{ ok: true, status, reason? }`: `use: false` closes it, `true` spends the use and posts the effect's own card. A yes that no longer holds spends nothing and is answered `status: 'closed'` with the `reason`: `item` (no longer worn, attuned or the same), `charges`, `once-per-turn`, `gone` (the character left the map), `target` (the other creature did; a player who was not sent it is told `unavailable`) or `undone`. Undoing the action undoes the cards it set off and closes its open prompts. What would tell a player something of a creature they do not see goes to the GM alone: the card as a `WHISPER` from the GM to the GM, the prompt on the GM's copy of the card.

**A dice roll and a clear of the history can be answered.** Pass an acknowledgement function with `dice.roll` and the server answers it once: `{ ok: true, id }` with the stored roll's id, or `{ ok: false, error }` with the refusal (the ones below, `Spectators cannot roll dice`, `Invalid dice expression: …`, the flood ceiling's "Rate limit exceeded" message), and sends no `error` event for it. `dice.clearHistory` takes one the same way and answers `{ ok: true }` or `{ ok: false, error }` (`Only the GM can clear roll history`). Without one, refusals are `error` events. The web client sends every roll with one, so a refusal shows where the roll was made.

**A character's hit points and hit dice.** `character.hp.update` takes `characterId` and `delta`, a whole number from -100000 to 100000 (anything else answers `error` with `delta must be a whole number of hit points from -100000 to 100000`); `character.hitdice.spend` takes `characterId` and the pool's `index`, and optionally `purpose`, `secret` and `token` as `check.roll` does. The server rolls the die with the Constitution modifier (as worn items leave it), heals the total up to the maximum, takes one die off the pool in the same change, and stores and sends the roll as a `dice.rolled`; it answers an acknowledgement as `dice.roll` does. It is refused while a fight is on (`Dados de vida só são gastos fora do combate.`). Both act only on a character of the socket's campaign, as the REST routes judge it: the character names the campaign and its owner is still a member (otherwise `Character is not in this campaign`). For 5E and Fantasy d20 a negative `delta` is damage and takes temporary hit points first; the `character.hp.updated` it sends carries the new `temp`, and the hit points stop at 0 and at the maximum. A Horror d100 character's stop at the maximum alone: damage greater than what is left takes them below 0, and `hp.current` is then a negative number. `character.hp.temporary` takes `characterId` and `temporary`, a whole number from 1 to 99,999 (otherwise `temporary must be a whole number of hit points from 1 to 99,999`), and gives a 5E or Fantasy d20 character that many temporary hit points in place of any it has: they never add together, and keeping the ones it has is sending nothing. It acts on the same characters, for the same people, as `character.hp.update`, and sends `character.hp.updated` the same way. A Horror d100 character, whose sheet keeps no temporary hit points a grant could add to, answers `Horror d100 sheets keep no temporary hit points`, a character of any other system `Temporary hit points are not tracked for this game system`, and a sheet with no maximum hit points `Character does not have HP tracking`.

**Resting.** `character.rest` `{ characterIds, kind }` (1 to 50 ids; `kind` is `short` or `long`) is answered `{ ok: true, messageId }` or `{ ok: false, error }`. A player may rest only characters they own, the GM any of the campaign's 5E characters (`Not your token` otherwise); a fight in progress refuses it with `Não dá para descansar durante o combate.`. A short rest gives back the pools that recover on a short rest and a warlock's spell slots; a long rest gives back hit points to the maximum, zeroes temporary hit points, every slot and pool, half the hit dice (at least one) of each pool, and ends every running state with its condition on the character's tokens on the current map. Either also gives back the uses of campaign library items, worn or in the backpack: a short rest those that recharge on one, a long rest those and the ones that recharge on a long rest (`<item>: cargas` on the card); an effect that never recharges keeps its count. One `CHARACTER_ACTION` card (`Descanso curto` or `Descanso longo`) goes out as `chat.message`, listing for each character what came back; the GM's `action.undo` takes back what the rest gave and keeps what was spent or received since.

**Equipping and opening packs.** `character.equip` `{ characterId, itemId, slot }` puts a 5E character's inventory item (by its `id`) in a body slot (`main`, `off`, `both`, `armor` or `ammo`), or back in the backpack with `slot: null`, and is answered `{ ok: true, ac, acUnknown, stowed }` (`stowed` names the items that went to the backpack to make room) or `{ ok: false, error }`. The hand rules decide where an item may go (`Esse item não vai nesse espaço.` otherwise): a two-handed weapon only in `both`, a versatile one in `main` or `both`, a shield only in `off`, other weapons and hand-typed items marked equippable in `main` or `off`, body armour only in `armor`, ammunition only in `ammo`; whatever was in the slot goes to the backpack. The armour class is recomputed by difference and stored; `acUnknown: true` says the body armour that changed has no compendium entry, so the number was left as it was. In a Faithful campaign, while the fight is on and the character has a token in it, the change is refused off that token's turn (`Não é a sua vez.`) and costs what the turn economy says: the first weapon drawn or stowed in a turn is free (counted in `objectInteractions`), each further one and putting on or taking off a shield take the action (`Você já usou a ação neste turno.` when it is spent), and body armour is refused (`Leva minutos para vestir ou tirar armadura.`). Outside a fight, or in a Flexible campaign, everything is free. `character.pack.open` `{ characterId, itemId }` replaces one pack (one of a stack) by its items, each added to an item of the same compendium entry when there is one, and is answered `{ ok: true }` or `{ ok: false, error }` (`Esse pacote não tem conteúdo conhecido.` for a pack the compendium lists no items for). Both act on characters as `character.rest` does (`Not your token` otherwise), hold the character's row while they change it, and send `character.updated`, and `initiative.state` while a fight is on.

**The GM's private notice.** `gm.notice` `{ characterId, text }` (text 1 to 500 characters after trimming) is answered `{ ok: true }` or `{ ok: false, error }`. Only a GM may send it (`Só o mestre pode fazer isso.`); `O aviso precisa ter de 1 a 500 caracteres.` for a text outside the range, `Personagem não encontrado.` for an unknown character, and `Esse personagem não tem jogador na mesa.` when the owner is not a PLAYER member now (the GM's own character, or an owner who left). It is stored as a `WHISPER` from the GM to the owner with `metadata: { kind: 'gmNotice', characterId, item?: { name, quantity } }` and sent as `chat.message` (with `metadata`) to the owner's sockets and the GMs' only; the chat history serves it only to those two.

**Picking up ammunition.** In a Faithful campaign each shot of a weapon that fires ammunition (a bow, a crossbow, a sling, a blowgun) spends one piece from the stack in the `ammo` slot, else the first one of that kind in the backpack, hit or miss, before the action is spent (`Sem flechas.`, `Sem virotes.` and the like, with no action used), and adds one to the sheet's `ammoToRecover` count for that kind; the GM's undo of the card gives it back. `character.ammo.recover` `{ characterId }` gives back `floor(n / 2)` of each kind to its stack (created again if it is gone), clears the count, posts a chat line ("Nome recolhe 3 flechas.") as a card the GM can undo, and is answered `{ ok: true, recovered }` (`recovered` maps each gear slug to the amount) or `{ ok: false, error }`; it is refused while a fight is on (`Não dá para recolher munição durante o combate.`). It acts on characters as `character.equip` does and sends `character.updated`.

**What a dice roll may carry.** `dice.roll` takes `expression` (text; the dice parser allows up to 200 characters), `characterName` (up to 200 characters), `purpose` (up to 300, since the sheets build it from a name, as in "<attack name> Damage (Versatile)") and `secret` (true or false); the three after the expression may be left out. One of these fields of the wrong type or over its length is answered with `error` naming it, and nothing is stored or sent; any other field is ignored. `initiative.roll` refuses an `expression` that is not text the same way.

**A check rolled from a 5E sheet.** `check.roll` takes `characterId`, `check`, and optionally `mode` (`normal`, `advantage` or `disadvantage`), `secret`, `purpose` (up to 300 characters) and `token` (`{ tokenId, mapId }`, the token it is asked from). `check` is `{ kind: 'ability' | 'save', ability }`, `{ kind: 'skill', skill }` with the sheet's key (`stealth`), `{ kind: 'customSkill', name, ability }` for a skill of the player's own, or `{ kind: 'initiative' }`, which rolls and leaves the tracker as it is; `ability` is `str`, `dex`, `con`, `int`, `wis` or `cha`. Any number or expression sent along is ignored: the server reads the sheet with its library items' effects, its running states and the conditions of its token on the current map, rolls, stores the roll and sends it as `dice.roll` does, under the character's name; a name sent along is ignored. A `purpose` is stored with the mode rolled after it, `(Vantagem)` or `(Desvantagem)`, so one asked for and cancelled by an item is not named. With a `token`, that token's conditions count and the roll is told as the token's `initiative.roll` is, from the token as stored: under the token's name; for an obscured token, under `criatura desconhecida` to everyone but the roller and in the history; and secret when some player is not sent the token (hidden, on the other plane, or on a map the table is not on), whatever `secret` says. A token that is not that character's, not in the campaign, or not sent to the player as that character's is refused with the words of a character not found. It is answered `{ ok: true, id }` or `{ ok: false, error }`. A character the sender may not roll for and one that does not exist are both `Personagem não encontrado.`; a sheet of another system is `Só fichas de D&D 5e rolam testes por aqui.`, a check the sheet lacks `Essa ficha não tem esse teste.`, and one whose bonus the dice cannot take (over 9999) `A ficha de Nome tem um bônus inválido ou grande demais para esse teste (o máximo é 9999).`

**Where a roll's bonus came from.** The `breakdown` of a `check.roll`, of a typed `gm.secretCheck` and of a 5E character's `initiative.roll` or `initiative.roll_missing` has `modifiers` when items or states brought something to it: a list of `{ label, value?, mode? }`, with the item's or the state's name, the number it added (already in the expression) or the advantage or disadvantage it gave. The stored roll has the same. For an initiative rolled under a placeholder name (an obscured token), and for a `check.roll` asked from one, only the roller is sent them, and they are not stored.

**A secret roll goes to its roller and the GM.** Every roll is stored. One with `secret: true` is sent as `dice.rolled` to the socket that rolled it alone, and as `dice.rolled.secret` (the same roll with `originalRoller` and `isAuditView: true`) to the sockets of every GM other than the roller, so a GM's own secret roll reaches only the tab it was rolled in. Any other roll goes to the whole campaign as `dice.rolled`, the sender included.

**A map a player may read is the campaign's current one.** `walls:request`, `lights:request`, `fog:request_state` and `exploration:request` answer a player or spectator only for the map the campaign is showing (`currentMapId`); for any other map of the campaign they answer nothing, exactly as for a map outside it. The GM is answered for any map of the campaign. Token moves follow the same rule: a drag or drop on any other map reaches the GM's sockets only. Writes do too: a player's `token.move.start`, `token.move.end`, `wall:update` door toggle and `initiative.roll` on a map other than the current one answer `error` ("Map not found"), and their `token.move` frames, `exploration:reveal` reports and `map.ping`s there are dropped without an answer, even for a token they control; a `map.ping` naming a map outside the campaign is dropped for anyone, as is one whose `x` or `y` is not a number within 250,000 pixels of the map's corner either way (the bound on walls and lights), before it counts against the sender's ten pings. So do a map's live edits: `wall:added`, `wall:removed`, `wall:updated`, `walls:replaced`, `light:added`, `light:removed`, `light:updated`, `lights:replaced`, `fog:cells`, `map:settings:updated`, `map.pinged` and `exploration:state` from a reset reach every member for the current map and only the GM's sockets for any other. Some of them also come from the REST map routes, under the same rule: the wall routes send the `wall:*` events and `walls:replaced` (the batch add, `POST .../walls/batch`, sends one `walls:replaced` for all the walls it added, and nothing when it added none), the light routes the `light:*` events and `lights:replaced`, the map update and lighting routes `map:settings:updated`, and the fog operation the fog events. Every path follows the rule, so a map the GM has prepared but not switched to is the GM's alone. `map.change` from the GM is likewise refused (with `error`) for any map but the current one, because `map.changed` puts every client onto the map it carries; moving tokens between maps (`POST .../tokens/move`) sends `map.changed` for whichever of the two maps is current, so no client has to ask.

**Once the table leaves a map, players stop being sent its events.** Who is sent a map's events is decided as each is sent, from the campaign's current map at that moment. An event already past that check when the switch commits, such as a drag frame being worked out, can still go out within a few milliseconds of it; it carries nothing of the map the players were not just shown.

- `map.changed` only ever carries the campaign's current map. A resend of a map the table has left since it was asked for is sent to nobody, the GM included, so it can never put a page back on that map.
- A drag's `token.moved` frames stop reaching players at a switch: its audience is otherwise kept for up to a second, and a frame for a map that is no longer current goes to the GM's sockets only. When the carrier lets go afterwards (a disconnect, or a move into another campaign), players are sent no `token.moved` or `token:disappeared` for it either.
- `map.deleted` (`mapId`) goes to the GM's sockets when the GM deletes a map, which is never the current one (`DELETE /api/campaigns/:campaignId/maps/:id`), so a page preparing that map can go back to the table's.
- `exploration:state` with a member's explored memory of a map reaches that member's own sockets only while the map is current; the GM sockets whose Player Preview shows them get it for any map. A GM's `exploration:reveal` naming another member (`userId`) on a map that is not current is dropped without an answer and stores nothing, as a preview shows the table's map.

**Manual fog of war** is per map, switched by `Map.fogEnabled`. While it is on, `fog:request_state` answers a GM with `fog:updated` (the full grid) and everyone else with `fog:cells` (their revealed cell indices plus the grid dimensions). A `fog:cells` payload with an empty `revealedCells` means fog is on and nothing is revealed. While fog is off the handlers answer nothing and refuse `fog:operation`; a client that gets no reply draws no fog. A request from a socket that has not yet authenticated is dropped the same silent way, so a client sends `fog:request_state` only after `authenticated`, and again after a reconnect; the web client waits for that. Switching fog on for a map (`PUT /api/campaigns/:campaignId/maps/:id` with `fogEnabled: true`) pushes the map's fog to every member at once, `fog:updated` or `fog:cells` by role, so no client has to ask. The REST fog operation broadcasts through the same code as the socket one, so a reveal reaches the table the same way whichever path made it. A `reveal` or `hide` names at most 250,000 cells, the most grid squares any map has; `fog:operation` answers a longer one with `error` ("A fog operation can name at most 250,000 cells. Use reveal_all or hide_all for the whole map.") and stores nothing, and the REST route answers it with 400 and the same message. A message naming more than about 142,000 cells of six digits is past the longest message the server reads, so the web client sends a box over the whole map as `reveal_all` or `hide_all`, and any other box too long for one message as several `reveal` or `hide` operations, each one message. Fog is one cell per grid square, and a map with more than 250,000 squares (500 by 500, the largest a map can now be made) is too large for it; only a map stored before that limit can be. For such a map `fog:request_state` and `fog:operation` answer `error` with a message saying to make the map smaller, and nothing is sent or stored.

**Dynamic lighting** decides which tokens a player is *sent*. The rule lives in `utils/visibilityRule.ts`, shared byte for byte with the client: walls first (nothing outside a controlled token's line of sight is sent, lit or not), then the map's `globalIllumination` flag, then darkvision, the token's own square and light. Sight is judged from the centre of each of the player's tokens, and a token is seen when its centre is; both centres come from `utils/tokenCentre.ts`, shared byte for byte with the client too. A player's own tokens are always in their sight. A player who is sent none of their own tokens on a lit map is sent no other token there, and neither is a spectator, who controls none. Token moves apply the same plane and hidden-token rules as the map fetch before line of sight, so a player never receives on a move what opening the map would not have given them. The frames of a drag (`token.moved` from `token.move`) go, on a lit map, to the GM's sockets and to the players whose tokens can see each frame's position, with `token:disappeared` to a player at the frame that takes the token out of their sight and `token:appeared` at the frame that brings it into it; `token.move.end` then decides, per player, who is sent where it stopped. Any per-map flag change is broadcast as one `map:settings:updated` event carrying every flag. A change to `lightingEnabled` or `globalIllumination` on the map the campaign is showing also re-sends `map.changed` to every member with the map as they can now see it, the same event a map switch or a spirit-realm crossing sends, since those two flags decide which tokens a player is sent. So does a light, wall or door change on a lit map the campaign is showing, over the socket or the REST routes, to players only (the GM is sent every token already): one `map.changed` per map, 150 ms after the last change of a burst. A change that sends players no event (see **A locked door and a light that is off are the GM's** below) sends them no `map.changed` either: it changes nothing they can see, and the map arriving would tell them that something had just changed. Revealing or hiding one token with `spirit_layer.token.toggle` works the same way: `spirit_layer.token.toggled`, which carries the token, goes to the GM's own sockets only, and when the token is on the map the campaign is showing, every member then receives `map.changed` with the map as they may see it.

**A token may carry a light** (`Token.light`: `{ brightRadius, dimRadius, color, source, itemId? }`, radii in squares, `0 <= bright <= dim <= 120`, colour `#rrggbb`; `null` for none). It lights exactly as a map light would, from the token's centre, on every path that decides which tokens a player is sent; it never sees on anyone's behalf. A token the GM hides, or one on the spirit plane, lights nothing. The light itself reaches only the GM and the token's controller; every reader of the map is sent every token light as lit ground instead, as `tokenLights: Array<{ x, y, brightRadius, dimRadius, color }>` (map pixels, y from the top, no token id) in the map itself (`map.changed`, the REST reads) and in `map.tokenLights { mapId, tokenLights }` when it changes: after a `token.light.set`, and after a `token.move.end` that moved a light (the frames of a drag do not carry it). `token.light.set { mapId, tokenId, light }` from the GM (any token) or a player (a token they control, on a plane they may act on) is acknowledged `{ ok: true }` or refused `{ ok: false, error }`: "Você não controla esse token." for anyone else, a spectator, or a player naming a token that is not there; "Essa luz não é válida." for a light out of those bounds or with other fields; "Mapa não encontrado." for a map they may not read. The server stores it as `source: "manual"` without an `itemId`, whatever was sent, then sends `token.light.updated { mapId, tokenId, light }` to the GM's sockets and the controller's, `map.tokenLights` to every reader, and on a lit map `token:appeared` or `token:disappeared` to each player for each token the change brings into or takes out of their sight, their own apart. A drop that moved a light goes over each player's sight again, naming only the tokens it brings into or takes out of their sight. `map.tokenLights` is sent only when the list changed (a light on a token the GM hides changes nothing), and the list is in order of place, not of the tokens.

**A character sheet in `character.updated` is sent as each member may read it.** The event goes to the character's campaign after a sheet save over REST and after `character.hitdice.spend`, `character.equip` and `character.pack.open`. A save that changes the picture of the character's tokens on another campaign's maps sends that campaign `character.updated` with only `characterId` and `tokensChanged: true`, and no sheet. A Horror d100 sheet's top-level `notes` (GM's Notes) is in the copy sent to the campaign's GM, always (an empty string when nothing is written), and left out of everyone else's, the character's owner included. The same rule applies to the REST reads; see `Character.data` in `API_DOCUMENTATION.yaml`.

**Walls and lights stay near their map.** `wall:add`, the GM's `wall:update`, `walls:replace`, `light:add`, `light:update` and `lights:replace` answer `error` and store nothing for a wall end or light more than 250,000 pixels from the map's corner either way, or more than 500 of the map's grid squares outside its edges. A wall or light already stored outside the second bound, before it existed, is kept when sent back with the same id and position (both ends, for a wall), whatever its other fields say, so a list holding one still saves. The REST wall and light routes apply the same bounds. Ids are unique within a map's list: `wall:add` and `light:add` answer `error` for an id already on the map, and `walls:replace` and `lights:replace` for a list that repeats one.

**A locked door and a light that is off are the GM's.** Every member who may read a map is sent all of its walls, since a browser works out its own sight from them, but anyone other than the GM is sent a door of type `door-locked` as `door-closed`, and only the lights whose `enabled` is true. This holds on every path: `walls:replaced` and `lights:replaced` (the answers to `walls:request` and `lights:request`, and the bulk edits), `wall:added`, `wall:updated`, `light:added`, the map in `map.changed`, and the REST reads. A light the GM turns on reaches the others as `light:added`, one turned off as `light:removed`, and one added while off, changed while it stays off, or deleted while off reaches them not at all. Nor does a `wall:updated` that would leave their copy as it was, such as a closed door locked or unlocked, on the socket or the REST route. Nor do `walls:replaced` and `lights:replaced` from a bulk edit (`walls:replace`, `lights:replace`, or the REST `PUT` of either list) that leaves the list they are sent as it was, in the same order: closed doors locked or unlocked, or only lights that are off added, changed or removed. The GM is sent the event, with its `opId`, either way. On a lit map none of these is followed by `map.changed` for them. A player's `wall:update` refused because the door is locked or out of their sight, or because the segment is not a door, is answered with `error` and then a `wall:updated` carrying the segment as that player may see it and no `opId`, so a page that drew the door open puts it back.

**A player opens or closes only a door they can see.** A player's `wall:update` is a door toggle and nothing else: the segment must be a door (`Players may only toggle doors`), on a lit map one of their tokens must see its middle, by the visibility rule nudged 2 px toward each token as the client's door filter does (`You cannot see that door`, asked before whether it is locked, so a door in the dark tells nothing), under manual fog a square revealed to them must lie beside its middle (`utils/doorFog.ts`, shared byte for byte with the client's door filter; the same `You cannot see that door`, also asked before the lock), and it must not be locked (`That door is locked`). The player's sight is worked out before the map's lock is taken, and the door is judged as it stands under the lock: one the GM moved out of that sight or locked in the meantime is refused. Each of those refusals answers `error`, then `wall:updated` with the door as that player may see it and no `opId`. A segment that is not on the map answers `Wall segment not found`, and a map the player may not read `Map not found`, with no `wall:updated`. A spectator's toggle answers `Spectators cannot open or close doors`. On a map with neither dynamic lighting nor manual fog a player may toggle any unlocked door.

**An edit that changes nothing is not passed on.** `wall:remove` of an id the map does not have answers `error` with `Wall segment not found` and writes nothing, as the REST route answers 404. A `light:update` that sets a light to the values it already has is stored and echoed to the GM, and anyone else is sent nothing, nor the map again.

**Wall and light edits carry an operation id.** `wall:add`, `wall:remove`, `wall:update`, `walls:replace`, `light:add`, `light:remove`, `light:update` and `lights:replace` take an optional `opId`, a string of 1 to 64 letters, digits, dashes and underscores (the web client sends a random UUID). The broadcast that follows (`wall:added`, `wall:removed`, `wall:updated`, `walls:replaced`, `light:added`, `light:removed`, `light:updated`, `lights:replaced`) carries the same `opId`, to every recipient. The sending page has already drawn its own change, so it skips an event carrying an id it sent and applies every other one; that is how the GM's page sees a player's door toggle without undoing its own newer edits. An edit sent without an `opId`, or with anything else in that field, is stored and broadcast without one, so a client that never sends ids sees no difference. The REST wall and light routes and the answers to `walls:request` and `lights:request` carry no `opId`, so they are never anyone's own echo. Each of these edits, and `fog:operation`, reads and writes the map's stored list (or fog grid) under the map's lock, so edits sent together, such as the remove and adds of a door placed on a wall, apply one after another and none is lost.

**The edits that add walls and lights can be answered.** `wall:add`, `walls:replace` and `light:add` take an acknowledgement function as their last argument and answer it once: `{ ok: true }` once the edit is stored, or `{ ok: false, error }` with the refusal (`Maximum 5000 wall segments per map`, `Maximum 200 light sources per map`, `Map not found`, a wall or light outside the map, a field that does not validate, `Only GMs can add wall segments`, and the rest), and send no `error` event for it. One past the edit ceiling below is answered `{ ok: false, error: "Too many wall and light edits at once. Wait a moment, then try again." }`, where it is dropped silently without one. Without one, a refusal is an `error` event, as before. The web client sends these three with one, and takes back a wall, a light or a list of walls it drew whose answer is a refusal, unless a later `walls:replace` it sent, which carried the change, is stored.

**Initiative** is kept per campaign, in memory and written through to the database (the `CombatState` table, one row per campaign with a fight; loaded at start, deleted when the fight ends), and sent as `initiative.state` to each member as they may see it. The GM gets every combatant with its token as it is now; a player gets only the combatants the role filter keeps for them (a hidden token, one on the other plane, or one on a map the campaign is not showing, is absent, and the turn pointer with it; the lighting rule is not applied, so a combatant out of their sight on a lit or fogged map is still listed), with the name, portrait, hit points and character exactly as that token is sent to them, so a creature's hit points appear only once its bar is on or they control the token. Each combatant carries `characterId`, its token's character, or `null` for a token bound to none. A member who is not the GM is sent it only where the map sends them that token: on a lit map, a combatant out of their sight is listed with `characterId` `null`, and a spectator, who sees from no token there, gets `null` on every one; an obscured token's is `null` for everyone but its controller and the GM, as its name is. The tracker opens that character's sheet from it, through `GET /api/characters/:id` and its own read rule, whatever map the token is on; a GM's entry for a token since deleted keeps the character it had when it joined. The order is sent again whenever a token in it changes, over REST or a spirit-plane toggle, so the tracker follows the token, and whenever a member's view of it can change: a map switch, a plane crossing through any token of theirs, a role change, or a bound character's new picture; a deleted token or map leaves the order. A send that a later send to the campaign overtakes is dropped, whether the later one was started by a change to the order or by a change to a combatant's token (its hit points, or hiding it), so the newest state always arrives last. An `initiative.roll` that throws dice is stored in the dice history like any roll, and its `dice.rolled` entry carries the stored `id`. When every member who is not a GM is sent the token (it is visible, on the material plane and on the map the campaign is showing) the roll is public and goes to everyone; otherwise it is stored and sent as a secret roll: `dice.rolled` with `secret: true` to the roller's sockets, `dice.rolled.secret` to every other GM's. The server names it: an obscured token as "Unknown creature", in the history and for everyone but the roller, whose copy carries the token's name; the `characterName` a client sends along is not used. No entry is made when no dice are thrown, as for a Horror d100 character, whose initiative is their Dexterity. A player rolls once for a token each time it joins the order: another roll is refused with `You have rolled initiative for this fight already. Ask your GM to change it.`, until the token leaves the order or the fight ends. A roll for a token deleted while it was worked out is refused with `Token not found` and adds nothing to the order. A token bound to a character rolls from that character's sheet only when the character belongs to the campaign the roll is made in. The server chooses what is rolled, in `utils/rules/initiative.ts`: a 5E sheet rolls `1d20` plus its initiative modifier, or `2d20kh1` plus it when `initiativeAdvantage` is true and the sheet has no exhaustion level and no `poisoned` or `exhausted` condition; a Fantasy d20 sheet `1d20` plus the stat it names; a Horror d100 sheet throws no dice and takes its DEX. A token with no such sheet in a 5E campaign rolls from its stat block's Dexterity, unless the stat block names another `gameSystem`. Anything else rolls the `expression` the GM sent, or `1d20`; a player's `expression` is never used.

**What a combatant has spent this turn** travels in `initiative.state` as `spend`, by token id: `action`, `bonus`, `reaction`, `movedFeet`, `dashes`, `extraActions`, `attacksLeft`, `attackActionTaken`, `oncePerTurn`, `overBudgetWarned` and `objectInteractions` (the weapons drawn or stowed this turn). The GM is sent every combatant's; a player only the entries of tokens they control (the token is theirs, or its character is), never another character's or a creature's. When a combatant becomes the acting one (start, next, or the previous one being removed) its record is reset and every combatant's once-per-turn marks are cleared; one added mid-fight starts fresh, and one that left the order in this same round comes back with what it had spent and, if its turn had come, without another. `acted` lists whose turn has come in this round, the current one included (a member is told only of the combatants they are sent). The next turn goes to the first combatant in the order that is not in it, and to the top of the order in a new round when all are: an initiative rolled or changed after the start leaves the current turn where it is, and nobody loses a turn or has two in the round. `combat.restore` (GM only, `{ tokenId, what }` with `what` one of `action`, `bonus`, `reaction`, `movement`, `attack`, `interaction`; `interaction` zeroes `objectInteractions`) gives that part back and sends the order again.

**Explored memory** is per user, per map, switched by `Map.explorationEnabled`. A client reports the cells its vision has covered with `exploration:reveal`, at most 20,000 cells a report (a longer report answers `error` and stores none of it; the web client sends what one sight covers in reports of at most that many); the server unions them with what it holds, stores them in the fog grid's shape, and sends the user's whole memory as `exploration:state` to that user's sockets in the campaign and to the GM sockets previewing that user, so a GM's Player Preview follows a player's memory as it grows. The reports that arrive within a second are written together, at most once a second per map and user, so the memory a client is sent can trail its reports by up to a second; reports that add no cell the server does not already hold are neither written nor answered. A GM socket is previewing the user its last `exploration:request` named; one that has named nobody is sent no one else's memory, and the web client asks once more naming nobody when a preview closes. A GM may name another member in `exploration:reveal` and write that player's memory on their behalf, which is what Player Preview does as the previewed token moves; anyone else may only write their own. A GM's report naming nobody, or naming the GM, is dropped without an answer: the web client never sends one, and the GM has no memory of their own. A report for a map the sender may not write to, or one whose memory is off, is dropped without an `error`: the client sends reports on its own, and one can cross a map switch or the GM turning memory off. `exploration:request` returns a user's own memory (a GM may name another user, for Player Preview, and from then on follows that user's), and `exploration:reset` lets the GM forget everyone's memory of a map. On a map too large for fog (see above), `exploration:request` answers `error` with the same message and `exploration:reveal` is dropped without one. **The server never reads explored memory when deciding which tokens to send.** It only greys in map artwork every client already holds, so a forged reveal can show a player nothing they were not already given.

## Drawings on the map

A drawing is a stroke, a shape or a text label on a map, stored as one row and sent to everyone who may read the map. Who may draw, erase and be sent one is decided by `utils/drawingRules.ts`, and the limits are in `validators/drawingLimits.ts`; both files are shared byte for byte with the client, which offers what they allow.

**Who may draw.** The GM, on any map of the campaign, at any time. A player, on the map the campaign is showing, while the campaign's **Players may draw** is on (`playersMayDraw`, on by default; see `PUT /api/campaigns/:campaignId`), except while the session is paused or has ended (status `PAUSED` or `INACTIVE`), the rule a player's token moves follow. A spectator never. `drawing:add` refuses with `Spectators cannot draw on the map`, `The GM has turned off drawing for players` or `Players cannot draw while the session is paused or ended`, and a player's add on any map but the current one with `Map not found`, as for a map of another campaign or an id that names nothing. The same rule decides `drawing:preview`, the laser pointer included.

**What a drawing is.** `drawing:add` takes `mapId`, `drawing`, and optionally `opId` (as on wall and light edits) and `previewId` (the stroke's preview, below). `drawing` has these fields; any other, an `id` or an `authorId` included, is ignored, since the server makes the id and takes the author from the connection:

| Field | What it takes |
| --- | --- |
| `kind` | `pen`, `line`, `arrow`, `rect`, `ellipse`, `polygon` or `text` |
| `points` | `[[x, y], ...]` in whole map pixels from the map's top-left corner, as walls and lights are: within 250,000 of the corner either way, and no more than 500 of the map's squares past its edges (`A drawing reaches too far outside the map. …`). A `pen` has 2 to 2,000 points, a `polygon` 3 to 2,000 corners, a `line`, an `arrow`, a `rect` and an `ellipse` exactly 2, and a `text` label exactly 1 |
| `color` | `#rrggbb` |
| `fillColor` | `#rrggbb`, or `null`, the default; only a `rect`, an `ellipse` or a `polygon` may be filled |
| `width` | a whole number of map pixels, 1 to 64 |
| `text` | a `text` label's words: 1 to 200 characters once control characters and direction marks are removed and the ends trimmed; left out, or `null`, for every other kind |
| `audience` | `ALL`, the default, or `GM`, for the GM alone (`DM`, as versions before 1.7.0 sent it, is read as `GM`); a player's drawing is stored as `ALL` whatever they send; anything else is refused with `A drawing's audience must be ALL or GM` |
| `layer` | `MARKUP`, the default and the only layer drawn on so far; anything else is refused with `Drawings can only be made on the MARKUP layer` |
| `rotation` | whole degrees, 0 to 359, default 0 |
| `sortKey` | a whole number from -1,000,000 to 1,000,000, default 0. Drawings are drawn, and sent, in `sortKey` order, then in the order they were made, then by `id` |

A field outside these is refused with a message saying what is wrong, such as `A polygon needs at least 3 corners`, and nothing is stored.

**What a map holds.** A map's markup layer has two shares, each with room of its own: the GM's, every drawing for the GM alone, whoever wrote it, and those for everyone whose author is the campaign's GM as an add is counted (the GM seated first, should an older version have left two), and the players', every other drawing for everyone (a player's, a former GM's, a removed member's, one whose author's account is gone). Each holds at most 1,000 drawings, and 100,000 points across them, so one player filling the players' share never stops the GM drawing; both full, a full fog and 5,000 walls fit in the 10 MB one map file of a campaign archive may hold (about 5 MB), with room beside them for about 800 tokens carrying the longest stat block in the SRD; the export refuses a map whose file would pass 10 MB, and says so. An add past its share's room is refused with `The players' share of this map's drawing is full. Erase some first.`, or for the GM `Your share of this map's drawing is full. Erase some first.`; neither gives a count, and a player's names only the players' share, which holds only drawings a player is sent, so it tells them nothing they cannot count. A share is counted under the map's lock with the add, so adds sent together cannot pass it, and every other drawing write, and Edit Map, takes the same lock. Its drawings are counted first; their points are added up only once it holds enough drawings for its budget to be within reach, fifty of the longest strokes, since that reads every drawing's points.

**Answers.** `drawing:add`, `drawing:remove`, `drawing:clear_mine` and `drawing:clear` take an acknowledgement function as their last argument and answer it once: `drawing:add` with `{ ok: true, id, opId }`, `id` being the new drawing's, and the others with `{ ok: true, opId }`; a refusal is `{ ok: false, error }`, with no `error` event. Without one, a refusal is an `error` event, as for every other event.

**Who is sent what.** `drawing:added` carries `mapId`, `drawing` (the fields above, with `id`, `authorId`, which is null once that account is deleted, and `createdAt`), and the `opId` and `previewId` the add was sent with. It goes to every socket that may read the map, the whole campaign for the map it is showing and the GM's sockets for any other, the sender's included; a drawing whose `audience` is `GM` goes to the GM's sockets alone. Every path follows that rule: `drawing:removed`, `drawings:cleared`, `drawings:state`, the previews, and the REST read, `GET /api/campaigns/:campaignId/maps/:id/drawings`. A drawing for everyone reaches every player who may read the map whatever the fog, as walls and doors do, and the app draws it over their fog and darkness, the topmost layer of the map; a drawing to keep from players is one for the GM alone.

**Erasing.** `drawing:remove` takes `mapId` and `drawingId`. The GM may erase any drawing. A player may erase only their own drawings for everyone (`You can erase only your own drawings`), at any time, during a pause or with **Players may draw** off too; a drawing for the GM alone goes with the GM's seat, so one who has left it cannot erase those they wrote in it, which they are no longer sent. A spectator may erase none, their own from before a demotion included (`Spectators cannot erase drawings`). A drawing that is not on the map named, or one the sender is not sent, is answered `Drawing not found`, as an id that names nothing is. `drawing:removed` (`mapId`, `drawingId`, `opId`) goes to the readers who had the drawing. `drawing:clear_mine` takes `mapId` and erases every drawing of the sender's on the map's markup layer that the same rule lets them erase: all of them for the GM, those for everyone for a player. `drawing:clear`, the GM's alone (`Only the GM can clear the drawings`), takes `mapId` and `layer` (`MARKUP`, the default) and erases every drawing on it; with `authorId`, a member's user id, it erases only that member's drawings for everyone, as their own `drawing:clear_mine` would (one for the GM alone they wrote in the GM's seat stays with the seat), or every drawing of the GM's own when it names the GM. An `authorId` with no drawing on the map erases nothing; one that is not a user id is refused with `authorId must be a member's id`. Both send `drawings:cleared` (`mapId`, `layer`, `opId`, and the member's id as `authorId` from `drawing:clear_mine` or a `drawing:clear` that names one) to the readers who had any of the drawings erased, and nothing when there were none.

**Previews and the laser pointer.** While a stroke is drawn, the draw tool sends `drawing:preview` with `mapId` and `preview`: `previewId` (1 to 64 letters, digits, hyphens or underscores, the stroke's own label), `kind`, `color`, `width`, `audience`, `laser` (true for the laser pointer, whose stroke is never stored), `points` (at most 64 a frame; a stroke sends the points it added since its last frame) and `end` (true on a stroke's last frame, kept or cancelled, so other screens drop it at once). Nothing is stored. `drawing:previewed` (`mapId`, the sender's `userId`, `preview`) goes to every other socket that may read the map, never back to the socket that sent it (the sender's other tabs are sent it); a player's frames and the laser pointer's are for everyone, the GM's for the GM alone when its `audience` says so. Whether the sender may draw there, and which map the campaign is showing, is decided at most once a second for each stroke, so a pause or **Players may draw** turned off reaches a stroke already under way within a second; a map switch reaches it at its next frame. A frame past the 60 a second one user may send, a refused one and a malformed one are dropped without an answer. An add may carry its stroke's `previewId`, which `drawing:added` echoes, so the other screens put the stored drawing in the preview's place. The app's draw tool sends in each frame of a `pen` stroke, a `polygon` and the laser pointer the points added since the last, and in each frame of a `line`, an `arrow`, a `rect` or an `ellipse` its two points whole, which a page draws in place of the last; a stroke held still, and a polygon between its corners, sends a frame a second (with no points, or the laser's point again), and a page fades a stroke whose frames stop. A polygon whose frames stopped long enough for that ends its preview and starts again under a new `previewId`, every corner in its first frames.

**Asking for a map's drawings.** `drawings:request` with `mapId` is answered with `drawings:state` (`mapId`, `drawings` in drawing order), the drawings the sender may be sent, for a map they may read; for any other map it answers nothing, as `walls:request` does. The server also sends `drawings:state` by itself, to every socket that may read the map and with the drawings each may have, so a page replaces its list: after `PUT /api/campaigns/:campaignId/maps/:id` changes the map's drawn size and so scales its drawings (each point across and down by the map's own two changes, rounded to whole pixels and kept within 500 squares of the resized map's edges, each width by their mean, kept to 1 to 64), and, for the map the campaign is showing, after a member's role changes or the GM's seat is handed over, so a page never keeps a drawing for the GM alone once its role may not have it. That list is read and sent under the map's lock, so a drawing added or erased meanwhile is in it or arrives after it.

## Error Handling

### Connection Errors

A connection with no usable sign-in is accepted, sent an `error` event with the
message `Unauthorized`, and disconnected. `connect_error` does not carry that
message: it fires when the connection could not be made at all, such as a
network failure or a browser handshake refused as coming from another site.

```javascript
// Signed out, or the sign-in has ended: told first, then disconnected.
socket.on('error', (data) => {
  if (data.message === 'Unauthorized') {
    // Not logged in - sign in again over REST, then connect again
    window.location.href = '/auth/login';
  }
});

// The connection could not be made.
socket.on('connect_error', () => {
  showConnectionError();
});
```

### Permission Errors

```javascript
socket.on('error', (data) => {
  switch (data.message) {
    case 'You do not have permission to move this token':
      alert('You can only move your own tokens');
      break;
    case 'Spectators cannot move tokens':
      alert('Spectators cannot move tokens');
      break;
    case 'Not authenticated to a campaign':
      // Re-authenticate
      socket.emit('authenticate', { campaignId: currentCampaignId });
      break;
    default:
      console.error('Error:', data.message);
  }
});
```

### Validation Errors

```javascript
socket.on('error', (data) => {
  if (data.message === 'Token position out of bounds') {
    // Revert to last valid position
    revertTokenPosition(currentToken);
  }
});
```

### Disconnection Handling

```javascript
// Removed, left, the campaign deleted, or the sign-in ended: told why first.
let accessRevoked = false;
socket.on('campaign.access.revoked', ({ reason, message }) => {
  accessRevoked = true;
  showNotice(message);
  if (reason === 'signed-out') window.location.href = '/auth/login';
  else leaveCampaign();
});

socket.on('disconnect', (reason) => {
  if (accessRevoked) return; // nothing to reconnect to
  if (reason === 'io server disconnect') {
    // The server closed the connection, after an `error` saying why.
    // socket.io does not reconnect by itself after this: check the sign-in
    // over REST, then call socket.connect() if it is still good
    checkSignIn();
  } else {
    // Network issue - auto-reconnect
    showReconnectingIndicator();
  }
});

// Every new connection, a reconnect included, starts with `connected`: join
// the campaign again there. socket.io-client 4 reports reconnects on the
// manager (socket.io.on('reconnect')), never on the socket itself.
socket.on('connected', () => {
  socket.emit('authenticate', { campaignId: currentCampaignId });
  hideReconnectingIndicator();
});
```

---

## Client Examples

### React Hook Example

```typescript
import { useEffect, useState } from 'react';
import io, { Socket } from 'socket.io-client';

export function useWebSocket(campaignId: string) {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);

  useEffect(() => {
    const newSocket = io('http://localhost:4000', {
      withCredentials: true
    });

    newSocket.on('connect', () => {
      setConnected(true);
    });

    // Authenticate to campaign once the server is listening; it sends
    // `connected` again after every reconnect
    newSocket.on('connected', () => {
      newSocket.emit('authenticate', { campaignId });
    });

    newSocket.on('authenticated', (data) => {
      console.log('Authenticated as', data.role);
      setAuthenticated(true);
    });

    newSocket.on('disconnect', () => {
      setConnected(false);
      setAuthenticated(false);
    });

    setSocket(newSocket);

    return () => {
      newSocket.close();
    };
  }, [campaignId]);

  return { socket, connected, authenticated };
}
```

### Token Movement Hook

```typescript
export function useTokenMovement(socket: Socket | null, mapId: string) {
  const moveToken = useCallback((tokenId: string, x: number, y: number) => {
    if (!socket) return;

    socket.emit('token.move', {
      tokenId,
      mapId,
      x,
      y
    });
  }, [socket, mapId]);

  const startMove = useCallback((tokenId: string) => {
    if (!socket) return;

    socket.emit('token.move.start', {
      tokenId,
      mapId
    });
  }, [socket, mapId]);

  const endMove = useCallback((tokenId: string, x: number, y: number) => {
    if (!socket) return;

    socket.emit('token.move.end', {
      tokenId,
      mapId,
      x,
      y
    });
  }, [socket, mapId]);

  // Listen for token movements from others
  useEffect(() => {
    if (!socket) return;

    socket.on('token.moved', (data) => {
      if (data.dragging) {
        // A drag frame: draw the token where it is being carried
        updateTokenPosition(data.tokenId, data.x, data.y);
      } else {
        // A drop, or a correction after a refused one: where it now stands
        confirmTokenPosition(data.tokenId, data.x, data.y);
      }
    });

    return () => {
      socket.off('token.moved');
    };
  }, [socket]);

  return { startMove, moveToken, endMove };
}
```

---

## Testing

### A scripted client

There is no test page. A program signs in over REST like the web client does,
keeps the session cookie from the answer, and sends it with the socket
handshake. This needs Node 20 or later and `npm install socket.io-client`. Put
your own address, email and password in place of the ones shown, and use an
account you can also sign in to in the browser. The browser's own developer
console cannot do this: the app's pages refuse to load a script from another
address.

```javascript
import { io } from 'socket.io-client';

const base = 'http://localhost'; // your instance's address

// 1. Sign in over REST and keep the session cookie.
const login = await fetch(`${base}/api/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'you@example.com', password: 'your-own-password' })
});
if (!login.ok) throw new Error(`Sign-in refused: ${login.status}`);
const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');

// 2. Connect with that cookie.
const socket = io(base, { extraHeaders: { cookie } });
socket.on('error', (data) => console.error('Error:', data.message));
socket.on('token.moved', (data) => console.log('Moved:', data));

// 3. Join a campaign you are a member of.
socket.on('connected', () => socket.emit('authenticate', { campaignId: 'your-campaign-id' }));

// 4. Once joined, move a token. The positions are grid squares.
socket.on('authenticated', (data) => {
  console.log('Joined as', data.role);
  const move = { mapId: 'map-id', tokenId: 'token-id' };
  socket.emit('token.move.start', move);
  socket.emit('token.move', { ...move, x: 10, y: 12 });
  socket.emit('token.move.end', { ...move, x: 10, y: 12 });
});
```

An account with two-factor authentication on answers the sign-in with
`{ "mfaRequired": true }` and needs the `POST /api/auth/mfa/verify-login` step
before the cookie is good for anything. Too many wrong passwords lock the
account (see [API_REFERENCE.md](../../docs/API_REFERENCE.md)), so do not retry
a refused sign-in in a loop.

### Multi-Tab Testing

Tabs of one browser share one session cookie, so two tabs cannot be signed in
as two people at once. Use two browsers, or one browser and a private window
of it.

1. Window 1: Login as GM
2. Window 2: Login as Player
3. Both: Open the same campaign (the page connects and authenticates)
4. Window 1: Move token → Window 2 should see update
5. Window 2: Try to pick up a token the player does not control → the page
   does not let them; a scripted `token.move.start` for it answers `error`
   "You do not have permission to move this token"
6. Window 2: Move own token → Window 1 should see update (a player cannot
   move tokens while the session is paused or has ended)

---

## Best Practices

### Client-Side

1. **Always check socket exists before emitting:**
```javascript
if (socket && socket.connected) {
  socket.emit('event', data);
}
```

2. **Handle reconnection:**
```javascript
// `connected` arrives on the first connection and after every reconnect
socket.on('connected', () => {
  // Re-authenticate to campaign
  socket.emit('authenticate', { campaignId });
});

socket.on('authenticated', () => {
  // Re-sync game state
  fetchCurrentGameState();
});
```

3. **Throttle rapid input yourself:**
```javascript
// The server passes on at most one token.move per 16 ms from a connection and
// merges the rest into the latest; past 150 a second from one user it drops
// frames without an answer. Send no more than about 60 a second.
let lastFrameAt = 0;
function onMouseMove(event) {
  const now = performance.now();
  if (now - lastFrameAt < 16) return;
  lastFrameAt = now;
  socket.emit('token.move', { tokenId, mapId, x: square.x, y: square.y });
}
```

4. **Optimistic UI updates:**
```javascript
function dropToken(tokenId, x, y) {
  // Update UI immediately
  updateTokenPositionLocally(tokenId, x, y);

  // Send to server
  socket.emit('token.move.end', { tokenId, mapId, x, y });

  // The drop's token.moved comes back to the sender too, with the stored
  // position. Drag frames (token.move) are never sent back to their sender.
}
```

5. **Clean up listeners:**
```javascript
useEffect(() => {
  socket.on('event', handler);

  return () => {
    socket.off('event', handler);
  };
}, []);
```

### Server-Side

1. **Always validate permissions, from the socket and the database, never from the payload:**
```typescript
import { canControlToken, canReadMap } from '../services/permissions';

// socket.role and socket.userId were set by the server when the socket
// authenticated. A player may read only the campaign's current map, and a
// spectator controls nothing, even a token still naming them.
if (!canReadMap(socket.role, mapId, map.campaign.currentMapId)) {
  socket.emit('error', { message: 'Map not found' });
  return;
}
if (!canControlToken(socket.role, token.controlledBy, socket.userId)) {
  socket.emit('error', { message: 'You do not have permission to move this token' });
  return;
}
```

2. **Validate data:**
```typescript
// token.move.end answers a bad drop with an error. A drag frame is dropped
// without an answer, since it can arrive 60 times a second.
if (!Number.isInteger(x) || !Number.isInteger(y)) {
  socket.emit('error', { message: 'Invalid token move data' });
  return;
}
```

3. **Use throttling for rapid events:**
```typescript
import { throttle } from '../../utils/throttle';

const handler = throttle((socket, data) => {
  // Process event
}, 16); // 60fps
```

4. **Broadcast patterns:**
```typescript
// Exclude sender
socket.to(campaignId).emit('event', data);

// Include sender
io.to(campaignId).emit('event', data);
```

---

## Event Inventory

Every event the server listens for or emits. **This table is generated** from
the handlers in `backend/src/websocket/` — do not edit it by hand:

```bash
python3 scripts/websocket-events.py --write     # refresh it
python3 scripts/websocket-events.py --check     # fail if it is behind
```

It exists because the hand-written catalogue this replaced fell about half a
protocol behind: fog, walls, lights and map pings had no entry at all, while
token movement had two hundred lines. The sections above cover the handshake
and one subsystem in depth; this covers everything, shallowly.

Payload shapes are not generated. For those, read the handler named in the
right-hand column.

<!-- BEGIN GENERATED EVENTS -->

_Who may send it is read from the shared permission predicates each handler calls; the handler itself is authoritative._

### Client → server

| Event | Who may send it | What it does |
| --- | --- | --- |
| `action.concentration` | GM, or the owner of the character that took the damage, never a spectator | A target of a damaging action rolls to keep concentration. |
| `action.list` | GM, or the owner of the token, never a spectator | What the token can do. |
| `action.pendingSaves` | Any member but a spectator; each is sent only what waits on them (the GM: every one) | The cards with a saving throw or an item's question still waiting, as the requester may read them. |
| `action.recharge` | GM only | Rolls a d6 for a monster's spent recharge and posts the roll. |
| `action.rechargeReset` | GM only | Brings a monster's spent recharge back without a roll. |
| `action.resolve` | GM, or the owner of the acting token, never a spectator | Rolls, compares, applies and records one action from the bar. |
| `action.save` | GM, or a player who controls the target (its character's owner or its controller), never a spectator | Rolls a target's pending saving throw; its damage enters with the result. |
| `action.saveRemaining` | GM only | Rolls every saving throw still pending on a card. |
| `action.undo` | GM only | Takes an action back. |
| `action.undoTarget` | GM only | Takes back what an action did to one target, or cancels its pending save. |
| `atmosphere.audio.set` | GM only | GM queues or stops ambient audio for all players. |
| `atmosphere.effect.set` | GM only | GM sets a visual particle overlay on the map canvas. |
| `authenticate` | Any member | — |
| `character.equip` | GM (any character of the campaign), or a player for their own characters, never a spectator | Puts an inventory item in a body slot, or back in the backpack; the armour class follows. |
| `character.hitdice.spend` | GM, or the character's owner, never a spectator | roll one 5E hit die, heal it and take it off its pool. |
| `character.rest` | GM (any character of the campaign), or a player for their own characters, never a spectator | A short or long rest for the named characters; refused during combat. |
| `character.item.give` | GM only | Gives a 5E character an item in the backpack, from the compendium, from the campaign's item library or typed free, and sends its owner a "Você recebeu" notice. Payload `{ characterId, ref?: { bookId, slug }, campaignItemId?: string, name?: string, notes?: string, quantity }` (exactly one of `ref`, `campaignItemId` and `name`; quantity an integer from 1 to 999; name 1 to 100 characters, notes up to 500); acknowledged `{ ok: true, noticeSent }` or `{ ok: false, error }`. A `ref` must be a weapon, armour, gear, tool, pack or magic item of a book the campaign uses (`Item não encontrado no compêndio.`). It adds to a stack of the same entry in the backpack, ammunition bundles become units, a pack goes in closed, and the item is added with `noticeSent: false` when the owner is not a player at the table. |
| `effect.answer` | GM, or a player who controls the character asked about (its owner or its token's controller), never a spectator | Uses, or declines, an item's effect a card asks about. |
| `gm.notice` | GM only | A private notice to the owner of a character, shown over their map and kept in the chat. |
| `gm.secretCheck` | GM only | Rolls one check or expression for each of 1 to 20 characters of the campaign, all as secret rolls. Payload `{ rolls: [{ characterId, expression, purpose, characterName }] }`, where a roll may name a check instead, `{ characterId, check, mode?, purpose?, characterName? }` as `check.roll` does; acknowledged `{ ok: true, results: [{ characterId, total, dice, breakdown, modifiers? }] }` or `{ ok: false, error }`. Each roll is stored with `secret: true` and sent as `dice.rolled` to the GM's socket and `dice.rolled.secret` to the other GMs, never to a player. Nothing is rolled or stored if any roll or character is refused. |
| `character.hp.temporary` | GM, or the character's owner, never a spectator | CHARACTER.HP.TEMPORARY: the character takes `temporary` temporary hit points in place of any it has. |
| `character.hp.update` | GM, or the character's owner, never a spectator | — |
| `character.pack.open` | GM (any character of the campaign), or a player for their own characters, never a spectator | Replaces one pack in the inventory by its items. |
| `character.ammo.recover` | GM (any character of the campaign), or a player for their own characters, never a spectator | Outside a fight, gives back half the ammunition shot since the last time. |
| `chat.message` | Any member | User sends chat message. |
| `check.roll` | GM (any character of the campaign), or a player for their own character or one whose token on the current map they control, never a spectator | Rolls a check of a 5E sheet (ability, save, skill, initiative). The client names the check; the server works out the bonus, the mode and where they came from. |
| `combat.restore` | GM only | GM gives a combatant back part of what it spent this turn. |
| `dice.clearHistory` | GM only | GM clears dice roll history (GM-only). |
| `dice.roll` | GM and players | User rolls dice Validates expression, calculates result, saves to database, and broadcasts. |
| `drawing:add` | GM, or a player while **Players may draw** is on and the session is live | Draw on a map: the GM, or a player while Players may draw is on and the session is live. |
| `drawing:clear` | GM only | GM erases every drawing on one layer of a map, the markup layer so far, or one member's. |
| `drawing:clear_mine` | GM, or the drawing's player | Erase every drawing of the sender's on a map's markup layer, at any time; never a spectator. |
| `drawing:preview` | GM, or a player while **Players may draw** is on and the session is live | One frame of a stroke on its way, or of the laser pointer, from someone who may draw there now; nothing is stored. |
| `drawing:remove` | GM, or the drawing's player | Erase one drawing: the GM any, a player their own, at any time. |
| `drawings:request` | Any member | Any campaign member asks for a map's drawings, on (re)join and on opening a map. |
| `exploration:request` | Any member | what this user has explored on a map. |
| `exploration:reset` | GM only | GM forgets every player's explored areas on a map. |
| `exploration:reveal` | Any member | a player's vision covered these cells; remember them (a GM names a player with userId to record theirs). |
| `fog:operation` | GM only | GM applies a fog operation (reveal/hide cells). |
| `fog:request_state` | Any member | Any campaign member requests current fog state on (re)join. |
| `initiative.add` | GM only | GM adds a token to the combatant list. |
| `initiative.end` | GM only | GM ends combat and clears all state. |
| `initiative.next` | GM, or the player of the combatant whose turn it is (its token is theirs, or its character is) | ends the current turn. The payload `{ round, currentTokenId }` says which turn it ends; if that is no longer the current turn the event is ignored, so a double click moves one turn. A player has to send it, and is refused with `error` (`Não é a sua vez.`) for a combatant that is not theirs; the GM may leave it out. |
| `initiative.remove` | GM only | GM removes a token from the combatant list. |
| `initiative.reorder` | GM only | GM drags combatants into a custom order. |
| `initiative.request_state` | Any member | Client requests current state on (re)connect. |
| `initiative.roll` | GM, or the token's player: once the GM has put it in the order, before the fight starts, once each time it joins the order | roll initiative for a token using a dice expression. |
| `initiative.roll_missing` | GM only | rolls initiative, as `initiative.roll` does, for every combatant without a value. With `{ start: true }` the fight begins once they have rolled, and it is refused with `error` while one is running. Sent again while the first is still rolling, it rolls nothing more, and a `start` in it still counts. A combatant that could not be rolled does not stop the others: the order is sent with what was rolled, the sender is told who is missing with `error` (`Não foi possível rolar a iniciativa de: …`), and the fight does not begin. |
| `initiative.set` | GM only | GM manually sets a token's initiative value. |
| `initiative.start` | GM only | GM begins combat (round 1, first combatant active). Refused with `error` while a fight is running. |
| `light:add` | GM only | GM places a single light source. |
| `light:remove` | GM only | GM removes a light source by id. |
| `light:update` | GM only | GM updates a light source (position, radius, color, enabled, etc.). |
| `lights:replace` | GM only | GM bulk-replaces all light sources. |
| `lights:request` | Any member | Any campaign member requests current light sources on (re)join. |
| `map.change` | GM only | GM switches to a different map. |
| `map.ping` | Any member | user points at a location. |
| `presence.request` | Any member | — |
| `spirit_layer.style_change` | GM only | GM changes the realm atmosphere style. |
| `spirit_layer.toggle` | GM only | GM toggles spirit layer visibility for the campaign. |
| `spirit_layer.token.toggle` | GM only | GM toggles visibility of a specific token. |
| `token.light.set` | GM, or the token's player | Light a token, or put its light out; acknowledged. |
| `token.move` | GM, or the token's player while the session is live | — |
| `token.move.end` | GM, or the token's player while the session is live | User finishes dragging (final position) Updates database and broadcasts to campaign |
| `token.move.start` | GM, or the token's player while the session is live | User begins dragging a token Validates permission and broadcasts to campaign |
| `vibe.update` | GM only | GM changes the current vibe period and its audio follows. |
| `wall:add` | GM only | GM adds a single wall segment. |
| `wall:remove` | GM only | GM removes a wall segment by id. |
| `wall:update` | GM; a player may toggle an unlocked door (on a lit map, one their tokens see; under manual fog, one beside a square revealed to them) | Update a wall segment; a player may only open or close an unlocked door, and cannot move it. |
| `walls:replace` | GM only | GM bulk-replaces all wall segments. |
| `walls:request` | Any member | Any campaign member requests current wall segments on (re)join. |

### Server → client

_Sent to: map readers are every member while the map is the one the campaign is showing, and only the GM's sockets for any other map. Members the handler picks are chosen one by one, by what each may be sent. The sender is the socket whose event is being answered, or the one that has just connected; one socket is a single connection a helper is handed, such as one being signed out._

| Event | Sent to | Emitted from |
| --- | --- | --- |
| `atmosphere.audio.updated` | The campaign | `atmosphereAudio.ts` |
| `atmosphere.effect.updated` | The campaign | `atmosphere.ts` |
| `authenticated` | The sender | `events.ts` |
| `campaign.access.revoked` | One socket | `utils.ts` |
| `campaign.books.updated` | The campaign | `campaigns.ts` |
| `campaign.dm.transferred` | The campaign | `campaigns.ts` |
| `campaign.gm.transferred` | The campaign | `campaigns.ts` |
| `campaign.item.changed` | The campaign | `campaignItems.ts` |
| `campaign.role.changed` | The campaign | `campaigns.ts` |
| `campaign.settings.updated` | The campaign | `campaigns.ts` |
| `character.hp.updated` | The campaign | `characters.ts` |
| `character.updated` | Members the handler picks; the campaign | `utils.ts` |
| `chat.message` | Members the handler picks | `chat.ts` |
| `chat.message.updated` | Members the handler picks | `actions.ts` |
| `chat.system` | The campaign | `utils.ts` |
| `connected` | The sender | `events.ts` |
| `dice.historyCleared` | The campaign | `dice.ts` |
| `dice.rolled` | Members the handler picks; the campaign; the sender | `abilityRolls.ts`, `rollLog.ts` |
| `dice.rolled.secret` | Members the handler picks | `rollLog.ts` |
| `drawing:added` | Map readers, as their role sees it | `drawings.ts` |
| `drawing:previewed` | Members the handler picks | `drawings.ts` |
| `drawing:removed` | Map readers, as their role sees it | `drawings.ts` |
| `drawings:cleared` | Map readers, as their role sees it | `drawings.ts` |
| `drawings:state` | Map readers, as their role sees it; the sender | `drawings.ts` |
| `exploration:state` | Map readers; members the handler picks; the sender | `exploration.ts` |
| `fog:cells` | Members the handler picks; the sender | `fog.ts` |
| `fog:updated` | Members the handler picks; the sender | `fog.ts` |
| `initiative.state` | Members the handler picks | `initiative.ts` |
| `invitation.received` | One user's sockets | `campaigns.ts` |
| `invitation.withdrawn` | One user's sockets | `campaigns.ts` |
| `light:added` | Map readers, as their role sees it | `lights.ts` |
| `light:removed` | Map readers, as their role sees it | `lights.ts` |
| `light:updated` | Map readers, as their role sees it | `lights.ts` |
| `lights:replaced` | Map readers, as their role sees it; the sender | `lights.ts` |
| `map.changed` | Members the handler picks | `shared.ts` |
| `map.deleted` | Map readers | `maps.ts` |
| `map.tokenLights` | Members the handler picks; map readers | `tokens.ts` |
| `map.pinged` | Map readers | `pings.ts` |
| `map:settings:updated` | Map readers | `maps.ts` |
| `pong` | The sender | `events.ts` |
| `presence.state` | The campaign; the sender | `events.ts` |
| `roster.updated` | The campaign | `utils.ts` |
| `session.ended` | The campaign | `campaigns.ts` |
| `session.paused` | The campaign | `campaigns.ts` |
| `session.resumed` | The campaign | `campaigns.ts` |
| `session.started` | The campaign | `campaigns.ts` |
| `spirit_layer.style_changed` | The campaign | `spirit.ts` |
| `spirit_layer.toggled` | The campaign | `spirit.ts` |
| `spirit_layer.token.toggled` | Members the handler picks | `spirit.ts` |
| `token.light.updated` | Members the handler picks | `tokens.ts` |
| `token.move.start` | Members the handler picks | `tokens.ts` |
| `token.moved` | Map readers sent the token; members the handler picks | `tokens.ts` |
| `token:appeared` | Members the handler picks | `tokens.ts` |
| `token:disappeared` | Members the handler picks | `tokens.ts` |
| `user.joined` | The campaign but the sender | `events.ts` |
| `user.left` | The campaign but the sender | `events.ts` |
| `vibe.settings.updated` | The campaign | `vibeSave.ts` |
| `vibe.updated` | The campaign | `vibe.ts` |
| `wall:added` | Map readers, as their role sees it | `walls.ts` |
| `wall:removed` | Map readers | `walls.ts` |
| `wall:updated` | Map readers, as their role sees it; the sender | `walls.ts` |
| `walls:replaced` | Map readers, as their role sees it; the sender | `walls.ts` |

<!-- END GENERATED EVENTS -->

---


## Troubleshooting

### Connection Issues

**Problem:** An `error` event with "Unauthorized" right after connecting, then a disconnect
**Solution:** Sign in via REST first and send the session cookie with the handshake; the sign-in may also have ended or the account may still have a two-factor step or a password change to finish, or, as an administrator past their 7 days, two-factor authentication to set up

**Problem:** Socket connects but can't authenticate to campaign
**Solution:** Verify user is a member of the campaign

**Problem:** Events not received
**Solution:** Check that you've authenticated to the campaign first, and that `authenticate` was sent after `connected` arrived: one sent earlier can be dropped without an answer

### Performance Issues

**Problem:** Token movement is laggy
**Solution:** The server passes on at most one frame per 16 ms from a connection, and drops frames past 150 a second from a user. Send about 60 a second at most, and check network latency.

**Problem:** Too many reconnection attempts
**Solution:** Check server logs for disconnection reason

### Permission Issues

**Problem:** "You do not have permission" errors
**Solution:** Check user's role in campaign and token's `controlledBy` field

---

## Reference Links

- [Socket.io Client API](https://socket.io/docs/v4/client-api/)
- [OpenAPI Spec](API_DOCUMENTATION.yaml) — Full REST API and WebSocket event comments
- [API Reference](../../docs/API_REFERENCE.md) — Human-readable API reference

---

**For bugs or issues:** Check server logs and browser console for error messages

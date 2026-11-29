# This or That on a Bar Games box

**Report for the Bar Games side.** Guide followed:
`C:\CodeProjects\GameBroker\integration\README.md` (SDK 0.25.0, game kit 0.10.6).

| | |
|---|---|
| Manifest | [bargames.json](bargames.json): `id: "thisorthat"`, port 3012, SDK level 3, `routing.basePath: true` |
| Image | `ghcr.io/thezigpc/thisorthat:0.3.0` (tag = `version`) |
| SDK / kit | `vendor/bargames-sdk-0.25.0.tgz`, `vendor/bargames-gamekit-0.10.6.tgz` |
| Level reached | **3** (branded, connected, controllable) |

## `npx bargames check`

Run against the mock box under `/thisorthat` (`mock-box . --base /thisorthat --port 7312
--core-port 7412`, game on 3012 with the env vars it printed):

```
✓ health /health → 200
✓ /__bargames/venue.json returns the box's branding ("This or That (mock)")
✓ /__bargames/theme.css served
✓ "room_closed" declared (the box takes a closed room off the TVs at once)
✓ status refuses requests without the game token
✓ status → 0 room(s)
✓ unknown commands are rejected
✓ command "start" is wired (and refuses a missing room)
✓ command "next_round" is wired (and refuses a missing room)
✓ command "end" is wired (and refuses a missing room)
✓ command "host_link" is wired (and refuses a missing room)
✓ command "cohost_link" is wired (and refuses a missing room)
✓ command "remove_cohost" is wired (and refuses a missing room)
✓ create_room → room BUFJ (with hostUrl)
✓ status lists BUFJ as a venue room
✓ table view /room/BUFJ?role=table → 200
✓ host_link answers a new host link each time (take-over)
✓ cohost_link answers single-use invites that expire
✓ end closes BUFJ
✓ BUFJ left status after "end"

all checks passed
```

`npx bargames validate .`: `✓ thisorthat@0.3.0 (sdk level 3)`, plus the expected "not pinned
by digest" warning.

## Events

`room_created`, `room_closed` and `players_changed` come from the kit's `wireBarGames`
(the registry's lifecycle, `players_changed` debounced 2 s, never for reconnects). The game's
own, all in [server/src/rooms/Room.ts](server/src/rooms/Room.ts):

| Event | Where | `data` |
|---|---|---|
| `round_started` | `askNext()`, line 449 | `{ round, question: "Beach or Mountains?" }` |
| `round_ended` | `reveal()`, line 505 | `{ round, question, a, b, votes, majority: "a" \| "b" \| "tie" \| null }` |
| `winner` | `finish()`, line 584, scoring on, once per player on place 1 (score > 0) | `{ name, score, tiebreak? }` (`tiebreak`: `streak`, `speed` or `joined`, only when the room picks one winner from a tie) |
| `game_over` | `finish()`, line 585 | `{ rounds, winners? }` (`winners` only with scoring) |
| `game_result` | `bg.reportResults()`, line 591, scoring on and at least one question played | the SDK's `GameResult`, `score` = majority picks, only people who voted at least once. Places follow the room's tie rule (below) |

A game ends (`finish()`) when the host or the box ends it, when the round limit is reached,
or when the packs run out. Closing a room mid-game (host Close room, the box's `end`, an
admin close) finishes the game first, so `game_over` and the results still go out
(`close()`, line 710). Idle closes, shutdowns and crashes don't.

Privacy: only names the players typed, and the question text.

**Ties for first (0.2.0, the host's setting `ties`, admin default too):**
- `share` (default): everyone tied on the top score wins; places are competition ranking (1, 1, 3).
- `one`: a single winner. Tiebreaks, in order: the longest streak with the majority, then the
  fastest total voting time on the questions they got right, then whoever joined first. Places
  follow the same order (1, 2, 3; players level on all of it share a place below 1).

## Commands

All through the kit's `wireBarGames` in [server/src/bargames.ts](server/src/bargames.ts). Each
runs the same `Room` method as the host's button, then broadcasts. A `GameError` becomes
`{ ok: false, message }` with the game's own words.

| Command | Room method | Refuses |
|---|---|---|
| `create_room` | `createVenueRoom()` ([registry.ts](server/src/rooms/registry.ts)): a `venue` room with an empty host seat "Venue", `hostUrl` `/join/{code}?host=<key>` | the room cap (`ROOM_FULL`) |
| `create_room` + `firstJoinerHosts` | the kit's `HostSeats({ firstJoinerHosts })`: the first phone to join takes the host seat under its own name. **Any** attach to the host seat (staff opening `hostUrl` first included) closes the offer | |
| `start` | `start()` (the host's Start) | already started; game over ("send next_round to play again"); no questions in the chosen packs |
| `next_round` | `next()` (the host's Next): while voting it reveals now; after a reveal it asks the next question (or finishes at the round limit); on the end screen it starts a new game | not started yet ("send start first") |
| `end` | the kit closes the room with cause `host` and the host's message ("The host ended this room."); a game in progress finishes first | unknown room |
| `host_link` | `HostSeats.takeover()` + `Room.takeOver()`: a new host key; the old host's phone stays on as a co-host and is told so | unknown room |
| `cohost_link` `{ minutes? }` | `HostSeats.invite()`: single-use, expiring `/join/{code}?cohost=<token>` | unknown room |
| `remove_cohost` `{ memberId }` | `Room.demoteCohost()`: a player again, told so | not a co-host |

No `pause` / `resume`: a question lasts a few seconds, and Next waits for the host anyway
(unless the room's "Next by itself" setting is on).

**Co-hosts** (role `cohost`) run the game and its settings: start, next, reveal, skip, end
game, ask their own questions. They can't close the room, remove players or invite co-hosts.
The host's phone has "Add a co-host" (a QR) and the co-host list.

**Status** is the kit's `overviews()`: `phase` (`lobby`, `question`, `reveal`, `over`),
`round`, `hostConnected`, `hostName`, `tables`, `maxPlayers` (150), times, `joinPath`
`/join/{code}` (never for private rooms) and a `title` such as
`Friday · Question 3: Beach or Mountains?`.

## Table route: `/room/{code}?role=table`

The URL alone joins as a TV (`joinRoom { role: "table" }`), retrying every 10 s if the room
isn't there. On a box it runs `tableMode` (no pointer, wake lock, `--bg-safe-x/y`,
reconnecting / room closed banner, shared-screen mark).

| Step 7 item | Result |
|---|---|
| The URL alone joins, no prompt or gesture | ✓ |
| Nothing depends on audio | ✓ (no audio at all) |
| Fills 1920×1080, no scrolling, text ≥ 3vh, safe margins | ✓ checked in Chromium at 1920×1080 in every phase (lobby, question with and without pictures, reveal, scored reveal, end screen): no scroll, nothing outside the screen, the join corner covers nothing |
| Recovers from a dropped socket or a restart | ✓ the kit's `useRoomConnection` resumes on every connect; a room that's gone shows "Room closed" (and the box clears the TV) |
| Light on animation | ✓ the split bar slides once per reveal, the winner card wiggles once, the countdown ring ticks 5×/s while voting; `prefers-reduced-motion` turns them off |
| Nothing assumes a pointer | ✓ no controls on a box TV (⛶ is hidden there) |

What it shows: the question and both sides (pictures when there are any), the countdown, the
split bar (live while voting unless scoring is on: then "N of M voted" and the split stays
secret until the reveal, so nobody follows the crowd), the reveal (winner card, percentages,
a line such as "Landslide! Tacos wins big."), the top 5 when scoring, and an end screen
(scoreboard, or "most divisive" / "most agreed"). The join QR and short link (`joinDisplay`'s
`roomShort`, else `short`, through the kit's `JoinAddress`) are big in the lobby and in a
corner during play. The venue's theme colors the chrome; the two sides keep their own colors
(they carry meaning). The staff announcement shows on TVs when its `show` allows it.

## Branding and the venue

- `--venue-*` variables on all chrome, with the game's own colors as fallbacks.
- `/api/config` gives the venue's name for the game on a box, `GAME_NAME` (default "This or
  That") otherwise.
- Venue logo next to the title on the TV, on a box.
- `<VenueAnnouncement>` on every page (phones and TVs; it follows `show` and `position`).
- `<BackToGames>` at the bottom of the landing page only.
- `/admin` (`routes.admin`): the kit's admin auth with `trusted: bg.isStaff`,
  `venuePassword: bg.checkVenuePassword`, `onBox: bg.connected`; `<BoxAdminLink>` at the top.

## Stop at closing (0.3.0, SDK 0.24.0 business hours)

An admin setting (`/admin` → Closing time), **off by default**: "Stop at closing" and "Keep going
for N minutes after closing" (0-240). [server/src/hours.ts](server/src/hours.ts) asks
`venueOpen(ctx.venue, now, { after: N })` every 30 s (and right after the setting is saved) on a
box only. When the hours are known and the venue is closed:
- Next (the host's button, auto-next and the box's `next_round`) goes to the final results
  after the question already on screen, so `game_over`, `winner` and the results still go out;
- Start, Play again and the box's `start` / `next_round` from the end screen are refused with
  "The venue is closed."; the host's and the TV's end screens say so;
- opening again brings Play again back.

`known: false` (standalone, hours not set, an older box) changes nothing. No `openHoursOnly`:
the venue already decides that per app on the box. No `members` declaration, so no
`memberId` in results (players are anonymous names). Tests: `test/specs/06-closing.test.mjs`
(hours not set, past closing, the grace minutes, the setting off, standalone). Checked on the
mock box with `/__bargames/dev/hours?state=open|closed`.

## On-screen keyboard (kit 0.10.0, 0.2.1)

`<OnScreenKeyboard />` is mounted once at the root of the one client app (landing, join, room,
TV, host big screen, admin). It only shows on touchscreens with no keyboard of their own (or
with `?bg_keyboard=1`). Every text field is a real `<input>` with `maxLength`, inside a `<form
onSubmit>`; the admin idle-minutes field is `inputMode="numeric"` (number pad).

- **Host on this screen:** the big screen has "✎ Ask your own": the host's question box opens
  at the top of the screen, clear of the keyboard, and Enter moves lead-in → This → That → send.
  Its controls and the box scale with the screen height (touch-sized at 4K too).
- Toasts move to the top of the screen where the keyboard is on (they were bottom-fixed).
- **0.2.2 (kit 0.10.6):** the toasts and the big screen's control bar add
  `var(--bargames-keyboard, 0px)` to their bottom offset. Checked again with `?bg_keyboard=1` at
  1080p and 4K: the dropdowns (host settings, admin defaults) open the kit's big-button list
  and set the value; the admin password field (autofocus) opens the keyboard by itself and
  types without an automatic capital; idle minutes gets the number pad and saves on Enter.
  The room code keeps `autoCapitalize="characters"`: it's uppercased as typed anyway, and
  phones get a capitals keyboard for it. Fixed on the way: the admin's idle-minutes field
  refilled itself with the old value while being cleared.
- Checked on the mock box with `?bg_keyboard=1` at 1920×1080 and 3840×2160: the landing name,
  the room code and name (Enter joins), the host's question typed fully on the keys (asked and
  shown on the TV), the admin password. The focused field, its submit button and the question
  box all stay above the keyboard; nothing it shouldn't cover. A phone width without the flag
  gets no keyboard and no body padding.

## Container

- Writes only under `DATA_DIR` (`/data` in the image): `admin.json` (password hash),
  `settings.json` (idle time, defaults for new rooms), `packs/<id>.json` (the venue's packs),
  `media/<name>` (uploaded pictures, png/jpeg/gif/webp checked by their first bytes, at most
  4 MB each and 300 in all). Pictures a host attaches to a live question stay in memory with
  the room (24 per room, 600 KB each).
- `USER node`, `/data` chowned to it. No outbound network from the server (https picture
  addresses in packs are loaded by the browsers).
- **Read-only test:** Docker isn't installed on the development PC, so `docker run --read-only`
  hasn't been run. The server writes nothing outside `DATA_DIR` (checked in code: `content.ts`,
  the kit's JSON store).

## Image

- `ghcr.io/thezigpc/thisorthat:0.2.0` (the tie setting), built by the "Publish image"
  workflow from `main` at 8cf5be3 (run 43726991201, green).
- `0.1.0`: run 43668460063 (476deee).
- The package is **public**: anonymous manifest requests for both tags answer `200`.

## Standalone

There is no earlier version: standalone is the game itself. Off a box (no `BG_*` env) the
SDK is inert (`emit`, `reportResults` no-ops, `watchVenue` never fires), `/__bargames/venue.json`
says `standalone: true` and `/api/config` returns `GAME_NAME` (tests in
`test/specs/05-bargames.test.mjs`). The same browser flow ran standalone at the root and
behind the mock box under `/thisorthat` with no console errors and no failed requests.

## Tests

`npm test`: 44 tests (node:test, a throwaway server per spec): pack parsing, the game flow
(votes, the split's visibility, scoring, ties, streaks, skip, the round limit, auto-next),
reconnects, live questions with pictures (and refused fake pictures), the admin (setup, packs,
pictures, persistence, closing rooms), and the box (standalone, `create_room`, every command
with good / unknown room / wrong state, events, results, first joiner hosts, take-over,
co-host invites, `players_changed`, the gateway's client IP for rate limits).

## SDK requests

None blocking. Small ones:
- **`next_round` meaning for quick-fire games.** "Next round" here means "reveal now" while
  voting and "next question" after a reveal. A standard `reveal` command (or a documented
  convention) would let the box's iPad show the right button label.
- **Results for games where everyone can tie.** Guess the majority often ends in a big tie
  for first. It'd help to know whether the box's "Tonight's winners" wants every player tied on
  place 1, or a cap.

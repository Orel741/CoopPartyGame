# Coop Party Game: notes for agents

Read this first; it should save you reading every file. Keep it up to date when you change
architecture, events, files or deployment.

## What it is

Browser party game. The PC opens the **host page** (shows the game), players open the
**controller page** on their phones and use them as gamepads. Up to 4 players, each has a
fixed colour by slot: red, blue, green, yellow (`COLORS` in `host.js` / `controller.js`).
The owner (Jan) writes Czech; all player-facing text is in Czech.

## Architecture in one paragraph

`server.js` (Express + Socket.IO) only manages rooms and **relays messages**. All game
logic and physics run in the **host browser** (`public/host.js` + `public/games/*.js`).
Phones only send input and render simple controls; the host tells them which controls to
show via a `state` object that the server also remembers for phones that (re)join.

## File map

| File | What |
|---|---|
| `server.js` | Rooms (4-letter code), player slots, reconnect grace (60 s), relays events, `/qr.svg`. |
| `public/config.js` | `CPG_SERVER`: Render URL when pages run on github.io, empty otherwise. |
| `public/host.html` / `host.js` | PC: lobby panel (QR, code, players), game menu, canvas loop, game API. |
| `public/games/connection.js` | Game "Test připojení": rectangles moved by joysticks. |
| `public/games/basket.js` | Game "Koš": flick balls into a moving basket, 60 s, team score. |
| `public/games/vynalezci.js` | Game "Vynálezci" (stages 1+2): phase state machine + TV screens. GDD: https://claude.ai/artifact/Jh8FZYfJbcqhcBYAErriFZ |
| `public/games/vynalezci-obsah.js` | `window.VYN_CUSTOMERS` (30 customer prompts, adult tone, ids must stay stable) and `VYN_CONSTRAINTS` (60). |
| `public/games/vynalezci-zvuk.js` | `window.VYN_SOUND`: Web Audio synth effects, motor hum, customer voice via `speechSynthesis`, mute (M). |
| `public/shared/vynalezci-draw.js` | `window.VYN_DRAW`: drawing format, rendering, `sanitize()`. Loaded by both host and phone. |
| `public/pads/vynalezci.js` | Phone screens for Vynálezci (drawing, pitch tilt, investing, messages). |
| `public/controller.html` / `controller.js` | Phone: join form, then idle / joystick / flick controls or a registered pad, depending on `state.controls`. |
| `public/style.css` | Styles for both pages (host section, controller section). |
| `.github/workflows/pages.yml` | Builds `public/` into GitHub Pages (host → `index.html`, controller → `play/index.html`). |

## Socket events

Phone → server → host:
- `player:join {code, name, playerId}` → reply `{slot, hostConnected, state}` or `{error}`.
- `input {x, y}` (−1..1, volatile, 30 Hz while joystick shown) → host gets `input {slot, x, y}`.
- `action {type, x, y, speed}` → host gets `action {slot, type, x, y, speed}`.
  Types used: `flick` (x,y = unit direction in phone screen coords, y<0 is up; speed in phone px/ms),
  `start` (start/restart the round from the phone). Vynálezci pitch: `done` (presenter ends), `shake`,
  `fx-sparks`, `fx-motor`, `fx-break` (presenter), `react-wow`, `react-what`, `react-money` (audience).
- `submit {kind, data}` (ack callback → `{ok}` or `{error}`) → host gets `submit {slot, kind, data}`.
  For bigger content; `data` is any JSON up to 64 kB (`MAX_SUBMIT_BYTES`), the host must validate it.
  Kinds used: `invention` (Vynálezci drawing), `invest` (`{tokens: {slot: n}, cons: [slots]}`).

Host → server → phones:
- `host:create {code?, hostKey?}` → reply `{code, hostKey, players}` (rejoins room after reload).
- `host:state {game, controls, phase, ...}` → all phones get `state`. Stored as `room.state`.
  `controls`: `undefined` (menu, phone shows "vybírá se hra"), `'joystick'`, `'flick'`, `'vynalezci'`.
- `host:to-player {slot, data}` → that phone gets `feedback data`.
  Koš uses `{ready:true}` (ball is back), `{scored:n}`, `{final:n}`.

Server → clients: `players [{slot,name,connected}]` (host), `host-status`, `room-closed`, `replaced` (phones).

## Adding a game

1. Create `public/games/<id>.js` that pushes an object onto `window.CPG_GAMES`:
   ```js
   { id, title, description,          // shown on the menu card (Czech)
     start(api), stop(),
     update(dt, now), draw(ctx, w, h, now),
     onInput?(slot, x, y), onAction?(action), onSubmit?(slot, kind, data),
     onPlayers?(), onResize?(w, h), onKey?(event) }
   ```
   `api`: `slots` (`[{slot, color, player: {name, connected} | null}]`), `ui` (centred div for
   HTML panels/buttons), `width()`, `height()`, `setState(obj)` (sent to phones, `game` added
   automatically), `toPlayer(slot, data)`, `showLobby(bool)` (hide the QR panel during play),
   `escapeHtml`.
2. Add a `<script src="games/<id>.js">` in `host.html` before `host.js`. Menu order = script order;
   number keys 1..n pick a game, Esc returns to the menu.
3. If it needs new phone controls, prefer a **pad**: `public/pads/<id>.js` pushes
   `{ controls: ['<value>'], el, init(ctx), apply(state, prev), feedback?(data) }` onto `window.CPG_PADS`
   (script tag in `controller.html` before `controller.js`). `ctx` = `{socket, store, vibrate, slot(), room()}`.
   `controller.js` shows `el` while `state.controls` is one of its values and calls `apply` on every state.
   Small one-off controls can still go straight into `controller.html` / `applyState()` (joystick, flick).
   The server's `action` relay accepts any `type`; only `x`, `y` (clamped −1..1) and `speed` pass through;
   use `submit` for anything bigger.

## Vynálezci (GDD stages 1 + 2)

Flow (host `phase`): `intro` (needs 3–4 connected players) → per round ×3: `brief` 15 s → `workshop` 90 s
→ `pitch` 40 s per player (random order) → `invest` 30 s → `results` (reveal, then 30 s) → `final`.
Timed phases that wait on phones end with `collecting: true` for 3 s so phones auto-send what they have.
Enter/space on the PC skips the current phase. State sent to phones: `{controls:'vynalezci', phase, match,
round, participants, names, secs, collecting, ...}` plus per phase `customer`, `done`, `presenter`,
`constraints` (brief/workshop), `inventions` (invest only, with each `constraint`), `earn/totals/winners`
(results), `titles` (final). Phones keep the drawing draft in `localStorage`
(`cpg-vyn-draft`, keyed by `match:round`), so a reload doesn't lose it. During the pitch the presenter's
phone sends `input {x}` (tilt via DeviceOrientation, or finger drag; iOS asks permission on a button,
which also enables DeviceMotion shake detection). `VYN_DRAW.step()` turns tilt into motion: `spin` (speed),
`swing` (angle), `pump` (height). Scoring per round: 1 mil. per token received, +1 mil. if more than half of
the other voters say the inventor used their constraint, dividend 1 mil. per own token in a round winner.
End titles (no points): Vlk z Wall Street, Neuznávaný génius, Král poruch, Nejštědřejší investor.
Not done yet (GDD stage 3): upgrade round, player-written final, patent office gallery, audience investors.

## Run and test locally

`npm install && npm start` → http://localhost:3000/ (host), http://localhost:3000/play (phone).
No test suite. Quick check: Playwright with one host page + phone contexts
(`devices['iPhone 13']`), join via `/play?room=CODE`, drag with `page.mouse` to flick.

## Deployment

- **Server**: Render free plan, https://coop-party-game.onrender.com, auto-deploys from branch
  `claude/project-thread-68xace` (no `main` branch exists). Sleeps when idle (~30 s cold start).
  Env: `PORT`, `BASE_PATH`, `CORS_ORIGINS` (default `https://orel741.github.io`).
- **Pages**: https://orel741.github.io/CoopPartyGame/ (phones `/play/`), workflow runs on push to
  `main` or `claude/project-thread-68xace` touching `public/**`.
- Server and pages must stay compatible: deploying a new event on one side needs the other.

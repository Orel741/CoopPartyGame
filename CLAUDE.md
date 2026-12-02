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
| `public/controller.html` / `controller.js` | Phone: join form, then idle / joystick / flick controls depending on `state.controls`. |
| `public/style.css` | Styles for both pages (host section, controller section). |
| `.github/workflows/pages.yml` | Builds `public/` into GitHub Pages (host → `index.html`, controller → `play/index.html`). |

## Socket events

Phone → server → host:
- `player:join {code, name, playerId}` → reply `{slot, hostConnected, state}` or `{error}`.
- `input {x, y}` (−1..1, volatile, 30 Hz while joystick shown) → host gets `input {slot, x, y}`.
- `action {type, x, y, speed}` → host gets `action {slot, type, x, y, speed}`.
  Types used: `flick` (x,y = unit direction in phone screen coords, y<0 is up; speed in phone px/ms),
  `start` (start/restart the round from the phone).

Host → server → phones:
- `host:create {code?, hostKey?}` → reply `{code, hostKey, players}` (rejoins room after reload).
- `host:state {game, controls, phase, ...}` → all phones get `state`. Stored as `room.state`.
  `controls`: `undefined` (menu, phone shows "vybírá se hra"), `'joystick'`, `'flick'`.
- `host:to-player {slot, data}` → that phone gets `feedback data`.
  Koš uses `{ready:true}` (ball is back), `{scored:n}`, `{final:n}`.

Server → clients: `players [{slot,name,connected}]` (host), `host-status`, `room-closed`, `replaced` (phones).

## Adding a game

1. Create `public/games/<id>.js` that pushes an object onto `window.CPG_GAMES`:
   ```js
   { id, title, description,          // shown on the menu card (Czech)
     start(api), stop(),
     update(dt, now), draw(ctx, w, h, now),
     onInput?(slot, x, y), onAction?(action), onPlayers?(), onResize?(w, h), onKey?(event) }
   ```
   `api`: `slots` (`[{slot, color, player: {name, connected} | null}]`), `ui` (centred div for
   HTML panels/buttons), `width()`, `height()`, `setState(obj)` (sent to phones, `game` added
   automatically), `toPlayer(slot, data)`, `showLobby(bool)` (hide the QR panel during play),
   `escapeHtml`.
2. Add a `<script src="games/<id>.js">` in `host.html` before `host.js`. Menu order = script order;
   number keys 1..n pick a game, Esc returns to the menu.
3. If it needs new phone controls, add a section in `controller.html`, show it in
   `applyState()` in `controller.js` for a new `controls` value, and send `action` events.
   The server's `action` relay accepts any `type`; only `x`, `y` (clamped −1..1) and `speed` pass through.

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

# Coop Party Game

A browser party game: the PC shows the game, and everyone uses their phone as a controller.

Right now this is a **connection prototype**: the PC screen shows four rectangles, and each
player moves one with an on-screen joystick on their phone.

## Run it locally

```bash
npm install
npm start
```

Open http://localhost:3000/ on the PC. Phones join by scanning the QR code or opening
`/play` and typing the 4-letter room code. (For phones to reach your PC locally, use the
PC's LAN address instead of `localhost`.)

## Settings (environment variables)

| Variable       | Default                     | What it does |
|----------------|-----------------------------|--------------|
| `PORT`         | `3000`                      | Port the server listens on (Render sets it). |
| `BASE_PATH`    | `/`                         | URL prefix when the server also serves the pages, e.g. `/hra-x7k2/`. |
| `CORS_ORIGINS` | `https://orel741.github.io` | Sites allowed to connect when the pages are hosted elsewhere. Comma-separated, `*` for any. |

## Online setup: pages on GitHub Pages, server on Render

- **Pages** (PC screen and phone controller) are built from `public/` by
  `.github/workflows/pages.yml` and published to https://orel741.github.io/CoopPartyGame/
  (phones use `.../play/`). Pages needs the repo to be public, or a paid GitHub plan.
- **Server** runs on Render's free plan (Node, build `npm ci`, start `npm start`).
  The free plan sleeps after ~15 minutes idle, so the first connection can take ~30 s.
- `public/config.js` tells the pages where the server is. Update it if the Render URL changes.

## How it works

- `server.js` – Express + Socket.IO. Creates rooms, gives each phone a slot (max 4), and
  relays joystick input to the PC screen. A phone or the PC can drop and reconnect within
  60 seconds and keep its slot / room.
- `public/config.js` – server address used when the pages run on GitHub Pages.
- `public/host.*` – PC screen: room code, QR code, and the canvas with the rectangles.
  Movement is simulated on the PC from the latest joystick input.
- `public/controller.*` – phone page: join form and a floating joystick that sends input
  30 times a second, plus a latency readout.

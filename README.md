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

| Variable    | Default | What it does |
|-------------|---------|--------------|
| `PORT`      | `3000`  | Port the server listens on. |
| `BASE_PATH` | `/`     | URL prefix the game lives under, e.g. `/hra-x7k2/`. Use an unguessable one to keep the game hidden. |

The game is always sent with `noindex` headers and its own `robots.txt`, so search engines
skip it. Keep the real `BASE_PATH` out of this repo if the repo is public.

## Deploying behind a web server

The server needs Node.js 18+ and WebSockets. Behind nginx, for example:

```nginx
location /hra-x7k2/ {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

and start the app with `BASE_PATH=/hra-x7k2/ npm start` (or under pm2 / systemd).

## How it works

- `server.js` – Express + Socket.IO. Creates rooms, gives each phone a slot (max 4), and
  relays joystick input to the PC screen. A phone or the PC can drop and reconnect within
  60 seconds and keep its slot / room.
- `public/host.*` – PC screen: room code, QR code, and the canvas with the rectangles.
  Movement is simulated on the PC from the latest joystick input.
- `public/controller.*` – phone page: join form and a floating joystick that sends input
  30 times a second, plus a latency readout.

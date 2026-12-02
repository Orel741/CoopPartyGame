// Coop Party Game server.
// The PC opens the host page, which creates a room. Phones join that room
// and send input (joystick, flicks), which the server relays to the host.
// The host runs the games; the server only relays messages and remembers
// the host's current state so phones that (re)join see the right controls.

const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');

const PORT = Number(process.env.PORT) || 3000;
// Everything is served under BASE_PATH, so the game can live at a hidden
// URL like /hra-x7k2/ instead of the site's front page.
const BASE_PATH = normalizeBase(process.env.BASE_PATH || '/');
const MAX_PLAYERS = 4;
const RECONNECT_GRACE_MS = 60_000;
const MAX_SUBMIT_BYTES = 64 * 1024; // one drawing or text answer from a phone
// Sites allowed to talk to this server when the pages are hosted elsewhere
// (GitHub Pages). Comma-separated; '*' allows any.
const CORS_ORIGINS = (process.env.CORS_ORIGINS || 'https://orel741.github.io')
  .split(',').map((s) => s.trim()).filter(Boolean);

function normalizeBase(p) {
  if (!p.startsWith('/')) p = '/' + p;
  if (!p.endsWith('/')) p += '/';
  return p;
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);

// Keep the game out of search engines.
app.use((req, res, next) => {
  res.set('X-Robots-Tag', 'noindex, nofollow');
  next();
});

const router = express.Router();
const pub = path.join(__dirname, 'public');
router.get('/', (req, res) => res.sendFile(path.join(pub, 'host.html')));
router.get('/play', (req, res) => res.sendFile(path.join(pub, 'controller.html')));
router.get('/health', (req, res) => res.type('text/plain').send('ok'));
router.get('/vendor/socket.io.min.js', (req, res) =>
  res.sendFile(path.join(__dirname, 'node_modules/socket.io/client-dist/socket.io.min.js')));
router.get('/robots.txt', (req, res) => res.type('text/plain').send('User-agent: *\nDisallow: /\n'));
router.get('/qr.svg', async (req, res) => {
  const text = String(req.query.text || '').slice(0, 300);
  if (!text) return res.status(400).end();
  const svg = await QRCode.toString(text, { type: 'svg', margin: 1 });
  res.type('image/svg+xml').send(svg);
});
router.use(express.static(pub, { index: false }));

// Redirect /hra-x7k2 to /hra-x7k2/ so relative links in the pages work.
if (BASE_PATH !== '/') {
  app.use((req, res, next) => {
    if (req.path === BASE_PATH.slice(0, -1)) return res.redirect(301, BASE_PATH);
    next();
  });
}
app.use(BASE_PATH, router);

const server = http.createServer(app);
const io = new Server(server, {
  path: BASE_PATH + 'socket.io',
  cors: { origin: CORS_ORIGINS.includes('*') ? true : CORS_ORIGINS },
  pingInterval: 10_000,
  pingTimeout: 8_000,
});

// ---- Rooms -------------------------------------------------------------

/**
 * rooms: code -> {
 *   code, hostKey, hostSocket, hostTimer,
 *   state,   // last state the host broadcast to phones, e.g. { game: 'basket', phase: 'playing' }
 *   players: Map<playerId, { slot, name, socketId, timer }>
 * }
 */
const rooms = new Map();
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O, easy to read aloud

function newCode() {
  let code;
  do {
    code = Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function randomKey() {
  return require('crypto').randomBytes(16).toString('hex');
}

function playerList(room) {
  return [...room.players.values()].map((p) => ({
    slot: p.slot,
    name: p.name,
    connected: Boolean(p.socketId),
  }));
}

function sendToHost(room, event, data) {
  if (room.hostSocket) io.to(room.hostSocket).emit(event, data);
}

function closeRoom(room) {
  for (const p of room.players.values()) {
    clearTimeout(p.timer);
    if (p.socketId) io.to(p.socketId).emit('room-closed');
  }
  clearTimeout(room.hostTimer);
  rooms.delete(room.code);
}

io.on('connection', (socket) => {
  // ---------- Host (PC screen) ----------
  socket.on('host:create', (msg, reply) => {
    if (typeof reply !== 'function') return;
    // Rejoin an existing room after a page reload or dropped connection.
    const existing = msg && rooms.get(msg.code);
    let room;
    if (existing && existing.hostKey === msg.hostKey) {
      room = existing;
      clearTimeout(room.hostTimer);
    } else {
      room = { code: newCode(), hostKey: randomKey(), hostSocket: null, hostTimer: null, state: null, players: new Map() };
      rooms.set(room.code, room);
    }
    room.hostSocket = socket.id;
    socket.data = { role: 'host', code: room.code };
    reply({ code: room.code, hostKey: room.hostKey, players: playerList(room) });
    for (const p of room.players.values()) {
      if (p.socketId) io.to(p.socketId).emit('host-status', { connected: true });
    }
  });

  // ---------- Player (phone) ----------
  socket.on('player:join', (msg, reply) => {
    if (typeof reply !== 'function') return;
    const code = String(msg?.code || '').trim().toUpperCase();
    const playerId = String(msg?.playerId || '').slice(0, 64);
    const name = String(msg?.name || '').trim().slice(0, 16) || 'Hráč';
    const room = rooms.get(code);
    if (!room) return reply({ error: 'Místnost neexistuje. Zkontroluj kód na obrazovce.' });
    if (!playerId) return reply({ error: 'Chybí ID hráče.' });

    let player = room.players.get(playerId);
    if (player) {
      // Same phone coming back: keep its slot.
      clearTimeout(player.timer);
      if (player.socketId && player.socketId !== socket.id) {
        io.to(player.socketId).emit('replaced');
        io.sockets.sockets.get(player.socketId)?.disconnect(true);
      }
      player.name = name;
    } else {
      const used = new Set([...room.players.values()].map((p) => p.slot));
      const slot = [...Array(MAX_PLAYERS).keys()].find((s) => !used.has(s));
      if (slot === undefined) return reply({ error: 'Místnost je plná (4 hráči).' });
      player = { slot, name, socketId: null, timer: null };
      room.players.set(playerId, player);
    }
    player.socketId = socket.id;
    socket.data = { role: 'player', code, playerId };
    reply({ slot: player.slot, hostConnected: Boolean(room.hostSocket), state: room.state });
    sendToHost(room, 'players', playerList(room));
  });

  // Joystick input: { x, y } in -1..1. Volatile on the client, so stale
  // packets are dropped rather than queued.
  socket.on('input', (msg) => {
    const d = socket.data;
    if (d?.role !== 'player') return;
    const room = rooms.get(d.code);
    const player = room?.players.get(d.playerId);
    if (!player) return;
    const x = clamp(Number(msg?.x) || 0);
    const y = clamp(Number(msg?.y) || 0);
    if (room.hostSocket) io.to(room.hostSocket).volatile.emit('input', { slot: player.slot, x, y });
  });

  // One-off player actions, e.g. a flick: { type: 'flick', x, y, speed }.
  socket.on('action', (msg) => {
    const d = socket.data;
    if (d?.role !== 'player' || !msg || typeof msg !== 'object') return;
    const room = rooms.get(d.code);
    const player = room?.players.get(d.playerId);
    if (!player) return;
    const action = {
      slot: player.slot,
      type: String(msg.type || '').slice(0, 20),
      x: clamp(Number(msg.x) || 0),
      y: clamp(Number(msg.y) || 0),
      speed: Math.max(0, Math.min(20, Number(msg.speed) || 0)),
    };
    sendToHost(room, 'action', action);
  });

  // Bigger player content, e.g. a drawing or a typed answer: { kind, data }.
  // Relayed as-is (the host validates it), with a size cap. Replies { ok } or { error }.
  socket.on('submit', (msg, reply) => {
    const ack = typeof reply === 'function' ? reply : () => {};
    const d = socket.data;
    if (d?.role !== 'player' || !msg || typeof msg !== 'object') return ack({ error: 'bad-request' });
    const room = rooms.get(d.code);
    const player = room?.players.get(d.playerId);
    if (!player) return ack({ error: 'not-in-room' });
    let size;
    try { size = Buffer.byteLength(JSON.stringify(msg.data ?? null)); } catch { return ack({ error: 'bad-request' }); }
    if (size > MAX_SUBMIT_BYTES) return ack({ error: 'too-big' });
    if (!room.hostSocket) return ack({ error: 'no-host' });
    sendToHost(room, 'submit', { slot: player.slot, kind: String(msg.kind || '').slice(0, 20), data: msg.data ?? null });
    ack({ ok: true });
  });

  // Host -> all phones: which game is on and its phase. Remembered for phones that join later.
  socket.on('host:state', (state) => {
    const room = hostRoom(socket);
    if (!room || !state || typeof state !== 'object') return;
    room.state = state;
    for (const p of room.players.values()) {
      if (p.socketId) io.to(p.socketId).emit('state', state);
    }
  });

  // Host -> one phone: feedback such as "you scored".
  socket.on('host:to-player', (msg) => {
    const room = hostRoom(socket);
    if (!room || !msg) return;
    const player = [...room.players.values()].find((p) => p.slot === msg.slot);
    if (player?.socketId) io.to(player.socketId).emit('feedback', msg.data);
  });

  socket.on('player:leave', () => {
    const d = socket.data;
    if (d?.role !== 'player') return;
    const room = rooms.get(d.code);
    if (!room) return;
    room.players.delete(d.playerId);
    socket.data = {};
    sendToHost(room, 'players', playerList(room));
  });

  // Latency check from either side.
  socket.on('ping-check', (t, reply) => typeof reply === 'function' && reply(t));

  socket.on('disconnect', () => {
    const d = socket.data;
    const room = d && rooms.get(d.code);
    if (!room) return;

    if (d.role === 'host' && room.hostSocket === socket.id) {
      room.hostSocket = null;
      for (const p of room.players.values()) {
        if (p.socketId) io.to(p.socketId).emit('host-status', { connected: false });
      }
      room.hostTimer = setTimeout(() => closeRoom(room), RECONNECT_GRACE_MS);
    }

    if (d.role === 'player') {
      const player = room.players.get(d.playerId);
      if (!player || player.socketId !== socket.id) return;
      player.socketId = null;
      sendToHost(room, 'players', playerList(room));
      // Free the slot if the phone doesn't come back.
      player.timer = setTimeout(() => {
        room.players.delete(d.playerId);
        sendToHost(room, 'players', playerList(room));
      }, RECONNECT_GRACE_MS);
    }
  });
});

function hostRoom(socket) {
  const d = socket.data;
  if (d?.role !== 'host') return null;
  const room = rooms.get(d.code);
  return room && room.hostSocket === socket.id ? room : null;
}

function clamp(v) {
  return Math.max(-1, Math.min(1, v));
}

server.listen(PORT, () => {
  console.log(`Coop Party Game on http://localhost:${PORT}${BASE_PATH}`);
});

// Phone controller: join a room and send joystick input.
(() => {
  const COLORS = ['#ef4444', '#3b82f6', '#22c55e', '#eab308'];
  const SEND_HZ = 30;

  const base = new URL('.', location.href);
  const server = window.CPG_SERVER;
  const socket = server
    ? io(server, { autoConnect: false })
    : io({ path: base.pathname + 'socket.io', autoConnect: false });

  const $join = document.getElementById('join');
  const $code = document.getElementById('code');
  const $name = document.getElementById('name');
  const $error = document.getElementById('error');
  const $pad = document.getElementById('pad');
  const $me = document.getElementById('me');
  const $net = document.getElementById('net');
  const $overlay = document.getElementById('overlay');
  const $area = document.getElementById('stick-area');
  const $base = document.getElementById('stick-base');
  const $knob = document.getElementById('stick-knob');

  // A stable id per phone, so a reload or dropped connection gets the same rectangle back.
  const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
  };
  let playerId = store.get('cpg-player-id');
  if (!playerId) {
    playerId = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now());
    store.set('cpg-player-id', playerId);
  }

  const params = new URLSearchParams(location.search);
  $code.value = (params.get('room') || '').toUpperCase();
  $name.value = store.get('cpg-name') || '';
  if ($code.value && !$name.value) $name.focus();

  let joined = null; // { code, name }

  $join.addEventListener('submit', (e) => {
    e.preventDefault();
    $error.textContent = '';
    joined = { code: $code.value.trim().toUpperCase(), name: $name.value.trim() };
    store.set('cpg-name', joined.name);
    if (socket.connected) join(); else socket.connect();
  });

  socket.on('connect', () => { if (joined) join(); });
  socket.on('disconnect', () => showOverlay('Reconnecting…'));
  socket.on('connect_error', () => {
    if ($pad.hidden) $error.textContent = 'Connecting to the server (it may take ~30 s to wake up)…';
  });

  function join() {
    socket.emit('player:join', { code: joined.code, name: joined.name, playerId }, (res) => {
      if (res.error) {
        joined = null;
        $pad.hidden = true;
        $join.hidden = false;
        $error.textContent = res.error;
        return;
      }
      $join.hidden = true;
      $pad.hidden = false;
      document.body.style.setProperty('--me', COLORS[res.slot]);
      $me.textContent = joined.name;
      showOverlay(res.hostConnected ? null : 'Waiting for the game screen…');
      history.replaceState(null, '', '?room=' + joined.code);
    });
  }

  socket.on('host-status', ({ connected }) => showOverlay(connected ? null : 'Waiting for the game screen…'));
  socket.on('room-closed', () => {
    joined = null;
    $pad.hidden = true;
    $join.hidden = false;
    $error.textContent = 'The game screen closed the room.';
  });
  socket.on('replaced', () => {
    joined = null;
    showOverlay('This controller was opened in another tab.');
  });

  function showOverlay(text) {
    $overlay.hidden = !text;
    $overlay.textContent = text || '';
  }

  // Latency readout, so we can judge how it feels over mobile data.
  setInterval(() => {
    if (!socket.connected) { $net.textContent = 'offline'; return; }
    const t = performance.now();
    socket.timeout(2000).emit('ping-check', t, (err) => {
      $net.textContent = err ? 'slow' : Math.round(performance.now() - t) + ' ms';
    });
  }, 2000);

  // ---- Joystick ----
  // The stick appears wherever the thumb lands, which is easier than aiming at a fixed spot.
  let stick = { x: 0, y: 0 };
  let touchId = null;
  let origin = null;

  function radius() { return $base.offsetWidth / 2; }

  function start(id, px, py) {
    touchId = id;
    const rect = $area.getBoundingClientRect();
    origin = { x: px, y: py };
    $base.style.left = px - rect.left + 'px';
    $base.style.top = py - rect.top + 'px';
    $base.classList.add('active');
    move(px, py);
  }
  function move(px, py) {
    const r = radius();
    let dx = px - origin.x, dy = py - origin.y;
    const d = Math.hypot(dx, dy);
    if (d > r) { dx *= r / d; dy *= r / d; }
    $knob.style.transform = `translate(${dx}px, ${dy}px)`;
    let x = dx / r, y = dy / r;
    if (Math.hypot(x, y) < 0.12) { x = 0; y = 0; } // small dead zone
    stick = { x, y };
  }
  function end() {
    touchId = null;
    stick = { x: 0, y: 0 };
    $knob.style.transform = '';
    $base.classList.remove('active');
    sendNow();
  }

  $area.addEventListener('pointerdown', (e) => {
    if (touchId !== null) return;
    e.preventDefault();
    $area.setPointerCapture(e.pointerId);
    start(e.pointerId, e.clientX, e.clientY);
  });
  $area.addEventListener('pointermove', (e) => {
    if (e.pointerId === touchId) { e.preventDefault(); move(e.clientX, e.clientY); }
  });
  for (const ev of ['pointerup', 'pointercancel']) {
    $area.addEventListener(ev, (e) => { if (e.pointerId === touchId) end(); });
  }

  // Send at a steady rate while joined; volatile so old input is dropped, not queued.
  function sendNow() {
    if (joined && socket.connected) {
      socket.volatile.emit('input', { x: round(stick.x), y: round(stick.y) });
    }
  }
  function round(v) { return Math.round(v * 100) / 100; }
  setInterval(sendNow, 1000 / SEND_HZ);

  // Keep the screen awake while playing, where supported.
  let wakeLock = null;
  async function keepAwake() {
    try { if (!wakeLock && document.visibilityState === 'visible') wakeLock = await navigator.wakeLock?.request('screen'); wakeLock?.addEventListener('release', () => (wakeLock = null)); } catch {}
  }
  document.addEventListener('visibilitychange', keepAwake);
  $area.addEventListener('pointerdown', keepAwake, { once: true });

  if ($code.value && $name.value) $join.requestSubmit();
})();

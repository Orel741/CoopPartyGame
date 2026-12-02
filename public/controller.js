// Phone controller: join a room, then show the controls for whatever game
// the PC screen is running (joystick for the connection test, flick for Koš).
(() => {
  const COLORS = ['#ef4444', '#3b82f6', '#22c55e', '#eab308'];
  const SEND_HZ = 30;

  const base = new URL('.', location.href);
  const server = window.CPG_SERVER;
  const socket = server
    ? io(server, { autoConnect: false })
    : io({ path: base.pathname + 'socket.io', autoConnect: false });

  const $ = (id) => document.getElementById(id);
  const $join = $('join'), $code = $('code'), $name = $('name'), $error = $('error');
  const $pad = $('pad'), $me = $('me'), $net = $('net'), $overlay = $('overlay'), $idle = $('idle');
  const $area = $('stick-area'), $base = $('stick-base'), $knob = $('stick-knob');
  const $flick = $('flick-area'), $ball = $('flick-ball'), $flickMsg = $('flick-msg'), $flickHint = $('flick-hint'), $start = $('flick-start');

  // A stable id per phone, so a reload or dropped connection gets the same slot back.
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
  let mySlot = null;
  let state = {};    // what the PC screen is running: { game, controls, phase, total }

  $join.addEventListener('submit', (e) => {
    e.preventDefault();
    $error.textContent = '';
    joined = { code: $code.value.trim().toUpperCase(), name: $name.value.trim() };
    store.set('cpg-name', joined.name);
    if (socket.connected) join(); else socket.connect();
  });

  socket.on('connect', () => { if (joined) join(); });
  socket.on('disconnect', () => showOverlay('Připojuji znovu…'));
  socket.on('connect_error', () => {
    if ($pad.hidden) $error.textContent = 'Připojuji k serveru (probuzení může trvat ~30 s)…';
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
      mySlot = res.slot;
      document.body.style.setProperty('--me', COLORS[res.slot]);
      $me.textContent = joined.name;
      showOverlay(res.hostConnected ? null : 'Čekám na herní obrazovku…');
      history.replaceState(null, '', '?room=' + joined.code);
      applyState(res.state || {});
    });
  }

  socket.on('host-status', ({ connected }) => showOverlay(connected ? null : 'Čekám na herní obrazovku…'));
  socket.on('room-closed', () => {
    joined = null;
    $pad.hidden = true;
    $join.hidden = false;
    $error.textContent = 'Herní obrazovka zavřela místnost.';
  });
  socket.on('replaced', () => {
    joined = null;
    showOverlay('Tento ovladač je otevřený v jiné záložce.');
  });
  socket.on('state', applyState);
  socket.on('feedback', onFeedback);

  function showOverlay(text) {
    $overlay.hidden = !text;
    $overlay.textContent = text || '';
  }

  // Latency readout, so we can judge how it feels over mobile data.
  setInterval(() => {
    if (!socket.connected) { $net.textContent = 'offline'; return; }
    const t = performance.now();
    socket.timeout(2000).emit('ping-check', t, (err) => {
      $net.textContent = err ? 'pomalé' : Math.round(performance.now() - t) + ' ms';
    });
  }, 2000);

  // ---- Game-specific phone screens (pads/*.js) ----
  // A pad: { controls: [...], el, init(ctx), apply(state, prev), feedback?(data) }.
  // It is shown while state.controls is one of its controls values.
  const PADS = window.CPG_PADS || [];
  const padCtx = {
    socket,
    store,
    vibrate: (p) => vibrate(p),
    slot: () => mySlot,
    room: () => joined?.code,
  };
  PADS.forEach((p) => p.init(padCtx));

  // ---- Which controls to show ----
  function applyState(s) {
    const prev = state;
    state = s || {};
    $idle.hidden = Boolean(state.controls);
    for (const p of PADS) {
      const on = p.controls.includes(state.controls);
      p.el.hidden = !on;
      if (on || p.controls.includes(prev.controls)) p.apply(state, prev);
    }
    $area.hidden = state.controls !== 'joystick';
    $flick.hidden = state.controls !== 'flick';
    if (state.controls !== 'joystick' && touchId !== null) end();
    if (state.controls === 'flick') {
      if (prev.game !== 'basket') { myPoints = 0; setBallReady(true); }
      if (state.phase === 'countdown') myPoints = 0;
      renderFlick();
    }
  }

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

  // Send at a steady rate while the joystick is shown; volatile so old input is dropped, not queued.
  function sendNow() {
    if (joined && socket.connected && state.controls === 'joystick') {
      socket.volatile.emit('input', { x: round(stick.x), y: round(stick.y) });
    }
  }
  function round(v) { return Math.round(v * 1000) / 1000; }
  setInterval(sendNow, 1000 / SEND_HZ);

  // ---- Flick (Koš) ----
  // Drag anywhere; on release, the direction and speed of the last ~100 ms is the throw.
  let ballReady = true;
  let readyFallback = null;
  let myPoints = 0;
  let flick = null; // { id, points: [{x, y, t}] }

  function setBallReady(ready) {
    ballReady = ready;
    clearTimeout(readyFallback);
    $ball.classList.remove('thrown');
    $ball.style.transform = '';
    $ball.style.visibility = ready ? '' : 'hidden';
    if (!ready) readyFallback = setTimeout(() => setBallReady(true), 3000); // never leave the player stuck
  }

  function renderFlick() {
    const p = state.phase;
    $start.hidden = !(p === 'ready' || p === 'over');
    $start.textContent = p === 'over' ? 'Hrát znovu' : 'Start';
    $flickHint.style.visibility = (p === 'over' || p === 'countdown') ? 'hidden' : '';
    if (p === 'ready') $flickMsg.textContent = 'Zkušební hody. Až budete připraveni, dejte Start.';
    else if (p === 'countdown') $flickMsg.textContent = 'Připravit…';
    else if (p === 'playing') $flickMsg.textContent = `Tvoje body: ${myPoints}`;
    else if (p === 'over') $flickMsg.innerHTML = `Konec! Tým: <b>${state.total ?? 0}</b> bodů<br>Ty: ${myPoints}`;
  }

  function onFeedback(d) {
    if (!d) return;
    for (const p of PADS) if (p.controls.includes(state.controls)) p.feedback?.(d);
    if (d.ready) setBallReady(true);
    if (d.scored !== undefined) {
      myPoints += d.scored;
      vibrate([30, 40, 30]);
      flash(d.scored ? `+${d.scored}` : 'Koš!');
      renderFlick();
    }
    if (d.final !== undefined) { myPoints = d.final; renderFlick(); }
  }

  function flash(text) {
    const el = document.createElement('div');
    el.className = 'flash';
    el.textContent = text;
    $flick.appendChild(el);
    setTimeout(() => el.remove(), 900);
  }

  function vibrate(p) { try { navigator.vibrate?.(p); } catch {} }

  $flick.addEventListener('pointerdown', (e) => {
    if (e.target === $start || flick) return;
    e.preventDefault();
    $flick.setPointerCapture(e.pointerId);
    flick = { id: e.pointerId, points: [{ x: e.clientX, y: e.clientY, t: e.timeStamp }] };
  });
  $flick.addEventListener('pointermove', (e) => {
    if (!flick || e.pointerId !== flick.id) return;
    e.preventDefault();
    flick.points.push({ x: e.clientX, y: e.clientY, t: e.timeStamp });
    if (flick.points.length > 40) flick.points.shift();
    // The ball follows the finger a little while aiming.
    if (ballReady) {
      const p0 = flick.points[0], p = flick.points[flick.points.length - 1];
      const dx = Math.max(-60, Math.min(60, (p.x - p0.x) * 0.4)), dy = Math.max(-60, Math.min(60, (p.y - p0.y) * 0.4));
      $ball.style.transform = `translate(${dx}px, ${dy}px)`;
    }
  });
  $flick.addEventListener('pointerup', (e) => {
    if (!flick || e.pointerId !== flick.id) return;
    const pts = flick.points;
    pts.push({ x: e.clientX, y: e.clientY, t: e.timeStamp });
    flick = null;
    const lastP = pts[pts.length - 1];
    let first = pts.find((p) => lastP.t - p.t <= 100) || pts[0];
    if (first === lastP && pts.length > 1) first = pts[pts.length - 2];
    const dx = lastP.x - first.x, dy = lastP.y - first.y;
    const dist = Math.hypot(dx, dy);
    const dt = Math.max(16, lastP.t - first.t);
    const speed = dist / dt; // px per ms
    const total = Math.hypot(lastP.x - pts[0].x, lastP.y - pts[0].y);
    if (!ballReady || total < 30 || speed < 0.2 || dist < 5) {
      $ball.style.transform = '';
      return;
    }
    throwBall(dx / dist, dy / dist, speed);
  });
  $flick.addEventListener('pointercancel', () => { flick = null; $ball.style.transform = ''; });

  function throwBall(x, y, speed) {
    if (!joined || !socket.connected) return;
    if (state.phase === 'countdown' || state.phase === 'over') return;
    socket.emit('action', { type: 'flick', x: round(x), y: round(y), speed: Math.round(speed * 100) / 100 });
    vibrate(15);
    // Fly off the phone screen in the flick direction.
    ballReady = false;
    $ball.classList.add('thrown');
    $ball.style.transform = `translate(${x * 900}px, ${y * 900}px)`;
    clearTimeout(readyFallback);
    readyFallback = setTimeout(() => setBallReady(true), 3000);
    setTimeout(() => { if (!ballReady) $ball.style.visibility = 'hidden'; }, 350);
  }

  $start.addEventListener('click', () => {
    if (joined && socket.connected) socket.emit('action', { type: 'start' });
  });

  // Keep the screen awake while playing, where supported.
  let wakeLock = null;
  async function keepAwake() {
    try { if (!wakeLock && document.visibilityState === 'visible') wakeLock = await navigator.wakeLock?.request('screen'); wakeLock?.addEventListener('release', () => (wakeLock = null)); } catch {}
  }
  document.addEventListener('visibilitychange', keepAwake);
  $pad.addEventListener('pointerdown', keepAwake, { once: true });

  if ($code.value && $name.value) $join.requestSubmit();
})();

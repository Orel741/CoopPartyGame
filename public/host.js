// PC screen: shows the room code and four rectangles moved by phone joysticks.
(() => {
  const COLORS = ['#ef4444', '#3b82f6', '#22c55e', '#eab308'];
  const SPEED = 420; // pixels per second at full stick
  const SIZE = 70;

  const base = new URL('.', location.href); // works under any hidden sub-path
  const server = window.CPG_SERVER; // set when the pages are hosted apart from the server
  const socket = server ? io(server) : io({ path: base.pathname + 'socket.io' });
  const qrBase = server ? server.replace(/\/?$/, '/') : '';

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const $code = document.getElementById('code');
  const $qr = document.getElementById('qr');
  const $url = document.getElementById('join-url');
  const $players = document.getElementById('players');
  const $status = document.getElementById('status');

  // One rectangle per slot, always present; dimmed until a player joins.
  const rects = COLORS.map((color, slot) => ({
    slot, color, x: 0, y: 0, input: { x: 0, y: 0 }, lastInput: 0,
    player: null, // { name, connected }
  }));

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = innerWidth * dpr;
    canvas.height = innerHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function placeStart() {
    const w = innerWidth, h = innerHeight;
    const spots = [[0.3, 0.35], [0.6, 0.35], [0.3, 0.7], [0.6, 0.7]];
    rects.forEach((r, i) => { r.x = w * spots[i][0]; r.y = h * spots[i][1]; });
  }
  addEventListener('resize', resize);
  resize();
  placeStart();

  // ---- Networking ----
  let room = JSON.parse(sessionStorage.getItem('cpg-room') || 'null');

  socket.on('connect', () => {
    socket.emit('host:create', room || {}, (res) => {
      room = { code: res.code, hostKey: res.hostKey };
      sessionStorage.setItem('cpg-room', JSON.stringify(room));
      // On GitHub Pages the phone page is the folder play/.
      const joinUrl = new URL((server ? 'play/' : 'play') + '?room=' + res.code, base).href;
      $code.textContent = res.code;
      $url.textContent = joinUrl.replace(/^https?:\/\//, '');
      $qr.src = qrBase + 'qr.svg?text=' + encodeURIComponent(joinUrl);
      setPlayers(res.players);
      $status.textContent = '';
    });
  });
  socket.on('disconnect', () => { $status.textContent = 'Connection lost, reconnecting…'; });
  // The free server sleeps when idle and takes ~30 s to wake up.
  const wakeTimer = setTimeout(() => {
    if (!socket.connected) $status.textContent = 'Waking up the server, this can take ~30 s…';
  }, 3000);
  socket.once('connect', () => clearTimeout(wakeTimer));

  socket.on('players', setPlayers);

  socket.on('input', ({ slot, x, y }) => {
    const r = rects[slot];
    if (!r) return;
    r.input.x = x; r.input.y = y; r.lastInput = performance.now();
  });

  function setPlayers(list) {
    rects.forEach((r) => (r.player = null));
    for (const p of list) rects[p.slot].player = { name: p.name, connected: p.connected };
    $players.innerHTML = rects.map((r) => {
      const p = r.player;
      const label = p ? escapeHtml(p.name) + (p.connected ? '' : ' (reconnecting)') : 'waiting…';
      return `<li class="${p ? '' : 'empty'}"><span class="dot" style="background:${r.color}"></span>${label}</li>`;
    }).join('');
  }

  function escapeHtml(s) {
    return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // ---- Simulation + drawing ----
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const w = innerWidth, h = innerHeight;

    for (const r of rects) {
      // If input stops arriving (phone locked, packet loss), stop moving.
      const fresh = r.player?.connected && now - r.lastInput < 500;
      const ix = fresh ? r.input.x : 0, iy = fresh ? r.input.y : 0;
      r.x = Math.max(SIZE / 2, Math.min(w - SIZE / 2, r.x + ix * SPEED * dt));
      r.y = Math.max(SIZE / 2, Math.min(h - SIZE / 2, r.y + iy * SPEED * dt));
    }

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, w, h);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '600 14px system-ui, sans-serif';
    for (const r of rects) {
      ctx.globalAlpha = r.player ? (r.player.connected ? 1 : 0.5) : 0.15;
      ctx.fillStyle = r.color;
      ctx.fillRect(r.x - SIZE / 2, r.y - SIZE / 2, SIZE, SIZE);
      if (r.player) {
        ctx.fillStyle = '#fff';
        ctx.fillText(r.player.name, r.x, r.y - SIZE / 2 - 12);
      }
    }
    ctx.globalAlpha = 1;
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();

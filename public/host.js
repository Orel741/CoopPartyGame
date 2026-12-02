// PC screen: room code + QR, the game menu, and the canvas the games draw on.
// Games live in games/*.js and register themselves in window.CPG_GAMES.
// The host runs the game; the server only relays phone input here.
(() => {
  const COLORS = ['#ef4444', '#3b82f6', '#22c55e', '#eab308'];
  const GAMES = window.CPG_GAMES || [];

  const base = new URL('.', location.href); // works under any hidden sub-path
  const server = window.CPG_SERVER; // set when the pages are hosted apart from the server
  const socket = server ? io(server) : io({ path: base.pathname + 'socket.io' });
  const qrBase = server ? server.replace(/\/?$/, '/') : '';

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const $ = (id) => document.getElementById(id);
  const $code = $('code'), $qr = $('qr'), $url = $('join-url'), $players = $('players'), $status = $('status');
  const $lobby = $('lobby'), $menu = $('menu'), $list = $('game-list'), $ui = $('game-ui'), $back = $('back'), $mini = $('mini-code');

  // One entry per slot; player is null until someone joins that slot.
  const slots = COLORS.map((color, slot) => ({ slot, color, player: null }));

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = innerWidth * dpr;
    canvas.height = innerHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    current?.onResize?.(innerWidth, innerHeight);
  }
  addEventListener('resize', resize);

  // ---- What games get to use ----
  let current = null;
  let lastState = null;
  const api = {
    slots,
    ui: $ui,
    width: () => innerWidth,
    height: () => innerHeight,
    // Tell all phones what to show. The game id is added automatically.
    setState(state) {
      lastState = { game: current ? current.id : null, ...state };
      if (socket.connected) socket.emit('host:state', lastState);
    },
    toPlayer(slot, data) { socket.emit('host:to-player', { slot, data }); },
    showLobby(show) {
      $lobby.hidden = !show;
      $mini.hidden = show || !room;
    },
    escapeHtml,
  };

  function startGame(id) {
    current?.stop?.();
    current = GAMES.find((g) => g.id === id) || null;
    sessionStorage.setItem('cpg-game', current ? current.id : '');
    $menu.hidden = Boolean(current);
    $back.hidden = !current;
    $ui.innerHTML = '';
    api.showLobby(true);
    if (current) current.start(api);
    else api.setState({});
  }

  // ---- Menu ----
  $list.innerHTML = GAMES.map((g, i) => `
    <button class="game-card" data-id="${g.id}">
      <span class="game-num">${i + 1}</span>
      <span class="game-name">${escapeHtml(g.title)}</span>
      <span class="game-desc">${escapeHtml(g.description)}</span>
    </button>`).join('');
  $list.addEventListener('click', (e) => {
    const card = e.target.closest('.game-card');
    if (card) startGame(card.dataset.id);
  });
  $back.addEventListener('click', () => startGame(null));
  addEventListener('keydown', (e) => {
    if (!current) {
      const g = GAMES[Number(e.key) - 1];
      if (g) startGame(g.id);
    } else if (e.key === 'Escape') {
      startGame(null);
    } else {
      current.onKey?.(e);
    }
  });

  // ---- Networking ----
  let room = JSON.parse(sessionStorage.getItem('cpg-room') || 'null');

  socket.on('connect', () => {
    socket.emit('host:create', room || {}, (res) => {
      room = { code: res.code, hostKey: res.hostKey };
      sessionStorage.setItem('cpg-room', JSON.stringify(room));
      // On GitHub Pages the phone page is the folder play/.
      const joinUrl = new URL((server ? 'play/' : 'play') + '?room=' + res.code, base).href;
      $code.textContent = res.code;
      $mini.textContent = 'Kód: ' + res.code;
      $url.textContent = joinUrl.replace(/^https?:\/\//, '');
      $qr.src = qrBase + 'qr.svg?text=' + encodeURIComponent(joinUrl);
      setPlayers(res.players);
      $status.textContent = '';
      // Phones that were connected before a reload need to know what's on screen.
      if (lastState) socket.emit('host:state', lastState);
    });
  });
  socket.on('disconnect', () => { $status.textContent = 'Spojení ztraceno, připojuji znovu…'; });
  // The free server sleeps when idle and takes ~30 s to wake up.
  const wakeTimer = setTimeout(() => {
    if (!socket.connected) $status.textContent = 'Probouzím server, může to trvat ~30 s…';
  }, 3000);
  socket.once('connect', () => clearTimeout(wakeTimer));

  socket.on('players', setPlayers);
  socket.on('input', ({ slot, x, y }) => current?.onInput?.(slot, x, y));
  socket.on('action', (a) => current?.onAction?.(a));
  socket.on('submit', ({ slot, kind, data }) => current?.onSubmit?.(slot, kind, data));

  function setPlayers(list) {
    slots.forEach((s) => (s.player = null));
    for (const p of list) slots[p.slot].player = { name: p.name, connected: p.connected };
    $players.innerHTML = slots.map((s) => {
      const p = s.player;
      const label = p ? escapeHtml(p.name) + (p.connected ? '' : ' (připojuje se)') : 'čekám…';
      return `<li class="${p ? '' : 'empty'}"><span class="dot" style="background:${s.color}"></span>${label}</li>`;
    }).join('');
    current?.onPlayers?.();
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // ---- Loop ----
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const w = innerWidth, h = innerHeight;
    if (current) {
      current.update(dt, now);
      current.draw(ctx, w, h, now);
    } else {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, w, h);
    }
    requestAnimationFrame(frame);
  }

  resize();
  startGame(sessionStorage.getItem('cpg-game') || null);
  requestAnimationFrame(frame);
})();

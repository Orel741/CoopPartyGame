// Connection test: each phone moves one rectangle with its joystick.
(window.CPG_GAMES = window.CPG_GAMES || []).push((() => {
  const SPEED = 420; // pixels per second at full stick
  const SIZE = 70;
  let api = null;
  let rects = [];

  function placeStart() {
    const w = api.width(), h = api.height();
    const spots = [[0.3, 0.35], [0.6, 0.35], [0.3, 0.7], [0.6, 0.7]];
    rects.forEach((r, i) => { r.x = w * spots[i][0]; r.y = h * spots[i][1]; });
  }

  return {
    id: 'connection',
    title: 'Test připojení',
    description: 'Každý hráč hýbe svým čtverečkem joystickem na mobilu.',

    start(a) {
      api = a;
      rects = api.slots.map((s) => ({ slot: s.slot, x: 0, y: 0, input: { x: 0, y: 0 }, lastInput: 0 }));
      placeStart();
      api.setState({ controls: 'joystick' });
    },
    stop() {},

    onInput(slot, x, y) {
      const r = rects[slot];
      if (!r) return;
      r.input.x = x; r.input.y = y; r.lastInput = performance.now();
    },

    update(dt, now) {
      const w = api.width(), h = api.height();
      for (const r of rects) {
        const p = api.slots[r.slot].player;
        // If input stops arriving (phone locked, packet loss), stop moving.
        const fresh = p?.connected && now - r.lastInput < 500;
        const ix = fresh ? r.input.x : 0, iy = fresh ? r.input.y : 0;
        r.x = Math.max(SIZE / 2, Math.min(w - SIZE / 2, r.x + ix * SPEED * dt));
        r.y = Math.max(SIZE / 2, Math.min(h - SIZE / 2, r.y + iy * SPEED * dt));
      }
    },

    draw(ctx, w, h) {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, w, h);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '600 14px system-ui, sans-serif';
      for (const r of rects) {
        const s = api.slots[r.slot];
        ctx.globalAlpha = s.player ? (s.player.connected ? 1 : 0.5) : 0.15;
        ctx.fillStyle = s.color;
        ctx.fillRect(r.x - SIZE / 2, r.y - SIZE / 2, SIZE, SIZE);
        if (s.player) {
          ctx.fillStyle = '#fff';
          ctx.fillText(s.player.name, r.x, r.y - SIZE / 2 - 12);
        }
      }
      ctx.globalAlpha = 1;
    },
  };
})());

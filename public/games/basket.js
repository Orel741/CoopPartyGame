// Basket: everyone has a ball at the bottom, a basket slides left and right
// at the top, and players flick on their phone to throw. 60 seconds, the
// team collects as many points as it can.
(window.CPG_GAMES = window.CPG_GAMES || []).push((() => {
  const ROUND_SECONDS = 60;
  const COUNTDOWN_SECONDS = 3;
  const RESPAWN_MS = 350;
  const BEST_KEY = 'cpg-basket-best';

  let api = null;
  let phase = 'ready'; // ready | countdown | playing | over
  let phaseEnd = 0;    // performance.now() when countdown / round ends
  let balls = [];      // one per joined player, indexed by slot
  let scores = [0, 0, 0, 0];
  let hoop = { x: 0, t: 0 };
  let geo = {};        // sizes that depend on the window
  let popups = [];
  let netShake = 0;
  let best = readBest();

  function readBest() { try { return Number(localStorage.getItem(BEST_KEY)) || 0; } catch { return 0; } }
  function saveBest(v) { try { localStorage.setItem(BEST_KEY, String(v)); } catch {} }
  const total = () => scores.reduce((a, b) => a + b, 0);

  function layout(w, h) {
    geo = {
      w, h,
      r: Math.max(18, Math.min(34, h * 0.036)),           // ball radius
      rimW: Math.max(120, Math.min(200, w * 0.12)),       // basket opening incl. posts
      postR: 7,
      hoopY: Math.max(150, h * 0.22),
      netH: Math.max(60, h * 0.08),
      homeY: h - Math.max(70, h * 0.11),
    };
    geo.range = Math.max(0, w / 2 - geo.rimW / 2 - w * 0.13); // how far the basket travels from the centre
    placeHomes();
  }

  function placeHomes() {
    const active = balls.filter(Boolean);
    active.forEach((b, i) => {
      b.homeX = geo.w * (i + 1) / (active.length + 1);
      b.homeY = geo.homeY;
      if (b.state === 'ready') { b.x = b.homeX; b.y = b.homeY; }
    });
  }

  function syncPlayers() {
    for (const s of api.slots) {
      if (s.player && !balls[s.slot]) {
        balls[s.slot] = { slot: s.slot, state: 'ready', x: 0, y: 0, vx: 0, vy: 0, homeX: 0, homeY: 0, born: performance.now() };
        api.toPlayer(s.slot, { ready: true });
      } else if (!s.player && balls[s.slot]) {
        balls[s.slot] = null;
      }
    }
    placeHomes();
  }

  // ---- Phases ----
  function setPhase(p, now = performance.now()) {
    phase = p;
    if (p === 'countdown') phaseEnd = now + COUNTDOWN_SECONDS * 1000;
    if (p === 'playing') { phaseEnd = now + ROUND_SECONDS * 1000; scores = [0, 0, 0, 0]; }
    if (p === 'over') {
      if (total() > best) { best = total(); saveBest(best); }
      for (const b of balls) if (b) api.toPlayer(b.slot, { final: scores[b.slot] });
    }
    api.showLobby(p === 'ready' || p === 'over');
    api.setState({ controls: 'flick', phase: p, total: total() });
    renderUi();
  }

  function startRound() {
    if (phase === 'ready' || phase === 'over') setPhase('countdown');
  }

  function renderUi() {
    const esc = api.escapeHtml;
    if (phase === 'ready') {
      api.ui.innerHTML = `
        <div class="panel">
          <h2>Koš</h2>
          <p>Švihni prstem po mobilu a hoď svůj míč do koše.<br>Míč letí přesně tím směrem, kterým švihneš.</p>
          <p>Koš = <b>1 bod</b>, trefa do středu = <b>2 body</b>. Míče se odráží od stěn.</p>
          <p>Máte <b>${ROUND_SECONDS} sekund</b>, body se sčítají za celý tým.</p>
          <p class="muted">Teď si můžete zkusit pár hodů nanečisto.</p>
          <button class="big-btn" data-act="start">Start</button>
          <p class="muted">nebo mezerník / tlačítko Start na mobilu</p>
        </div>`;
    } else if (phase === 'over') {
      const rows = balls.filter(Boolean)
        .sort((a, b) => scores[b.slot] - scores[a.slot])
        .map((b) => {
          const s = api.slots[b.slot];
          return `<li><span class="dot" style="background:${s.color}"></span>${esc(s.player?.name || '')}<b>${scores[b.slot]}</b></li>`;
        }).join('');
      const record = total() > 0 && total() >= best;
      api.ui.innerHTML = `
        <div class="panel">
          <h2>Konec!</h2>
          <div class="final-score">${total()}</div>
          <p>${record ? 'Nový rekord týmu!' : `Rekord: ${best}`}</p>
          <ul class="score-list">${rows}</ul>
          <button class="big-btn" data-act="start">Hrát znovu</button>
        </div>`;
    } else {
      api.ui.innerHTML = '';
    }
  }

  function onUiClick(e) {
    if (e.target.closest('[data-act="start"]')) startRound();
  }

  // ---- Throwing and scoring ----
  function throwBall(a) {
    const b = balls[a.slot];
    if (!b || b.state !== 'ready' || phase === 'countdown' || phase === 'over') return;
    const len = Math.hypot(a.x, a.y);
    if (len < 0.1) return;
    // Phone flick speed is in phone pixels per millisecond (roughly 0.3 to 3).
    const s = Math.max(0.3, Math.min(3, a.speed));
    const v = geo.h * (0.8 + 0.9 * (s - 0.3) / 2.7);
    b.vx = a.x / len * v;
    b.vy = a.y / len * v;
    b.state = 'flying';
  }

  function respawn(b, now) {
    b.state = 'gone';
    b.respawnAt = now + RESPAWN_MS;
  }

  function score(b, now) {
    const off = Math.abs(b.x - hoop.x);
    const points = off < geo.rimW * 0.15 ? 2 : 1;
    const counts = phase === 'playing';
    if (counts) scores[b.slot] += points;
    const color = api.slots[b.slot].color;
    popups.push({
      x: hoop.x, y: geo.hoopY + 40, born: now, color,
      text: counts ? (points === 2 ? '+2 střed!' : '+1') : 'Koš!',
    });
    netShake = now;
    api.toPlayer(b.slot, { scored: counts ? points : 0 });
    respawn(b, now);
  }

  function bounceOffPost(b, px, py) {
    const dx = b.x - px, dy = b.y - py;
    const d = Math.hypot(dx, dy);
    const min = geo.r + geo.postR;
    if (d >= min || d === 0) return;
    const nx = dx / d, ny = dy / d;
    const dot = b.vx * nx + b.vy * ny;
    if (dot < 0) { b.vx -= 2 * dot * nx; b.vy -= 2 * dot * ny; b.vx *= 0.8; b.vy *= 0.8; }
    b.x = px + nx * min; b.y = py + ny * min;
  }

  // ---- Game interface ----
  return {
    id: 'basket',
    title: 'Koš',
    description: 'Švihnutím prstu házejte míče do jezdícího koše. Minuta na co nejvíc bodů.',

    start(a) {
      api = a;
      balls = [];
      scores = [0, 0, 0, 0];
      popups = [];
      hoop = { x: api.width() / 2, t: 0 };
      layout(api.width(), api.height());
      syncPlayers();
      api.ui.addEventListener('click', onUiClick);
      setPhase('ready');
    },
    stop() {
      api.ui.removeEventListener('click', onUiClick);
      api.ui.innerHTML = '';
    },
    onResize: (w, h) => layout(w, h),
    onPlayers: () => syncPlayers(),
    onKey(e) {
      if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); startRound(); }
    },
    onAction(a) {
      if (a.type === 'flick') throwBall(a);
      else if (a.type === 'start') startRound();
    },

    update(dt, now) {
      const { w, h, r, rimW, postR, hoopY } = geo;
      if (phase === 'countdown' && now >= phaseEnd) setPhase('playing', now);
      if (phase === 'playing' && now >= phaseEnd) setPhase('over', now);

      // The basket speeds up as the round goes on.
      const progress = phase === 'playing' ? 1 - (phaseEnd - now) / (ROUND_SECONDS * 1000) : 0;
      hoop.t += dt * (0.9 + 1.3 * progress);
      hoop.x = w / 2 + geo.range * Math.sin(hoop.t);
      const left = hoop.x - rimW / 2 + postR, right = hoop.x + rimW / 2 - postR;

      for (const b of balls) {
        if (!b) continue;
        if (b.state === 'gone') {
          if (now >= b.respawnAt) {
            Object.assign(b, { state: 'ready', x: b.homeX, y: b.homeY, vx: 0, vy: 0, born: now });
            api.toPlayer(b.slot, { ready: true });
          }
          continue;
        }
        if (b.state !== 'flying') continue;
        const prevY = b.y;
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        if (b.x < r) { b.x = r; b.vx = Math.abs(b.vx); }
        if (b.x > w - r) { b.x = w - r; b.vx = -Math.abs(b.vx); }
        bounceOffPost(b, left, hoopY);
        bounceOffPost(b, right, hoopY);
        // Basket: the ball's centre crosses the rim going up, between the posts.
        if (prevY > hoopY && b.y <= hoopY && b.vy < 0 && b.x > left && b.x < right) {
          score(b, now);
          continue;
        }
        if (b.y < -r * 2 || b.y > h + r * 2) respawn(b, now);
      }
      popups = popups.filter((p) => now - p.born < 900);
    },

    draw(ctx, w, h, now) {
      const { r, rimW, postR, hoopY, netH } = geo;
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#0f172a');
      g.addColorStop(1, '#1e293b');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);

      // Floor line the balls sit on.
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, geo.homeY + r + 8);
      ctx.lineTo(w, geo.homeY + r + 8);
      ctx.stroke();

      drawBasket(ctx, now);

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const b of balls) {
        if (!b) continue;
        const s = api.slots[b.slot];
        // Name and points under each ball's home spot.
        ctx.globalAlpha = s.player?.connected ? 1 : 0.5;
        ctx.fillStyle = '#e2e8f0';
        ctx.font = '600 15px system-ui, sans-serif';
        const label = phase === 'ready' ? s.player?.name : `${s.player?.name}: ${scores[b.slot]}`;
        ctx.fillText(label || '', b.homeX, geo.homeY + r + 28);
        if (b.state === 'gone') { ctx.globalAlpha = 1; continue; }
        const grow = b.state === 'ready' ? Math.min(1, (now - b.born) / 200) : 1;
        drawBall(ctx, b.x, b.y, r * grow, s.color);
        ctx.globalAlpha = 1;
      }

      for (const p of popups) {
        const k = (now - p.born) / 900;
        ctx.globalAlpha = 1 - k;
        ctx.fillStyle = p.color;
        ctx.font = '800 34px system-ui, sans-serif';
        ctx.fillText(p.text, p.x, p.y + 30 * k);
      }
      ctx.globalAlpha = 1;

      // HUD
      if (phase === 'playing' || phase === 'over') {
        const left = phase === 'playing' ? Math.ceil((phaseEnd - now) / 1000) : 0;
        ctx.font = '800 48px system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillStyle = left <= 10 ? '#f87171' : '#e2e8f0';
        ctx.fillText(`${left}s`, 24, 100);
        ctx.textAlign = 'right';
        ctx.fillStyle = '#fbbf24';
        ctx.fillText(`${total()}`, w - 24, 60);
        ctx.font = '600 14px system-ui, sans-serif';
        ctx.fillStyle = '#94a3b8';
        ctx.fillText('BODY TÝMU', w - 24, 98);
      }
      if (phase === 'countdown') {
        const n = Math.ceil((phaseEnd - now) / 1000);
        const k = 1 - ((phaseEnd - now) / 1000 - (n - 1));
        ctx.textAlign = 'center';
        ctx.globalAlpha = 1 - k * 0.6;
        ctx.fillStyle = '#fff';
        ctx.font = `800 ${140 + 60 * k}px system-ui, sans-serif`;
        ctx.fillText(String(n), w / 2, h / 2);
        ctx.globalAlpha = 1;
      }

      function drawBasket(ctx, now) {
        const x = hoop.x;
        const shake = Math.max(0, 1 - (now - netShake) / 400) * Math.sin(now / 25) * 4;
        // Backboard above the net.
        ctx.fillStyle = 'rgba(226, 232, 240, 0.12)';
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 3;
        const bw = rimW * 1.5, bh = netH * 0.5, by = hoopY - netH - bh - 4;
        ctx.fillRect(x - bw / 2, by, bw, bh);
        ctx.strokeRect(x - bw / 2, by, bw, bh);
        // Net: hangs from the rim up towards the board (the opening faces the players).
        ctx.strokeStyle = 'rgba(241, 245, 249, 0.75)';
        ctx.lineWidth = 2;
        const top = hoopY - netH, topW = rimW * 0.6;
        for (let i = 0; i <= 6; i++) {
          const f = i / 6;
          ctx.beginPath();
          ctx.moveTo(x - rimW / 2 + rimW * f, hoopY);
          ctx.lineTo(x - topW / 2 + topW * f + shake, top);
          ctx.stroke();
        }
        for (let j = 1; j <= 3; j++) {
          const f = j / 4, yy = hoopY - netH * f, half = (rimW / 2) * (1 - f) + (topW / 2) * f;
          ctx.beginPath();
          ctx.moveTo(x - half + shake * f, yy);
          ctx.lineTo(x + half + shake * f, yy);
          ctx.stroke();
        }
        // Rim and the two posts the ball can bounce off.
        ctx.strokeStyle = '#f97316';
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.moveTo(x - rimW / 2 + postR, hoopY);
        ctx.lineTo(x + rimW / 2 - postR, hoopY);
        ctx.stroke();
        ctx.fillStyle = '#f97316';
        for (const px of [x - rimW / 2 + postR, x + rimW / 2 - postR]) {
          ctx.beginPath();
          ctx.arc(px, hoopY, postR, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    },
  };

  function drawBall(ctx, x, y, r, color) {
    if (r <= 0) return;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x - r, y); ctx.lineTo(x + r, y);
    ctx.moveTo(x, y - r); ctx.lineTo(x, y + r);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.beginPath();
    ctx.arc(x - r * 0.35, y - r * 0.35, r * 0.3, 0, Math.PI * 2);
    ctx.fill();
  }
})());

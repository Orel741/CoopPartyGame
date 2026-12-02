// Vynálezci on the phone: messages between phases, the two-layer drawing canvas,
// the pitch controller (tilt or drag spins the mechanism on the TV) and the
// investment grid. Shown by controller.js while state.controls === 'vynalezci';
// what to show comes from state.phase. Game logic is on the PC (games/vynalezci.js).
(window.CPG_PADS = window.CPG_PADS || []).push((() => {
  const D = window.VYN_DRAW;
  const UNIT = D.UNIT;
  const MAX_BYTES = 56000;   // server allows 64 kB per submit
  const MIN_STEP = 5;        // units between recorded points
  const SEND_HZ = 30;
  const DRAFT_KEY = 'cpg-vyn-draft';
  const MINE_KEY = 'cpg-vyn-mine';

  let pad = null;            // helpers from controller.js
  let el = null;
  let state = {};
  let view = '';             // msg | draw | demo | invest
  let deadline = 0;
  const $ = (id) => el.querySelector('#' + id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const keyOf = (s) => `${s.match}:${s.round}`;
  const me = () => pad.slot();

  // ---------- Screens ----------
  function show(v) {
    view = v;
    for (const id of ['msg', 'draw', 'demo', 'invest']) $('vyn-' + id).hidden = id !== v;
  }
  function msg(html) { show('msg'); $('vyn-msg').innerHTML = html; }

  function apply(s, prev) {
    state = s;
    if (s.controls !== 'vynalezci') { view = ''; return; }
    deadline = s.secs != null ? Date.now() + s.secs * 1000 : 0;
    $('vyn-label').textContent = s.round ? `Kolo ${s.round}/${s.rounds}` : 'Vynálezci';
    const inGame = (s.participants || []).includes(me());

    if (s.phase === 'intro') return msg(introHtml(s));
    if (!inGame && s.phase !== 'final') {
      return msg('<div class="vyn-big">Partie už běží</div><p>Přidáš se v té příští. Zatím se dívej na obrazovku.</p>');
    }

    if (s.phase === 'brief') {
      const c = s.customer;
      return msg(`<div class="vyn-emoji-big">${c.emoji}</div><div class="vyn-big">${esc(c.name)}</div>
        <div class="muted">${esc(c.job)}</div><p class="vyn-quote-sm">„${esc(c.text)}“</p><p class="muted">Za chvíli kreslíš vynález, který to vyřeší.</p>`);
    }

    if (s.phase === 'workshop') {
      const key = keyOf(s);
      if (drawKey !== key) loadDraft(key);
      const done = (s.done || []).includes(me()) || sentKey === key;
      if (s.collecting && (!done || editing)) submitDrawing();
      if (done && !editing || s.collecting) {
        return msg(`<div class="vyn-big">${s.collecting ? 'Čas vypršel' : 'Odevzdáno ✓'}</div><p>Čekáme na ostatní.</p>
          ${s.collecting ? '' : '<button class="vyn-btn" data-act="edit">Ještě upravit</button>'}`);
      }
      $('vyn-brief').textContent = `${s.customer.emoji} ${s.customer.name}: „${s.customer.text}“`;
      if (view !== 'draw') { show('draw'); requestAnimationFrame(sizeCanvas); }
      return;
    }

    if (s.phase === 'pitch') {
      if (s.presenter === me()) {
        if (view !== 'demo') startDemo(s);
        return;
      }
      return msg(`<div class="muted">Předvádí</div><div class="vyn-big" style="color:${colorOf(s.presenter)}">${esc(s.names?.[s.presenter])}</div>
        <p class="vyn-quote-sm">${esc(s.invName)}</p><p class="muted">Poslouchej. Za chvíli budeš investovat.</p>`);
    }

    if (s.phase === 'invest') {
      const key = keyOf(s);
      if (investKey !== key) { investKey = key; alloc = {}; investSent = false; }
      const done = (s.done || []).includes(me()) || investSent;
      if (s.collecting && !done) sendInvest();
      if (done || s.collecting) return msg('<div class="vyn-big">Investováno ✓</div><p>Čekáme na ostatní.</p>');
      if (view !== 'invest') buildInvest(s);
      return;
    }

    if (s.phase === 'results') {
      if (!s.revealed) return msg('<div class="vyn-big">Počítají se peníze…</div><p>Sleduj obrazovku.</p>');
      const g = s.gains?.[me()] || 0;
      const won = (s.winners || []).includes(me());
      if (resultKey !== keyOf(s)) { resultKey = keyOf(s); pad.vibrate(won ? [60, 50, 60, 50, 200] : g ? [40, 40, 40] : 30); }
      return msg(`${won ? '<div class="vyn-emoji-big">🏆</div>' : ''}<div class="muted">Dostal jsi</div>
        <div class="vyn-money">+${g} mil.</div>${won ? '<p><b>Zákazník kupuje tvůj vynález!</b></p>' : ''}
        <p class="muted">Celkem máš ${s.totals?.[me()] || 0} mil.</p>`);
    }

    if (s.phase === 'final') {
      const sorted = [...(s.participants || [])].sort((a, b) => (s.totals[b] || 0) - (s.totals[a] || 0));
      const mine = s.totals?.[me()];
      const place = sorted.findIndex((x) => (s.totals[x] || 0) === mine) + 1;
      const won = (s.winners || []).includes(me());
      return msg(`${won ? '<div class="vyn-emoji-big">🏆</div><div class="vyn-big">Vyhrál jsi!</div>' : mine !== undefined ? `<div class="vyn-big">${place}. místo</div>` : '<div class="vyn-big">Konec partie</div>'}
        ${mine !== undefined ? `<div class="vyn-money">${mine} mil.</div>` : ''}
        <button class="big-btn" data-act="start">Hrát znovu</button>`);
    }
  }

  function introHtml(s) {
    return `<div class="vyn-big">Vynálezci</div>
      <p>Nakreslíš vynález pro zákazníka s problémem, nahlas ho prodáš a nakláněním telefonu ho rozhýbeš na obrazovce.</p>
      ${needsPermission() && !tiltOk ? '<button class="vyn-btn" data-act="tilt">Povolit náklon telefonu</button>' : ''}
      ${s.canStart ? '<button class="big-btn" data-act="start">Začít</button>' : '<p class="muted">Čekáme na 3–4 hráče…</p>'}`;
  }

  function colorOf(slot) { return ['#ef4444', '#3b82f6', '#22c55e', '#eab308'][slot] || '#94a3b8'; }

  // ---------- Drawing ----------
  let inv = null;            // { name, body, mech, pivot }
  let hist = [];             // which layer each stroke went to, for undo
  let drawKey = '';
  let sentKey = '';
  let editing = false;
  let layer = 'body';
  let colorIdx = 0;          // -1 = eraser
  let pivotMode = false;
  let previewAngle = 0;
  let stroke = null;         // { id, s } while the finger is down
  let cv, cx, bodyC, mechC, k = 1, S = 0;

  function loadDraft(key) {
    drawKey = key;
    editing = false;
    inv = { name: '', body: [], mech: [], pivot: null };
    hist = [];
    try {
      const d = JSON.parse(pad.store.get(DRAFT_KEY) || 'null');
      if (d?.key === key) { inv = d.inv; hist = d.hist || []; }
    } catch {}
    $('vyn-name').value = inv.name || '';
    layer = 'body'; colorIdx = 0; pivotMode = false;
    renderTools();
    if (S) { renderLayers(); composite(); }
  }
  function saveDraft() { pad.store.set(DRAFT_KEY, JSON.stringify({ key: drawKey, inv, hist })); }

  function sizeCanvas() {
    if (view !== 'draw') return;
    const wrap = $('vyn-wrap');
    const size = Math.floor(Math.min(wrap.clientWidth, wrap.clientHeight));
    if (size < 50) return;
    const dpr = window.devicePixelRatio || 1;
    S = Math.round(size * dpr);
    cv.style.width = cv.style.height = size + 'px';
    cv.width = cv.height = bodyC.width = bodyC.height = mechC.width = mechC.height = S;
    k = S / UNIT;
    renderLayers();
    composite();
  }
  function renderLayers() { D.renderLayer(bodyC, inv.body); D.renderLayer(mechC, inv.mech); }

  function composite() {
    if (!S) return;
    cx.setTransform(1, 0, 0, 1, 0, 0);
    cx.clearRect(0, 0, S, S);
    cx.fillStyle = D.PAPER;
    cx.fillRect(0, 0, S, S);
    const onMech = layer === 'mech';
    const pivot = D.pivotOf(inv);
    D.draw(cx, { body: bodyC, mech: mechC, pivot }, 0, 0, S, pivotMode ? previewAngle : 0,
      { bodyAlpha: onMech ? 0.35 : 1, mechAlpha: onMech ? 1 : 0.55 });
    if (onMech) {
      const x = pivot[0] * k, y = pivot[1] * k, r = 14 * k;
      cx.strokeStyle = '#7c3aed';
      cx.lineWidth = 3 * k;
      cx.beginPath();
      cx.arc(x, y, r, 0, Math.PI * 2);
      cx.moveTo(x - r * 1.6, y); cx.lineTo(x + r * 1.6, y);
      cx.moveTo(x, y - r * 1.6); cx.lineTo(x, y + r * 1.6);
      cx.stroke();
    }
  }

  function renderTools() {
    el.querySelectorAll('[data-layer]').forEach((b) => b.classList.toggle('on', b.dataset.layer === layer && !pivotMode));
    $('vyn-pivot').classList.toggle('on', pivotMode);
    el.querySelectorAll('[data-c]').forEach((b) => b.classList.toggle('on', Number(b.dataset.c) === colorIdx));
    $('vyn-help').textContent = pivotMode
      ? 'Klepni, kolem čeho se má mechanismus točit.'
      : layer === 'body'
        ? 'Tělo: pevná část vynálezu.'
        : 'Mechanismus: část, která se bude točit (vrtule, ruka, kladivo…).';
  }

  function toUnit(e) {
    const r = cv.getBoundingClientRect();
    return [
      Math.max(0, Math.min(UNIT, Math.round((e.clientX - r.left) / r.width * UNIT))),
      Math.max(0, Math.min(UNIT, Math.round((e.clientY - r.top) / r.height * UNIT))),
    ];
  }

  function onDown(e) {
    e.preventDefault();
    if (stroke) return;
    const [x, y] = toUnit(e);
    if (pivotMode) { inv.pivot = [x, y]; saveDraft(); composite(); return; }
    if (JSON.stringify(inv).length > MAX_BYTES) { $('vyn-help').textContent = 'Plátno je plné, víc se nevejde.'; return; }
    cv.setPointerCapture(e.pointerId);
    const s = { c: colorIdx, p: [x, y] };
    inv[layer].push(s);
    hist.push(layer);
    stroke = { id: e.pointerId, s, ctx: (layer === 'body' ? bodyC : mechC).getContext('2d') };
    D.drawStroke(stroke.ctx, s, k);
    composite();
  }
  function onMove(e) {
    if (!stroke || e.pointerId !== stroke.id) return;
    e.preventDefault();
    const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of events.length ? events : [e]) {
      const [x, y] = toUnit(ev);
      const p = stroke.s.p;
      if (Math.hypot(x - p[p.length - 2], y - p[p.length - 1]) < MIN_STEP) continue;
      p.push(x, y);
      D.drawSegment(stroke.ctx, stroke.s, k);
    }
    composite();
  }
  function onUp(e) {
    if (!stroke || e.pointerId !== stroke.id) return;
    stroke = null;
    saveDraft();
  }

  function undo() {
    const l = hist.pop();
    if (!l) return;
    inv[l].pop();
    D.renderLayer(l === 'body' ? bodyC : mechC, inv[l]);
    composite();
    saveDraft();
  }

  function pivotLoop() {
    if (!pivotMode || view !== 'draw' || el.hidden) return;
    previewAngle += 0.05;
    composite();
    requestAnimationFrame(pivotLoop);
  }

  function submitDrawing() {
    if (!inv) return;
    inv.name = $('vyn-name').value.trim().slice(0, 30);
    saveDraft();
    const key = drawKey;
    pad.store.set(MINE_KEY, JSON.stringify({ key, inv }));
    pad.socket.emit('submit', { kind: 'invention', data: inv }, (res) => {
      if (res?.error) { $('vyn-help').textContent = res.error === 'too-big' ? 'Kresba je moc velká.' : 'Nepodařilo se odeslat, zkus to znovu.'; return; }
      sentKey = key;
      editing = false;
      apply(state);
    });
  }

  // ---------- Pitch (demo) ----------
  let tilt = 0, tiltOk = false;
  let finger = null;          // { id, x0, w, x }
  let demo = { x: 0, angle: 0, omega: 0, layers: null };

  function needsPermission() {
    return typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function';
  }
  function askTilt() {
    DeviceOrientationEvent.requestPermission?.().then((r) => {
      if (r === 'granted') listenTilt();
      apply(state);
    }).catch(() => {});
  }
  let listening = false;
  function listenTilt() {
    if (listening) return;
    listening = true;
    addEventListener('deviceorientation', (e) => {
      if (e.gamma == null) return;
      tiltOk = true;
      const a = (screen.orientation?.angle ?? window.orientation ?? 0);
      // Left/right tilt as the player holds the phone.
      const g = a === 90 ? e.beta : a === -90 || a === 270 ? -e.beta : a === 180 ? -e.gamma : e.gamma;
      tilt = Math.max(-1, Math.min(1, g / 35));
      if (Math.abs(tilt) < 0.08) tilt = 0;
    });
  }

  function startDemo(s) {
    show('demo');
    demo = { x: 0, angle: 0, omega: 0, layers: null };
    let mine = null;
    try { mine = JSON.parse(pad.store.get(MINE_KEY) || 'null'); } catch {}
    const src = mine?.key === keyOf(s) ? mine.inv : drawKey === keyOf(s) ? inv : null;
    if (src) demo.layers = D.makeLayers(src, 400);
    $('vyn-demo-name').textContent = s.invName || '';
    $('vyn-tilt').hidden = !(needsPermission() && !tiltOk);
    requestAnimationFrame(demoLoop);
  }

  let lastT = 0;
  function demoLoop(t) {
    if (view !== 'demo' || el.hidden) return;
    const dt = Math.min(0.05, (t - (lastT || t)) / 1000);
    lastT = t;
    demo.x = finger ? finger.x : tilt;
    demo.omega += (demo.x * 9 - demo.omega) * Math.min(1, dt * 6);
    demo.angle += demo.omega * dt;
    const c = $('vyn-demo-cv');
    const size = Math.floor(Math.min(c.parentElement.clientWidth - 32, innerHeight * 0.38));
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(size * dpr)) {
      c.width = c.height = Math.round(size * dpr);
      c.style.width = c.style.height = size + 'px';
    }
    const g = c.getContext('2d');
    g.clearRect(0, 0, c.width, c.height);
    if (demo.layers) D.draw(g, demo.layers, 0, 0, c.width, demo.angle, { paper: true });
    $('vyn-meter').style.transform = `translateX(${demo.x * 45}%)`;
    requestAnimationFrame(demoLoop);
  }

  setInterval(() => {
    if (view === 'demo' && !el.hidden && pad.socket.connected && state.phase === 'pitch' && state.presenter === me()) {
      pad.socket.volatile.emit('input', { x: Math.round(demo.x * 1000) / 1000, y: 0 });
    }
  }, 1000 / SEND_HZ);

  // ---------- Invest ----------
  let alloc = {};
  let investKey = '';
  let investSent = false;
  let resultKey = '';

  function tokensLeft() { return (state.tokens || 3) - Object.values(alloc).reduce((a, b) => a + b, 0); }

  function buildInvest(s) {
    show('invest');
    const others = (s.inventions || []).filter((i) => i.slot !== me());
    $('vyn-grid').innerHTML = others.map((i) => `
      <div class="vyn-inv" data-slot="${i.slot}" style="--c:${colorOf(i.slot)}">
        <canvas></canvas>
        <div class="vyn-inv-name">${esc(i.name)}</div>
        <div class="vyn-inv-by">${esc(s.names?.[i.slot])}</div>
        <div class="vyn-coins"></div>
      </div>`).join('');
    requestAnimationFrame(() => {
      for (const i of others) {
        const c = el.querySelector(`.vyn-inv[data-slot="${i.slot}"] canvas`);
        const size = c.clientWidth * (window.devicePixelRatio || 1);
        c.width = c.height = Math.max(1, Math.round(size));
        D.draw(c.getContext('2d'), D.makeLayers(i, c.width), 0, 0, c.width, 0, { paper: true });
      }
    });
    renderInvest();
  }

  function renderInvest() {
    const left = tokensLeft();
    $('vyn-left').innerHTML = left ? `Rozděl žetony: zbývá <b>${left}</b> 🪙` : 'Všechny žetony rozdělené';
    el.querySelectorAll('.vyn-inv').forEach((card) => {
      const n = alloc[card.dataset.slot] || 0;
      card.querySelector('.vyn-coins').textContent = n ? '🪙'.repeat(n) : 'klepni = vsadit';
      card.classList.toggle('has', n > 0);
    });
    $('vyn-invest-send').disabled = left > 0;
  }

  let press = null;
  function investDown(e) {
    const card = e.target.closest('.vyn-inv');
    if (!card) return;
    e.preventDefault();
    const slot = card.dataset.slot;
    press = { slot, long: false, timer: setTimeout(() => {
      press.long = true;
      if (alloc[slot]) { alloc[slot]--; if (!alloc[slot]) delete alloc[slot]; pad.vibrate(20); renderInvest(); }
    }, 450) };
  }
  function investUp() {
    if (!press) return;
    clearTimeout(press.timer);
    if (!press.long && tokensLeft() > 0) { alloc[press.slot] = (alloc[press.slot] || 0) + 1; pad.vibrate(10); renderInvest(); }
    press = null;
  }

  function sendInvest() {
    const key = investKey;
    pad.socket.emit('submit', { kind: 'invest', data: alloc }, (res) => {
      if (res?.error) return;
      if (key === investKey) { investSent = true; apply(state); }
    });
  }

  // ---------- Setup ----------
  function init(p) {
    pad = p;
    el = document.getElementById('vyn');
    el.innerHTML = `
      <div class="vyn-top"><span id="vyn-label">Vynálezci</span><span id="vyn-time" class="vyn-time"></span></div>
      <div id="vyn-msg" class="vyn-msg"></div>
      <div id="vyn-draw" class="vyn-draw" hidden>
        <div id="vyn-brief" class="vyn-brief"></div>
        <div id="vyn-wrap" class="vyn-wrap"><canvas id="vyn-cv"></canvas></div>
        <div id="vyn-help" class="vyn-help"></div>
        <div class="vyn-row">
          <button class="vyn-tab" data-layer="body">Tělo</button>
          <button class="vyn-tab" data-layer="mech">Mechanismus</button>
          <button class="vyn-tab" id="vyn-pivot">⊕ Čep</button>
        </div>
        <div class="vyn-row">
          ${D.COLORS.map((c, i) => `<button class="vyn-color" data-c="${i}" style="--col:${c}" aria-label="barva ${i + 1}"></button>`).join('')}
          <button class="vyn-tool" data-c="-1">Guma</button>
          <button class="vyn-tool" id="vyn-undo" aria-label="zpět">↶</button>
        </div>
        <div class="vyn-row">
          <input id="vyn-name" maxlength="30" placeholder="Název vynálezu" autocomplete="off">
          <button id="vyn-send" class="vyn-send">Odevzdat</button>
        </div>
      </div>
      <div id="vyn-demo" class="vyn-demo" hidden>
        <div id="vyn-demo-name" class="vyn-demo-name"></div>
        <canvas id="vyn-demo-cv"></canvas>
        <div class="vyn-meter-track"><div id="vyn-meter" class="vyn-meter"></div></div>
        <div class="vyn-demo-help">Mluv nahlas a nakláněj telefon doleva a doprava. Nebo táhni prstem.</div>
        <button id="vyn-tilt" class="vyn-btn" hidden>Povolit náklon</button>
        <button id="vyn-done" class="big-btn">Hotovo</button>
      </div>
      <div id="vyn-invest" class="vyn-invest" hidden>
        <div id="vyn-left" class="vyn-left"></div>
        <div id="vyn-grid" class="vyn-grid"></div>
        <div class="vyn-demo-help">Klepnutí = vsadit žeton, podržení = vrátit.</div>
        <button id="vyn-invest-send" class="big-btn">Investovat</button>
      </div>`;

    cv = $('vyn-cv');
    cx = cv.getContext('2d');
    bodyC = document.createElement('canvas');
    mechC = document.createElement('canvas');
    cv.addEventListener('pointerdown', onDown);
    cv.addEventListener('pointermove', onMove);
    cv.addEventListener('pointerup', onUp);
    cv.addEventListener('pointercancel', onUp);

    el.querySelectorAll('[data-layer]').forEach((b) => b.addEventListener('click', () => {
      layer = b.dataset.layer; pivotMode = false; renderTools(); composite();
    }));
    $('vyn-pivot').addEventListener('click', () => {
      pivotMode = !pivotMode;
      if (pivotMode) { layer = 'mech'; requestAnimationFrame(pivotLoop); } else previewAngle = 0;
      renderTools(); composite();
    });
    el.querySelectorAll('[data-c]').forEach((b) => b.addEventListener('click', () => {
      colorIdx = Number(b.dataset.c);
      if (pivotMode) { pivotMode = false; previewAngle = 0; }
      renderTools(); composite();
    }));
    $('vyn-undo').addEventListener('click', undo);
    $('vyn-name').addEventListener('input', () => { inv.name = $('vyn-name').value; saveDraft(); });
    $('vyn-send').addEventListener('click', submitDrawing);
    addEventListener('resize', () => requestAnimationFrame(sizeCanvas));

    // Pitch: a finger dragged sideways overrides the tilt.
    const demoEl = $('vyn-demo');
    demoEl.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button') || finger) return;
      e.preventDefault();
      demoEl.setPointerCapture(e.pointerId);
      finger = { id: e.pointerId, x0: e.clientX, w: demoEl.clientWidth * 0.35, x: 0 };
    });
    demoEl.addEventListener('pointermove', (e) => {
      if (finger?.id === e.pointerId) finger.x = Math.max(-1, Math.min(1, (e.clientX - finger.x0) / finger.w));
    });
    for (const ev of ['pointerup', 'pointercancel']) demoEl.addEventListener(ev, (e) => { if (finger?.id === e.pointerId) finger = null; });
    $('vyn-done').addEventListener('click', () => pad.socket.emit('action', { type: 'done' }));
    $('vyn-tilt').addEventListener('click', askTilt);
    if (!needsPermission()) listenTilt();

    const grid = $('vyn-grid');
    grid.addEventListener('pointerdown', investDown);
    grid.addEventListener('pointerup', investUp);
    grid.addEventListener('pointercancel', () => { if (press) clearTimeout(press.timer); press = null; });
    grid.addEventListener('contextmenu', (e) => e.preventDefault());
    $('vyn-invest-send').addEventListener('click', sendInvest);

    el.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'start') pad.socket.emit('action', { type: 'start' });
      if (act === 'tilt') askTilt();
      if (act === 'edit') { editing = true; sentKey = ''; apply(state); }
    });

    setInterval(() => {
      const t = $('vyn-time');
      if (!deadline || el.hidden) { t.textContent = ''; return; }
      const secs = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      t.textContent = secs + ' s';
      t.classList.toggle('low', secs <= 10);
    }, 250);
  }

  return {
    controls: ['vynalezci'],
    get el() { return el; },
    init,
    apply,
  };
})());

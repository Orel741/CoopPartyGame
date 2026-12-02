// Vynálezci (stage 1 MVP): a customer has an absurd problem, everyone draws an invention
// on the phone (a fixed body + a mechanism that turns), pitches it out loud while tilting
// the phone to spin the mechanism on the TV, then everyone invests 3 tokens in the others.
// 3 rounds, 1 token = 1 million, richest inventor wins.
// Drawing format: shared/vynalezci-draw.js. Phone side: pads/vynalezci.js.
(window.CPG_GAMES = window.CPG_GAMES || []).push((() => {
  const D = window.VYN_DRAW;
  const ROUNDS = 3;
  const MIN_PLAYERS = 3;
  const TOKENS = 3;
  const SECS = { brief: 15, workshop: 90, collect: 3, pitch: 40, pitchAbsent: 8, invest: 30, results: 30 };
  const REVEAL_STEP_MS = 1500;
  const MAX_SPIN = 9;          // rad/s at full tilt
  const LAYER_PX = 640;        // resolution of pre-rendered drawings on the TV
  const SEEN_KEY = 'cpg-vyn-seen';

  let api = null;
  let root = null;
  let phase = 'intro';     // intro | brief | workshop | pitch | invest | results | final
  let phaseEnd = 0;        // performance.now() when the timed phase ends, 0 = no timer
  let collecting = false;  // time is up, phones are sending what they have
  let match = '';          // id of this game, so phones can keep drafts apart
  let round = 0;
  let customer = null;
  let participants = [];   // slots playing this game
  let names = {};          // slot -> name, kept even if the phone drops out
  let inventions = {};     // slot -> invention (this round)
  let layers = {};         // slot -> pre-rendered drawing
  let invest = {};         // investor slot -> { slot: tokens }
  let gains = {};          // slot -> millions this round
  let totals = {};         // slot -> millions in total
  let winners = [];
  let order = [];          // pitch order
  let pitchIdx = 0;
  let motion = { x: 0, last: 0, angle: 0, omega: 0 };
  let reveal = { start: 0, shown: 0, order: [], done: false };
  let lastSecs = null;

  const now = () => performance.now();
  const esc = (s) => api.escapeHtml(s);
  const color = (slot) => api.slots[slot]?.color || '#94a3b8';
  const nameOf = (slot) => api.slots[slot]?.player?.name || names[slot] || 'Hráč';
  const connected = () => api.slots.filter((s) => s.player?.connected).map((s) => s.slot);
  const presenter = () => order[pitchIdx];

  // ---- Customers ----
  function pickCustomer(used) {
    const all = window.VYN_CUSTOMERS || [];
    let seen = [];
    try { seen = JSON.parse(localStorage.getItem(SEEN_KEY) || '[]'); } catch {}
    let pool = all.filter((c) => !seen.includes(c.id) && !used.includes(c.id));
    if (!pool.length) { seen = []; pool = all.filter((c) => !used.includes(c.id)); }
    const c = pool[Math.floor(Math.random() * pool.length)] || { id: 0, emoji: '🤷', name: 'Zákazník', job: '', text: 'Mám problém.' };
    seen.push(c.id);
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); } catch {}
    return c;
  }
  let usedThisMatch = [];

  // ---- Flow ----
  function setPhase(p, secs = 0) {
    phase = p;
    collecting = false;
    phaseEnd = secs ? now() + secs * 1000 : 0;
    api.showLobby(p === 'intro' || p === 'final');
    renderUi();
    pushState();
  }

  function canStart() {
    const n = connected().length;
    return n >= MIN_PLAYERS && n <= api.slots.length;
  }

  function startMatch() {
    if (!canStart()) return;
    participants = connected();
    names = {};
    for (const s of participants) names[s] = nameOf(s);
    match = Math.random().toString(36).slice(2, 8);
    round = 0;
    totals = Object.fromEntries(participants.map((s) => [s, 0]));
    usedThisMatch = [];
    nextRound();
  }

  function nextRound() {
    round++;
    customer = pickCustomer(usedThisMatch);
    usedThisMatch.push(customer.id);
    inventions = {}; layers = {}; invest = {}; gains = {}; winners = [];
    setPhase('brief', SECS.brief);
  }

  function onTimeout() {
    if (phase === 'brief') return setPhase('workshop', SECS.workshop);
    if (phase === 'workshop') return collecting ? finishWorkshop() : startCollecting();
    if (phase === 'pitch') return nextPresenter();
    if (phase === 'invest') return collecting ? finishInvest() : startCollecting();
    if (phase === 'results') return round < ROUNDS ? nextRound() : setPhase('final');
  }

  // Time is up: phones send whatever they have, the PC waits a moment for it.
  function startCollecting() {
    collecting = true;
    phaseEnd = now() + SECS.collect * 1000;
    renderUi();
    pushState();
  }

  function finishWorkshop() {
    let n = 1;
    for (const s of participants) {
      if (!inventions[s]) inventions[s] = { name: '', body: [], mech: [], pivot: null };
      if (!inventions[s].name) inventions[s].name = `Bezejmenný přístroj č. ${n * 7 + Math.floor(Math.random() * 6)}`;
      n++;
      layers[s] = D.makeLayers(inventions[s], LAYER_PX, 1.5);
    }
    order = shuffle([...participants]);
    pitchIdx = 0;
    startPitch();
  }

  function startPitch() {
    motion = { x: 0, last: 0, angle: 0, omega: 0 };
    const here = api.slots[presenter()]?.player?.connected;
    setPhase('pitch', here ? SECS.pitch : SECS.pitchAbsent);
  }

  function nextPresenter() {
    pitchIdx++;
    if (pitchIdx < order.length) startPitch();
    else setPhase('invest', SECS.invest);
  }

  function finishInvest() {
    gains = Object.fromEntries(participants.map((s) => [s, 0]));
    for (const alloc of Object.values(invest)) {
      for (const [slot, n] of Object.entries(alloc)) gains[slot] += n;
    }
    for (const s of participants) totals[s] += gains[s];
    const best = Math.max(...participants.map((s) => gains[s]));
    winners = best > 0 ? participants.filter((s) => gains[s] === best) : [];
    // Reveal from the smallest amount to the winner.
    reveal = { start: now(), shown: 0, order: [...participants].sort((a, b) => gains[a] - gains[b]), done: false };
    setPhase('results');
  }

  function allIn(obj) { return participants.every((s) => obj[s]); }

  // ---- What phones see ----
  function pushState() {
    const s = {
      controls: 'vynalezci',
      phase, match, round, rounds: ROUNDS, collecting,
      participants,
      names: Object.fromEntries(api.slots.filter((x) => x.player || names[x.slot]).map((x) => [x.slot, nameOf(x.slot)])),
      secs: phaseEnd ? Math.max(0, Math.round((phaseEnd - now()) / 1000)) : null,
    };
    if (phase === 'intro') s.canStart = canStart();
    if (phase === 'brief' || phase === 'workshop') {
      s.customer = customer;
      s.done = participants.filter((p) => inventions[p]);
    }
    if (phase === 'pitch') {
      s.presenter = presenter();
      s.invName = inventions[presenter()]?.name;
    }
    if (phase === 'invest') {
      s.tokens = TOKENS;
      s.inventions = participants.map((slot) => ({ slot, ...inventions[slot] }));
      s.done = participants.filter((p) => invest[p]);
    }
    if (phase === 'results') {
      s.revealed = reveal.done;
      if (reveal.done) { s.gains = gains; s.totals = totals; s.winners = winners; }
    }
    if (phase === 'final') { s.totals = totals; s.winners = finalWinners(); }
    api.setState(s);
  }

  function finalWinners() {
    const best = Math.max(...participants.map((s) => totals[s] || 0));
    return participants.filter((s) => (totals[s] || 0) === best);
  }

  // ---- Input from phones ----
  function onSubmit(slot, kind, data) {
    if (!participants.includes(slot)) return;
    if (kind === 'invention' && phase === 'workshop') {
      inventions[slot] = D.sanitize(data);
      renderUi();
      pushState();
      if (allIn(inventions)) finishWorkshop();
    }
    if (kind === 'invest' && phase === 'invest') {
      const alloc = {};
      let left = TOKENS;
      for (const [k, v] of Object.entries(data && typeof data === 'object' ? data : {})) {
        const to = Number(k), n = Math.min(left, Math.max(0, Math.floor(Number(v) || 0)));
        if (to === slot || !participants.includes(to) || !n) continue;
        alloc[to] = (alloc[to] || 0) + n;
        left -= n;
      }
      invest[slot] = alloc;
      renderUi();
      pushState();
      if (allIn(invest)) finishInvest();
    }
  }

  // ---- TV screens (HTML on top of the canvas; drawings go into small canvases) ----
  function timerHtml() { return phaseEnd ? '<div class="vyn-timer" id="vyn-timer"></div>' : ''; }
  function roundHtml() { return round ? `<div class="vyn-round">Kolo ${round}/${ROUNDS}</div>` : ''; }
  function chip(slot, extra = '') {
    return `<span class="vyn-chip" style="--c:${color(slot)}">${esc(nameOf(slot))}${extra}</span>`;
  }

  function renderUi() {
    if (!root) return;
    lastSecs = null;
    root.className = 'vyn' + (phase === 'intro' || phase === 'final' ? ' with-lobby' : '');
    let html = '';

    if (phase === 'intro') {
      const n = connected().length;
      html = `
        <div class="vyn-title">Vynálezci</div>
        <div class="vyn-sub">Zákazník má problém. Vy máte vynález.</div>
        <ol class="vyn-rules">
          <li>Na mobilu nakreslíte vynález: <b>tělo</b> a <b>mechanismus</b>, který se točí.</li>
          <li>Každý ho nahlas prodá a nakláněním telefonu ho na obrazovce rozpohybuje.</li>
          <li>Pak každý rozdělí <b>3 žetony</b> mezi cizí vynálezy. Žeton = 1 milion.</li>
        </ol>
        <div class="vyn-players">${api.slots.filter((s) => s.player?.connected).map((s) => chip(s.slot)).join('') || '<span class="muted">Zatím nikdo</span>'}</div>
        <button class="big-btn" id="vyn-start" ${canStart() ? '' : 'disabled'}>Začít (Enter)</button>
        <div class="vyn-note">${canStart() ? 'Hraje se 3 kola, asi 15 minut.' : `Potřebujete 3–4 hráče, teď je vás ${n}.`}</div>`;
    }

    if (phase === 'brief' || phase === 'workshop') {
      const big = phase === 'brief';
      html = `${roundHtml()}${timerHtml()}
        <div class="vyn-customer ${big ? 'big' : ''}">
          <div class="vyn-emoji">${customer.emoji}</div>
          <div>
            <div class="vyn-who">${esc(customer.name)}<span>, ${esc(customer.job)}</span></div>
            <div class="vyn-quote">„${esc(customer.text)}“</div>
          </div>
        </div>
        <div class="vyn-sub">${big ? 'Přichází zákazník…' : collecting ? 'Čas! Odevzdáváme…' : 'Kreslete vynález na mobilu!'}</div>
        ${big ? '' : `<div class="vyn-players">${participants.map((s) => chip(s, inventions[s] ? ' ✓' : ' ✏️')).join('')}</div>`}`;
    }

    if (phase === 'pitch') {
      const s = presenter();
      const inv = inventions[s];
      const upcoming = order.slice(pitchIdx + 1);
      html = `${roundHtml()}${timerHtml()}
        <div class="vyn-pitch">
          <canvas class="vyn-cv vyn-stage" data-slot="${s}" data-live="1"></canvas>
          <div class="vyn-pitch-side">
            <div class="vyn-pitch-name">${esc(inv.name)}</div>
            <div class="vyn-by">vynálezce ${chip(s)}</div>
            <div class="vyn-for">pro: ${customer.emoji} ${esc(customer.name)}</div>
            <div class="vyn-hint">Prodej to nahlas! Nakláněj telefonem a mechanismus se roztočí.</div>
            ${upcoming.length ? `<div class="vyn-next">Pak: ${upcoming.map((x) => chip(x)).join(' ')}</div>` : '<div class="vyn-next">Poslední předvádění, pak se investuje.</div>'}
          </div>
        </div>`;
    }

    if (phase === 'invest' || phase === 'results') {
      const res = phase === 'results';
      html = `${roundHtml()}${timerHtml()}
        <div class="vyn-head">${res ? (reveal.done ? (winners.length ? 'Zákazník kupuje!' : 'Nikdo nic nekoupil…') : 'Počítáme peníze…') : collecting ? 'Čas! Sbíráme investice…' : 'Investiční rada: rozdělte 3 žetony na mobilu'}</div>
        <div class="vyn-grid">${participants.map((s, i) => {
          const shown = res && reveal.order.indexOf(s) < reveal.shown;
          const win = res && reveal.done && winners.includes(s);
          const foot = res
            ? (shown ? `<div class="vyn-gain">+${gains[s]} mil.</div>` : '<div class="vyn-gain hidden">?</div>')
            : `<div class="vyn-status">${invest[s] ? 'investoval ✓' : 'rozhoduje se…'}</div>`;
          return `<div class="vyn-card ${win ? 'win' : ''}" style="--c:${color(s)}">
            <canvas class="vyn-cv" data-slot="${s}" ${win ? 'data-live="1"' : ''}></canvas>
            <div class="vyn-card-name">${esc(inventions[s].name)}</div>
            ${chip(s)}${foot}
          </div>`;
        }).join('')}</div>
        ${res && reveal.done ? standingsHtml(true) + `<button class="big-btn" id="vyn-next">${round < ROUNDS ? 'Další kolo' : 'Konečné pořadí'} (Enter)</button>` : ''}`;
    }

    if (phase === 'final') {
      const w = finalWinners();
      html = `
        <div class="vyn-title">Konec partie</div>
        <div class="vyn-sub">${w.length > 1 ? 'Nejbohatší vynálezci jsou' : 'Nejbohatší vynálezce je'} ${w.map((s) => chip(s)).join(' ')} 🏆</div>
        ${standingsHtml(false)}
        <button class="big-btn" id="vyn-again">Hrát znovu (Enter)</button>`;
    }

    root.innerHTML = html;
    root.querySelector('#vyn-start')?.addEventListener('click', startMatch);
    root.querySelector('#vyn-next')?.addEventListener('click', onTimeout);
    root.querySelector('#vyn-again')?.addEventListener('click', startMatch);
    sizeCanvases();
  }

  function standingsHtml(withGains) {
    const sorted = [...participants].sort((a, b) => (totals[b] || 0) - (totals[a] || 0));
    return `<ol class="vyn-standings">${sorted.map((s) => `<li>${chip(s)}<b>${totals[s] || 0} mil.</b>${withGains ? `<span class="muted">+${gains[s] || 0}</span>` : ''}</li>`).join('')}</ol>`;
  }

  function sizeCanvases() {
    const dpr = window.devicePixelRatio || 1;
    root.querySelectorAll('canvas.vyn-cv').forEach((cv) => {
      cv.width = Math.round(cv.clientWidth * dpr);
      cv.height = Math.round(cv.clientHeight * dpr);
    });
  }

  function paint(cv, slot, angle, shake = 0) {
    const l = layers[slot];
    if (!l || !cv.width) return;
    const ctx = cv.getContext('2d');
    const S = Math.min(cv.width, cv.height);
    const m = S * 0.06;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
    const ox = (cv.width - S) / 2 + (Math.random() - 0.5) * shake * S;
    const oy = (cv.height - S) / 2 + (Math.random() - 0.5) * shake * S;
    ctx.fillStyle = D.PAPER;
    D.roundRect(ctx, ox + m * 0.3, oy + m * 0.3, S - m * 0.6, S - m * 0.6, S * 0.03);
    ctx.fill();
    D.draw(ctx, l, ox + m, oy + m, S - 2 * m, angle);
  }

  return {
    id: 'vynalezci',
    title: 'Vynálezci',
    description: 'Nakresli vynález pro zákazníka s problémem, nahlas ho prodej a vydělej na investicích. 3–4 hráči.',

    start(a) {
      api = a;
      root = document.createElement('div');
      api.ui.appendChild(root);
      phase = 'intro'; round = 0; participants = []; totals = {};
      setPhase('intro');
    },
    stop() { root?.remove(); root = null; },

    onPlayers() {
      for (const s of participants) if (api.slots[s]?.player) names[s] = api.slots[s].player.name;
      if (phase === 'intro' || phase === 'workshop' || phase === 'invest' || phase === 'final') renderUi();
      pushState();
    },

    onSubmit,

    onInput(slot, x) {
      if (phase === 'pitch' && slot === presenter()) { motion.x = x; motion.last = now(); }
    },

    onAction(a) {
      if (a.type === 'start' && (phase === 'intro' || phase === 'final')) startMatch();
      if (a.type === 'done' && phase === 'pitch' && a.slot === presenter()) nextPresenter();
    },

    onKey(e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      if (phase === 'intro' || phase === 'final') startMatch();
      else if (phase === 'results') { if (reveal.done) onTimeout(); }
      else onTimeout(); // skip the rest of a timed phase
    },

    onResize() { if (root) sizeCanvases(); },

    update(dt, t) {
      if (phaseEnd && t >= phaseEnd) { phaseEnd = 0; onTimeout(); return; }

      const timer = root?.querySelector('#vyn-timer');
      if (timer && phaseEnd) {
        const secs = Math.max(0, Math.ceil((phaseEnd - t) / 1000));
        if (secs !== lastSecs) {
          lastSecs = secs;
          timer.textContent = secs;
          timer.classList.toggle('low', secs <= 10);
        }
      }

      if (phase === 'pitch') {
        // Tilt sets the spin speed; if input stops arriving the mechanism slows down.
        const fresh = t - motion.last < 500;
        const target = (fresh ? motion.x : 0) * MAX_SPIN;
        motion.omega += (target - motion.omega) * Math.min(1, dt * 6);
        motion.angle += motion.omega * dt;
      }

      if (phase === 'results' && !reveal.done) {
        const shown = Math.min(participants.length, Math.floor((t - reveal.start) / REVEAL_STEP_MS));
        if (shown !== reveal.shown) { reveal.shown = shown; renderUi(); }
        if (t - reveal.start > (participants.length + 0.8) * REVEAL_STEP_MS) {
          reveal.done = true;
          phaseEnd = t + SECS.results * 1000;
          renderUi();
          pushState();
        }
      }
    },

    draw(ctx, w, h, t) {
      // Blueprint background.
      ctx.fillStyle = '#0c2340';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(147, 197, 253, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 0.5; x < w; x += 40) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
      for (let y = 0.5; y < h; y += 40) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
      ctx.stroke();

      if (!root) return;
      root.querySelectorAll('canvas.vyn-cv').forEach((cv) => {
        const slot = Number(cv.dataset.slot);
        if (cv.dataset.live && phase === 'pitch') {
          paint(cv, slot, motion.angle, Math.min(0.012, Math.abs(motion.omega) * 0.0012));
        } else if (cv.dataset.live) {
          paint(cv, slot, t / 400); // the winner keeps spinning
        } else {
          paint(cv, slot, 0);
        }
      });
    },
  };

  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
})());

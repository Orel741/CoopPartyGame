// Vynálezci: a customer has an absurd problem, everyone draws an invention on the phone
// (a fixed body + a moving mechanism), pitches it out loud while tilting the phone to move
// the mechanism on the TV, then everyone invests 3 tokens in the others.
// 3 rounds, 1 token = 1 million, richest inventor wins.
// Stage 2 adds: slogan, constraints (+1 mil. if the others vote it was used), swing/pump
// motion, shake, effects, audience reactions, sounds, investor dividends, end-of-game titles.
// Drawing format: shared/vynalezci-draw.js. Phone side: pads/vynalezci.js. Sounds: vynalezci-zvuk.js.
(window.CPG_GAMES = window.CPG_GAMES || []).push((() => {
  const D = window.VYN_DRAW;
  const S = window.VYN_SOUND;
  const ROUNDS = 3;
  const MIN_PLAYERS = 3;
  const TOKENS = 3;
  const SECS = { brief: 15, workshop: 90, collect: 3, pitch: 40, pitchAbsent: 8, invest: 30, results: 30 };
  const REVEAL_STEP_MS = 1500;
  const LAYER_PX = 640;        // resolution of pre-rendered drawings on the TV
  const SEEN_KEY = 'cpg-vyn-seen';
  const REACTIONS = { 'react-wow': 'Wow! 🤩', 'react-what': 'Cože? 🤨', 'react-money': 'Ber moje peníze! 💸' };
  const FX_COOLDOWN = 250;     // ms between effects / reactions from one phone
  const BREAK_MS = 1300;

  let api = null;
  let root = null;
  let fxLayer = null;      // reaction bubbles live here, outside the re-rendered UI
  let phase = 'intro';     // intro | brief | workshop | pitch | invest | results | final
  let phaseEnd = 0;        // performance.now() when the timed phase ends, 0 = no timer
  let collecting = false;  // time is up, phones are sending what they have
  let match = '';          // id of this game, so phones can keep drafts apart
  let round = 0;
  let customer = null;
  let participants = [];   // slots playing this game
  let names = {};          // slot -> name, kept even if the phone drops out
  let constraints = {};    // slot -> constraint text (this round)
  let inventions = {};     // slot -> invention (this round)
  let layers = {};         // slot -> pre-rendered drawing
  let invest = {};         // investor slot -> { tokens: { slot: n }, cons: [slots that used their constraint] }
  let earn = {};           // slot -> { tokens, bonus, div } this round
  let totals = {};         // slot -> millions in total
  let winners = [];
  let stats = {};          // for the titles: wows, breaks, divs, outsider (per slot, whole game)
  let titles = [];
  let order = [];          // pitch order
  let pitchIdx = 0;
  let motion = {};         // { x, last, angle, omega, dy, speed, travel, dir }
  let pitchFx = {};        // { shakeUntil, breakStart, breakDir, particles }
  let lastFx = {};         // `${slot}:${type}` -> time, to rate-limit buttons
  let reveal = { start: 0, shown: 0, order: [], done: false };
  let lastSecs = null;
  let unlock = null;

  const now = () => performance.now();
  const esc = (s) => api.escapeHtml(s);
  const color = (slot) => api.slots[slot]?.color || '#94a3b8';
  const nameOf = (slot) => api.slots[slot]?.player?.name || names[slot] || 'Hráč';
  const connected = () => api.slots.filter((s) => s.player?.connected).map((s) => s.slot);
  const presenter = () => order[pitchIdx];
  const add = (obj, k, n = 1) => { obj[k] = (obj[k] || 0) + n; };

  // ---- Content ----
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

  function dealConstraints() {
    const deck = shuffle([...(window.VYN_CONSTRAINTS || ['musí obsahovat kachnu'])]);
    constraints = Object.fromEntries(participants.map((s, i) => [s, deck[i % deck.length]]));
  }

  // ---- Flow ----
  function setPhase(p, secs = 0) {
    phase = p;
    collecting = false;
    phaseEnd = secs ? now() + secs * 1000 : 0;
    if (p !== 'pitch') S.stopMotor();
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
    S.unlock();
    participants = connected();
    names = {};
    for (const s of participants) names[s] = nameOf(s);
    match = Math.random().toString(36).slice(2, 8);
    round = 0;
    totals = Object.fromEntries(participants.map((s) => [s, 0]));
    stats = { wows: {}, breaks: {}, divs: {}, outsider: {} };
    titles = [];
    usedThisMatch = [];
    nextRound();
  }

  function nextRound() {
    round++;
    customer = pickCustomer(usedThisMatch);
    usedThisMatch.push(customer.id);
    dealConstraints();
    inventions = {}; layers = {}; invest = {}; earn = {}; winners = [];
    setPhase('brief', SECS.brief);
    S.play('ding');
    S.say(`${customer.name}, ${customer.job}. ${customer.text}`);
  }

  function onTimeout() {
    if (phase === 'brief') return setPhase('workshop', SECS.workshop);
    if (phase === 'workshop') return collecting ? finishWorkshop() : startCollecting();
    if (phase === 'pitch') return nextPresenter();
    if (phase === 'invest') return collecting ? finishInvest() : startCollecting();
    if (phase === 'results') return round < ROUNDS ? nextRound() : finishMatch();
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
      if (!inventions[s]) inventions[s] = D.sanitize({});
      if (!inventions[s].name) inventions[s].name = `Bezejmenný přístroj č. ${n * 7 + Math.floor(Math.random() * 6)}`;
      n++;
      layers[s] = D.makeLayers(inventions[s], LAYER_PX, 1.5);
    }
    order = shuffle([...participants]);
    pitchIdx = 0;
    startPitch();
  }

  function startPitch() {
    motion = { x: 0, last: 0, angle: 0, omega: 0, dy: 0, speed: 0, travel: 0, dir: 0 };
    pitchFx = { shakeUntil: 0, breakStart: 0, breakDir: 1, particles: [] };
    const here = api.slots[presenter()]?.player?.connected;
    setPhase('pitch', here ? SECS.pitch : SECS.pitchAbsent);
  }

  function nextPresenter() {
    pitchIdx++;
    if (pitchIdx < order.length) startPitch();
    else setPhase('invest', SECS.invest);
  }

  function finishInvest() {
    earn = Object.fromEntries(participants.map((s) => [s, { tokens: 0, bonus: 0, div: 0 }]));
    for (const { tokens } of Object.values(invest)) {
      for (const [slot, n] of Object.entries(tokens)) earn[slot].tokens += n;
    }
    const best = Math.max(...participants.map((s) => earn[s].tokens));
    winners = best > 0 ? participants.filter((s) => earn[s].tokens === best) : [];

    // Constraint bonus: more than half of the others who voted say it was used.
    for (const s of participants) {
      const voters = Object.keys(invest).map(Number).filter((v) => v !== s);
      const yes = voters.filter((v) => invest[v].cons.includes(s)).length;
      if (voters.length && yes * 2 > voters.length) earn[s].bonus = 1;
    }
    // Dividends: 1 mil. for each of my tokens in a round winner. Also note who backed outsiders.
    for (const [inv, { tokens }] of Object.entries(invest)) {
      for (const [slot, n] of Object.entries(tokens)) {
        if (winners.includes(Number(slot))) earn[inv].div += n;
        else add(stats.outsider, inv, n);
      }
      add(stats.divs, inv, earn[inv].div);
    }
    for (const s of participants) totals[s] += earn[s].tokens + earn[s].bonus + earn[s].div;

    // Reveal from the smallest amount to the winner.
    reveal = { start: now(), shown: 0, order: [...participants].sort((a, b) => earn[a].tokens - earn[b].tokens), done: false };
    setPhase('results');
  }

  function finishMatch() {
    titles = computeTitles();
    setPhase('final');
    S.play('fanfare');
  }

  function finalWinners() {
    const best = Math.max(...participants.map((s) => totals[s] || 0));
    return participants.filter((s) => (totals[s] || 0) === best);
  }

  // Titles for laughs, no points. A title goes to whoever has the most (ties share it), never for 0.
  function computeTitles() {
    const top = (obj, pool = participants) => {
      const best = Math.max(0, ...pool.map((s) => obj[s] || 0));
      return best > 0 ? pool.filter((s) => (obj[s] || 0) === best) : [];
    };
    const champs = finalWinners();
    const list = [
      { title: 'Vlk z Wall Street', desc: 'nejvíc vydělal na dividendách', slots: top(stats.divs) },
      { title: 'Neuznávaný génius', desc: 'nejvíc „Wow“, a stejně nevyhrál', slots: top(stats.wows, participants.filter((s) => !champs.includes(s))) },
      { title: 'Král poruch', desc: 'nejčastěji rozbil vlastní vynález', slots: top(stats.breaks) },
      { title: 'Nejštědřejší investor', desc: 'nejvíc žetonů do vynálezů, které nevyhrály', slots: top(stats.outsider) },
    ];
    return list.filter((t) => t.slots.length);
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
      s.constraints = constraints;
      s.done = participants.filter((p) => inventions[p]);
    }
    if (phase === 'pitch') {
      s.presenter = presenter();
      s.invName = inventions[presenter()]?.name;
      s.slogan = inventions[presenter()]?.slogan;
    }
    if (phase === 'invest') {
      s.tokens = TOKENS;
      s.inventions = participants.map((slot) => ({ slot, constraint: constraints[slot], ...inventions[slot] }));
      s.done = participants.filter((p) => invest[p]);
    }
    if (phase === 'results') {
      s.revealed = reveal.done;
      if (reveal.done) { s.earn = earn; s.totals = totals; s.winners = winners; }
    }
    if (phase === 'final') { s.totals = totals; s.winners = finalWinners(); s.titles = titles; }
    api.setState(s);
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
      const d = data && typeof data === 'object' ? data : {};
      const tokens = {};
      let left = TOKENS;
      for (const [k, v] of Object.entries(d.tokens && typeof d.tokens === 'object' ? d.tokens : {})) {
        const to = Number(k), n = Math.min(left, Math.max(0, Math.floor(Number(v) || 0)));
        if (to === slot || !participants.includes(to) || !n) continue;
        tokens[to] = (tokens[to] || 0) + n;
        left -= n;
      }
      const cons = (Array.isArray(d.cons) ? d.cons : []).map(Number).filter((s, i, a) => s !== slot && participants.includes(s) && a.indexOf(s) === i);
      invest[slot] = { tokens, cons };
      renderUi();
      pushState();
      if (allIn(invest)) finishInvest();
    }
  }

  function onAction(a) {
    if (a.type === 'start' && (phase === 'intro' || phase === 'final')) return startMatch();
    if (phase !== 'pitch') return;
    const t = now();
    const key = a.slot + ':' + a.type;
    if (t - (lastFx[key] || 0) < FX_COOLDOWN) return;
    lastFx[key] = t;
    const isPresenter = a.slot === presenter();

    if (a.type === 'done' && isPresenter) return nextPresenter();
    if (REACTIONS[a.type] && participants.includes(a.slot) && !isPresenter) {
      if (a.type === 'react-wow') add(stats.wows, presenter());
      bubble(a.slot, REACTIONS[a.type]);
      S.play('pop');
      return;
    }
    if (!isPresenter) return;
    if (a.type === 'shake') {
      pitchFx.shakeUntil = t + 900;
      for (let i = 0; i < 10; i++) particle('smoke', 0.5 + (Math.random() - 0.5) * 0.6, 0.75 + Math.random() * 0.2);
      S.play('shake');
    }
    if (a.type === 'fx-sparks') {
      const [px, py] = pivotFrac();
      for (let i = 0; i < 26; i++) particle('spark', px, py);
      S.play('sparks');
    }
    if (a.type === 'fx-motor') { motion.omega += 6 * (Math.random() < 0.5 ? -1 : 1); S.play('motor'); }
    if (a.type === 'fx-break') {
      pitchFx.breakStart = t;
      pitchFx.breakDir = Math.random() < 0.5 ? -1 : 1;
      add(stats.breaks, a.slot);
      S.play('breakdown');
    }
  }

  function pivotFrac() {
    const l = layers[presenter()];
    return l ? [l.pivot[0] / D.UNIT, l.pivot[1] / D.UNIT + (motion.dy || 0)] : [0.5, 0.5];
  }

  function particle(kind, x, y) {
    const a = Math.random() * Math.PI * 2, v = kind === 'spark' ? 0.4 + Math.random() * 0.8 : 0.05 + Math.random() * 0.08;
    pitchFx.particles.push({
      kind, x, y,
      vx: Math.cos(a) * v, vy: kind === 'spark' ? Math.sin(a) * v - 0.3 : -0.15 - Math.random() * 0.1,
      life: 0, max: kind === 'spark' ? 0.5 + Math.random() * 0.4 : 1.4 + Math.random() * 0.6,
      r: kind === 'spark' ? 0.006 : 0.02 + Math.random() * 0.03,
    });
  }

  function bubble(slot, text) {
    if (!fxLayer) return;
    const b = document.createElement('div');
    b.className = 'vyn-bubble';
    b.style.setProperty('--c', color(slot));
    b.style.left = (3 + Math.random() * 75) + '%';
    b.textContent = text;
    fxLayer.appendChild(b);
    setTimeout(() => b.remove(), 2600);
  }

  // ---- TV screens (HTML on top of the canvas; drawings go into small canvases) ----
  function timerHtml() { return phaseEnd ? '<div class="vyn-timer" id="vyn-timer"></div>' : ''; }
  function roundHtml() { return round ? `<div class="vyn-round">Kolo ${round}/${ROUNDS}${S.isMuted() ? ' · 🔇' : ''}</div>` : ''; }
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
          <li>Na mobilu nakreslíte vynález: <b>tělo</b> a <b>mechanismus</b>, který se točí, kývá nebo pumpuje.</li>
          <li>Každý ho nahlas prodá a nakláněním telefonu ho na obrazovce rozpohybuje. Třes, jiskry, porucha!</li>
          <li>Pak každý rozdělí <b>3 žetony</b> mezi cizí vynálezy. Žeton = 1 milion, sázka na vítěze kola vynáší dividendu.</li>
        </ol>
        <div class="vyn-players">${api.slots.filter((s) => s.player?.connected).map((s) => chip(s.slot)).join('') || '<span class="muted">Zatím nikdo</span>'}</div>
        <button class="big-btn" id="vyn-start" ${canStart() ? '' : 'disabled'}>Začít (Enter)</button>
        <div class="vyn-note">${canStart() ? 'Hraje se 3 kola, asi 15–20 minut. M = ztlumit zvuk.' : `Potřebujete 3–4 hráče, teď je vás ${n}.`}</div>`;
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
        <div class="vyn-sub">${big ? 'Přichází zákazník… Na mobilu máte každý tajné omezení za bonus.' : collecting ? 'Čas! Odevzdáváme…' : 'Kreslete vynález na mobilu!'}</div>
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
            ${inv.slogan ? `<div class="vyn-slogan">„${esc(inv.slogan)}“</div>` : ''}
            <div class="vyn-by">vynálezce ${chip(s)}</div>
            <div class="vyn-for">pro: ${customer.emoji} ${esc(customer.name)}</div>
            <div class="vyn-constraint">Omezení: ${esc(constraints[s])}</div>
            <div class="vyn-hint">Prodej to nahlas! Nakláněj telefonem, mechanismus ${D.MOTIONS[inv.motion]}. Ostatní reagují z mobilu.</div>
            ${upcoming.length ? `<div class="vyn-next">Pak: ${upcoming.map((x) => chip(x)).join(' ')}</div>` : '<div class="vyn-next">Poslední předvádění, pak se investuje.</div>'}
          </div>
        </div>`;
    }

    if (phase === 'invest' || phase === 'results') {
      const res = phase === 'results';
      html = `${roundHtml()}${timerHtml()}
        <div class="vyn-head">${res ? (reveal.done ? (winners.length ? 'Zákazník kupuje!' : 'Nikdo nic nekoupil…') : 'Počítáme peníze…') : collecting ? 'Čas! Sbíráme investice…' : 'Investiční rada: rozdělte 3 žetony na mobilu'}</div>
        <div class="vyn-grid">${participants.map((s) => {
          const shown = res && reveal.order.indexOf(s) < reveal.shown;
          const win = res && reveal.done && winners.includes(s);
          const foot = res
            ? (shown ? `<div class="vyn-gain">+${earn[s].tokens} mil.</div>${reveal.done && earn[s].bonus ? '<div class="vyn-bonus">+1 za splněné omezení ✓</div>' : ''}` : '<div class="vyn-gain hidden">?</div>')
            : `<div class="vyn-card-cons">omezení: ${esc(constraints[s])}</div><div class="vyn-status">${invest[s] ? 'investoval ✓' : 'rozhoduje se…'}</div>`;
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
        ${titles.length ? `<div class="vyn-titles">${titles.map((t) => `<div class="vyn-award"><b>${esc(t.title)}</b><span>${esc(t.desc)}</span><div>${t.slots.map((s) => chip(s)).join(' ')}</div></div>`).join('')}</div>` : ''}
        <button class="big-btn" id="vyn-again">Hrát znovu (Enter)</button>`;
    }

    root.innerHTML = html;
    root.querySelector('#vyn-start')?.addEventListener('click', startMatch);
    root.querySelector('#vyn-next')?.addEventListener('click', onTimeout);
    root.querySelector('#vyn-again')?.addEventListener('click', startMatch);
    sizeCanvases();
  }

  function standingsHtml(withRound) {
    const sorted = [...participants].sort((a, b) => (totals[b] || 0) - (totals[a] || 0));
    const detail = (s) => {
      const e = earn[s];
      const parts = [`+${e.tokens}`];
      if (e.bonus) parts.push(`+${e.bonus} omezení`);
      if (e.div) parts.push(`+${e.div} dividenda`);
      return `<span class="muted">${parts.join(' ')}</span>`;
    };
    return `<ol class="vyn-standings">${sorted.map((s) => `<li>${chip(s)}<b>${totals[s] || 0} mil.</b>${withRound ? detail(s) : ''}</li>`).join('')}</ol>`;
  }

  function sizeCanvases() {
    const dpr = window.devicePixelRatio || 1;
    root.querySelectorAll('canvas.vyn-cv').forEach((cv) => {
      cv.width = Math.round(cv.clientWidth * dpr);
      cv.height = Math.round(cv.clientHeight * dpr);
    });
  }

  // Draws one invention card. pose = { angle, dy }; the pitch stage also gets effects.
  function paint(cv, slot, pose, stage = false, t = 0) {
    const l = layers[slot];
    if (!l || !cv.width) return;
    const ctx = cv.getContext('2d');
    const S0 = Math.min(cv.width, cv.height);
    const m = S0 * 0.08;
    const inner = S0 - 2 * m;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
    const opts = { dy: pose.dy || 0 };
    let shake = 0;
    if (stage) {
      shake = Math.min(0.012, (motion.speed || 0) * 0.0012);
      if (t < pitchFx.shakeUntil) shake = 0.03;
      if (pitchFx.breakStart && t - pitchFx.breakStart < BREAK_MS) {
        const f = Math.sin(Math.PI * (t - pitchFx.breakStart) / BREAK_MS);
        opts.mechShift = [0.28 * f * pitchFx.breakDir, 0.35 * f];
        opts.mechRot = 3 * f * pitchFx.breakDir;
        opts.bodyRot = -0.18 * f * pitchFx.breakDir;
      }
    }
    const ox = (cv.width - S0) / 2 + (Math.random() - 0.5) * shake * S0;
    const oy = (cv.height - S0) / 2 + (Math.random() - 0.5) * shake * S0;
    ctx.fillStyle = D.PAPER;
    D.roundRect(ctx, ox + m * 0.4, oy + m * 0.4, S0 - m * 0.8, S0 - m * 0.8, S0 * 0.03);
    ctx.fill();
    D.draw(ctx, l, ox + m, oy + m, inner, pose.angle || 0, opts);
    if (stage) {
      for (const p of pitchFx.particles) {
        const a = 1 - p.life / p.max;
        ctx.globalAlpha = Math.max(0, a) * (p.kind === 'smoke' ? 0.35 : 1);
        ctx.fillStyle = p.kind === 'spark' ? (Math.random() < 0.5 ? '#fde047' : '#fb923c') : '#64748b';
        ctx.beginPath();
        ctx.arc(ox + m + p.x * inner, oy + m + p.y * inner, p.r * inner * (p.kind === 'smoke' ? 1 + p.life : 1), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }

  function updatePitch(dt, t) {
    const inv = inventions[presenter()];
    const fresh = t - motion.last < 500;
    const prevDy = motion.dy, prevAngle = motion.angle;
    D.step(motion, inv.motion, fresh ? motion.x : 0, dt);
    // Sound follows the mechanism: spin hums, swing clicks, pump thumps at each turn.
    if (inv.motion === 'spin') S.setMotor(motion.speed);
    else S.setMotor(0);
    if (inv.motion === 'swing') {
      motion.travel += Math.abs(motion.angle - prevAngle);
      if (motion.travel > 0.3) { motion.travel = 0; S.play('click'); }
    }
    if (inv.motion === 'pump') {
      const d = motion.dy - prevDy;
      const dir = Math.abs(d) < 0.0008 ? motion.dir : Math.sign(d);
      if (dir !== motion.dir && motion.dir !== 0 && Math.abs(motion.dy) > 0.03) S.play('piston');
      motion.dir = dir;
    }
    for (const p of pitchFx.particles) {
      p.life += dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.kind === 'spark') p.vy += 1.5 * dt;
    }
    pitchFx.particles = pitchFx.particles.filter((p) => p.life < p.max);
  }

  return {
    id: 'vynalezci',
    title: 'Vynálezci',
    description: 'Nakresli vynález pro zákazníka s problémem, nahlas ho prodej a vydělej na investicích. 3–4 hráči.',

    start(a) {
      api = a;
      root = document.createElement('div');
      fxLayer = document.createElement('div');
      fxLayer.className = 'vyn-fx';
      api.ui.append(root, fxLayer);
      unlock = () => S.unlock();
      addEventListener('pointerdown', unlock);
      addEventListener('keydown', unlock);
      S.unlock();
      phase = 'intro'; round = 0; participants = []; totals = {};
      setPhase('intro');
    },
    stop() {
      root?.remove(); fxLayer?.remove(); root = fxLayer = null;
      removeEventListener('pointerdown', unlock);
      removeEventListener('keydown', unlock);
      S.stopMotor();
      try { speechSynthesis.cancel(); } catch {}
    },

    onPlayers() {
      for (const s of participants) if (api.slots[s]?.player) names[s] = api.slots[s].player.name;
      if (phase === 'intro' || phase === 'workshop' || phase === 'invest' || phase === 'final') renderUi();
      pushState();
    },

    onSubmit,
    onAction,

    onInput(slot, x) {
      if (phase === 'pitch' && slot === presenter()) { motion.x = x; motion.last = now(); }
    },

    onKey(e) {
      if (e.key === 'm' || e.key === 'M') { S.toggleMute(); renderUi(); return; }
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
          if (lastSecs !== null && secs <= 5 && secs > 0 && (phase === 'workshop' || phase === 'invest') && !collecting) S.play('tick');
          lastSecs = secs;
          timer.textContent = secs;
          timer.classList.toggle('low', secs <= 10);
        }
      }

      if (phase === 'pitch') updatePitch(dt, t);

      if (phase === 'results' && !reveal.done) {
        const shown = Math.min(participants.length, Math.floor((t - reveal.start) / REVEAL_STEP_MS));
        if (shown !== reveal.shown) { reveal.shown = shown; S.play('coin'); renderUi(); }
        if (t - reveal.start > (participants.length + 0.8) * REVEAL_STEP_MS) {
          reveal.done = true;
          phaseEnd = t + SECS.results * 1000;
          if (winners.length) S.play('fanfare');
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
          paint(cv, slot, motion, true, t);
        } else if (cv.dataset.live) {
          // The winner keeps moving.
          const mo = inventions[slot]?.motion;
          paint(cv, slot, mo === 'swing' ? { angle: Math.sin(t / 300) } : mo === 'pump' ? { dy: Math.sin(t / 250) * 0.1 } : { angle: t / 400 });
        } else {
          paint(cv, slot, {});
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

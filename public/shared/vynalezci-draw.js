// Vynálezci drawing format, shared by the phone (where it is drawn) and the PC (where it is shown).
//
// An invention: { name, slogan, motion, body: [stroke], mech: [stroke], pivot: [x, y] | null }
//   body = the fixed part, mech = the moving part. motion: 'spin' (turns around pivot,
//   tilt = speed), 'swing' (swings around pivot, tilt = angle), 'pump' (moves up and down, tilt = height).
// A stroke: { c, p } where c is a colour index (-1 = eraser) and p is a flat list of
// points [x0, y0, x1, y1, ...] in whole numbers 0..1000 on a square canvas.
// Vectors instead of an image: small to send, and the PC redraws them sharp at any size.
window.VYN_DRAW = (() => {
  const UNIT = 1000;
  const COLORS = ['#111827', '#dc2626', '#2563eb', '#16a34a', '#f59e0b'];
  const PEN = 14;     // line width in units
  const ERASER = 60;
  const PAPER = '#fdf8ec';
  const MAX_STROKES = 400;
  const MAX_POINTS = 4000; // numbers per stroke
  const MOTIONS = { spin: 'točí se', swing: 'kývá se', pump: 'pumpuje' };
  const MOTION_KEYS = Object.keys(MOTIONS);

  function widthOf(c, widthScale) { return c < 0 ? ERASER : PEN * widthScale; }

  function setPen(ctx, c, k, widthScale) {
    ctx.globalCompositeOperation = c < 0 ? 'destination-out' : 'source-over';
    ctx.strokeStyle = ctx.fillStyle = c < 0 ? '#000' : (COLORS[c] || COLORS[0]);
    ctx.lineWidth = widthOf(c, widthScale) * k;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }

  // Draws one stroke onto a layer canvas. k = canvas pixels per unit.
  function drawStroke(ctx, s, k, widthScale = 1) {
    const p = s.p;
    if (!p || p.length < 2) return;
    setPen(ctx, s.c, k, widthScale);
    if (p.length < 4) {
      ctx.beginPath();
      ctx.arc(p[0] * k, p[1] * k, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(p[0] * k, p[1] * k);
      for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i] * k, p[i + 1] * k);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  // Draws just the newest piece of a stroke (from point i-1 to point i), for live drawing.
  function drawSegment(ctx, s, k, widthScale = 1) {
    const p = s.p, n = p.length;
    if (n < 4) return drawStroke(ctx, s, k, widthScale);
    setPen(ctx, s.c, k, widthScale);
    ctx.beginPath();
    ctx.moveTo(p[n - 4] * k, p[n - 3] * k);
    ctx.lineTo(p[n - 2] * k, p[n - 1] * k);
    ctx.stroke();
    ctx.globalCompositeOperation = 'source-over';
  }

  function renderLayer(canvas, strokes, widthScale = 1) {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const k = canvas.width / UNIT;
    for (const s of strokes || []) drawStroke(ctx, s, k, widthScale);
  }

  // Where the mechanism turns: the player's pivot, else the middle of what they drew.
  function pivotOf(inv) {
    if (Array.isArray(inv.pivot) && inv.pivot.length === 2) return inv.pivot;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const s of inv.mech || []) {
      if (s.c < 0) continue;
      for (let i = 0; i < s.p.length; i += 2) {
        x0 = Math.min(x0, s.p[i]); x1 = Math.max(x1, s.p[i]);
        y0 = Math.min(y0, s.p[i + 1]); y1 = Math.max(y1, s.p[i + 1]);
      }
    }
    return x0 === Infinity ? [UNIT / 2, UNIT / 2] : [Math.round((x0 + x1) / 2), Math.round((y0 + y1) / 2)];
  }

  function newCanvas(size) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    return c;
  }

  // Pre-renders both layers of an invention at a given pixel size.
  function makeLayers(inv, size, widthScale = 1) {
    const body = newCanvas(size), mech = newCanvas(size);
    renderLayer(body, inv.body, widthScale);
    renderLayer(mech, inv.mech, widthScale);
    return { body, mech, pivot: pivotOf(inv) };
  }

  // Paints an invention into a size×size square at (x, y), mechanism turned by angle.
  // opts: paper, bodyAlpha, mechAlpha, dy (mechanism shift, fraction of size),
  // bodyRot / mechRot / mechShift [dx, dy] (extra transforms for the "porucha" effect).
  function draw(ctx, layers, x, y, size, angle = 0, opts = {}) {
    ctx.save();
    ctx.translate(x, y);
    if (opts.paper) {
      ctx.fillStyle = PAPER;
      roundRect(ctx, 0, 0, size, size, size * 0.04);
      ctx.fill();
    }
    const c = size / 2;
    ctx.save();
    if (opts.bodyRot) { ctx.translate(c, c); ctx.rotate(opts.bodyRot); ctx.translate(-c, -c); }
    if (opts.bodyAlpha !== undefined) ctx.globalAlpha = opts.bodyAlpha;
    ctx.drawImage(layers.body, 0, 0, size, size);
    ctx.restore();
    ctx.globalAlpha = opts.mechAlpha ?? 1;
    const px = layers.pivot[0] / UNIT * size, py = layers.pivot[1] / UNIT * size;
    const sh = opts.mechShift || [0, 0];
    ctx.translate(px + sh[0] * size, py + sh[1] * size + (opts.dy || 0) * size);
    ctx.rotate(angle + (opts.mechRot || 0));
    ctx.translate(-px, -py);
    ctx.drawImage(layers.mech, 0, 0, size, size);
    ctx.restore();
  }

  // Moves the mechanism one frame. m = { angle, omega, dy, speed, ... } is kept by the caller,
  // x = tilt −1..1. Returns nothing; read m.angle / m.dy. m.speed is how fast it moves (for sound).
  function step(m, motion, x, dt) {
    const k = Math.min(1, dt * 6);
    const a0 = m.angle || 0, d0 = m.dy || 0;
    if (motion === 'swing') {
      m.angle = a0 + (x * 1.1 - a0) * k;
      m.dy = 0;
      m.speed = dt ? Math.abs(m.angle - a0) / dt : 0;
    } else if (motion === 'pump') {
      m.dy = d0 + (-x * 0.14 - d0) * k;
      m.angle = 0;
      m.speed = dt ? Math.abs(m.dy - d0) / dt * 8 : 0;
    } else {
      m.omega = (m.omega || 0) + (x * 9 - (m.omega || 0)) * k;
      m.angle = a0 + m.omega * dt;
      m.dy = 0;
      m.speed = Math.abs(m.omega);
    }
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // The PC never trusts what a phone sent: keep only well-formed strokes and short text.
  function sanitize(d) {
    const num = (v) => Math.max(0, Math.min(UNIT, Math.round(Number(v) || 0)));
    const strokes = (a) => (Array.isArray(a) ? a.slice(0, MAX_STROKES) : [])
      .map((s) => {
        const c = Number.isInteger(s?.c) && s.c >= -1 && s.c < COLORS.length ? s.c : 0;
        let p = Array.isArray(s?.p) ? s.p.slice(0, MAX_POINTS).map(num) : [];
        if (p.length % 2) p = p.slice(0, -1);
        return { c, p };
      })
      .filter((s) => s.p.length >= 2);
    const pivot = Array.isArray(d?.pivot) && d.pivot.length === 2 ? d.pivot.map(num) : null;
    const text = (v, n) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);
    return {
      name: text(d?.name, 30), slogan: text(d?.slogan, 60),
      motion: MOTION_KEYS.includes(d?.motion) ? d.motion : 'spin',
      body: strokes(d?.body), mech: strokes(d?.mech), pivot,
    };
  }

  function isEmpty(inv) {
    return !inv || (!(inv.body || []).length && !(inv.mech || []).length);
  }

  return { UNIT, COLORS, PEN, ERASER, PAPER, MOTIONS, MOTION_KEYS, step, drawStroke, drawSegment, renderLayer, pivotOf, makeLayers, draw, roundRect, sanitize, isEmpty };
})();

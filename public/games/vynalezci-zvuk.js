// Vynálezci sounds, synthesised with Web Audio (no files). Only the PC plays sound.
// Browsers allow audio after the first click/key on the page; unlock() is called on those.
window.VYN_SOUND = (() => {
  let ac = null, master = null, noiseBuf = null;
  let muted = false;
  let motor = null; // continuous hum for spinning mechanisms

  function ctx() {
    if (!ac) {
      try {
        ac = new (window.AudioContext || window.webkitAudioContext)();
        master = ac.createGain();
        master.gain.value = 0.45;
        master.connect(ac.destination);
      } catch { return null; }
    }
    if (ac.state === 'suspended') ac.resume().catch(() => {});
    return muted ? null : ac;
  }

  function noise() {
    if (!noiseBuf) {
      noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const s = ac.createBufferSource();
    s.buffer = noiseBuf;
    s.loop = true;
    return s;
  }

  function env(g, t, a, peak, dur) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  }

  function tone(freq, dur, { type = 'sine', vol = 0.3, to = null, delay = 0 } = {}) {
    const c = ctx(); if (!c) return;
    const t = c.currentTime + delay;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    env(g, t, 0.01, vol, dur);
    o.connect(g).connect(master);
    o.start(t); o.stop(t + dur + 0.05);
  }

  function hiss(dur, { vol = 0.3, freq = 1000, q = 1, kind = 'bandpass', delay = 0 } = {}) {
    const c = ctx(); if (!c) return;
    const t = c.currentTime + delay;
    const s = noise(), f = c.createBiquadFilter(), g = c.createGain();
    f.type = kind; f.frequency.value = freq; f.Q.value = q;
    env(g, t, 0.005, vol, dur);
    s.connect(f).connect(g).connect(master);
    s.start(t); s.stop(t + dur + 0.05);
  }

  const fx = {
    click() { tone(1800, 0.03, { type: 'square', vol: 0.12 }); },
    piston() { hiss(0.18, { vol: 0.35, freq: 220, kind: 'lowpass' }); tone(70, 0.15, { vol: 0.3 }); },
    sparks() { for (let i = 0; i < 7; i++) hiss(0.05, { vol: 0.25, freq: 5000 + Math.random() * 3000, q: 4, delay: i * 0.06 + Math.random() * 0.03 }); },
    motor() { tone(55, 1.3, { type: 'sawtooth', vol: 0.18, to: 240 }); tone(58, 1.3, { type: 'sawtooth', vol: 0.12, to: 200, delay: 0.05 }); },
    breakdown() {
      hiss(0.7, { vol: 0.5, freq: 600, kind: 'lowpass' });
      tone(420, 0.8, { type: 'square', vol: 0.12, to: 50 });
      for (let i = 0; i < 4; i++) tone(300 + Math.random() * 900, 0.07, { type: 'triangle', vol: 0.15, delay: 0.2 + i * 0.12 });
    },
    shake() { for (let i = 0; i < 8; i++) hiss(0.04, { vol: 0.3, freq: 900 + Math.random() * 600, q: 3, delay: i * 0.05 }); },
    pop() { tone(500 + Math.random() * 300, 0.09, { vol: 0.15, to: 900 }); },
    coin() { tone(988, 0.1, { type: 'square', vol: 0.08 }); tone(1319, 0.35, { type: 'square', vol: 0.08, delay: 0.09 }); },
    fanfare() { [523, 659, 784, 1047].forEach((f, i) => tone(f, i === 3 ? 0.6 : 0.16, { type: 'triangle', vol: 0.22, delay: i * 0.13 })); },
    tick() { tone(880, 0.05, { type: 'triangle', vol: 0.1 }); },
    ding() { tone(1175, 0.5, { vol: 0.2 }); },
  };

  // Spinning mechanisms hum, pitch following the speed. Call setMotor(speed) every frame, 0 = silent.
  function setMotor(speed) {
    const c = ctx();
    if (!c) { stopMotor(); return; }
    if (!motor) {
      const o = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain();
      o.type = 'sawtooth'; f.type = 'lowpass'; f.frequency.value = 900; g.gain.value = 0;
      o.connect(f).connect(g).connect(master);
      o.start();
      motor = { o, g };
    }
    const t = c.currentTime;
    motor.o.frequency.setTargetAtTime(45 + speed * 16, t, 0.05);
    motor.g.gain.setTargetAtTime(Math.min(0.16, speed * 0.02), t, 0.08);
  }
  function stopMotor() {
    if (!motor) return;
    try { motor.g.gain.setTargetAtTime(0, ac.currentTime, 0.05); motor.o.stop(ac.currentTime + 0.3); } catch {}
    motor = null;
  }

  // The customer reads their problem aloud, with a Czech voice when the browser has one.
  function say(text) {
    if (muted || !window.speechSynthesis) return;
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'cs-CZ';
      const v = speechSynthesis.getVoices().find((x) => /^cs/i.test(x.lang));
      if (v) u.voice = v;
      speechSynthesis.speak(u);
    } catch {}
  }

  function toggleMute() {
    muted = !muted;
    if (muted) { stopMotor(); try { speechSynthesis.cancel(); } catch {} }
    return muted;
  }

  return { unlock: ctx, play: (name) => fx[name]?.(), setMotor, stopMotor, say, toggleMute, isMuted: () => muted };
})();

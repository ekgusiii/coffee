/* Coffee Ritual — static, no build step.
 * Scenes: assets/scenes/N-name.mp4 if present, otherwise procedural canvas.
 * Sounds: assets/sounds/*.mp3 if present, otherwise Web Audio synthesis.
 */
'use strict';

// false: open straight into the scenes with the stage/scrub control bar (production view).
// true:  the finished meditation — start screen, then all five stages play through on their own.
const FINAL_MODE = false;

(() => {
  // ------------------------------------------------------------------ config
  const CONFIG = {
    stages: [
      { key: 'grind', name: 'GRIND', weight: 0.17 },
      { key: 'bloom', name: 'BLOOM', weight: 0.2 },
      { key: 'drip', name: 'DRIP', weight: 0.25 },
      { key: 'swirl', name: 'SWIRL', weight: 0.18 },
      { key: 'serve', name: 'SERVE', weight: 0.2 },
    ],
    scenePath: (i, key) => `assets/scenes/${i + 1}-${key}.mp4`,
    soundPath: (name) => `assets/sounds/${name}.mp3`,
    crossfade: 3, // seconds: zoom + sound crossfade between stages
    introFade: 6, // seconds: first scene brightens from black
    endFade: 6, // seconds: everything darkens at the end
    uiTime: 3000, // ms: tap controls stay visible
    // Bubble pops (BLOOM) and drops (DRIP) are synced to the visuals.
    // Set false if your stage sound files already contain those sounds.
    syncedAccents: true,
    maxPixelRatio: 1.5,
    glPixels: 420000, // pixel budget of the shader scenes (they are upscaled; macro softness is fine)
  };

  // Control-bar mode is on unless FINAL_MODE is true (?dev=1 just opens the same screen).
  const DEV = !FINAL_MODE;
  // debug: ?speed=20 runs the timeline 20x faster
  const SPEED = Math.max(0.1, Number(new URLSearchParams(location.search).get('speed')) || 1);

  // ------------------------------------------------------------------ utils
  const TAU = Math.PI * 2;
  // Scene simulation draws from RNG so dev mode can replay it deterministically.
  let RNG = Math.random;
  const rnd = () => RNG();
  const rand = (a = 1, b) => (b === undefined ? rnd() * a : a + rnd() * (b - a));
  const mrand = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));
  const seeded = (seed) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
  const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);
  const easeIn = (t) => t * t * t;
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (s) => document.querySelector(s);

  const dotCache = new Map();
  function dot(r, g, b) {
    const k = `${r},${g},${b}`;
    let c = dotCache.get(k);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = c.height = 64;
    const x = c.getContext('2d');
    const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, `rgba(${r},${g},${b},1)`);
    gr.addColorStop(0.35, `rgba(${r},${g},${b},0.55)`);
    gr.addColorStop(1, `rgba(${r},${g},${b},0)`);
    x.fillStyle = gr;
    x.fillRect(0, 0, 64, 64);
    dotCache.set(k, c);
    return c;
  }
  function drawDot(c, img, x, y, rad, a) {
    if (a <= 0.003 || rad <= 0) return;
    c.globalAlpha = a > 1 ? 1 : a;
    c.drawImage(img, x - rad, y - rad, rad * 2, rad * 2);
  }
  function drawCover(c, v, W, H, s) {
    const vw = v.videoWidth, vh = v.videoHeight;
    const k = Math.max(W / vw, H / vh) * s;
    const w = vw * k, h = vh * k;
    c.drawImage(v, (W - w) / 2, (H - h) / 2, w, h);
  }

  // ================================================================== WEBGL
  // GRIND and BLOOM are drawn by fragment shaders (shaders.js). If WebGL is missing or a
  // shader fails to build, they fall back to the old canvas drawing.
  const GLV = (() => {
    const o = { ok: false, c: null, gl: null, progs: {} };
    try {
      const src = window.RITUAL_SHADERS;
      if (!src) throw new Error('shaders.js not loaded');
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
      if (!gl) throw new Error('no webgl');
      const sh = (type, code) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, code);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        return s;
      };
      const vs = sh(gl.VERTEX_SHADER, 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}');
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      for (const k of Object.keys(src)) {
        const p = gl.createProgram();
        gl.attachShader(p, vs);
        gl.attachShader(p, sh(gl.FRAGMENT_SHADER, src[k]));
        gl.bindAttribLocation(p, 0, 'a');
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
        const u = {};
        for (const n of ['uRes', 'uT', 'uP', 'uB']) u[n] = gl.getUniformLocation(p, n);
        o.progs[k] = { p, u };
      }
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      c.addEventListener('webglcontextlost', (e) => { e.preventDefault(); o.ok = false; });
      o.c = c;
      o.gl = gl;
      o.ok = true;
    } catch (e) {
      o.ok = false;
      console.warn('[ritual] WebGL scenes off, using canvas fallback:', e && e.message ? e.message : e);
    }
    // Draws one frame into the shared WebGL canvas. Copy it out (drawImage) right away.
    o.draw = (name, W, H, t, p, arr) => {
      const gl = o.gl, pr = o.progs[name];
      if (!pr) { o.ok = false; return; }
      const s = Math.min(1, Math.sqrt(CONFIG.glPixels / (W * H)));
      const gw = Math.max(2, Math.round(W * s)), gh = Math.max(2, Math.round(H * s));
      if (o.c.width !== gw || o.c.height !== gh) { o.c.width = gw; o.c.height = gh; }
      gl.viewport(0, 0, gw, gh);
      gl.useProgram(pr.p);
      gl.uniform2f(pr.u.uRes, gw, gh);
      gl.uniform1f(pr.u.uT, t);
      gl.uniform1f(pr.u.uP, p);
      if (arr && pr.u.uB) gl.uniform4fv(pr.u.uB, arr);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    return o;
  })();

  // ================================================================== AUDIO
  class Sound {
    constructor() {
      this.ctx = null;
      this.raw = {};
      this.buf = {};
      this.fetches = [];
      this.beds = [];
      this.room = null;
      this.vol = 0.8;
    }

    prefetch() {
      const names = { room: 'roomtone', drop: 'drop', pop: 'pop' };
      CONFIG.stages.forEach((s, i) => { names['s' + i] = `${i + 1}-${s.key}`; });
      for (const [k, name] of Object.entries(names)) {
        this.fetches.push(
          fetch(CONFIG.soundPath(name))
            .then((r) => {
              if (!r.ok) return null;
              if ((r.headers.get('content-type') || '').includes('text/html')) return null;
              return r.arrayBuffer();
            })
            .then((ab) => { if (ab && ab.byteLength > 512) this.raw[k] = ab; })
            .catch(() => {})
        );
      }
    }

    // must run inside a user gesture
    unlock() {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* noop */ }
      if (!this.ctx) {
        this.ctx = new AC();
        this.build();
      }
      if (this.ctx.state !== 'running') this.ctx.resume();
    }

    build() {
      const c = this.ctx;
      this.master = c.createGain();
      this.master.gain.value = this.vol;
      const comp = c.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.ratio.value = 3;
      comp.attack.value = 0.01;
      comp.release.value = 0.4;
      this.master.connect(comp).connect(c.destination);

      this.bus = c.createGain();
      this.bus.connect(this.master);

      this.verbIn = c.createGain();
      const verb = c.createConvolver();
      verb.buffer = this.impulse(2.8);
      const verbOut = c.createGain();
      verbOut.gain.value = 0.55;
      this.verbIn.connect(verb).connect(verbOut).connect(this.bus);

      this.white = this.noiseBuffer(false);
      this.brown = this.noiseBuffer(true);
      this.canPan = typeof c.createStereoPanner === 'function';
    }

    noiseBuffer(brown) {
      const c = this.ctx, len = c.sampleRate * 4;
      const b = c.createBuffer(2, len, c.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = b.getChannelData(ch);
        let last = 0;
        for (let i = 0; i < len; i++) {
          const w = Math.random() * 2 - 1;
          if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
        }
      }
      return b;
    }

    impulse(sec) {
      const c = this.ctx, len = Math.floor(c.sampleRate * sec);
      const b = c.createBuffer(2, len, c.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = b.getChannelData(ch);
        for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
      }
      return b;
    }

    async decode(timeoutMs) {
      if (!this.ctx) return;
      await Promise.race([Promise.all(this.fetches), wait(timeoutMs)]);
      const jobs = Object.keys(this.raw).map((k) => {
        const ab = this.raw[k];
        delete this.raw[k];
        return new Promise((res) => {
          try {
            this.ctx.decodeAudioData(ab, (b) => { this.buf[k] = b; res(); }, () => res());
          } catch (e) { res(); }
        });
      });
      await Promise.race([Promise.all(jobs), wait(timeoutMs)]);
    }

    ramp(param, v, sec) {
      const t = this.ctx.currentTime;
      param.cancelScheduledValues(t);
      param.setValueAtTime(param.value, t);
      param.linearRampToValueAtTime(v, t + Math.max(0.01, sec));
    }

    noise(buf) {
      const s = this.ctx.createBufferSource();
      s.buffer = buf;
      s.loop = true;
      s.start(0, mrand(buf.duration));
      return s;
    }

    loopFile(buf, dest, offset = 0) {
      const s = this.ctx.createBufferSource();
      s.buffer = buf;
      s.loop = true;
      s.connect(dest);
      s.start(0, offset % buf.duration);
      return s;
    }

    filter(type, freq, q = 0.7) {
      const f = this.ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      return f;
    }

    gain(v) { const g = this.ctx.createGain(); g.gain.value = v; return g; }

    lfo(freq, depth, target) {
      const o = this.ctx.createOscillator();
      o.frequency.value = freq;
      const g = this.gain(depth);
      o.connect(g).connect(target);
      o.start();
      return o;
    }

    panTo(pan, dest) {
      if (!this.canPan) return dest;
      const p = this.ctx.createStereoPanner();
      p.pan.value = clamp(pan, -1, 1);
      p.connect(dest);
      return p;
    }

    // ---- room tone
    startRoom() {
      if (!this.ctx) return;
      this.stopRoom(0.1);
      const g = this.gain(0);
      g.connect(this.bus);
      const srcs = [];
      if (this.buf.room) srcs.push(this.loopFile(this.buf.room, g));
      else {
        const n = this.noise(this.brown);
        n.connect(this.filter('lowpass', 360)).connect(this.gain(0.32)).connect(g);
        const air = this.noise(this.white);
        air.connect(this.filter('bandpass', 900, 0.4)).connect(this.gain(0.004)).connect(g);
        srcs.push(n, air);
      }
      this.ramp(g.gain, 1, 4);
      this.room = { g, srcs };
    }
    stopRoom(sec) {
      const r = this.room;
      if (!r) return;
      this.room = null;
      this.ramp(r.g.gain, 0, sec);
      setTimeout(() => { r.srcs.forEach((s) => { try { s.stop(); } catch (e) { /* */ } }); r.g.disconnect(); }, sec * 1000 + 300);
    }

    // ---- stage beds
    startBed(i, fade, offset = 0) {
      if (!this.ctx) return;
      const out = this.gain(0);
      out.connect(this.bus);
      const bed = { i, out, srcs: [], acc: 0, tick: 0, update: null, file: false };
      const file = this.buf['s' + i];
      if (file) { bed.file = true; bed.srcs.push(this.loopFile(file, out, offset)); }
      else this.procs[i].call(this, bed);
      this.beds[i] = bed;
      this.ramp(out.gain, 1, fade);
    }
    stopBed(i, fade) {
      const b = this.beds[i];
      if (!b) return;
      this.beds[i] = null;
      this.ramp(b.out.gain, 0, fade);
      setTimeout(() => {
        b.srcs.forEach((s) => { try { s.stop(); } catch (e) { /* */ } });
        b.out.disconnect();
      }, fade * 1000 + 500);
    }
    // dev mode: make stage i sound like it does at local time t (progress p)
    devBed(i, p, t, hard) {
      if (!this.ctx) return;
      this.beds.forEach((b, j) => { if (b && j !== i) this.stopBed(j, 0.15); });
      let b = this.beds[i];
      if (b && b.file && hard) { this.stopBed(i, 0.12); b = null; }
      if (!b) { this.startBed(i, 0.15, t); b = this.beds[i]; }
      if (b && b.update) { b.tick = 10; b.acc = 0; b.update(p, 0, 1); }
    }
    update(dt, p, i, speed) {
      for (const b of this.beds) if (b && b.update) b.update(b.i === i ? p : 1, dt, speed);
    }

    click(dest, vol, freq, delay = 0) {
      const c = this.ctx, t = c.currentTime + delay;
      const s = c.createBufferSource();
      s.buffer = this.white;
      const dur = mrand(0.005, 0.02);
      const g = this.gain(0);
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
      s.connect(this.filter('highpass', freq, 0.8)).connect(g).connect(dest);
      s.start(t, mrand(3));
      s.stop(t + dur + 0.02);
    }

    get procs() {
      return [this.procGrind, this.procBloom, this.procDrip, this.procSwirl, this.procServe];
    }

    procGrind(bed) {
      const o = bed.out;
      const n1 = this.noise(this.white);
      const g1 = this.gain(0.09);
      n1.connect(this.filter('bandpass', 2300, 0.9)).connect(g1).connect(o);
      const l1 = this.lfo(1.6, 0.045, g1.gain);
      const n2 = this.noise(this.brown);
      const g2 = this.gain(0.22);
      n2.connect(this.filter('bandpass', 480, 0.7)).connect(g2).connect(o);
      const l2 = this.lfo(0.8, 0.12, g2.gain);
      bed.srcs.push(n1, n2, l1, l2);
      const pan = this.panTo(0, o);
      bed.update = (p, dt, sp) => {
        bed.acc += dt * lerp(36, 8, p) * sp;
        let n = 0;
        while (bed.acc > 1 && n++ < 8) {
          bed.acc -= 1;
          if (this.canPan) pan.pan.value = mrand(-0.6, 0.6);
          this.click(pan, mrand(0.03, 0.15) * (1 - 0.5 * p), mrand(2500, 6500), mrand(0.03));
        }
        if ((bed.tick += dt) > 0.25) {
          bed.tick = 0;
          const t = this.ctx.currentTime, k = 1 - 0.5 * p;
          g1.gain.setTargetAtTime(0.09 * k, t, 0.5);
          g2.gain.setTargetAtTime(0.22 * k, t, 0.5);
          l1.frequency.setTargetAtTime(1.6 * (1 - 0.45 * p), t, 0.5);
        }
      };
    }

    procBloom(bed) {
      const o = bed.out;
      const n = this.noise(this.white);
      const g = this.gain(0.012);
      n.connect(this.filter('highpass', 5200)).connect(g).connect(o);
      const b = this.noise(this.brown);
      b.connect(this.filter('lowpass', 260)).connect(this.gain(0.12)).connect(o);
      bed.srcs.push(n, b);
      bed.update = (p, dt, sp) => {
        bed.acc += dt * lerp(9, 2, p) * sp;
        while (bed.acc > 1) { bed.acc -= 1; this.click(o, mrand(0.006, 0.03), mrand(4000, 9000), mrand(0.05)); }
      };
    }

    procDrip(bed) {
      const b = this.noise(this.brown);
      b.connect(this.filter('lowpass', 220)).connect(this.gain(0.16)).connect(bed.out);
      bed.srcs.push(b);
    }

    procSwirl(bed) {
      const o = bed.out;
      const out = this.panTo(0, o);
      const n = this.noise(this.brown);
      const lp = this.filter('lowpass', 520, 1.2);
      const g = this.gain(0.4);
      n.connect(lp).connect(g).connect(out);
      const l1 = this.lfo(0.06, 280, lp.frequency);
      const w = this.noise(this.white);
      const bp = this.filter('bandpass', 1300, 2.5);
      const g2 = this.gain(0.012);
      w.connect(bp).connect(g2).connect(out);
      const l2 = this.lfo(0.09, 450, bp.frequency);
      bed.srcs.push(n, w, l1, l2);
      if (this.canPan) bed.srcs.push(this.lfo(0.045, 0.5, out.pan));
      bed.update = (p, dt) => {
        if ((bed.tick += dt) > 0.3) {
          bed.tick = 0;
          const t = this.ctx.currentTime, k = 1 - 0.5 * p;
          g.gain.setTargetAtTime(0.4 * k, t, 0.6);
          g2.gain.setTargetAtTime(0.012 * k, t, 0.6);
        }
      };
    }

    procServe(bed) {
      const o = bed.out;
      const w = this.noise(this.white);
      const bp = this.filter('bandpass', 380, 5);
      const g = this.gain(0.16);
      w.connect(bp).connect(g).connect(o);
      const b = this.noise(this.brown);
      const gb = this.gain(0.22);
      b.connect(this.filter('lowpass', 600)).connect(gb).connect(o);
      bed.srcs.push(w, b);
      bed.update = (p, dt) => {
        if ((bed.tick += dt) > 0.2) {
          bed.tick = 0;
          const t = this.ctx.currentTime, pour = 1 - smooth(0.4, 0.58, p);
          // the vessel's resonance rises as it fills
          bp.frequency.setTargetAtTime(lerp(380, 1150, clamp(p / 0.56)), t, 0.4);
          g.gain.setTargetAtTime(0.16 * pour, t, 0.5);
          gb.gain.setTargetAtTime(0.2 * pour + 0.03, t, 0.8);
        }
      };
    }

    // ---- accents synced to visuals
    accent(kind, stage, nx, vol) {
      const c = this.ctx;
      if (!c || c.state !== 'running' || !CONFIG.syncedAccents) return;
      const bed = this.beds[stage];
      const dest = this.panTo((nx - 0.5) * 1.2, bed ? bed.out : this.bus);
      const t = c.currentTime + 0.005;
      const send = this.gain(kind === 'drop' ? 0.55 : 0.3);
      send.connect(this.verbIn);
      setTimeout(() => send.disconnect(), 4000);
      const file = this.buf[kind];
      if (file) {
        const s = c.createBufferSource();
        s.buffer = file;
        s.playbackRate.value = mrand(0.92, 1.08);
        const g = this.gain(vol);
        s.connect(g);
        g.connect(dest);
        g.connect(send);
        s.start(t);
        return;
      }
      if (kind === 'drop') {
        const f = mrand(850, 1350);
        const o = c.createOscillator();
        o.frequency.setValueAtTime(f * 0.5, t);
        o.frequency.exponentialRampToValueAtTime(f, t + 0.045);
        o.frequency.exponentialRampToValueAtTime(f * 1.08, t + 0.22);
        const g = this.gain(0.0001);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.3 * vol, t + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0005, t + 0.3);
        o.connect(g);
        g.connect(dest);
        g.connect(send);
        o.start(t);
        o.stop(t + 0.35);
        const th = c.createOscillator();
        th.frequency.setValueAtTime(150, t);
        th.frequency.exponentialRampToValueAtTime(70, t + 0.09);
        const tg = this.gain(0.0001);
        tg.gain.setValueAtTime(0.0001, t);
        tg.gain.exponentialRampToValueAtTime(0.09 * vol, t + 0.004);
        tg.gain.exponentialRampToValueAtTime(0.0005, t + 0.1);
        th.connect(tg).connect(dest);
        th.start(t);
        th.stop(t + 0.12);
      } else {
        const f = lerp(1500, 520, vol) * mrand(0.9, 1.1);
        const o = c.createOscillator();
        o.frequency.setValueAtTime(f * 0.8, t);
        o.frequency.exponentialRampToValueAtTime(f * 1.7, t + 0.03);
        const g = this.gain(0.0001);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.05 + 0.07 * vol, t + 0.003);
        g.gain.exponentialRampToValueAtTime(0.0005, t + 0.07);
        o.connect(g);
        g.connect(dest);
        g.connect(send);
        o.start(t);
        o.stop(t + 0.1);
        this.click(dest, 0.04 * vol, 3000);
      }
    }

    setVolume(v) {
      this.vol = v;
      if (this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
    }
    fadeOutAll(sec) { if (this.ctx) this.ramp(this.bus.gain, 0, sec); }
    reset() {
      if (!this.ctx) return;
      this.beds.forEach((b, i) => b && this.stopBed(i, 0.2));
      this.stopRoom(0.2);
      this.ramp(this.bus.gain, 1, 0.3);
    }
    pause(v) {
      if (!this.ctx) return;
      if (v) this.ctx.suspend(); else this.ctx.resume();
    }
  }

  // ================================================================= SCENES
  const DOT = {
    grind: () => dot(70, 62, 58),
    spec: () => dot(255, 244, 230),
    warm: () => dot(240, 165, 85),
    amber: () => dot(230, 150, 70),
    cream: () => dot(245, 215, 175),
    steam: () => dot(255, 236, 214),
    dark: () => dot(6, 3, 2),
  };

  class Scene {
    constructor(i) {
      this.i = i;
      this.layer = document.createElement('canvas');
      this.c = this.layer.getContext('2d');
      this.video = null;
      this.fx = [];
      this.touches = new Map();
      this.t = 0;
      this.p = 0;
      this.sfx = () => {};
    }
    resize(W, H) {
      this.W = W;
      this.H = H;
      this.u = Math.min(W, H) / 400;
      this.layer.width = W;
      this.layer.height = H;
      this.init();
    }
    reset() { this.fx = []; this.touches.clear(); this.t = 0; this.p = 0; this.init(); }
    hasVideo() { const v = this.video; return !!(v && v.readyState >= 2 && v.videoWidth > 0); }
    update(dt, env) {
      const sdt = dt * env.speed;
      this.t += sdt;
      this.p = env.p;
      this.step(sdt, dt);
      this.stepFx(sdt);
      if (this.video && !this.video.paused) {
        try { this.video.playbackRate = lerp(1, 0.75, env.p) * lerp(1, 0.85, 1 - env.speed); } catch (e) { /* */ }
      }
    }
    render(cam) {
      const c = this.c, W = this.W, H = this.H;
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalAlpha = 1;
      c.globalCompositeOperation = 'source-over';
      if (this.hasVideo()) {
        c.fillStyle = '#000';
        c.fillRect(0, 0, W, H);
        drawCover(c, this.video, W, H, Math.max(1, cam));
      } else {
        this.bg(c);
        c.save();
        this.cam(c, cam);
        this.world(c);
        c.restore();
      }
      c.save();
      this.cam(c, cam);
      this.drawFx(c);
      c.restore();
      c.globalAlpha = 1;
      c.globalCompositeOperation = 'source-over';
      return this.layer;
    }
    cam(c, s) { c.translate(this.W / 2, this.H / 2); c.scale(s, s); c.translate(-this.W / 2, -this.H / 2); }
    toWorld(x, y, s) { return [(x - this.W / 2) / s + this.W / 2, (y - this.H / 2) / s + this.H / 2]; }
    touch(x, y, type, id) {
      if (type === 'up') this.touches.delete(id); else this.touches.set(id, { x, y });
      this.onTouch(x, y, type);
    }
    init() {}
    step() {}
    stepFx() {}
    bg() {}
    world() {}
    drawFx() {}
    onTouch() {}
  }

  // ---------------------------------------------------------------- 1 GRIND
  class Grind extends Scene {
    init() {
      const { W, H, u } = this;
      const n = Math.round(clamp((W * H) / 3200, 110, 320));
      this.ps = [];
      for (let k = 0; k < n; k++) {
        const z = Math.pow(rnd(), 0.7) * 0.85 + 0.15;
        const v = 5 + ((rnd() * 3) | 0);
        const pts = [];
        for (let j = 0; j < v; j++) pts.push(rand(0.55, 1));
        const vr = rand(-0.7, 0.7);
        this.ps.push({ x: rand(W), y: rand(H), z, s: u * (1.4 + z * z * 11) * rand(0.6, 1.4), rot: rand(TAU), vr, vr0: vr, vx: 0, vy: 0, pts, k: rnd(), o: rnd(), a: 1 });
      }
      this.ps.sort((a, b) => a.z - b.z);
      this.burr = 0;
      let g = this.c.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, '#070a10');
      g.addColorStop(1, '#020304');
      this.g1 = g;
      g = this.c.createRadialGradient(W * 0.18, H * 0.12, 0, W * 0.18, H * 0.12, Math.max(W, H) * 0.8);
      g.addColorStop(0, 'rgba(120,150,185,0.16)');
      g.addColorStop(1, 'rgba(120,150,185,0)');
      this.g2 = g;
    }
    step(dt) {
      const { W, H, u, t, p } = this;
      this.burr += dt * 0.05;
      const keep = 1 - 0.45 * p;
      const f = Math.min(1, dt * 1.2);
      for (const q of this.ps) {
        const tvy = u * (10 + 42 * q.z);
        const tvx = Math.sin(t * 0.35 + q.y * 0.003 + q.k * 6) * u * 7 * q.z;
        q.vx += (tvx - q.vx) * f;
        q.vy += (tvy - q.vy) * f;
        q.vr += (q.vr0 - q.vr) * Math.min(1, dt * 0.8);
        q.x += q.vx * dt;
        q.y += q.vy * dt;
        q.rot += q.vr * dt;
        const m = q.s * 3;
        if (q.y > H + m) { q.y = -m; q.x = rand(W); } else if (q.y < -m * 3) q.y = H + m;
        if (q.x < -m) q.x += W + 2 * m; else if (q.x > W + m) q.x -= W + 2 * m;
        q.a = clamp((keep - q.o) * 8);
      }
    }
    bg(c) {
      c.fillStyle = this.g1;
      c.fillRect(0, 0, this.W, this.H);
      c.fillStyle = this.g2;
      c.fillRect(0, 0, this.W, this.H);
    }
    poly(c, q, ox, oy) {
      const n = q.pts.length;
      c.beginPath();
      for (let j = 0; j < n; j++) {
        const a = q.rot + (j / n) * TAU, r = q.s * q.pts[j];
        const x = q.x + ox + Math.cos(a) * r, y = q.y + oy + Math.sin(a) * r;
        if (j) c.lineTo(x, y); else c.moveTo(x, y);
      }
      c.closePath();
    }
    world(c) {
      const { W, H, u } = this;
      // a fragment of the burr, far out of focus at the bottom edge
      const cx = W / 2, cy = H * 1.24, R = Math.max(W, H) * 0.5, n = 40, th = u * 16;
      c.fillStyle = '#030405';
      c.beginPath();
      c.arc(cx, cy, R, 0, TAU);
      c.fill();
      c.beginPath();
      for (let j = 0; j < n; j++) {
        const a = this.burr + (j * TAU) / n;
        const pt = (ang, r) => [cx + Math.cos(ang) * r, cy + Math.sin(ang) * r];
        const p1 = pt(a - 0.055, R - 2), p2 = pt(a - 0.02, R + th), p3 = pt(a + 0.035, R + th * 0.9), p4 = pt(a + 0.055, R - 2);
        c.moveTo(p1[0], p1[1]);
        c.lineTo(p2[0], p2[1]);
        c.lineTo(p3[0], p3[1]);
        c.lineTo(p4[0], p4[1]);
        c.closePath();
      }
      c.fillStyle = '#0b0d11';
      c.fill();
      c.lineWidth = u * 0.6;
      c.strokeStyle = 'rgba(150,175,205,0.16)';
      c.stroke();

      const bokeh = DOT.grind();
      for (const q of this.ps) {
        if (q.a <= 0) continue;
        if (q.z > 0.9) { drawDot(c, bokeh, q.x, q.y, q.s * 2.4, 0.22 * q.a); continue; }
        c.globalAlpha = q.a * (0.3 + 0.7 * q.z);
        this.poly(c, q, -q.s * 0.16, -q.s * 0.16);
        c.fillStyle = `rgba(150,172,198,${(0.22 + 0.35 * q.z).toFixed(2)})`;
        c.fill();
        this.poly(c, q, 0, 0);
        const L = 16 + q.k * 22;
        c.fillStyle = `rgb(${(L + 10) | 0},${L | 0},${(L - 6) | 0})`;
        c.fill();
      }
      c.globalAlpha = 1;
    }
    onTouch(x, y, type) {
      if (type === 'up') return;
      const u = this.u, down = type === 'down';
      const R = u * (down ? 75 : 45), P = u * (down ? 320 : 110);
      for (const q of this.ps) {
        const dx = q.x - x, dy = q.y - y, d2 = dx * dx + dy * dy;
        if (d2 > R * R) continue;
        const d = Math.sqrt(d2) || 1, f = 1 - d / R;
        q.vx += (dx / d) * P * f * (0.5 + q.z);
        q.vy += (dy / d) * P * f * (0.5 + q.z);
        q.vr += rand(-1, 1) * 6 * f;
      }
      const n = down ? 16 : rnd() < 0.5 ? 2 : 0;
      for (let k = 0; k < n; k++) {
        const a = rand(TAU), sp = rand(0.3, 1) * u * (down ? 240 : 110);
        this.fx.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1, dur: rand(0.6, 1.4), s: u * rand(0.6, 2), rot: rand(TAU) });
      }
    }
    stepFx(dt) {
      const u = this.u;
      for (const f of this.fx) {
        const k = 1 - Math.min(1, dt * 2.2);
        f.vx *= k;
        f.vy = f.vy * k + u * 50 * dt;
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        f.rot += dt * 3;
        f.life -= dt / f.dur;
      }
      this.fx = this.fx.filter((f) => f.life > 0);
    }
    drawFx(c) {
      c.fillStyle = '#7d7268';
      for (const f of this.fx) {
        c.globalAlpha = f.life * 0.8;
        c.save();
        c.translate(f.x, f.y);
        c.rotate(f.rot);
        c.fillRect(-f.s / 2, -f.s * 0.35, f.s, f.s * 0.7);
        c.restore();
      }
    }
  }

  // ---------------------------------------------------------------- 2 BLOOM
  class Bloom extends Scene {
    init() {
      const { W, H } = this;
      if (!this.tex || this.texW !== W || this.texH !== H) this.buildTex();
      const g = this.c.createRadialGradient(W * 0.32, H * 0.28, 0, W * 0.32, H * 0.28, Math.max(W, H) * 0.7);
      g.addColorStop(0, 'rgba(190,150,120,0.11)');
      g.addColorStop(1, 'rgba(190,150,120,0)');
      this.light = g;
      this.bubs = [];
      this.acc = 0;
      for (let k = 0; k < 6; k++) this.spawn();
    }
    buildTex() {
      const { W, H, u } = this;
      const rand = mrand;
      this.texW = W;
      this.texH = H;
      const tw = Math.ceil(W * 1.2), th = Math.ceil(H * 1.2);
      const t = document.createElement('canvas');
      t.width = tw;
      t.height = th;
      const x = t.getContext('2d');
      x.fillStyle = '#140d09';
      x.fillRect(0, 0, tw, th);
      const mott = dot(72, 50, 36);
      for (let k = 0; k < 60; k++) drawDot(x, mott, rand(tw), rand(th), u * rand(30, 90), rand(0.05, 0.18));
      x.globalAlpha = 1;
      const n = Math.round((tw * th) / 90);
      for (let k = 0; k < n; k++) {
        x.fillStyle = Math.random() < 0.7
          ? `rgba(8,5,3,${rand(0.3, 0.8).toFixed(2)})`
          : `rgba(${(110 + rand(60)) | 0},${(80 + rand(40)) | 0},${(60 + rand(30)) | 0},${rand(0.15, 0.5).toFixed(2)})`;
        const s = u * rand(0.4, 1.6);
        x.fillRect(rand(tw), rand(th), s, s);
      }
      const v = x.createRadialGradient(tw / 2, th / 2, Math.min(tw, th) * 0.2, tw / 2, th / 2, Math.max(tw, th) * 0.6);
      v.addColorStop(0, 'rgba(0,0,0,0)');
      v.addColorStop(1, 'rgba(0,0,0,0.7)');
      x.fillStyle = v;
      x.fillRect(0, 0, tw, th);
      this.tex = t;
    }
    spawn(x, y, rm, dur) {
      const { W, H, u } = this;
      if (x === undefined) {
        if (this.bubs.length && rnd() < 0.55) {
          const b = this.bubs[(rnd() * this.bubs.length) | 0];
          const a = rand(TAU), d = b.rm * rand(1.1, 2.3);
          x = b.x + Math.cos(a) * d;
          y = b.y + Math.sin(a) * d;
        } else {
          x = rand(W * 0.08, W * 0.92);
          y = rand(H * 0.08, H * 0.92);
        }
      }
      rm = rm || u * (rnd() < 0.15 ? rand(10, 18) : rand(2.5, 9));
      this.bubs.push({ x, y, rm, r: 0, life: 0, dur: dur || rand(2.2, 6), ph: rand(TAU) });
    }
    pop(b, sound = true) {
      const u = this.u;
      this.fx.push({ kind: 'ring', x: b.x, y: b.y, r0: Math.max(b.r, u), life: 0 });
      const n = 2 + ((b.rm / u / 4) | 0);
      for (let k = 0; k < n; k++) {
        const a = rand(TAU), sp = u * rand(20, 60);
        this.fx.push({ kind: 'spray', x: b.x + Math.cos(a) * b.r, y: b.y + Math.sin(a) * b.r, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0 });
      }
      if (sound) this.sfx('pop', b.x / this.W, clamp(b.rm / (u * 16)));
    }
    step(dt) {
      this.acc += dt * lerp(4.2, 0.7, this.p);
      while (this.acc > 1) { this.acc -= 1; if (this.bubs.length < 70) this.spawn(); }
      const keep = [];
      for (const b of this.bubs) {
        b.life += dt;
        b.r = b.rm * easeOut(Math.min(1, b.life / (b.dur * 0.7))) * (1 + 0.03 * Math.sin(b.life * 3 + b.ph));
        if (b.life >= b.dur) this.pop(b); else keep.push(b);
      }
      this.bubs = keep;
    }
    bg(c) { c.fillStyle = '#0d0806'; c.fillRect(0, 0, this.W, this.H); }
    world(c) {
      const { W, H, u, tex } = this;
      const s = 1 + 0.05 * easeOut(this.p) + 0.012 * Math.sin(this.t * 0.5);
      const w = (tex.width * s) / 1.1, h = (tex.height * s) / 1.1;
      c.drawImage(tex, (W - w) / 2, (H - h) / 2, w, h);
      c.fillStyle = this.light;
      c.fillRect(0, 0, W, H);
      const spec = DOT.spec(), warm = DOT.warm();
      c.lineWidth = Math.max(1, u * 0.5);
      c.strokeStyle = 'rgba(205,170,140,0.32)';
      c.fillStyle = 'rgba(20,12,8,0.55)';
      for (const b of this.bubs) {
        c.globalAlpha = 1;
        c.beginPath();
        c.arc(b.x, b.y, b.r, 0, TAU);
        c.fill();
        c.stroke();
        drawDot(c, warm, b.x + b.r * 0.25, b.y + b.r * 0.45, b.r * 0.5, 0.16);
        drawDot(c, spec, b.x - b.r * 0.38, b.y - b.r * 0.42, b.r * 0.42, 0.75);
      }
      c.globalAlpha = 1;
    }
    stepFx(dt) {
      for (const f of this.fx) {
        if (f.kind === 'ring') f.life += dt / 0.4;
        else {
          f.life += dt / 0.5;
          f.vx *= 1 - Math.min(1, dt * 3);
          f.vy *= 1 - Math.min(1, dt * 3);
          f.x += f.vx * dt;
          f.y += f.vy * dt;
        }
      }
      this.fx = this.fx.filter((f) => f.life < 1);
    }
    drawFx(c) {
      const u = this.u, cream = DOT.cream();
      c.lineWidth = Math.max(1, u * 0.7);
      for (const f of this.fx) {
        if (f.kind === 'ring') {
          c.globalAlpha = 0.5 * (1 - f.life);
          c.strokeStyle = 'rgb(225,195,165)';
          c.beginPath();
          c.arc(f.x, f.y, f.r0 * (1 + 1.3 * easeOut(f.life)), 0, TAU);
          c.stroke();
        } else drawDot(c, cream, f.x, f.y, u * 1.4, 0.6 * (1 - f.life));
      }
      c.globalAlpha = 1;
    }
    onTouch(x, y, type) {
      if (type === 'up') return;
      const u = this.u, R = u * 45;
      let sounds = 0;
      if (type === 'down') {
        this.bubs = this.bubs.filter((b) => {
          const hit = Math.hypot(b.x - x, b.y - y) < R + b.r;
          if (hit) this.pop(b, sounds++ < 3);
          return !hit;
        });
        for (let k = 0; k < 4; k++) this.spawn(x + rand(-1, 1) * u * 10, y + rand(-1, 1) * u * 10, u * rand(1.5, 4), rand(0.25, 0.7));
      } else if (rnd() < 0.3) {
        this.spawn(x + rand(-1, 1) * u * 6, y + rand(-1, 1) * u * 6, u * rand(1.5, 3.5), rand(0.2, 0.5));
      }
    }
  }

  // ----------------------------------------------------------------- 3 DRIP
  class Drip extends Scene {
    init() {
      const { W, H, u } = this;
      this.cx = W / 2;
      this.tipY = H * 0.17;
      this.Sy = H * 0.73;
      this.R = u * 20;
      this.g = u * 1600;
      this.bokeh = [];
      for (let k = 0; k < 9; k++) this.bokeh.push({ x: rand(W), y: rand(H * 0.05, H * 0.65), r: u * rand(25, 70), a: rand(0.05, 0.16), ph: rand(TAU) });
      this.ripples = [];
      this.drop = { phase: 'grow', t: 0, dur: 1.4, y: 0, v: 0 };
      this.lastMove = 0;
      const c = this.c;
      let g = c.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, '#0b0806');
      g.addColorStop(0.6, '#140c06');
      g.addColorStop(1, '#0a0603');
      this.gBg = g;
      g = c.createLinearGradient(0, this.Sy, 0, H);
      g.addColorStop(0, 'rgba(26,15,7,0.96)');
      g.addColorStop(1, 'rgba(6,3,2,1)');
      this.gSurf = g;
      g = c.createLinearGradient(0, this.Sy - u * 3, 0, this.Sy + u * 8);
      g.addColorStop(0, 'rgba(225,155,85,0)');
      g.addColorStop(0.3, 'rgba(225,155,85,0.3)');
      g.addColorStop(1, 'rgba(225,155,85,0)');
      this.gLine = g;
    }
    interval() {
      // spacing widens through the stage, ending at 4–6 s
      const p = this.p;
      return lerp(1.8, 5, p) + rand(-1, 1) * lerp(0.3, 1, p);
    }
    hang(f) {
      const R = this.R;
      const r = R * (0.3 + 0.7 * Math.pow(f, 1.5));
      const neck = R * (0.15 + 1.0 * Math.pow(f, 3));
      return { r, cy: this.tipY + neck + r };
    }
    step(dt, rdt) {
      const d = this.drop, u = this.u;
      d.t += rdt;
      if (d.phase === 'grow') {
        if (d.t >= d.dur) {
          d.phase = 'fall';
          d.y = this.hang(1).cy;
          d.v = 0;
          d.t = 0;
        }
      } else {
        d.v += this.g * rdt;
        d.y += d.v * rdt;
        if (d.y >= this.Sy) {
          this.impact();
          const fall = Math.sqrt((2 * (this.Sy - this.hang(1).cy)) / this.g);
          d.phase = 'grow';
          d.t = 0;
          d.dur = Math.max(0.8, this.interval() - fall);
        }
      }
      for (const r of this.ripples) {
        if (r.delay > 0) { r.delay -= rdt; continue; }
        r.r += r.sp * rdt;
        r.a = 1 - r.r / r.max;
      }
      this.ripples = this.ripples.filter((r) => r.delay > 0 || r.a > 0);
      for (const b of this.bokeh) b.x += Math.sin(this.t * 0.1 + b.ph) * u * 2 * dt;
    }
    impact() {
      const { cx, Sy, u } = this;
      for (let k = 0; k < 3; k++) this.ripples.push({ x: cx, y: Sy + u * 4, r: u * 3, sp: u * (62 - k * 8), max: u * (190 - k * 30), delay: k * 0.14, a: 1, k: 1 });
      for (let k = 0; k < 6; k++) this.fx.push({ x: cx + rand(-1, 1) * u * 4, y: Sy, vx: rand(-1, 1) * u * 60, vy: -u * rand(80, 170), life: 1, s: u * rand(1.5, 3.5) });
      this.sfx('drop', 0.5, 1);
    }
    bg(c) { c.fillStyle = this.gBg; c.fillRect(0, 0, this.W, this.H); }
    dropShape(c, x, cy, r, neckTop) {
      const u = this.u;
      c.beginPath();
      if (neckTop !== undefined) {
        c.moveTo(x - u * 5, neckTop);
        c.quadraticCurveTo(x - u * 3, cy - r * 0.9, x - r * Math.cos(0.45), cy - r * Math.sin(0.45));
        c.arc(x, cy, r, Math.PI + 0.45, -0.45, true);
        c.quadraticCurveTo(x + u * 3, cy - r * 0.9, x + u * 5, neckTop);
        c.closePath();
      } else c.ellipse(x, cy, r * 0.94, r * 1.12, 0, 0, TAU);
    }
    shadeDrop(c, x, cy, r) {
      c.fillStyle = 'rgba(40,22,10,0.94)';
      c.fill();
      c.save();
      c.clip();
      drawDot(c, DOT.warm(), x, cy + r * 0.55, r * 0.95, 0.75);
      c.restore();
      c.globalAlpha = 1;
      c.lineWidth = this.u * 0.6;
      c.strokeStyle = 'rgba(240,180,110,0.35)';
      c.stroke();
      drawDot(c, DOT.spec(), x - r * 0.38, cy - r * 0.32, r * 0.3, 0.9);
      c.globalAlpha = 1;
    }
    world(c) {
      const { W, H, u, cx, tipY, Sy } = this;
      const amber = DOT.amber();
      for (const b of this.bokeh) drawDot(c, amber, b.x, b.y, b.r, b.a * (0.8 + 0.2 * Math.sin(this.t * 0.3 + b.ph)));
      c.globalAlpha = 1;
      c.fillStyle = this.gSurf;
      c.fillRect(-W, Sy, W * 3, H * 2);
      // blurred reflection of the backlight on the surface
      for (const b of this.bokeh) drawDot(c, amber, b.x, Sy + (Sy - b.y) * 0.08 + u * 6, b.r * 0.6, b.a * 0.35);
      c.globalAlpha = 1;
      c.fillStyle = this.gLine;
      c.fillRect(-W, Sy - u * 3, W * 3, u * 11);
      // ripples
      for (const r of this.ripples) {
        if (r.delay > 0) continue;
        const depth = clamp((r.y - Sy) / (H - Sy));
        const ry = r.r * (0.16 + 0.3 * depth);
        c.globalAlpha = 0.5 * r.a * r.k;
        c.lineWidth = u * (0.5 + 1.1 * r.a);
        c.strokeStyle = 'rgb(232,165,95)';
        c.beginPath();
        c.ellipse(r.x, r.y, r.r, ry, 0, 0, TAU);
        c.stroke();
        c.globalAlpha = 0.35 * r.a * r.k;
        c.strokeStyle = 'rgb(0,0,0)';
        c.beginPath();
        c.ellipse(r.x, r.y + u * 1.6, r.r * 0.98, ry, 0, 0, TAU);
        c.stroke();
      }
      c.globalAlpha = 1;
      // the tip (just a fragment of it)
      c.beginPath();
      c.moveTo(cx - u * 42, -u * 20);
      c.bezierCurveTo(cx - u * 34, tipY * 0.55, cx - u * 12, tipY - u * 10, cx - u * 7, tipY);
      c.quadraticCurveTo(cx, tipY + u * 3, cx + u * 7, tipY);
      c.bezierCurveTo(cx + u * 12, tipY - u * 10, cx + u * 34, tipY * 0.55, cx + u * 42, -u * 20);
      c.closePath();
      c.fillStyle = '#060403';
      c.fill();
      c.lineWidth = u * 0.8;
      c.strokeStyle = 'rgba(220,160,95,0.32)';
      c.stroke();
      drawDot(c, DOT.amber(), cx - u * 11, tipY - u * 16, u * 7, 0.35);
      c.globalAlpha = 1;
      // the drop
      const d = this.drop;
      if (d.phase === 'grow') {
        const f = clamp(d.t / d.dur);
        const h = this.hang(f);
        const wob = 1 + 0.15 * Math.sin(d.t * 32) * Math.exp(-d.t * 7);
        this.dropShape(c, cx, h.cy, h.r * wob, tipY - u * 1);
        this.shadeDrop(c, cx, h.cy, h.r * wob);
      } else {
        this.dropShape(c, cx, d.y, this.R);
        this.shadeDrop(c, cx, d.y, this.R);
        const f = clamp(1 - d.t / 0.35);
        if (f > 0) {
          const r = this.R * 0.3 * (1 + 0.2 * Math.sin(d.t * 40));
          this.dropShape(c, cx, tipY + r * 1.1, r, tipY - u);
          this.shadeDrop(c, cx, tipY + r * 1.1, r);
        }
      }
    }
    stepFx(dt) {
      const u = this.u;
      for (const f of this.fx) {
        f.vy += u * 900 * dt;
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        if (f.y > this.Sy + u * 2 && f.vy > 0) f.life = 0;
      }
      this.fx = this.fx.filter((f) => f.life > 0);
    }
    drawFx(c) {
      const warm = DOT.warm();
      for (const f of this.fx) drawDot(c, warm, f.x, f.y, f.s, 0.7);
      c.globalAlpha = 1;
      if (this.hasVideo()) this.drawRipplesOver(c);
    }
    drawRipplesOver(c) {
      // with a video background, touch ripples still need to be visible
      const u = this.u;
      for (const r of this.ripples) {
        if (r.delay > 0 || !r.touch) continue;
        c.globalAlpha = 0.45 * r.a;
        c.lineWidth = u * (0.5 + r.a);
        c.strokeStyle = 'rgb(240,190,130)';
        c.beginPath();
        c.ellipse(r.x, r.y, r.r, r.r * 0.3, 0, 0, TAU);
        c.stroke();
      }
      c.globalAlpha = 1;
    }
    onTouch(x, y, type) {
      if (type === 'up') return;
      const u = this.u;
      if (type === 'move') {
        if (this.t - this.lastMove < 0.12) return;
        this.lastMove = this.t;
      }
      const ry = this.hasVideo() ? y : Math.max(y, this.Sy + u * 6);
      const big = type === 'down';
      this.ripples.push({ x, y: ry, r: u * 2, sp: u * 45, max: u * (big ? 120 : 70), delay: 0, a: 1, k: big ? 0.9 : 0.6, touch: true });
      if (big) {
        this.ripples.push({ x, y: ry, r: u * 2, sp: u * 38, max: u * 90, delay: 0.16, a: 1, k: 0.6, touch: true });
        this.sfx('drop', x / this.W, 0.18);
      }
    }
  }

  // ---------------------------------------------------------------- 4 SWIRL
  class Swirl extends Scene {
    init() {
      const { W, H } = this;
      if (!this.trail || this.trail.width !== W || this.trail.height !== H) {
        this.trail = document.createElement('canvas');
        this.trail.width = W;
        this.trail.height = H;
        this.tc = this.trail.getContext('2d');
      }
      const R = Math.hypot(W, H) / 2;
      const g = this.tc.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, R);
      g.addColorStop(0, '#3e2410');
      g.addColorStop(0.5, '#1d1007');
      g.addColorStop(1, '#0c0704');
      this.gBg = g;
      this.tc.fillStyle = g;
      this.tc.fillRect(0, 0, W, H);
      this.cx = W / 2;
      this.cy = H / 2;
      this.Rmax = R * 1.1;
      const n = Math.round(clamp((W * H) / 1400, 220, 800));
      this.ps = [];
      for (let k = 0; k < n; k++) { const q = { b: k % 3, o: rnd() }; this.respawn(q); this.ps.push(q); }
      this.lastMove = 0;
      this.colors = ['rgba(238,205,165,0.5)', 'rgba(205,145,88,0.5)', 'rgba(125,72,36,0.6)'];
    }
    respawn(q) {
      const a = rand(TAU), r = Math.sqrt(rnd()) * this.Rmax * 0.8 + this.u * 10;
      q.x = q.px = this.cx + Math.cos(a) * r;
      q.y = q.py = this.cy + Math.sin(a) * r;
      q.life = rand(2, 6);
      q.off = false;
    }
    step(dt) {
      const { W, H, u, p, t } = this;
      const spin = lerp(1, 0.35, p);
      let tx = W / 2 + Math.sin(t * 0.07) * u * 20, ty = H / 2 + Math.cos(t * 0.05) * u * 16;
      if (this.touches.size) {
        let sx = 0, sy = 0;
        for (const q of this.touches.values()) { sx += q.x; sy += q.y; }
        tx = lerp(tx, sx / this.touches.size, 0.35);
        ty = lerp(ty, sy / this.touches.size, 0.35);
      }
      const f = Math.min(1, dt * 1.2);
      this.cx += (tx - this.cx) * f;
      this.cy += (ty - this.cy) * f;
      const keep = 1 - 0.5 * p, cx = this.cx, cy = this.cy;
      const touches = [...this.touches.values()];
      for (const q of this.ps) {
        if (q.o > keep) { q.off = true; continue; }
        if (q.off) this.respawn(q);
        const dx = q.x - cx, dy = q.y - cy, r = Math.hypot(dx, dy) + 1e-3;
        const vt = (spin * u * 150) / (1 + r / (u * 110)) * (r / (r + u * 15));
        const vr = -u * 6 * spin;
        let vx = (-dy / r) * vt + (dx / r) * vr;
        let vy = (dx / r) * vt + (dy / r) * vr;
        for (const tp of touches) {
          const ddx = tp.x - q.x, ddy = tp.y - q.y, d = Math.hypot(ddx, ddy) + 1e-3;
          const k = Math.exp(-d / (u * 130)) * u * 140;
          vx += (ddx / d) * k * 0.6 - (ddy / d) * k * 0.4;
          vy += (ddy / d) * k * 0.6 + (ddx / d) * k * 0.4;
        }
        q.px = q.x;
        q.py = q.y;
        q.x += vx * dt;
        q.y += vy * dt;
        q.life -= dt;
        if (q.life < 0 || r < u * 4 || r > this.Rmax) this.respawn(q);
      }
      if (this.fast) return; // dev seek: trails only need the last couple of seconds
      // paint trails
      const tc = this.tc;
      tc.globalAlpha = 1 - Math.pow(1 - 0.05, dt * 60);
      tc.fillStyle = this.gBg;
      tc.fillRect(0, 0, W, H);
      tc.globalAlpha = 1;
      tc.lineWidth = u * 0.9;
      tc.lineCap = 'round';
      for (let b = 0; b < 3; b++) {
        tc.strokeStyle = this.colors[b];
        tc.beginPath();
        for (const q of this.ps) {
          if (q.b !== b || q.off) continue;
          tc.moveTo(q.px, q.py);
          tc.lineTo(q.x, q.y);
        }
        tc.stroke();
      }
    }
    bg(c) { c.fillStyle = this.gBg; c.fillRect(0, 0, this.W, this.H); }
    world(c) {
      const { W, H, u } = this;
      c.drawImage(this.trail, 0, 0);
      drawDot(c, DOT.dark(), this.cx, this.cy, u * 42, 0.55);
      drawDot(c, DOT.spec(), W * 0.3, H * 0.24, Math.max(W, H) * 0.35, 0.045);
      c.globalAlpha = 1;
    }
    stepFx(dt) {
      for (const f of this.fx) {
        f.a += dt * f.w * (this.u * 60) / Math.max(f.r, this.u * 8);
        f.r *= 1 - Math.min(1, dt * 0.9);
        f.life -= dt / 1.6;
      }
      this.fx = this.fx.filter((f) => f.life > 0);
    }
    drawFx(c) {
      c.lineWidth = this.u;
      c.lineCap = 'round';
      c.strokeStyle = 'rgb(240,205,165)';
      for (const f of this.fx) {
        c.globalAlpha = 0.35 * f.life;
        c.beginPath();
        c.arc(f.cx, f.cy, f.r, f.a, f.a + 0.7);
        c.stroke();
      }
      c.globalAlpha = 1;
    }
    onTouch(x, y, type) {
      if (type === 'up') return;
      if (type === 'move') {
        if (this.t - this.lastMove < 0.15) return;
        this.lastMove = this.t;
      }
      const n = type === 'down' ? 8 : 3, u = this.u;
      for (let k = 0; k < n; k++) this.fx.push({ cx: x, cy: y, a: rand(TAU), r: u * rand(40, 90), w: rand(1.6, 2.6), life: 1 });
    }
  }

  // ---------------------------------------------------------------- 5 SERVE
  class Serve extends Scene {
    init() {
      const { W, H } = this;
      this.steam = [];
      this.acc = 0;
      this.lastMove = 0;
      const c = this.c;
      let g = c.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, '#5c3417');
      g.addColorStop(0.55, '#2e180a');
      g.addColorStop(1, '#130803');
      this.gBg = g;
      g = c.createRadialGradient(W * 0.5, H * 0.16, 0, W * 0.5, H * 0.16, Math.max(W, H) * 0.85);
      g.addColorStop(0, 'rgba(255,200,135,1)');
      g.addColorStop(0.45, 'rgba(255,170,100,0.35)');
      g.addColorStop(1, 'rgba(255,170,100,0)');
      this.gGlow = g;
      for (let k = 0; k < 8; k++) { this.spawnSteam(); this.steam[k].life = rand(this.steam[k].dur * 0.6); }
    }
    get L() { return this.H * lerp(0.9, 0.52, easeOut(clamp(this.p / 0.58))); }
    get pour() { return 1 - smooth(0.4, 0.58, this.p); }
    spawnSteam(x, y, vx = 0) {
      const { W, u } = this;
      this.steam.push({
        x: x !== undefined ? x : rand(W * 0.05, W * 0.95), y: y !== undefined ? y : this.L + u * rand(0, 10),
        vx, vy: -u * rand(13, 22), s: u * rand(18, 30), grow: u * rand(7, 13), life: 0, dur: rand(6, 10), ph: rand(TAU),
      });
    }
    step(dt) {
      const { u, t, p } = this;
      const rate = 2.4 * (0.45 + 0.55 * smooth(0.05, 0.5, p)) * (1 - 0.4 * smooth(0.6, 1, p));
      this.acc += dt * rate;
      while (this.acc > 1) { this.acc -= 1; if (this.steam.length < 60) this.spawnSteam(); }
      for (const s of this.steam) {
        s.life += dt;
        s.vx *= 1 - Math.min(1, dt * 0.7);
        s.x += (Math.sin(t * 0.4 + s.ph + s.y * 0.004 / u) * u * 9 + s.vx) * dt;
        s.y += s.vy * dt;
        s.s += s.grow * dt;
      }
      this.steam = this.steam.filter((s) => s.life < s.dur);
    }
    bg(c) {
      const { W, H } = this;
      c.fillStyle = this.gBg;
      c.fillRect(0, 0, W, H);
      c.globalAlpha = lerp(0.3, 0.55, this.p);
      c.fillStyle = this.gGlow;
      c.fillRect(0, 0, W, H);
      c.globalAlpha = 1;
    }
    surfacePath(c, L, amp, close) {
      const { W, H, u, t } = this;
      const steps = 28;
      c.beginPath();
      for (let k = 0; k <= steps; k++) {
        const x = -W * 0.5 + (k / steps) * W * 2;
        const y = L + Math.sin(x / (u * 38) + t * 1.3) * amp * 0.6 + Math.sin(x / (u * 17) - t * 2.1) * amp * 0.4;
        if (k) c.lineTo(x, y); else c.moveTo(x, y);
      }
      if (close) { c.lineTo(W * 1.5, H * 2); c.lineTo(-W * 0.5, H * 2); c.closePath(); }
    }
    world(c) {
      const { W, H, u, t } = this;
      const L = this.L, pour = this.pour, amp = u * (0.8 + 2.4 * pour);
      // stream
      if (pour > 0.01) {
        const sx = W / 2 + Math.sin(t * 1.1) * u * 2.5;
        const w = u * 7 * Math.pow(pour, 0.7);
        const g = c.createLinearGradient(sx - w / 2, 0, sx + w / 2, 0);
        g.addColorStop(0, 'rgba(255,200,140,0.75)');
        g.addColorStop(0.3, 'rgba(90,45,18,0.95)');
        g.addColorStop(0.7, 'rgba(70,35,14,0.95)');
        g.addColorStop(1, 'rgba(255,190,120,0.6)');
        c.fillStyle = g;
        c.beginPath();
        const n = 18;
        for (let k = 0; k <= n; k++) {
          const y = -u * 20 + (k / n) * (L + u * 25);
          const hw = (w / 2) * (1 + 0.12 * Math.sin(y / (u * 20) - t * 9));
          if (k) c.lineTo(sx - hw, y); else c.moveTo(sx - hw, y);
        }
        for (let k = n; k >= 0; k--) {
          const y = -u * 20 + (k / n) * (L + u * 25);
          const hw = (w / 2) * (1 + 0.12 * Math.sin(y / (u * 20) - t * 9 + 1.3));
          c.lineTo(sx + hw, y);
        }
        c.closePath();
        c.fill();
        this.sx = sx;
      }
      // liquid
      const g = c.createLinearGradient(0, L, 0, H);
      g.addColorStop(0, 'rgb(100,52,20)');
      g.addColorStop(Math.min(0.99, (u * 40) / Math.max(1, H - L)), 'rgb(58,28,11)');
      g.addColorStop(1, 'rgb(22,10,4)');
      c.fillStyle = g;
      this.surfacePath(c, L, amp, true);
      c.fill();
      const band = c.createLinearGradient(0, L - u * 6, 0, L + u * 12);
      band.addColorStop(0, 'rgba(255,190,120,0)');
      band.addColorStop(0.35, 'rgba(255,190,120,0.2)');
      band.addColorStop(1, 'rgba(255,190,120,0)');
      c.fillStyle = band;
      c.fillRect(-W, L - u * 6, W * 3, u * 18);
      this.surfacePath(c, L, amp, false);
      c.lineWidth = u * 1.2;
      c.strokeStyle = 'rgba(255,208,155,0.5)';
      c.stroke();
      const warm = DOT.cream();
      for (let k = 0; k < 3; k++) {
        const x = W * (0.3 + 0.2 * k) + Math.sin(t * 0.2 + k * 2) * u * 30;
        const y = L + u * (8 + k * 9);
        c.globalAlpha = 0.12;
        c.drawImage(warm, x - u * 60, y - u * 3, u * 120, u * 6);
      }
      // foam where the stream lands
      if (pour > 0.01) {
        for (let k = 0; k < 6; k++) drawDot(c, warm, this.sx + mrand(-1, 1) * u * 10 * pour, L + mrand(-1, 1) * u * 2, u * mrand(4, 10) * pour, 0.28);
      }
      // steam
      c.globalCompositeOperation = 'lighter';
      const st = DOT.steam();
      for (const s of this.steam) drawDot(c, st, s.x, s.y, s.s, 0.075 * Math.sin((Math.PI * s.life) / s.dur));
      c.globalCompositeOperation = 'source-over';
      c.globalAlpha = 1;
    }
    stepFx(dt) {
      for (const f of this.fx) {
        f.life += dt / f.dur;
        f.vx *= 1 - Math.min(1, dt * 1.2);
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        f.s += this.u * 14 * dt;
      }
      this.fx = this.fx.filter((f) => f.life < 1);
    }
    drawFx(c) {
      c.globalCompositeOperation = 'lighter';
      const st = DOT.steam();
      for (const f of this.fx) drawDot(c, st, f.x, f.y, f.s, 0.11 * Math.sin(Math.PI * f.life));
      c.globalCompositeOperation = 'source-over';
      c.globalAlpha = 1;
    }
    onTouch(x, y, type) {
      if (type === 'up') return;
      const u = this.u, down = type === 'down';
      const R = u * 110;
      for (const s of this.steam) {
        const dx = s.x - x, dy = s.y - y, d = Math.hypot(dx, dy);
        if (d > R + s.s * 0.5) continue;
        s.vx += Math.sign(dx || rand(-1, 1)) * (1 - Math.min(1, d / (R + s.s * 0.5))) * u * (down ? 130 : 45);
      }
      if (type === 'move') {
        if (this.t - this.lastMove < 0.12) return;
        this.lastMove = this.t;
      }
      const n = down ? 8 : 2, fy = this.hasVideo() ? y : Math.min(y, this.L - u * 4);
      for (let k = 0; k < n; k++) {
        const side = k % 2 ? 1 : -1;
        this.fx.push({ x, y: fy, vx: side * u * rand(30, 75), vy: -u * rand(5, 20), s: u * rand(8, 16), life: 0, dur: rand(1.2, 2.1) });
      }
    }
  }

  // ==================================================================== APP
  const view = $('#view');
  const vctx = view.getContext('2d', { alpha: false });
  const body = document.body;
  const intro = $('#intro');
  const label = $('#label');
  const bars = [...document.querySelectorAll('#progress b')];
  const ppBtn = $('#pp');
  const vol = $('#vol');
  const again = $('#again');
  const videoHolder = $('#videos');

  // ------------------------------------------------ 1 GRIND, shader version
  class GrindGL extends Grind {
    step(dt) { if (!GLV.ok) super.step(dt); }
    bg(c) { if (!GLV.ok) super.bg(c); }
    world(c) {
      if (!GLV.ok) { super.world(c); return; }
      GLV.draw('grind', this.W, this.H, this.t, this.p);
      if (GLV.ok) c.drawImage(GLV.c, 0, 0, this.W, this.H);
    }
    onTouch(x, y, type) {
      if (!GLV.ok) { super.onTouch(x, y, type); return; }
      if (type === 'up') return;
      const u = this.u, down = type === 'down';
      const n = down ? 24 : rnd() < 0.6 ? 3 : 0;
      for (let k = 0; k < n; k++) {
        const a = rand(TAU), sp = rand(0.3, 1) * u * (down ? 200 : 90);
        this.fx.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1, dur: rand(0.7, 1.5), s: u * rand(0.8, 2.4), rot: rand(TAU) });
      }
    }
    drawFx(c) {
      if (!GLV.ok) { super.drawFx(c); return; }
      const d = DOT.warm();
      for (const f of this.fx) drawDot(c, d, f.x, f.y, f.s * 1.8, 0.55 * f.life);
      c.globalAlpha = 1;
    }
  }

  // ------------------------------------------------ 2 BLOOM, shader version
  // Fewer, much larger bubbles: each one is meant to be watched from start to finish.
  class BloomGL extends Bloom {
    init() {
      this.bubs = [];
      this.pops = [];
      this.acc = 0;
      this.gb = this.gb || new Float32Array(28 * 4);
      for (let k = 0; k < 4; k++) {
        this.spawn();
        const b = this.bubs[this.bubs.length - 1];
        b.life = b.dur * rand(0.1, 0.55);
      }
    }
    oldReady() {
      if (this.tex && this.texW === this.W && this.texH === this.H && this.light) return;
      const { W, H } = this;
      this.buildTex();
      const g = this.c.createRadialGradient(W * 0.32, H * 0.28, 0, W * 0.32, H * 0.28, Math.max(W, H) * 0.7);
      g.addColorStop(0, 'rgba(190,150,120,0.11)');
      g.addColorStop(1, 'rgba(190,150,120,0)');
      this.light = g;
    }
    spawn(x, y, rm, dur) {
      const { W, H } = this;
      const m = Math.min(W, H);
      if (x === undefined) {
        if (this.bubs.length && rnd() < 0.5) {
          const b = this.bubs[(rnd() * this.bubs.length) | 0];
          const a = rand(TAU), d = b.rm * rand(1.15, 2.1);
          x = b.x + Math.cos(a) * d;
          y = b.y + Math.sin(a) * d;
        } else {
          x = rand(W * 0.1, W * 0.9);
          y = rand(H * 0.1, H * 0.9);
        }
      }
      if (!rm) {
        const k = rnd();
        rm = m * (k < 0.18 ? rand(0.10, 0.17) : k < 0.55 ? rand(0.04, 0.085) : rand(0.015, 0.035));
      }
      this.bubs.push({ x, y, rm, r: 0, life: 0, dur: dur || rand(3.2, 8.5), ph: rand(TAU) });
    }
    pop(b, sound = true) {
      if (!GLV.ok) { super.pop(b, sound); return; }
      const u = this.u;
      this.pops.push({ x: b.x, y: b.y, r: Math.max(b.r, b.rm * 0.6), t: 0 });
      const n = 2 + Math.min(8, (b.rm / u / 6) | 0);
      for (let k = 0; k < n; k++) {
        const a = rand(TAU), sp = u * rand(20, 60);
        this.fx.push({ kind: 'spray', x: b.x + Math.cos(a) * b.r, y: b.y + Math.sin(a) * b.r, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0 });
      }
      if (sound) this.sfx('pop', b.x / this.W, clamp(b.rm / (Math.min(this.W, this.H) * 0.14)));
    }
    step(dt) {
      this.acc += dt * lerp(1.7, 0.45, this.p);
      while (this.acc > 1) { this.acc -= 1; if (this.bubs.length < 22) this.spawn(); }
      const keep = [];
      for (const b of this.bubs) {
        b.life += dt;
        b.r = b.rm * easeOut(Math.min(1, b.life / (b.dur * 0.75))) * (1 + 0.025 * Math.sin(b.life * 2.6 + b.ph));
        if (b.life >= b.dur) this.pop(b); else keep.push(b);
      }
      this.bubs = keep;
      for (const q of this.pops) q.t += dt;
      this.pops = this.pops.filter((q) => q.t < 0.6);
    }
    bg(c) { if (!GLV.ok) { this.oldReady(); super.bg(c); } }
    world(c) {
      if (!GLV.ok) { this.oldReady(); super.world(c); return; }
      const m = Math.min(this.W, this.H), a = this.gb;
      a.fill(0);
      let n = 0;
      for (const b of this.bubs) {
        if (n >= 28) break;
        if (b.r < m * 0.004) continue;
        a[n * 4] = (b.x - this.W / 2) / m;
        a[n * 4 + 1] = (this.H / 2 - b.y) / m;
        a[n * 4 + 2] = b.r / m;
        a[n * 4 + 3] = clamp(b.life / b.dur, 0, 0.999);
        n++;
      }
      for (const q of this.pops) {
        if (n >= 28) break;
        a[n * 4] = (q.x - this.W / 2) / m;
        a[n * 4 + 1] = (this.H / 2 - q.y) / m;
        a[n * 4 + 2] = q.r / m;
        a[n * 4 + 3] = 2 + q.t;
        n++;
      }
      GLV.draw('bloom', this.W, this.H, this.t, this.p, a);
      if (GLV.ok) c.drawImage(GLV.c, 0, 0, this.W, this.H);
    }
    drawFx(c) {
      if (!GLV.ok) { super.drawFx(c); return; }
      const u = this.u, cream = DOT.cream();
      for (const f of this.fx) if (f.kind === 'spray') drawDot(c, cream, f.x, f.y, u * 1.6, 0.6 * (1 - f.life));
      c.globalAlpha = 1;
    }
    onTouch(x, y, type) {
      if (!GLV.ok) { super.onTouch(x, y, type); return; }
      if (type === 'up') return;
      const m = Math.min(this.W, this.H), R = m * 0.06;
      let sounds = 0;
      if (type === 'down') {
        this.bubs = this.bubs.filter((b) => {
          const hit = Math.hypot(b.x - x, b.y - y) < R + b.r;
          if (hit) this.pop(b, sounds++ < 2);
          return !hit;
        });
        for (let k = 0; k < 3; k++) this.spawn(x + rand(-1, 1) * m * 0.05, y + rand(-1, 1) * m * 0.05, m * rand(0.010, 0.028), rand(0.6, 1.4));
      } else if (rnd() < 0.2) {
        this.spawn(x + rand(-1, 1) * m * 0.03, y + rand(-1, 1) * m * 0.03, m * rand(0.008, 0.02), rand(0.5, 1.1));
      }
    }
  }

  const sound = new Sound();
  const scenes = [new GrindGL(0), new BloomGL(1), new Drip(2), new Swirl(3), new Serve(4)];
  let muteSfx = false; // silences accents while dev mode fast-forwards
  scenes.forEach((s) => { s.sfx = (kind, nx, v) => { if (!muteSfx) sound.accent(kind, s.i, nx, v); }; });

  const ICON_PAUSE = '<svg viewBox="0 0 24 24"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';
  const ICON_PLAY = '<svg viewBox="0 0 24 24"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>';
  ppBtn.innerHTML = ICON_PAUSE;

  let W = 0, H = 0, DPR = 1;
  let minutes = 5;
  let state = 'idle'; // idle | starting | running | ending | done
  let paused = false;
  let elapsed = 0, endT = 0, total = 300;
  let starts = [], durs = [];
  let cur = -1;
  let raf = 0, last = 0;
  let labelTimer = 0;
  let uiTimer = 0;
  let wakeLock = null;

  // ---- assets: videos replace procedural scenes when present
  function probeVideo(i) {
    const v = document.createElement('video');
    v.muted = true;
    v.defaultMuted = true;
    v.setAttribute('muted', '');
    v.playsInline = true;
    v.setAttribute('playsinline', '');
    v.setAttribute('webkit-playsinline', '');
    v.loop = true;
    v.preload = 'auto';
    v.addEventListener('loadedmetadata', () => { scenes[i].video = v; }, { once: true });
    v.addEventListener('error', () => { v.remove(); }, { once: true });
    v.src = CONFIG.scenePath(i, CONFIG.stages[i].key);
    videoHolder.appendChild(v);
  }
  function playVideo(i) {
    const v = scenes[i] && scenes[i].video;
    if (v && v.paused) { const pr = v.play(); if (pr && pr.catch) pr.catch(() => {}); }
  }
  function pauseVideo(i) {
    const v = scenes[i] && scenes[i].video;
    if (v && !v.paused) v.pause();
  }

  // ---- layout
  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, CONFIG.maxPixelRatio);
    W = Math.max(1, Math.round(window.innerWidth * DPR));
    H = Math.max(1, Math.round(window.innerHeight * DPR));
    view.width = W;
    view.height = H;
    scenes.forEach((s) => s.resize(W, H));
    if (state === 'dev') { devSeek(dev.i, dev.t / durs[dev.i], { hash: false }); devRender(); return; }
    if (state === 'idle' || state === 'done' || paused) drawStatic();
  }
  let resizeTimer = 0;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(resize, 150); });

  function drawStatic() {
    if (state === 'idle' || state === 'done') { vctx.fillStyle = '#000'; vctx.fillRect(0, 0, W, H); return; }
    renderFrame(timeline(Math.min(elapsed, total - 1e-3)));
  }

  // ---- timeline
  function plan() {
    total = minutes * 60;
    const sum = CONFIG.stages.reduce((a, s) => a + s.weight, 0);
    let acc = 0;
    starts = [];
    durs = [];
    for (const s of CONFIG.stages) {
      const d = (s.weight / sum) * total;
      starts.push(acc);
      durs.push(d);
      acc += d;
    }
  }
  function timeline(e) {
    let i = 0;
    while (i < starts.length - 1 && e >= starts[i + 1]) i++;
    const since = e - starts[i];
    const k = i > 0 && since < CONFIG.crossfade ? since / CONFIG.crossfade : 1;
    return { i, p: clamp(since / durs[i]), k };
  }
  const camIn = (k) => lerp(0.72, 1, easeOut(k));
  const camOut = (k) => 1 + 1.4 * easeIn(k);

  function showLabel(i) {
    label.textContent = CONFIG.stages[i].name;
    label.classList.remove('show');
    void label.offsetWidth;
    label.classList.add('show');
  }

  function enterStage(i) {
    const prev = cur;
    cur = i;
    const fade = prev < 0 ? 4 : CONFIG.crossfade;
    sound.startBed(i, fade);
    playVideo(i);
    if (prev >= 0) {
      sound.stopBed(prev, CONFIG.crossfade);
      setTimeout(() => { if (cur !== prev) pauseVideo(prev); }, CONFIG.crossfade * 1000 + 200);
      showLabel(i);
    } else {
      clearTimeout(labelTimer);
      labelTimer = setTimeout(() => { if (cur === 0 && state === 'running') showLabel(0); }, 1500 / SPEED);
    }
    if (i + 1 < scenes.length) {
      // warm up the next video a little before it is needed
      const next = i + 1;
      setTimeout(() => { if (cur === i && state === 'running') { playVideo(next); } }, Math.max(0, (durs[i] - CONFIG.crossfade - 1) * 1000 / SPEED));
    }
  }

  // ---- frame
  function frame(now) {
    raf = requestAnimationFrame(frame);
    let dt = (now - last) / 1000;
    last = now;
    if (dt > 0.1) dt = 0.1;
    if (paused || dt <= 0) return;
    dt *= SPEED;

    if (state === 'running') {
      elapsed += dt;
      if (elapsed >= total) {
        elapsed = total;
        state = 'ending';
        endT = 0;
        body.classList.add('ending');
        sound.fadeOutAll(CONFIG.endFade);
      }
    } else if (state === 'ending') {
      endT += dt;
      if (endT >= CONFIG.endFade + 0.5) { finish(); return; }
    } else return;

    const tl = timeline(Math.min(elapsed, total - 1e-3));
    if (tl.i !== cur) enterStage(tl.i);
    const env = { p: tl.p, speed: lerp(1, 0.55, elapsed / total) };
    scenes[tl.i].update(dt, env);
    if (tl.k < 1) scenes[tl.i - 1].update(dt, { p: 1, speed: env.speed });
    sound.update(dt, tl.p, tl.i, env.speed);

    for (let j = 0; j < bars.length; j++) {
      const v = j < tl.i ? 1 : j === tl.i ? tl.p : 0;
      bars[j].style.transform = `scaleX(${v.toFixed(4)})`;
    }
    renderFrame(tl);
  }

  function renderFrame(tl) {
    vctx.globalAlpha = 1;
    vctx.fillStyle = '#000';
    vctx.fillRect(0, 0, W, H);
    if (tl.k < 1) {
      vctx.drawImage(scenes[tl.i].render(camIn(tl.k)), 0, 0);
      vctx.globalAlpha = 1 - ease(tl.k);
      vctx.drawImage(scenes[tl.i - 1].render(camOut(tl.k)), 0, 0);
      vctx.globalAlpha = 1;
    } else {
      vctx.drawImage(scenes[tl.i].render(1), 0, 0);
    }
    let veil = 1 - ease(clamp(elapsed / CONFIG.introFade));
    if (state === 'ending') veil = Math.max(veil, ease(clamp(endT / CONFIG.endFade)));
    if (veil > 0.001) {
      vctx.globalAlpha = veil;
      vctx.fillStyle = '#000';
      vctx.fillRect(0, 0, W, H);
      vctx.globalAlpha = 1;
    }
  }

  // ---- lifecycle
  async function start() {
    if (state === 'starting' || state === 'running' || state === 'ending') return;
    sound.unlock(); // inside the gesture
    requestWakeLock();
    goFullscreen();
    state = 'starting';
    body.classList.add('started');
    body.classList.remove('done', 'ending', 'paused', 'ui');
    paused = false;
    ppBtn.innerHTML = ICON_PAUSE;
    plan();
    elapsed = 0;
    endT = 0;
    cur = -1;
    scenes.forEach((s) => s.reset());
    bars.forEach((b) => { b.style.transform = 'scaleX(0)'; });
    playVideo(0); // first play() inside the gesture
    vctx.fillStyle = '#000';
    vctx.fillRect(0, 0, W, H);
    await sound.decode(1500);
    sound.startRoom();
    state = 'running';
    body.classList.add('running');
    last = performance.now();
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(frame);
  }

  function finish() {
    state = 'done';
    cancelAnimationFrame(raf);
    sound.reset();
    sound.fadeOutAll(0.1);
    scenes.forEach((s, i) => pauseVideo(i));
    body.classList.remove('running', 'ui');
    body.classList.add('done');
    vctx.globalAlpha = 1;
    vctx.fillStyle = '#000';
    vctx.fillRect(0, 0, W, H);
    releaseWakeLock();
  }

  function setPaused(v) {
    if (state !== 'running' && state !== 'ending') return;
    paused = v;
    body.classList.toggle('paused', v);
    ppBtn.innerHTML = v ? ICON_PLAY : ICON_PAUSE;
    ppBtn.setAttribute('aria-label', v ? '재생' : '일시정지');
    sound.pause(v);
    if (v) scenes.forEach((s, i) => pauseVideo(i));
    else {
      if (cur >= 0) playVideo(cur);
      last = performance.now();
    }
  }

  function showUI() {
    body.classList.add('ui');
    clearTimeout(uiTimer);
    uiTimer = setTimeout(hideUI, CONFIG.uiTime);
  }
  function hideUI() { body.classList.remove('ui'); clearTimeout(uiTimer); }

  async function requestWakeLock() {
    try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { /* */ }
  }
  function releaseWakeLock() { try { if (wakeLock) wakeLock.release(); } catch (e) { /* */ } wakeLock = null; }
  function goFullscreen() {
    const standalone = window.matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches || navigator.standalone;
    if (standalone || !window.matchMedia('(pointer: coarse)').matches) return;
    const el = document.documentElement;
    try {
      const r = (el.requestFullscreen || el.webkitRequestFullscreen || (() => null)).call(el, { navigationUI: 'hide' });
      if (r && r.catch) r.catch(() => {});
    } catch (e) { /* */ }
  }

  // ---- input
  intro.addEventListener('click', () => start());
  document.querySelectorAll('#intro .lengths button').forEach((b) => {
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      minutes = Number(b.dataset.min);
      document.querySelectorAll('#intro .lengths button').forEach((o) => {
        o.classList.toggle('on', o === b);
        o.setAttribute('aria-checked', String(o === b));
      });
    });
  });
  again.addEventListener('click', () => { body.classList.remove('done'); start(); });

  const pointers = new Map();
  function sendTouch(e, type) {
    if (state === 'dev') {
      if (type !== 'up' && dev.paused) return;
      scenes[dev.i].touch(e.clientX * DPR, e.clientY * DPR, type, e.pointerId);
      return;
    }
    if (state !== 'running' || paused || cur < 0) return;
    const tl = timeline(Math.min(elapsed, total - 1e-3));
    const s = scenes[tl.i];
    const [x, y] = s.toWorld(e.clientX * DPR, e.clientY * DPR, tl.k < 1 ? camIn(tl.k) : 1);
    s.touch(x, y, type, e.pointerId);
  }
  view.addEventListener('pointerdown', (e) => {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, t: performance.now(), moved: false });
    try { view.setPointerCapture(e.pointerId); } catch (err) { /* */ }
    sendTouch(e, 'down');
  });
  view.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 12) p.moved = true;
    sendTouch(e, 'move');
  });
  const endPointer = (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    pointers.delete(e.pointerId);
    sendTouch(e, 'up');
    const isTap = e.type === 'pointerup' && !p.moved && performance.now() - p.t < 300;
    if (isTap && (state === 'running' || state === 'ending')) {
      if (body.classList.contains('ui')) hideUI(); else showUI();
    }
  };
  view.addEventListener('pointerup', endPointer);
  view.addEventListener('pointercancel', endPointer);
  view.addEventListener('contextmenu', (e) => e.preventDefault());

  const controls = $('#controls');
  controls.addEventListener('pointerdown', showUI);
  ppBtn.addEventListener('click', () => { setPaused(!paused); showUI(); });
  vol.addEventListener('input', () => { sound.setVolume(Number(vol.value)); showUI(); });

  document.addEventListener('keydown', (e) => {
    if (DEV) return;
    if (e.code === 'Space' && (state === 'running' || state === 'ending')) { e.preventDefault(); setPaused(!paused); showUI(); }
    else if (e.code === 'Enter' && state === 'idle') start();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if ((state === 'running' || state === 'ending') && !paused) setPaused(true);
    } else if (state === 'running' || state === 'ending') {
      requestWakeLock();
      showUI();
    }
  });

  // ================================================================ DEV MODE
  // ?dev=1 — no intro, stage buttons, scrub bar, loop within the stage.
  // Scenes are replayed from t=0 with a fixed step and a seeded RNG, so the
  // same position always produces the same picture.
  const STEP = 1 / 60;
  const dev = { i: 0, t: 0, acc: 0, paused: false, speed: 1, dragging: false, ui: null };

  function devEnv(i, t) {
    return { p: clamp(t / durs[i]), speed: lerp(1, 0.55, (starts[i] + t) / total) };
  }

  function devSeek(i, p, { hard = true, hash = true } = {}) {
    i = clamp(i | 0, 0, scenes.length - 1);
    const D = durs[i];
    const target = clamp(p, 0, 1) * D;
    const n = Math.min(Math.floor(target / STEP + 1e-6), Math.floor(D / STEP) - 1);
    const sc = scenes[i];
    const stageChanged = i !== dev.i || cur !== i;
    RNG = seeded(7919 * (i + 1));
    muteSfx = true;
    sc.reset();
    const paintFrom = n - 150; // ~2.5 s of trails is enough to converge
    sc.fast = paintFrom > 0;
    for (let k = 0; k < n; k++) {
      if (k === paintFrom) sc.fast = false;
      sc.update(STEP, devEnv(i, k * STEP));
    }
    sc.fast = false;
    muteSfx = false;
    dev.i = i;
    dev.t = n * STEP;
    dev.acc = 0;
    cur = i;
    // video follows the same clock
    scenes.forEach((s, j) => { if (j !== i) pauseVideo(j); });
    const v = sc.video;
    if (v) {
      try { if (isFinite(v.duration) && v.duration > 0) v.currentTime = dev.t % v.duration; } catch (e) { /* */ }
      if (!dev.paused) playVideo(i);
    }
    sound.devBed(i, dev.t / D, dev.t, hard || stageChanged);
    if (hash) devHash();
    devReadout();
  }

  function devHash() {
    const h = `#${dev.i + 1}-${(dev.t / durs[dev.i]).toFixed(2)}`;
    try { history.replaceState(null, '', h); } catch (e) { location.hash = h; }
  }

  function devRender() {
    vctx.globalAlpha = 1;
    vctx.drawImage(scenes[dev.i].render(1), 0, 0);
  }

  function devReadout() {
    const ui = dev.ui;
    if (!ui) return;
    const p = dev.t / durs[dev.i];
    ui.fill.style.transform = `scaleX(${p.toFixed(4)})`;
    ui.knob.style.left = `${(p * 100).toFixed(2)}%`;
    ui.read.textContent = `${dev.i + 1} ${CONFIG.stages[dev.i].name} · ${Math.round(p * 100)}% · ${dev.t.toFixed(1)}s / ${durs[dev.i].toFixed(0)}s`;
    ui.stages.forEach((b, j) => b.classList.toggle('on', j === dev.i));
  }

  function devLoop(now) {
    raf = requestAnimationFrame(devLoop);
    let dt = (now - last) / 1000;
    last = now;
    if (dt > 0.1) dt = 0.1;
    if (dt <= 0) return;
    if (!dev.paused && !dev.dragging) {
      dev.acc += dt * dev.speed;
      const sc = scenes[dev.i];
      let steps = 0;
      while (dev.acc >= STEP && steps++ < 12) {
        dev.acc -= STEP;
        sc.update(STEP, devEnv(dev.i, dev.t));
        dev.t += STEP;
        if (dev.t >= durs[dev.i] - STEP / 2) {
          // loop the stage instead of moving on
          const bed = sound.beds[dev.i];
          devSeek(dev.i, 0, { hard: !!(bed && bed.file), hash: false });
          break;
        }
      }
      if (dev.acc > STEP * 12) dev.acc = 0;
      sound.update(dt, dev.t / durs[dev.i], dev.i, devEnv(dev.i, dev.t).speed);
      devReadout();
      // remember where we are, so a reload resumes here
      if (now - (dev.hashAt || 0) > 1000) { dev.hashAt = now; devHash(); }
    }
    devRender();
  }

  function devSetPaused(v) {
    dev.paused = v;
    dev.ui.play.innerHTML = v ? ICON_PLAY : ICON_PAUSE;
    dev.ui.play.setAttribute('aria-label', v ? '재생' : '일시정지');
    sound.pause(v);
    if (v) pauseVideo(dev.i); else playVideo(dev.i);
    last = performance.now();
  }

  function devBuildUI() {
    const bar = document.createElement('div');
    bar.id = 'dev';
    bar.innerHTML = `
      <div class="dev-row">
        <div class="dev-stages">${CONFIG.stages.map((s, j) => `<button type="button" data-i="${j}">${s.name}</button>`).join('')}</div>
        <button type="button" class="dev-play" aria-label="일시정지">${ICON_PAUSE}</button>
        <div class="dev-speeds">${[0.5, 1, 2].map((v) => `<button type="button" data-v="${v}"${v === 1 ? ' class="on"' : ''}>${v}x</button>`).join('')}</div>
        <button type="button" class="dev-hide" aria-label="컨트롤 숨기기 (H)" title="숨기기 (H)"><svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg></button>
      </div>
      <div class="dev-row">
        <div class="dev-track" role="slider" aria-label="단계 내 위치"><i class="dev-fill"></i><b class="dev-knob"></b></div>
        <span class="dev-read"></span>
      </div>`;
    document.body.appendChild(bar);
    const show = document.createElement('button');
    show.type = 'button';
    show.id = 'dev-show';
    show.setAttribute('aria-label', '컨트롤 보이기 (H)');
    show.title = '컨트롤 보이기 (H)';
    show.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6"/></svg>';
    document.body.appendChild(show);
    bar.querySelector('.dev-hide').addEventListener('click', () => devToggleBar(false));
    show.addEventListener('click', () => devToggleBar(true));
    let hidden = false;
    try { hidden = localStorage.getItem('cr-bar-hidden') === '1'; } catch (e) { /* */ }
    body.classList.toggle('bar-hidden', hidden);
    const ui = {
      bar,
      stages: [...bar.querySelectorAll('.dev-stages button')],
      play: bar.querySelector('.dev-play'),
      speeds: [...bar.querySelectorAll('.dev-speeds button')],
      track: bar.querySelector('.dev-track'),
      fill: bar.querySelector('.dev-fill'),
      knob: bar.querySelector('.dev-knob'),
      read: bar.querySelector('.dev-read'),
    };
    dev.ui = ui;
    ui.stages.forEach((b) => b.addEventListener('click', () => devSeek(Number(b.dataset.i), 0)));
    ui.play.addEventListener('click', () => devSetPaused(!dev.paused));
    ui.speeds.forEach((b) => b.addEventListener('click', () => {
      dev.speed = Number(b.dataset.v);
      ui.speeds.forEach((o) => o.classList.toggle('on', o === b));
    }));

    // scrub: click or drag anywhere on the track
    let pending = null, scheduled = false;
    const pAt = (e) => { const r = ui.track.getBoundingClientRect(); return clamp((e.clientX - r.left) / r.width); };
    const flush = () => {
      scheduled = false;
      if (pending === null) return;
      const p = pending;
      pending = null;
      devSeek(dev.i, p, { hard: false, hash: false });
      devRender();
    };
    ui.track.addEventListener('pointerdown', (e) => {
      dev.dragging = true;
      try { ui.track.setPointerCapture(e.pointerId); } catch (err) { /* */ }
      pending = pAt(e);
      flush();
    });
    ui.track.addEventListener('pointermove', (e) => {
      if (!dev.dragging) return;
      pending = pAt(e);
      if (!scheduled) { scheduled = true; requestAnimationFrame(flush); }
    });
    const release = (e) => {
      if (!dev.dragging) return;
      dev.dragging = false;
      pending = null;
      devSeek(dev.i, pAt(e), { hard: true, hash: true });
      last = performance.now();
    };
    ui.track.addEventListener('pointerup', release);
    ui.track.addEventListener('pointercancel', release);
  }

  function devToggleBar(v) {
    const vis = v === undefined ? body.classList.contains('bar-hidden') : v;
    body.classList.toggle('bar-hidden', !vis);
    try { localStorage.setItem('cr-bar-hidden', vis ? '0' : '1'); } catch (e) { /* */ }
  }

  function devParseHash() {
    const m = /^#(\d+)-([\d.]+)$/.exec(location.hash);
    if (!m) return null;
    return { i: clamp(Number(m[1]) - 1, 0, scenes.length - 1), p: clamp(Number(m[2]) || 0) };
  }

  // sound needs a gesture: the first click/tap/key turns it on
  function devUnlock() {
    if (sound.ctx) return;
    window.removeEventListener('pointerdown', devUnlock, true);
    window.removeEventListener('keydown', devUnlock, true);
    sound.unlock();
    sound.decode(1500).then(() => {
      sound.startRoom();
      sound.devBed(dev.i, dev.t / durs[dev.i], dev.t, true);
      if (dev.paused) sound.pause(true);
    });
  }

  function devStart() {
    state = 'dev';
    body.classList.add('dev', 'started');
    const qmin = Number(new URLSearchParams(location.search).get('min'));
    minutes = [3, 5, 10].includes(qmin) ? qmin : 5;
    plan();
    elapsed = 0;
    devBuildUI();
    const h = devParseHash() || { i: 0, p: 0 };
    devSeek(h.i, h.p);
    window.addEventListener('pointerdown', devUnlock, true);
    window.addEventListener('keydown', devUnlock, true);
    window.addEventListener('pagehide', devHash);
    window.addEventListener('hashchange', () => { const h2 = devParseHash(); if (h2) devSeek(h2.i, h2.p, { hash: false }); });
    document.addEventListener('keydown', (e) => {
      if (e.target && e.target.tagName === 'INPUT') return;
      if (e.code === 'KeyH') { devToggleBar(); return; }
      if (/^Digit[1-5]$/.test(e.code)) devSeek(Number(e.code.slice(5)) - 1, 0);
      else if (e.code === 'Space') { e.preventDefault(); devSetPaused(!dev.paused); }
      else if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
        e.preventDefault();
        const t = dev.t + (e.code === 'ArrowLeft' ? -2 : 2);
        devSeek(dev.i, clamp(t, 0, durs[dev.i]) / durs[dev.i]);
      } else return;
      devRender();
    });
    last = performance.now();
    raf = requestAnimationFrame(devLoop);
  }

  // ---- boot
  resize();
  sound.prefetch();
  CONFIG.stages.forEach((_, i) => probeVideo(i));
  if (DEV) devStart();

  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });
  }

  // handy for debugging in the console
  window.__ritual = { scenes, sound, dev, devSeek, get state() { return state; }, get elapsed() { return elapsed; } };
})();

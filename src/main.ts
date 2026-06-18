// Vellum — a one-button ink-physics arcade game.
// Drag the ink blob to draw back a slingshot, release to fling it across the
// paper; splatter through every target to clear the level. Pure Canvas 2D.

const PAPER = '#f4efe6';
const INK = '#1a1714';

// ---- tiny utilities ---------------------------------------------------------
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const dist2 = (ax: number, ay: number, bx: number, by: number) => (ax - bx) ** 2 + (ay - by) ** 2;

// mulberry32 — deterministic PRNG so a level layout can be shared via URL hash.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- audio (lazy, created on first gesture) --------------------------------
class AudioKit {
  private ctx: AudioContext | null = null;
  private ensure(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    this.ctx = new Ctor();
    return this.ctx;
  }
  resume() {
    void this.ensure()?.resume();
  }
  private blip(freq: number, dur: number, type: OscillatorType, gain: number) {
    const ctx = this.ensure();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.5, ctx.currentTime + dur);
    g.gain.setValueAtTime(gain, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
    osc.connect(g).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + dur);
  }
  pop(pitch: number) {
    this.blip(220 + pitch * 90, 0.18, 'triangle', 0.25);
  }
  level() {
    this.blip(523, 0.5, 'sine', 0.22);
  }
  fling(power: number) {
    const ctx = this.ensure();
    if (!ctx) return;
    const len = Math.floor(ctx.sampleRate * 0.22);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.04 + power * 0.06, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.22);
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 600 + power * 1200;
    src.connect(filter).connect(g).connect(ctx.destination);
    src.start();
  }
}

// ---- types ------------------------------------------------------------------
interface Target { x: number; y: number; r: number; alive: boolean; wob: number; }
interface Particle { x: number; y: number; vx: number; vy: number; life: number; r: number; }
type Mode = 'idle' | 'aiming' | 'flying';

// ---- game -------------------------------------------------------------------
const canvas = document.getElementById('game') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
const ink = document.createElement('canvas'); // persistent splatter layer
const ictx = ink.getContext('2d')!;
const audio = new AudioKit();

const ui = {
  score: document.getElementById('score')!,
  level: document.getElementById('level')!,
  best: document.getElementById('best')!,
  hint: document.getElementById('hint')!,
};

let W = 0, H = 0, dpr = 1;
let mode: Mode = 'idle';
const blob = { x: 0, y: 0, vx: 0, vy: 0, r: 26, hx: 0, hy: 0 }; // hx/hy = home/pad
const aim = { sx: 0, sy: 0, cx: 0, cy: 0 };
let targets: Target[] = [];
const particles: Particle[] = [];
let score = 0, level = 1, comboThisFling = 0, timeScale = 1, shake = 0;
let best = Number(localStorage.getItem('vellum.best') ?? 0);
let rng = mulberry32(seedFromHash());
let launched = false;

const GRAV = 2200, REST = 0.56, AIRDRAG = 0.7, MAXVEL = 2600;

function seedFromHash(): number {
  const h = location.hash.replace('#', '');
  const n = Number.parseInt(h, 10);
  return Number.isFinite(n) && h !== '' ? n : Math.floor(Math.random() * 1e9);
}

function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth;
  H = window.innerHeight;
  for (const c of [canvas, ink]) {
    c.width = Math.floor(W * dpr);
    c.height = Math.floor(H * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ictx.setTransform(dpr, 0, 0, dpr, 0, 0);
  blob.r = clamp(Math.min(W, H) * 0.035, 20, 34);
  blob.hx = W * 0.5;
  blob.hy = H - blob.r - 24;
  if (mode === 'idle') restBlob();
}

function restBlob() {
  blob.x = blob.hx;
  blob.y = blob.hy;
  blob.vx = 0;
  blob.vy = 0;
  mode = 'idle';
  comboThisFling = 0;
}

function spawnLevel() {
  targets = [];
  const n = 3 + level;
  const margin = 70;
  let guard = 0;
  while (targets.length < n && guard++ < 400) {
    const r = clamp(Math.min(W, H) * 0.03, 16, 30) * (0.8 + rng() * 0.6);
    const x = margin + rng() * (W - margin * 2);
    const y = margin + rng() * (H * 0.62);
    if (targets.some((t) => dist2(t.x, t.y, x, y) < (t.r + r + 18) ** 2)) continue;
    targets.push({ x, y, r, alive: true, wob: rng() * Math.PI * 2 });
  }
}

// ---- input ------------------------------------------------------------------
function pointerPos(e: PointerEvent): [number, number] {
  const rect = canvas.getBoundingClientRect();
  return [e.clientX - rect.left, e.clientY - rect.top];
}

canvas.addEventListener('pointerdown', (e) => {
  audio.resume();
  const [px, py] = pointerPos(e);
  if (mode === 'idle' && dist2(px, py, blob.x, blob.y) < (blob.r * 3) ** 2) {
    mode = 'aiming';
    aim.sx = blob.x;
    aim.sy = blob.y;
    aim.cx = px;
    aim.cy = py;
    canvas.setPointerCapture(e.pointerId);
  }
});

canvas.addEventListener('pointermove', (e) => {
  if (mode !== 'aiming') return;
  [aim.cx, aim.cy] = pointerPos(e);
});

canvas.addEventListener('pointerup', () => {
  if (mode !== 'aiming') return;
  const dx = aim.sx - aim.cx;
  const dy = aim.sy - aim.cy;
  const power = clamp(Math.hypot(dx, dy) / 140, 0, 1);
  blob.vx = clamp(dx * 7.5, -MAXVEL, MAXVEL);
  blob.vy = clamp(dy * 7.5, -MAXVEL, MAXVEL);
  mode = 'flying';
  comboThisFling = 0;
  audio.fling(power);
  if (!launched) {
    launched = true;
    ui.hint.classList.add('gone');
  }
});

// ---- simulation -------------------------------------------------------------
function stampInk(x: number, y: number, r: number, alpha: number) {
  const g = ictx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, `rgba(26,23,20,${alpha})`);
  g.addColorStop(1, 'rgba(26,23,20,0)');
  ictx.fillStyle = g;
  ictx.beginPath();
  ictx.arc(x, y, r, 0, Math.PI * 2);
  ictx.fill();
}

function step(dt: number) {
  // gently fade the ink layer so the paper keeps breathing
  ictx.fillStyle = 'rgba(244,239,230,0.018)';
  ictx.fillRect(0, 0, W, H);

  for (const t of targets) t.wob += dt * 2;

  if (mode === 'flying') {
    blob.vy += GRAV * dt;
    blob.vx *= 1 - AIRDRAG * dt;
    blob.x += blob.vx * dt;
    blob.y += blob.vy * dt;
    stampInk(blob.x, blob.y, blob.r * 0.9, 0.12);

    if (blob.x < blob.r) { blob.x = blob.r; blob.vx = -blob.vx * REST; }
    if (blob.x > W - blob.r) { blob.x = W - blob.r; blob.vx = -blob.vx * REST; }
    if (blob.y > H - blob.r) {
      blob.y = H - blob.r;
      blob.vy = -blob.vy * REST;
      blob.vx *= 0.7;
      stampInk(blob.x, blob.y, blob.r * 1.6, 0.18);
    }
    if (blob.y < blob.r) { blob.y = blob.r; blob.vy = -blob.vy * REST; }

    // target collisions
    for (const t of targets) {
      if (!t.alive) continue;
      if (dist2(blob.x, blob.y, t.x, t.y) < (blob.r + t.r) ** 2) {
        t.alive = false;
        comboThisFling++;
        const gained = 10 * comboThisFling;
        score += gained;
        shake = Math.min(shake + 7, 16);
        timeScale = 0.35;
        audio.pop(clamp(comboThisFling - 1, 0, 4));
        burst(t.x, t.y, t.r);
        stampInk(t.x, t.y, t.r * 1.4, 0.22);
      }
    }
    if (targets.every((t) => !t.alive)) {
      level++;
      audio.level();
      spawnLevel();
      restBlob();
    }

    // settle → return to pad
    const speed = Math.hypot(blob.vx, blob.vy);
    if (speed < 55 && blob.y > H - blob.r - 4) restBlob();
    if (blob.y > H + 200) restBlob();
  }

  // particles
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i]!;
    p.vy += GRAV * 0.5 * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.life -= dt;
    if (p.life <= 0) particles.splice(i, 1);
  }

  timeScale = lerp(timeScale, 1, dt * 4);
  shake = lerp(shake, 0, dt * 6);
}

function burst(x: number, y: number, r: number) {
  for (let i = 0; i < 16; i++) {
    const a = Math.random() * Math.PI * 2;
    const s = 120 + Math.random() * 360;
    particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 80, life: 0.4 + Math.random() * 0.4, r: 2 + Math.random() * (r * 0.18) });
  }
}

// ---- render -----------------------------------------------------------------
function drawBlob() {
  const stretch = clamp(Math.hypot(blob.vx, blob.vy) / 1600, 0, 0.5);
  const ang = Math.atan2(blob.vy, blob.vx);
  ctx.save();
  ctx.translate(blob.x, blob.y);
  ctx.rotate(ang);
  ctx.scale(1 + stretch, 1 - stretch * 0.6);
  // gooey: a core plus wobbling satellites, soft radial gradients
  const t = performance.now() / 300;
  for (let i = 0; i < 5; i++) {
    const oa = (i / 5) * Math.PI * 2 + t;
    const od = i === 0 ? 0 : blob.r * 0.5;
    const ox = Math.cos(oa) * od;
    const oy = Math.sin(oa) * od;
    const rr = blob.r * (i === 0 ? 1.05 : 0.62 + 0.08 * Math.sin(t * 1.7 + i));
    const g = ctx.createRadialGradient(ox, oy, rr * 0.2, ox, oy, rr);
    g.addColorStop(0, INK);
    g.addColorStop(0.7, INK);
    g.addColorStop(1, 'rgba(26,23,20,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(ox, oy, rr, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawAim() {
  if (mode !== 'aiming') return;
  const dx = aim.sx - aim.cx;
  const dy = aim.sy - aim.cy;
  // predicted trajectory
  let px = blob.x, py = blob.y, pvx = clamp(dx * 7.5, -MAXVEL, MAXVEL), pvy = clamp(dy * 7.5, -MAXVEL, MAXVEL);
  ctx.save();
  ctx.fillStyle = 'rgba(26,23,20,0.35)';
  for (let i = 0; i < 28; i++) {
    pvy += GRAV * 0.016;
    pvx *= 1 - AIRDRAG * 0.016;
    px += pvx * 0.016;
    py += pvy * 0.016;
    if (i % 2 === 0) {
      ctx.globalAlpha = 0.4 * (1 - i / 28);
      ctx.beginPath();
      ctx.arc(px, py, 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  // slingshot band
  ctx.strokeStyle = 'rgba(26,23,20,0.4)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(blob.x, blob.y);
  ctx.lineTo(aim.cx, aim.cy);
  ctx.stroke();
  ctx.restore();
}

function render() {
  ctx.clearRect(0, 0, W, H);
  ctx.save();
  if (shake > 0.3) ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);

  ctx.drawImage(ink, 0, 0, W, H);

  // targets — ink rings
  for (const t of targets) {
    if (!t.alive) continue;
    const wob = 1 + Math.sin(t.wob) * 0.06;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(t.x, t.y, t.r * wob, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(26,23,20,0.12)';
    ctx.beginPath();
    ctx.arc(t.x, t.y, t.r * 0.45, 0, Math.PI * 2);
    ctx.fill();
  }

  drawAim();
  drawBlob();

  for (const p of particles) {
    ctx.globalAlpha = clamp(p.life * 2, 0, 1);
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}

function syncHud() {
  if (score > best) {
    best = score;
    localStorage.setItem('vellum.best', String(best));
  }
  ui.score.textContent = String(score);
  ui.level.textContent = String(level);
  ui.best.textContent = String(best);
}

// ---- loop -------------------------------------------------------------------
let last = performance.now();
function frame(now: number) {
  let dt = (now - last) / 1000;
  last = now;
  dt = Math.min(dt, 1 / 30) * timeScale;
  // fixed-ish substeps for stable physics
  const steps = 2;
  for (let i = 0; i < steps; i++) step(dt / steps);
  render();
  syncHud();
  requestAnimationFrame(frame);
}

window.addEventListener('resize', resize);
resize();
spawnLevel();
restBlob();
requestAnimationFrame(frame);

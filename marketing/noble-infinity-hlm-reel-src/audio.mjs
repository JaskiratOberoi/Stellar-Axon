// Synthesises the reel's soundtrack, upbeat version: a 120 BPM electronic track with a four-on-the-floor
// kick, claps, hats, an off-beat bass and a bright plucked lead, plus interaction sounds timed to the video.
// Writes a 16-bit stereo WAV. Usage: node audio2.mjs out.wav
import { writeFileSync } from 'node:fs'

const SR = 44100
const DUR = 126
const N = Math.ceil(DUR * SR)
const L = new Float32Array(N), R = new Float32Array(N)       // drums and sounds: not ducked
const ML = new Float32Array(N), MR = new Float32Array(N)     // music bed: ducked under the kick
const SL = new Float32Array(N), SRv = new Float32Array(N)    // reverb send
const hz = (m) => 440 * Math.pow(2, (m - 69) / 12)
const TAU = Math.PI * 2
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v))
const seg = (t, a, b) => clamp((t - a) / (b - a))
let seed = 4242
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 * 2 - 1 }

/** Add a mono voice. fn(t) is the sample t seconds after its start. bed = true puts it in the ducked music bed. */
function voice(at, len, pan, gain, send, fn, bed = false) {
  const i0 = Math.max(0, Math.round(at * SR)), n = Math.min(N - i0, Math.round(len * SR))
  const gl = Math.cos((pan + 1) * Math.PI / 4) * gain, gr = Math.sin((pan + 1) * Math.PI / 4) * gain
  const A = bed ? ML : L, B = bed ? MR : R
  for (let i = 0; i < n; i++) {
    const v = fn(i / SR, i)
    A[i0 + i] += v * gl; B[i0 + i] += v * gr
    if (send) { SL[i0 + i] += v * gl * send; SRv[i0 + i] += v * gr * send }
  }
}

// ---- Arrangement: modern melodic house / future-bass palette ---------------------------
// Supersaw chord stabs that pump under the kick, an 808-style sub, a vocal-chop style lead hook,
// trap hat rolls, reverse swells into every scene change and impacts on the drops.
const BEAT = 0.5, BAR = 2.0, STEP = BEAT / 4
const CH = [
  { bass: 41, t: [57, 60, 64, 67] },   // Fmaj9
  { bass: 43, t: [59, 62, 64, 67] },   // G6
  { bass: 45, t: [57, 60, 64, 67] },   // Am7
  { bass: 40, t: [59, 62, 64, 67] }    // Em7
]
const DROP = 10, CRIT_A = 14, CRIT_B = 16, BREAK_A = 112, BREAK_B = 118, LAST = 124
const inR = (t, a, b) => t >= a - 1e-6 && t < b - 1e-6
const groove = (t) => inR(t, DROP, CRIT_A) || inR(t, CRIT_B, 60) || inR(t, 62, 94) || inR(t, 96, BREAK_A) || inR(t, BREAK_B, LAST)
const lift = (t) => inR(t, 62, 72) || inR(t, 96, BREAK_A) || inR(t, BREAK_B, LAST)
const leadOn = (t) => inR(t, 22, 46) || inR(t, 54, 60) || inR(t, 80, 94) || lift(t)

/** Band-limited sawtooth sample for phase p (0..1) and phase step dt. */
function saw(p, dt) {
  let v = 2 * p - 1
  if (p < dt) { const x = p / dt; v -= x + x - x * x - 1 } else if (p > 1 - dt) { const x = (p - 1) / dt; v -= x * x + x + x + 1 }
  return v
}
/** Supersaw chord: three detuned saws per note through a low-pass that closes as the note decays. */
function chord(at, len, tones, cutoff, gain, pluck = 1, send = 0.35) {
  tones.forEach((m, k) => {
    for (const det of [-13, 0, 13]) {
      const f = hz(m) * Math.pow(2, det / 1200), dt = f / SR
      let p = Math.abs(rnd()), l1 = 0, l2 = 0
      voice(at, len + 0.12, (k - 1.5) / 2.2 + det / 26, gain, send, (t) => {
        p += dt; if (p >= 1) p -= 1
        const fc = cutoff * (pluck ? 0.3 + 0.7 * Math.exp(-t * 7) : Math.min(1, 0.4 + t / len))
        const a = 1 - Math.exp(-TAU * Math.min(fc, 16000) / SR)
        l1 += a * (saw(p, dt) - l1); l2 += a * (l1 - l2)
        const env = Math.min(t / 0.005, 1) * (pluck ? 0.45 + 0.55 * Math.exp(-t * 6) : Math.min(1, t / (len * 0.4))) * (1 - seg(t, len, len + 0.12))
        return l2 * env
      }, true)
    }
  })
}
/** Vocal-chop style lead: a saw through two vowel formants, scooping up into the note. */
function vox(at, len, m, gain, pan) {
  const f1 = hz(m), dtBase = f1 / SR
  const mk = (f0, q) => { const w = TAU * f0 / SR, al = Math.sin(w) / (2 * q); return { b0: al / (1 + al), a1: -2 * Math.cos(w) / (1 + al), a2: (1 - al) / (1 + al), x1: 0, x2: 0, y1: 0, y2: 0 } }
  const run = (b, x) => { const y = b.b0 * x - b.b0 * b.x2 - b.a1 * b.y1 - b.a2 * b.y2; b.x2 = b.x1; b.x1 = x; b.y2 = b.y1; b.y1 = y; return y }
  for (const [delay, g, pn] of [[0, 1, pan], [0.375, 0.34, -pan * 1.6], [0.75, 0.15, pan * 1.6]]) {
    const A = mk(780, 5), B = mk(1250, 6), C = mk(2700, 7)
    let p = 0, lp = 0
    voice(at + delay, len + 0.1, clamp(pn, -1, 1), gain * g, 0.55, (t) => {
      const bend = Math.pow(2, (-2.2 * Math.exp(-t * 55) + 0.12 * Math.sin(TAU * 5.6 * t) * seg(t, 0.12, 0.3)) / 12)
      const dt = dtBase * bend
      p += dt; if (p >= 1) p -= 1
      const s = saw(p, dt)
      lp += 0.12 * (s - lp)
      const env = Math.min(t / 0.008, 1) * (0.7 + 0.3 * Math.exp(-t * 5)) * (1 - seg(t, len, len + 0.1))
      return (run(A, s) * 1.5 + run(B, s) * 1.1 + run(C, s) * 0.5 + lp * 0.35) * env
    }, true)
  }
}
function kick(at, g) {
  voice(at, 0.34, 0, g, 0, (t) => {
    const body = Math.sin(TAU * (46 * t + 130 / 38 * (1 - Math.exp(-t * 38)))) * Math.exp(-t * 10)
    const snap = rnd() * Math.exp(-t * 500) * 0.45 + Math.sin(TAU * 2400 * t) * Math.exp(-t * 380) * 0.3
    return Math.tanh((body * 1.7 + snap) * 1.5) * Math.min(t / 0.001, 1)
  })
}
function snare(at, g) {
  let lp = 0, prev = 0
  voice(at, 0.3, 0.04, g, 0.6, (t) => {
    const x = rnd(); lp += 0.55 * (x - lp); const bp = lp - prev * 0.8; prev = lp
    const flam = Math.exp(-((t % 0.012) * 300)) * (t < 0.036 ? 1 : 0) + (t >= 0.036 ? Math.exp(-(t - 0.036) * 17) : 0)
    return bp * flam * 2.2 + Math.sin(TAU * (185 + 60 * Math.exp(-t * 40)) * t) * Math.exp(-t * 28) * 0.7
  })
}
function hat(at, g, open = false, pan = 0.3) {
  let p1 = 0, p2 = 0
  voice(at, open ? 0.26 : 0.045, pan, g, open ? 0.25 : 0, (t) => {
    const x = rnd(); const hp = x - 1.7 * p1 + 0.75 * p2; p2 = p1; p1 = x
    return hp * Math.exp(-t * (open ? 13 : 110)) * 0.55
  })
}
function riser(at, len, gain) {
  let lp1 = 0, lp2 = 0
  voice(at, len, 0, gain, 0.4, (t) => {
    const k = t / len, c = 0.01 + 0.5 * k * k
    lp1 += c * (rnd() - lp1); lp2 += c * (lp1 - lp2)
    return (lp1 - lp2 * 0.5) * k * k * 3
  })
}
/** Reverse cymbal that swells into a downbeat. */
function swell(end, len, gain) {
  let prev = 0
  voice(end - len, len, 0, gain, 0.5, (t) => { const x = rnd(); const hp = x - prev * 0.92; prev = x; const k = t / len; return hp * k * k * k * (1 - seg(t, len - 0.012, len)) })
}
function crash(at, gain) {
  let prev = 0
  voice(at, 2.4, 0, gain, 0.6, (t) => { const x = rnd(); const hp = x - prev * 0.9; prev = x; return hp * Math.exp(-t * 2.4) * Math.min(t / 0.002, 1) })
}
/** Sub drop that lands with a new section. */
function impact(at, gain) {
  voice(at, 1.5, 0, gain, 0.2, (t) => Math.tanh(Math.sin(TAU * (34 * t + 60 / 9 * (1 - Math.exp(-t * 9)))) * 2) * Math.exp(-t * 3.2) * Math.min(t / 0.002, 1))
}
function roll(at, len, gain) {
  let t = 0
  while (t < len - 0.01) {
    const k = t / len
    snare(at + t, gain * (0.35 + 0.65 * k))
    t += k > 0.66 ? 0.0625 : k > 0.33 ? 0.125 : 0.25
  }
}

// Kicks, and the sidechain they drive.
const kicks = []
for (let b = 0; b * BEAT < DUR; b++) {
  const at = b * BEAT
  if (groove(at)) kicks.push([at, 0.56])
  else if (inR(at, 4, 8) && b % 2 === 0) kicks.push([at, 0.4])
  else if (inR(at, 8, 9.5)) kicks.push([at, 0.46])
}
for (const at of [14.5, 14.75, 15.5, 15.75]) kicks.push([at, 0.34])   // a heartbeat under the critical result
kicks.push([LAST, 0.66])
const duck = new Float32Array(N).fill(1)
for (const [at, g] of kicks) {
  kick(at, g)
  const depth = g > 0.5 ? 0.66 : 0.38, i0 = Math.round(at * SR)
  for (let i = 0; i < 0.45 * SR && i0 + i < N; i++) duck[i0 + i] = Math.min(duck[i0 + i], 1 - depth * Math.exp(-(i / SR) * 7.5))
}

// The lead hook: two bars, [step, length in steps, note].
const HOOK = [[0, 2, 76], [3, 2, 79], [6, 3, 81], [10, 2, 79], [12, 2, 76], [14, 2, 74], [16, 3, 72], [20, 2, 74], [22, 4, 76], [28, 2, 69], [30, 2, 72]]
const HOOK2 = [[0, 2, 76], [3, 2, 79], [6, 3, 81], [10, 2, 84], [12, 2, 81], [14, 2, 79], [16, 3, 76], [20, 2, 79], [22, 4, 81], [28, 2, 79], [30, 2, 76]]

const bars = Math.ceil(LAST / BAR)
let lastBass = CH[0].bass
for (let b = 0; b < bars; b++) {
  const t0 = b * BAR, ch = CH[b % 4]

  // Chords.
  if (t0 < 4) chord(t0, BAR, ch.t, 700 + t0 * 150, 0.04 * seg(t0, -0.5, 1.5) + 0.02, 0, 0.8)
  else if (inR(t0, CRIT_A, CRIT_B)) chord(t0, BAR, ch.t.map((m) => m - 12), 600, 0.06, 0, 0.8)
  else if (inR(t0, BREAK_A, BREAK_B)) chord(t0, BAR, ch.t, 1100 + (t0 - BREAK_A) * 500, 0.07, 0, 0.9)
  else if (t0 < LAST) {
    const cutoff = t0 < DROP ? 500 + (t0 - 4) * 420 : (inR(t0, CRIT_B, 20) || inR(t0, 46, 54) || inR(t0, 72, 80)) ? 2500 : lift(t0) ? 6500 : 4200
    for (const st of [0, 3, 6, 8, 11, 14]) {
      const at = t0 + st * STEP
      if (inR(at, 9.5, DROP)) continue          // a breath before the drop
      chord(at, st === 8 ? 0.34 : 0.24, ch.t, cutoff, t0 < DROP ? 0.04 : 0.058)
    }
    if (lift(t0)) chord(t0, BAR, ch.t.map((m) => m + 12), 3200, 0.016, 0, 0.9)   // airy top layer
  }

  // Sub and mid bass.
  if (groove(t0)) {
    const f0 = hz(lastBass - 12), f1 = hz(ch.bass - 12)
    let ph = 0
    voice(t0, BAR - 0.04, 0, 0.17, 0, (t) => {
      const f = f1 + (f0 - f1) * Math.exp(-t * 40)
      ph += TAU * f / SR
      return Math.tanh(Math.sin(ph) * 2.4) * 0.7 * Math.min(t / 0.01, 1) * (1 - seg(t, BAR - 0.12, BAR - 0.04))
    }, true)
    for (const st of [2, 6, 10, 14]) {
      const f = hz(ch.bass + (st === 14 ? 12 : 0)), dt = f / SR
      let p = 0, l1 = 0, l2 = 0
      voice(t0 + st * STEP, 0.2, 0, 0.15, 0, (t) => {
        p += dt; if (p >= 1) p -= 1
        const a = 1 - Math.exp(-TAU * (260 + 900 * Math.exp(-t * 22)) / SR)
        l1 += a * (saw(p, dt) - l1); l2 += a * (l1 - l2)
        return l2 * Math.min(t / 0.004, 1) * Math.exp(-t * 9) * 1.6
      }, true)
    }
    lastBass = ch.bass
  }

  // Lead.
  if (leadOn(t0)) {
    const notes = (lift(t0) ? HOOK2 : HOOK).filter(([st]) => (b % 2 === 0 ? st < 16 : st >= 16))
    for (const [st, ln, m] of notes) {
      const at = t0 + (st % 16) * STEP
      if (at > LAST - 0.3) continue
      vox(at, ln * STEP * 0.9, m, lift(t0) ? 0.2 : 0.17, st % 2 ? 0.3 : -0.3)
    }
  }

  // Drums.
  for (let q = 0; q < 4; q++) {
    const at = t0 + q * BEAT
    if (groove(at) && (q === 1 || q === 3)) snare(at, 0.3)
    if (!groove(at)) { if (inR(at, 6, 9.5)) hat(at + BEAT / 2, 0.05); continue }
    const rollBeat = q === 3 && (b % 4 === 3 || (lift(t0) && b % 2 === 1))
    if (rollBeat) {
      // Trap-style roll: thirty-second notes rising into the next bar.
      for (let i = 0; i < 8; i++) hat(at + i * STEP / 2, 0.03 + 0.05 * (i / 7), false, i % 2 ? 0.45 : -0.45)
    } else {
      for (let s = 0; s < 4; s++) hat(at + s * STEP, s === 2 ? 0.07 : s === 0 ? 0.028 : 0.042, false, s % 2 ? 0.4 : -0.4)
    }
    if (q % 2 === 0 || lift(t0)) hat(at + BEAT / 2, 0.055, true, 0.2)
    // A rim tick on a syncopated step keeps the groove moving.
    if (q === 2) voice(at + 3 * STEP, 0.06, -0.5, 0.07, 0.3, (t) => Math.sin(TAU * 1700 * t) * Math.exp(-t * 90))
  }
}

// Transitions.
riser(8.0, 2.0, 0.2); roll(8.0, 1.5, 0.22)
for (const at of [10, 20, 30, 38, 46, 54, 72, 80, 88, 106]) swell(at, 1.4, 0.12)
swell(14, 1.0, 0.1); riser(15.0, 1.0, 0.14); swell(16, 0.9, 0.12)
riser(60.5, 1.5, 0.18); roll(61.0, 1.0, 0.2); riser(94.5, 1.5, 0.18); roll(95.0, 1.0, 0.2)
for (const at of [10, 62, 96, 118]) { impact(at, 0.34); crash(at, 0.15) }
for (const at of [16, 30, 46, 80]) crash(at, 0.085)
voice(CRIT_A, 2.0, 0, 0.22, 0.4, (t) => Math.sin(TAU * hz(29) * t) * Math.min(t / 0.03, 1) * (1 - seg(t, 1.6, 2.0)))
voice(BREAK_A, 6.0, 0, 0.18, 0.5, (t) => Math.sin(TAU * hz(29) * t) * Math.min(t / 0.04, 1) * Math.exp(-t * 0.6))
riser(116.5, 1.5, 0.18); roll(117.0, 1.0, 0.2)
crash(LAST, 0.15); impact(LAST, 0.3)
chord(LAST, 1.8, [57, 60, 64, 67, 72, 76], 5000, 0.03, 1, 1)

// ---- Interaction sounds ---------------------------------------------------------
function click(at, gain = 0.26, pan = 0) {
  voice(at, 0.07, pan, gain, 0.25, (t) => Math.sin(TAU * (1500 + 900 * Math.exp(-t * 90)) * t) * Math.exp(-t * 85) * 0.8 + rnd() * 0.35 * Math.exp(-t * 260))
  voice(at + 0.045, 0.05, pan, gain * 0.35, 0, (t) => Math.sin(TAU * 950 * t) * Math.exp(-t * 110))
}
function key(at) {
  voice(at, 0.045, 0.1, 0.16, 0.15, (t) => Math.sin(TAU * 2300 * t) * Math.exp(-t * 150) * 0.6 + rnd() * 0.5 * Math.exp(-t * 320))
}
function whoosh(at, len = 0.55, gain = 0.075, dir = 1) {
  let lp1 = 0, lp2 = 0
  voice(at, len, 0, gain, 0.4, (t) => {
    const k = t / len, env = Math.sin(Math.PI * Math.pow(k, 0.8)), cut = 0.02 + 0.22 * (dir > 0 ? k : 1 - k)
    lp1 += cut * (rnd() - lp1); lp2 += cut * (lp1 - lp2)
    return lp2 * env * env * 3
  })
}
function chime(at, a, b, gain = 0.12) {
  for (const [m, d] of [[a, 0], [b, 0.11]]) {
    const f = hz(m)
    voice(at + d, 1.1, d ? 0.25 : -0.25, gain, 1, (t) => (Math.sin(TAU * f * t) + 0.25 * Math.sin(TAU * f * 2.01 * t) * Math.exp(-t * 6)) * Math.min(t / 0.003, 1) * Math.exp(-t * 4.5))
  }
}
function shimmer(at, notes, gain = 0.06) {
  notes.forEach((m, i) => {
    const f = hz(m)
    voice(at + i * 0.07, 2.6, (i % 2 ? 1 : -1) * 0.5, gain, 1.2, (t) => (Math.sin(TAU * f * t) + 0.2 * Math.sin(TAU * f * 3 * t) * Math.exp(-t * 5)) * Math.min(t / 0.004, 1) * Math.exp(-t * 1.9))
  })
}
/** Soft rounded pop for something appearing. */
function pop(at, m, gain = 0.09, pan = 0) {
  const f = hz(m)
  voice(at, 0.3, pan, gain, 0.5, (t) => Math.sin(TAU * f * (1 + 0.5 * Math.exp(-t * 60)) * t) * Math.min(t / 0.003, 1) * Math.exp(-t * 16))
}
/** Tiny tick for a chip, a dot or a typed letter. */
function tick(at, m, gain = 0.05, pan = 0) {
  const f = hz(m)
  voice(at, 0.08, pan, gain, 0.3, (t) => Math.sin(TAU * f * t) * Math.min(t / 0.002, 1) * Math.exp(-t * 60))
}
/** Two-tone alert for a critical result. */
function alert(at, gain = 0.15) {
  for (const [d, m] of [[0, 84], [0.16, 79], [0.32, 84], [0.48, 79]]) {
    const f = hz(m)
    voice(at + d, 0.15, 0, gain, 0.4, (t) => (Math.sin(TAU * f * t) + 0.4 * Math.sin(TAU * f * 2 * t)) * Math.min(t / 0.004, 1) * (1 - seg(t, 0.09, 0.15)))
  }
  voice(at, 0.7, 0, 0.3, 0.2, (t) => Math.sin(TAU * (40 + 50 * Math.exp(-t * 14)) * t) * Math.exp(-t * 5))
}
const warn = (at, a = 79, b = 73, g = 0.13) => voice(at, 0.4, 0, g, 0.5, (t) => (Math.sin(TAU * hz(a) * t) + Math.sin(TAU * hz(b) * t)) * Math.min(t / 0.004, 1) * Math.exp(-t * 10))
const thud = (at, g = 0.14) => voice(at, 0.3, 0, g, 0.3, (t) => Math.sin(TAU * 170 * t) * Math.exp(-t * 26))
const typing = (at, n, step = 0.11) => { for (let i = 0; i < n; i++) voice(at + i * step, 0.04, 0.15, 0.055, 0.1, (t) => Math.sin(TAU * (2100 + (i % 5) * 90) * t) * Math.exp(-t * 170) * 0.6 + rnd() * 0.4 * Math.exp(-t * 320)) }
const pops = (at, n, step, base = 72, scale = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21], g = 0.07) => { for (let i = 0; i < n; i++) pop(at + i * step, base + scale[i % scale.length], g, i % 2 ? 0.3 : -0.3) }
const ticks = (at, n, step, base = 81, g = 0.05) => { for (let i = 0; i < n; i++) tick(at + i * step, base + [0, 2, 4, 7, 9, 12][i % 6] + Math.floor(i / 6) * 12 % 24, g, i % 2 ? 0.4 : -0.4) }
// Intro and hook
shimmer(0.2, [69, 76, 81, 88], 0.055); whoosh(0.5, 1.3, 0.06); pop(1.3, 69, 0.09); ticks(2.9, 3, 0.14, 84)
whoosh(4.6, 0.6, 0.07); pop(5.15, 64, 0.06); pop(6.0, 69, 0.1); pops(7.0, 4, 0.28, 72)
// 1 ICU
whoosh(9.6, 0.6, 0.07); pops(10.6, 5, 0.2, 69); alert(11.6); ticks(12.2, 2, 0.3, 84)
warn(14.0, 84, 78, 0.14); thud(14.0); click(16.0); chime(16.06, 76, 88, 0.14); tick(16.3, 88, 0.06)
// 2 Early warning
for (const [i, at] of [20.8, 21.75, 22.0, 22.25, 23.2].entries()) pop(at, 67 + i * 3, 0.08)
pops(23.3, 3, 0.15, 76); warn(24.6, 81, 76, 0.11); typing(25.0, 20); chime(27.9, 76, 83, 0.1); ticks(28.25, 8, 0.1, 79, 0.04)
// 3 Morning rounds
pops(30.4, 6, 0.18, 69); chime(32.3, 76, 83, 0.08); tick(32.8, 88, 0.06); tick(33.4, 90, 0.06); tick(34.0, 80, 0.07); pop(35.0, 76); pop(35.8, 81)
// 4 Assistant
typing(38.5, 14); chime(40.5, 79, 86, 0.09); pops(40.9, 3, 0.3, 74); tick(41.9, 91, 0.05); ticks(42.7, 4, 0.18, 84); pop(44.2, 79)
// 5 Sample tracking
pops(46.5, 4, 0.6, 69, [0, 4, 7, 12], 0.09); pop(49.2, 76); ticks(49.6, 3, 0.3, 88); pop(51.2, 79); ticks(52.0, 3, 0.15, 84)
// 6 Retesting
pops(54.5, 3, 0.3, 72); ticks(55.5, 3, 0.3, 86); warn(57.3, 79, 73, 0.11); tick(58.6, 76, 0.07); pops(59.4, 2, 0.15, 79)
// 7 Axon
whoosh(61.5, 0.6, 0.08); pop(62.8, 72)
for (let i = 0; i < 9; i++) tick(63.5 + i * 0.42, 79 + [0, 2, 4, 5, 7, 9, 11, 12, 14][i], 0.065, i % 2 ? 0.35 : -0.35)
warn(67.28, 70, 64, 0.15); thud(68.0); pops(69.0, 3, 0.15, 74)
// 8 Quality
for (let i = 0; i < 24; i++) tick(72.6 + i * 2.7 / 23, 76 + [0, 2, 4, 7][i % 4], i === 18 ? 0 : 0.035, i / 12 - 1)
warn(74.71, 84, 78, 0.13); ticks(75.35, 6, 0.1, 79); pops(76.2, 8, 0.13, 72, undefined, 0.045); pop(78.3, 81)
// 9 Infection surveillance
warn(80.4, 82, 76, 0.1); ticks(81.5, 5, 0.2, 86, 0.06); warn(84.2, 77, 72, 0.1); pops(85.3, 3, 0.15, 74)
// 10 Inventory
pops(88.4, 4, 0.2, 72); chime(90.6, 76, 83, 0.09); typing(91.0, 13); pop(93.0, 74); pop(93.8, 79); chime(94.0, 81, 88, 0.07)
// 11 Management
pops(97.2, 6, 0.14, 72, undefined, 0.06); tick(97.9, 93, 0.06); ticks(99.8, 5, 0.16, 81); ticks(102.4, 4, 0.15, 86)
// 12 Departments
pops(106.3, 10, 0.1, 69, undefined, 0.065)
// Architecture and outro
whoosh(111.5, 0.7, 0.08); pops(112.3, 2, 0.12, 72); pop(112.9, 76, 0.09); pop(113.5, 81, 0.1); ticks(114.2, 6, 0.1, 84); chime(115.2, 81, 88, 0.08)
whoosh(117.5, 0.7, 0.085); shimmer(118.2, [69, 72, 76, 81, 84, 88], 0.075); pop(119.3, 69, 0.09); ticks(120.9, 12, 0.07, 81, 0.035); shimmer(121.5, [76, 81, 88, 93], 0.045)

// ---- Reverb, sidechain and master -------------------------------------------------
function reverb(input, offset) {
  const out = new Float32Array(N)
  for (const [d, fb] of [[1557, .77], [1617, .76], [1491, .78], [1422, .75]]) {
    const len = d + offset, buf = new Float32Array(len); let p = 0, lp = 0
    for (let i = 0; i < N; i++) { const y = buf[p]; lp += 0.4 * (y - lp); buf[p] = input[i] + lp * fb; p = (p + 1) % len; out[i] += y * 0.25 }
  }
  for (const d of [225 + offset, 556 + offset]) {
    const buf = new Float32Array(d); let p = 0
    for (let i = 0; i < N; i++) { const b = buf[p]; const y = -0.5 * out[i] + b; buf[p] = out[i] + 0.5 * y; p = (p + 1) % d; out[i] = y }
  }
  return out
}
const wl = reverb(SL, 0), wr = reverb(SRv, 23)
const WET = 0.22
let peak = 0
for (let i = 0; i < N; i++) {
  const fade = 1 - seg(i / SR, DUR - 0.9, DUR - 0.03)
  L[i] = (L[i] + (ML[i] + wl[i] * WET) * duck[i]) * fade
  R[i] = (R[i] + (MR[i] + wr[i] * WET) * duck[i]) * fade
  peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]))
}
// Saturating limiter for punch, then normalise to about -1 dBFS.
const drive = 1.55 / peak
let peak2 = 0, sum = 0
for (let i = 0; i < N; i++) {
  L[i] = Math.tanh(L[i] * drive); R[i] = Math.tanh(R[i] * drive)
  peak2 = Math.max(peak2, Math.abs(L[i]), Math.abs(R[i])); sum += L[i] * L[i] + R[i] * R[i]
}
const norm = 0.84 / peak2
const pcm = Buffer.alloc(44 + N * 4)
pcm.write('RIFF', 0); pcm.writeUInt32LE(36 + N * 4, 4); pcm.write('WAVEfmt ', 8); pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20)
pcm.writeUInt16LE(2, 22); pcm.writeUInt32LE(SR, 24); pcm.writeUInt32LE(SR * 4, 28); pcm.writeUInt16LE(4, 32); pcm.writeUInt16LE(16, 34)
pcm.write('data', 36); pcm.writeUInt32LE(N * 4, 40)
for (let i = 0; i < N; i++) {
  pcm.writeInt16LE(Math.round(clamp(L[i] * norm, -1, 1) * 32767), 44 + i * 4)
  pcm.writeInt16LE(Math.round(clamp(R[i] * norm, -1, 1) * 32767), 46 + i * 4)
}
writeFileSync(process.argv[2], pcm)
const db = (v) => (20 * Math.log10(v)).toFixed(1)
console.log('raw peak', peak.toFixed(3), '| final peak', db(peak2 * norm), 'dBFS | rms', db(Math.sqrt(sum / (2 * N)) * norm), 'dBFS |', (N / SR).toFixed(2), 's')

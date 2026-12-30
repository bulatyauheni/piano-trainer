// Run: node tests/pitch.test.js
// Synthetic piano-like tones (decaying harmonics, slight inharmonicity, noise) through the same
// windowed FFT -> dB pipeline as the browser's AnalyserNode.
'use strict';
const assert = require('assert');
const path = require('path');
globalThis.PT = { songs: [] };
const P = require(path.join(__dirname, '../js/pitch.js'));

const SR = 48000, N = 8192;
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;

function signal(notes, { noise = 0.002, detune = 0 } = {}) {
  const x = new Float64Array(N);
  for (const m of notes) {
    const f0 = P.hz(m) * 2 ** (detune / 1200);
    const amps = m < 48 ? [0.5, 1, 0.7, 0.5, 0.3, 0.2, 0.15, 0.1] : [1, 0.55, 0.35, 0.2, 0.12, 0.08];
    amps.forEach((a, i) => {
      const h = i + 1, f = f0 * h * Math.sqrt(1 + 0.0004 * h * h), ph = rnd() * Math.PI;
      if (f < SR / 2) for (let t = 0; t < N; t++) x[t] += 0.2 * a * Math.sin(2 * Math.PI * f * t / SR + ph);
    });
  }
  for (let t = 0; t < N; t++) x[t] += noise * rnd();
  return x;
}

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = -2 * Math.PI / len;
    for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) {
      const wr = Math.cos(a * k), wi = Math.sin(a * k);
      const xr = re[i + k + len / 2] * wr - im[i + k + len / 2] * wi;
      const xi = re[i + k + len / 2] * wi + im[i + k + len / 2] * wr;
      re[i + k + len / 2] = re[i + k] - xr; im[i + k + len / 2] = im[i + k] - xi;
      re[i + k] += xr; im[i + k] += xi;
    }
  }
}

// Blackman window and 20·log10(|X|/N), like AnalyserNode.
function spectrum(x) {
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let t = 0; t < N; t++) {
    const w = 0.42 - 0.5 * Math.cos(2 * Math.PI * t / N) + 0.08 * Math.cos(4 * Math.PI * t / N);
    re[t] = x[t] * w;
  }
  fft(re, im);
  const db = new Float32Array(N / 2);
  for (let k = 0; k < N / 2; k++) db[k] = 20 * Math.log10(Math.hypot(re[k], im[k]) / N + 1e-12);
  return P.frame(db, SR / N);
}

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('ok -', name); }
const name = m => ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'][m % 12] + (Math.floor(m / 12) - 1);

test('single notes C3..C6 are found, neighbours are not', () => {
  for (let m = 48; m <= 84; m++) {
    const F = spectrum(signal([m]));
    assert.ok(P.present(F, m, [m]), name(m) + ' should be present');
    for (const d of [-2, -1, 1, 2]) assert.ok(!P.present(F, m + d, [m + d]), name(m + d) + ' heard while ' + name(m) + ' plays');
  }
});

test('low notes A1..B2 are found', () => {
  for (let m = 33; m < 48; m++) assert.ok(P.present(spectrum(signal([m])), m, [m]), name(m));
});

test('slightly out-of-tune piano (+25 cents) still matches', () => {
  for (const m of [55, 60, 64, 72]) assert.ok(P.present(spectrum(signal([m], { detune: 25 })), m, [m]), name(m));
});

test('octave errors: lower octave played does not count, higher octave does not count', () => {
  for (const m of [60, 64, 67, 72]) {
    assert.ok(!P.present(spectrum(signal([m - 12])), m, [m]), name(m - 12) + ' counted as ' + name(m));
    assert.ok(!P.present(spectrum(signal([m + 12])), m, [m]), name(m + 12) + ' counted as ' + name(m));
  }
});

test('a fifth played does not count as the note an octave above', () => {
  // G4 shares harmonics with C4 but has no fundamental at G4 when only C4 sounds
  assert.ok(!P.present(spectrum(signal([60])), 67, [67]));
});

test('chords: every note of the chord is found', () => {
  const chords = [[60, 64, 67], [57, 60, 64], [55, 59, 62, 67], [53, 57, 60, 65], [57, 60, 65]];
  for (const c of chords) {
    const F = spectrum(signal(c));
    for (const m of c) assert.ok(P.present(F, m, c), name(m) + ' in ' + c.map(name).join('+'));
  }
});

test('chords: a missing note of the chord is not found', () => {
  const F = spectrum(signal([60, 67])); // C+G, E missing
  assert.ok(!P.present(F, 64, [60, 64, 67]));
});

test('silence and noise give nothing', () => {
  const F = spectrum(signal([], { noise: 0.05 }));
  for (let m = 36; m <= 84; m++) assert.ok(!P.present(F, m, [m]), name(m));
  assert.strictEqual(P.strongest(F, 36, 96), null);
});

test('strongest note is reported for feedback', () => {
  for (const m of [50, 57, 60, 64, 71, 76]) assert.strictEqual(P.strongest(spectrum(signal([m])), 36, 96), m, name(m));
});

console.log(`\n${passed} tests passed`);

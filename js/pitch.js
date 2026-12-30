/*
 * Checking whether expected notes sound, from a magnitude spectrum in dB
 * (as AnalyserNode.getFloatFrequencyData gives it).
 *
 * The trainer always knows which note or chord comes next, so it never has to transcribe
 * freely: for each expected note it measures how far its harmonics stand above the local
 * spectral floor. Pure functions, no browser APIs: tested in node (tests/pitch.test.js).
 */
(function (global) {
  'use strict';
  const PT = (global.PT = global.PT || { songs: [] });

  const hz = m => 440 * 2 ** ((m - 69) / 12);
  const FLOOR_HALF = 24; // bins on each side used for the local floor

  // One frame of analysis: the spectrum plus a smoothed floor (mean dB around each bin).
  function frame(db, binHz) {
    const n = db.length, pre = new Float64Array(n + 1);
    for (let k = 0; k < n; k++) pre[k + 1] = pre[k] + (db[k] > -200 ? db[k] : -200);
    const floor = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const a = Math.max(0, k - FLOOR_HALF), b = Math.min(n, k + FLOOR_HALF + 1);
      floor[k] = (pre[b] - pre[a]) / (b - a);
    }
    return { db, floor, binHz, n };
  }

  // Height in dB of the strongest bin near frequency f above the local floor (0 if none).
  function rise(F, f, tolSemis) {
    const k = f / F.binHz;
    if (k < 2 || k >= F.n - 2) return 0;
    const span = k * (2 ** (tolSemis / 12) - 1) + 1.5;
    let best = -Infinity, at = 0;
    // Only real peaks count: a local maximum whose interpolated frequency is within tolSemis of f.
    // (The slope of a neighbouring note's peak is not a maximum; a neighbour's peak is too far away.)
    const db = F.db;
    for (let j = Math.max(1, Math.floor(k - span)); j <= Math.min(F.n - 2, Math.ceil(k + span)); j++) {
      if (!(db[j] > best && db[j] >= db[j - 1] && db[j] >= db[j + 1])) continue;
      const den = db[j - 1] - 2 * db[j] + db[j + 1];
      const exact = j + (den < 0 ? 0.5 * (db[j - 1] - db[j + 1]) / den : 0);
      if (Math.abs(12 * Math.log2(exact / k)) > tolSemis) continue;
      best = db[j];
      at = j;
    }
    if (best === -Infinity) return 0;
    return Math.max(0, best - F.floor[at]);
  }

  // How strongly note m sounds: weighted sum of its harmonics' rises, plus the first two separately.
  function salience(F, m) {
    const f0 = hz(m);
    let s = 0, h1 = 0, h2 = 0;
    for (let h = 1; h <= 6; h++) {
      const f = f0 * h;
      if (f > 6000) break;
      const r = rise(F, f, h === 1 ? 0.35 : 0.45);
      if (h === 1) h1 = r;
      if (h === 2) h2 = r;
      s += r / Math.sqrt(h);
    }
    return { s, h1, h2 };
  }

  const DEFAULTS = { peak: 12, sum: 26 };

  // Is note m sounding? `chord` is the whole expected chord, so its own notes don't count against m.
  function present(F, m, chord, opt) {
    const o = Object.assign({}, DEFAULTS, opt);
    const { s, h1, h2 } = salience(F, m);
    // A piano's fundamental is strong from about C3 up; below that it may be weaker than the octave.
    // Below that some fundamental must still be there, or every note's octave would pass for it.
    if ((m >= 48 ? h1 : Math.max(h1, h2)) < o.peak || h1 < o.peak / 2 || s < o.sum) return false;
    // The note an octave lower also has every harmonic of m. It gives itself away by the
    // harmonics m lacks: f/2 and 1.5·f. Ignore this when the chord itself explains 1.5·f.
    const fifthInChord = (chord || []).some(c => c === m + 7 || c === m + 19 || c === m - 5);
    if (!fifthInChord && !(chord || []).includes(m - 12)) {
      const f0 = hz(m);
      if (rise(F, f0 / 2, 0.35) >= o.peak && rise(F, f0 * 1.5, 0.35) >= o.peak) return false;
    }
    return true;
  }

  // The note that sounds most clearly in [lo, hi], for showing what the trainer hears.
  function strongest(F, lo, hi, opt) {
    const o = Object.assign({}, DEFAULTS, opt);
    let best = null, bs = 0;
    for (let m = lo; m <= hi; m++) {
      const { s, h1 } = salience(F, m);
      if (s > bs && h1 >= o.peak && s >= o.sum) { bs = s; best = m; }
    }
    // Prefer the lower octave when it explains the winner (common error: hearing the 2nd harmonic).
    if (best !== null && best - 12 >= lo && salience(F, best - 12).h1 >= o.peak && present(F, best - 12, [best - 12], o)) best -= 12;
    return best;
  }

  PT.pitch = { hz, frame, rise, salience, present, strongest, DEFAULTS };
  if (typeof module !== 'undefined') module.exports = PT.pitch;
})(typeof window !== 'undefined' ? window : globalThis);

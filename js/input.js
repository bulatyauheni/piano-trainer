/*
 * What the player presses: computer keyboard, MIDI keyboard and microphone.
 * Every source reports a struck note through PT.input.onHit(midi, source).
 * The microphone only checks the notes it is told to expect (PT.input.expect),
 * using js/pitch.js, and reports a note once per new strike (onset).
 */
(function (global) {
  'use strict';
  const PT = (global.PT = global.PT || { songs: [] });

  const input = {
    onHit: () => {},        // set by the app: (midi, source) => void
    onHeard: () => {},      // microphone feedback: (midi | null, level 0..1) => void
    onStatus: () => {},     // (text) => void
    expected: [],
    sensitivity: 5,         // 1..10
    octave: 4,              // computer keyboard: octave of the A key
  };

  // ---------- computer keyboard ----------
  // A row is white keys from C, W/E/T/Y/U are the black ones; Z and X shift the octave.
  const KEYMAP = { KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7, KeyY: 8, KeyH: 9, KeyU: 10, KeyJ: 11, KeyK: 12, KeyO: 13, KeyL: 14, KeyP: 15, Semicolon: 16 };
  input.keyMidi = code => (code in KEYMAP ? 12 * (input.octave + 1) + KEYMAP[code] : null);
  global.addEventListener && global.addEventListener('keydown', e => {
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && e.target.type !== 'checkbox' && e.target.type !== 'range') return;
    if (e.code === 'KeyZ' || e.code === 'KeyX') {
      input.octave = Math.max(1, Math.min(6, input.octave + (e.code === 'KeyZ' ? -1 : 1)));
      input.onStatus(`Клавиши компьютера: A = C${input.octave}`);
      return;
    }
    const m = input.keyMidi(e.code);
    if (m !== null) { e.preventDefault(); input.onHit(m, 'keys'); }
  });

  // ---------- MIDI ----------
  let midiOn = false;
  input.startMidi = async function () {
    if (midiOn || !navigator.requestMIDIAccess) return false;
    try {
      const acc = await navigator.requestMIDIAccess();
      const hook = () => {
        const names = [];
        acc.inputs.forEach(i => {
          names.push(i.name);
          i.onmidimessage = ev => {
            const [st, note, vel] = ev.data;
            if ((st & 0xf0) === 0x90 && vel > 0) input.onHit(note, 'midi');
          };
        });
        input.midiNames = names;
        if (names.length) input.onStatus('MIDI: ' + names.join(', '));
      };
      acc.onstatechange = hook;
      hook();
      midiOn = true;
      return true;
    } catch (e) {
      return false;
    }
  };

  // ---------- microphone ----------
  let mic = null; // { ctx, an, stream, timer, ... }
  input.micOn = () => !!mic;

  // Attach any audio node as the "microphone" (used for the real mic, and for testing).
  input.listenTo = function (ctx, node, stream) {
    input.stopMic();
    const an = ctx.createAnalyser();
    an.fftSize = 8192;
    an.smoothingTimeConstant = 0;
    an.minDecibels = -120;
    an.maxDecibels = 0;
    node.connect(an);
    const db = new Float32Array(an.frequencyBinCount);
    const wave = new Float32Array(2048);
    const binHz = ctx.sampleRate / an.fftSize;
    mic = { ctx, an, node, stream, db, wave, binHz, avg: 0, noise: 0.002, onsetAt: -1, sent: {}, heardAt: -1, frames: 0 };
    mic.timer = setInterval(analyse, 25);
    return true;
  };

  input.startMic = async function () {
    if (mic) return true;
    const ctx = PT.audio.unlock() && PT.audio.context();
    if (!ctx || !navigator.mediaDevices) return false;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    input.listenTo(ctx, ctx.createMediaStreamSource(stream), stream);
    return true;
  };

  input.stopMic = function () {
    if (!mic) return;
    clearInterval(mic.timer);
    try { mic.node.disconnect(mic.an); } catch (e) { /* already gone */ }
    if (mic.stream) mic.stream.getTracks().forEach(t => t.stop());
    mic = null;
  };

  // Thresholds from the sensitivity slider: 10 is the most sensitive.
  const opts = () => {
    const k = (input.sensitivity - 5) * 1.5;
    return { peak: PT.pitch.DEFAULTS.peak - k * 0.6, sum: PT.pitch.DEFAULTS.sum - k * 1.6 };
  };

  function analyse() {
    const M = mic, now = M.ctx.currentTime;
    M.an.getFloatTimeDomainData(M.wave);
    let e = 0;
    for (let i = 0; i < M.wave.length; i++) e += M.wave[i] * M.wave[i];
    const rms = Math.sqrt(e / M.wave.length);
    M.frames++;
    // The quiet level of the room: follows the quietest frames, slowly.
    M.noise = rms < M.noise ? 0.7 * M.noise + 0.3 * rms : M.noise * 1.002 + 1e-6;
    const loud = rms > Math.max(0.004, M.noise * (4 - input.sensitivity * 0.2));
    // A new strike: the level jumps well above its recent average.
    if (loud && rms > M.avg * 1.6 && now - M.onsetAt > 0.08) {
      M.onsetAt = now;
      M.sent = {};
      M.heardAt = -1;
    }
    M.avg = 0.8 * M.avg + 0.2 * rms;
    const level = Math.min(1, rms * 12);
    const since = now - M.onsetAt;
    if (M.onsetAt < 0 || since > 0.6 || since < 0.03) { input.onHeard(undefined, level); return; }

    M.an.getFloatFrequencyData(M.db);
    const F = PT.pitch.frame(M.db, M.binHz), o = opts();
    for (const m of input.expected) {
      if (!M.sent[m] && PT.pitch.present(F, m, input.expected, o)) {
        M.sent[m] = true;
        input.onHit(m, 'mic');
      }
    }
    if (M.heardAt < 0 && since > 0.1) {
      M.heardAt = now;
      input.onHeard(PT.pitch.strongest(F, 28, 100, o), level);
    } else {
      input.onHeard(undefined, level);
    }
  }

  input.expect = function (notes) {
    input.expected = notes ? notes.slice() : [];
    // A strike that already happened was for the previous note (which may still ring and contain
    // this one, like E in a C–E–G chord): the new note needs a strike of its own.
    if (mic) { mic.onsetAt = -1; mic.sent = {}; }
  };

  PT.input = input;
})(window);

/*
 * A small electric-piano-like synth on the Web Audio API.
 * Not a real piano sample: it only needs to keep pitch and rhythm audible.
 */
(function (global) {
  'use strict';
  const PT = (global.PT = global.PT || { songs: [] });
  let ctx = null;

  PT.audio = {
    // Must be called from a click or key handler: browsers only start audio after a user action.
    unlock() {
      try {
        ctx = ctx || new (global.AudioContext || global.webkitAudioContext)();
        if (ctx.resume) ctx.resume();
      } catch (e) {
        ctx = null;
      }
      return !!ctx;
    },
    context() {
      return ctx;
    },
    now() {
      return ctx ? ctx.currentTime : 0;
    },
    // midi: note number, at: start time (audio clock), dur: seconds, gain: 0..1
    tone(midi, at, dur, gain) {
      if (!ctx) return;
      const hz = 440 * 2 ** ((midi - 69) / 12);
      const o = ctx.createOscillator(), o2 = ctx.createOscillator();
      const g = ctx.createGain(), g2 = ctx.createGain(), f = ctx.createBiquadFilter();
      o.type = 'triangle';
      o2.type = 'sine';
      o.frequency.value = hz;
      o2.frequency.value = hz * 2;
      g2.gain.value = 0.2;
      f.type = 'lowpass';
      f.frequency.value = 2400;
      const hold = Math.max(dur, 0.12);
      const end = at + hold + 0.25;
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(gain, at + 0.008);
      g.gain.exponentialRampToValueAtTime(gain * 0.4, at + 0.3);
      g.gain.setValueAtTime(gain * 0.4, at + hold);
      g.gain.exponentialRampToValueAtTime(0.0001, end);
      o.connect(f);
      o2.connect(g2);
      g2.connect(f);
      f.connect(g);
      g.connect(ctx.destination);
      o.start(at);
      o2.start(at);
      o.stop(end + 0.05);
      o2.stop(end + 0.05);
    },
  };
})(window);

/*
 * ABC reader for the piano trainer.
 *
 * Turns ABC notation into timed note events the trainer can play and light up.
 * Each tune (X:) in a song is one part of the song (verse, chorus...).
 * The first voice is the right hand, the second voice is the left hand.
 *
 * Supported: T: N: M: L: Q: K: (with key signatures), voices (V: lines or [V:x] prefixes),
 * notes, chords [CEG], rests z/x/Z, lengths (2, /2, 3/2), ties (-), accidentals (^ _ =,
 * carried to the end of the bar), fingering (!1!..!5!), chord names ("Am"), tuplets ((3).
 * Ignored: other decorations, slurs, grace notes, repeats and voltas (each part plays once).
 *
 * Time is counted in ticks: 12 ticks per quarter note.
 */
(function (global) {
  'use strict';
  const PT = (global.PT = global.PT || { songs: [] });
  const TPQ = 12;
  const WHOLE = TPQ * 4;
  const BASE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const MAJOR = { C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, 'C#': 7, F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5, Gb: -6, Cb: -7 };
  const MINOR = { A: 0, E: 1, B: 2, 'F#': 3, 'C#': 4, 'G#': 5, 'D#': 6, 'A#': 7, D: -1, G: -2, C: -3, F: -4, Bb: -5, Eb: -6, Ab: -7 };

  function keySignature(k) {
    const m = (k || 'C').trim().match(/^([A-G][#b]?)\s*([A-Za-z]*)/);
    if (!m) return {};
    const mode = m[2].toLowerCase();
    const minor = /^m(in|inor)?$/.test(mode) || mode === 'aeo';
    const n = (minor ? MINOR : MAJOR)[m[1]] || 0;
    const order = n > 0 ? 'FCGDAEB' : 'BEADGCF';
    const acc = {};
    for (let i = 0; i < Math.abs(n); i++) acc[order[i]] = n > 0 ? 1 : -1;
    return acc;
  }

  function fraction(s, dflt) {
    const m = (s || '').match(/(\d+)\s*\/\s*(\d+)/);
    return m ? +m[1] / +m[2] : dflt;
  }

  function readLen(src, i) {
    let num = '';
    while (/\d/.test(src[i] || '')) num += src[i++];
    let den = 1;
    while (src[i] === '/') {
      i++;
      let d = '';
      while (/\d/.test(src[i] || '')) d += src[i++];
      den *= d ? +d : 2;
    }
    return [(num ? +num : 1) / den, i];
  }

  const chordName = s => s.replace(/([A-G])b/g, '$1♭').replace(/([A-G])#/g, '$1♯');

  // One voice of one tune -> { ev: [{t, d, m:[midi], f:[finger], s:chordName}], len }
  function readVoice(src, unit, keyAcc, barLen) {
    const ev = [];
    let t = 0, i = 0, bar = {}, sym = null, tie = false, fing = null, tup = null;

    const dur = f => {
      let d = f * unit * WHOLE;
      if (tup) {
        d *= tup.k;
        if (--tup.n <= 0) tup = null;
      }
      return Math.round(d);
    };

    function pitch() {
      let a = null;
      while (src[i] && '^_='.includes(src[i])) {
        a = src[i] === '=' ? 0 : (a || 0) + (src[i] === '^' ? 1 : -1);
        i++;
      }
      const L = src[i++];
      const up = L.toUpperCase();
      let m = 60 + BASE[up] + (L !== up ? 12 : 0);
      while (src[i] === ',' || src[i] === "'") {
        m += src[i] === ',' ? -12 : 12;
        i++;
      }
      const key = up + m;
      if (a !== null) bar[key] = a;
      return m + (key in bar ? bar[key] : keyAcc[up] || 0);
    }

    function push(ms, fs, f, tiedInside) {
      const d = dur(f);
      const last = ev[ev.length - 1];
      if (tie && last && last.m.join() === ms.join()) last.d += d;
      else ev.push({ t, d, m: ms, f: fs, s: sym });
      sym = null;
      t += d;
      tie = !!tiedInside;
      if (src[i] === '-') {
        tie = true;
        i++;
      }
    }

    while (i < src.length) {
      const c = src[i];
      if (c === '"') {
        const j = src.indexOf('"', i + 1);
        const s = src.slice(i + 1, j < 0 ? src.length : j);
        if (!/^[\^_<>@]/.test(s)) sym = chordName(s);
        i = j < 0 ? src.length : j + 1;
      } else if (c === '!' || c === '+') {
        const j = src.indexOf(c, i + 1);
        const d = src.slice(i + 1, j);
        if (/^[1-5]$/.test(d)) fing = d;
        i = j < 0 ? src.length : j + 1;
      } else if (c === '{') {
        const j = src.indexOf('}', i);
        i = j < 0 ? src.length : j + 1;
      } else if (c === '[' && /^[A-Za-z]:/.test(src.substr(i + 1, 2))) {
        const j = src.indexOf(']', i);
        i = j < 0 ? src.length : j + 1;
      } else if (c === '[' && /\d/.test(src[i + 1] || '')) {
        i += 2;
      } else if (c === '|' || c === ':') {
        i++;
        while (src[i] && '|]:'.includes(src[i])) i++;
        if (/\d/.test(src[i] || '')) i++;
        bar = {};
      } else if (c === '[') {
        i++;
        const notes = [];
        let f2 = null, tiedInside = false;
        while (i < src.length && src[i] !== ']') {
          if (src[i] === '!') {
            const j = src.indexOf('!', i + 1);
            const d = src.slice(i + 1, j);
            if (/^[1-5]$/.test(d)) f2 = d;
            i = j + 1;
          } else if (/[\^_=A-Ga-g]/.test(src[i])) {
            notes.push([pitch(), f2 || '']);
            f2 = null;
            i = readLen(src, i)[1];
          } else {
            if (src[i] === '-') tiedInside = true;
            i++;
          }
        }
        i++;
        const [f, j] = readLen(src, i);
        i = j;
        notes.sort((a, b) => a[0] - b[0]);
        if (fing && notes.length && !notes.some(n => n[1])) notes[notes.length - 1][1] = fing;
        fing = null;
        push(notes.map(n => n[0]), notes.map(n => n[1]), f, tiedInside);
      } else if (c === 'z' || c === 'x') {
        i++;
        const [f, j] = readLen(src, i);
        i = j;
        const d = dur(f);
        if (sym) ev.push({ t, d: 0, m: [], f: [], s: sym });
        sym = null;
        t += d;
      } else if (c === 'Z') {
        i++;
        let n = '';
        while (/\d/.test(src[i] || '')) n += src[i++];
        t += (n ? +n : 1) * barLen;
      } else if (c === '(' && /\d/.test(src[i + 1] || '')) {
        const p = +src[i + 1];
        i += 2;
        tup = { n: p, k: p === 2 ? 3 / 2 : p === 4 ? 3 / 4 : p === 3 || p === 6 ? 2 / 3 : (p % 2 ? 2 : 3) / p };
      } else if (/[\^_=A-Ga-g]/.test(c)) {
        const m = pitch();
        const [f, j] = readLen(src, i);
        i = j;
        push([m], [fing || ''], f);
        fing = null;
      } else {
        i++;
      }
    }
    return { ev, len: t };
  }

  // One tune -> one part of the song.
  function parseTune(text) {
    const h = { T: '', N: [], L: '', M: '4/4', Q: '', K: 'C' };
    const voices = {};
    const order = [];
    let cur = null, inBody = false;
    const addVoice = id => {
      if (!(id in voices)) {
        voices[id] = '';
        order.push(id);
      }
      return id;
    };
    for (const raw of text.split(/\r?\n/)) {
      if (/^\s*%/.test(raw)) continue;
      const line = raw.replace(/(^|[^\\])%.*$/, '$1').trimEnd();
      if (!line.trim()) continue;
      const hm = line.match(/^([A-Za-z]):\s*(.*)$/);
      if (hm) {
        const [, k, v] = hm;
        if (k === 'V') {
          const id = addVoice(v.split(/\s+/)[0]);
          if (inBody) cur = id;
        } else if (!inBody) {
          if (k === 'T') h.T = h.T || v;
          else if (k === 'N') h.N.push(v);
          else if (k in h) h[k] = v;
          if (k === 'K') inBody = true;
        }
        continue;
      }
      inBody = true;
      let body = line;
      const iv = body.match(/^\s*\[V:\s*([^\]\s]+)[^\]]*\]/);
      if (iv) {
        cur = addVoice(iv[1]);
        body = body.slice(iv[0].length);
      }
      if (cur === null) cur = addVoice(order[0] || '1');
      voices[cur] += ' ' + body;
    }
    const meter = h.M === 'C' ? 1 : h.M === 'C|' ? 1 : fraction(h.M, 1);
    const unit = fraction(h.L, meter < 0.75 ? 1 / 16 : 1 / 8);
    const barLen = Math.round(meter * WHOLE);
    const key = keySignature(h.K);
    const rh = readVoice(voices[order[0]] || '', unit, key, barLen);
    const lh = order[1] ? readVoice(voices[order[1]], unit, key, barLen) : { ev: [], len: 0 };
    const q = h.Q.match(/(?:(\d+)\/(\d+)\s*=\s*)?(\d+)/);
    const bpm = q ? Math.round(+q[3] * (q[1] ? (+q[1] / +q[2]) * 4 : 1)) : 0;
    const len = Math.max(rh.len, lh.len);
    const notes = rh.ev.filter(e => e.m.length);
    const named = rh.ev.filter(e => e.s);
    const chords = named.map((e, k) => ({ s: e.s, t: e.t, d: (named[k + 1] ? named[k + 1].t : len) - e.t }));
    return { title: h.T, note: h.N.join(' '), abc: text.trim(), rh: rh.ev, lh: lh.ev, notes, len, barLen, bpm, chords };
  }

  // Whole song: text with one or more tunes. order: list of part titles (may repeat).
  function parseSong(def) {
    let tunes = def.abc.split(/^(?=X:)/m).filter(s => /^X:/.test(s));
    if (!tunes.length) tunes = ['X:1\n' + def.abc];
    const parts = tunes.map(parseTune);
    parts.forEach((p, k) => {
      p.id = 'p' + k;
      p.title = p.title || (parts.length > 1 ? 'Часть ' + (k + 1) : def.title || 'Ноты');
    });
    let order = (def.order || []).map(t => parts.findIndex(p => p.title === t)).filter(k => k >= 0);
    if (!order.length) order = parts.map((p, k) => k);
    const bpm = def.tempo || parts.find(p => p.bpm)?.bpm || 80;
    return { id: def.id, title: def.title || parts[0].title, artist: def.artist || '', about: def.about || '', parts, order, bpm, startTempo: def.startTempo || Math.round(bpm * 0.7) };
  }

  PT.TPQ = TPQ;
  PT.keySignature = keySignature;
  PT.parseTune = parseTune;
  PT.parseSong = parseSong;
  if (typeof module !== 'undefined') module.exports = PT;
})(typeof window !== 'undefined' ? window : globalThis);

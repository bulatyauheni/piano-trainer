/*
 * Piano trainer: keyboard with lit keys and finger numbers, a player, and the sheet music
 * of the current part with a moving highlight. Songs come from songs/*.js (PT.songs)
 * or from ABC text the user opens or pastes.
 */
(function () {
  'use strict';
  const PT = window.PT;
  const $ = id => document.getElementById(id);
  const TPQ = PT.TPQ;
  const USER_KEY = 'pt:user-abc';
  const PREFS_KEY = 'pt:prefs';
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } },
  };

  // ---------- state ----------
  let song = null;      // parsed song
  let T = null;         // timeline: { notes, chords, segs, len, loop }
  let step = 0;         // current tick
  let ni = 0;           // index of the next note in T.notes
  let timer = null;
  const active = [];    // sounding notes: { end, m, h }
  const on = {};        // midi -> 'r' | 'l'
  const fing = {};      // midi -> finger digit
  const SH = {};        // part id -> abcjs note elements of the right hand, in order
  let shown = null, lit = null;

  // ---------- keyboard ----------
  const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'B♭', 'B'];
  const WHITE = [0, 2, 4, 5, 7, 9, 11];
  const isWhite = m => WHITE.includes(m % 12);
  const noteName = m => NAMES[m % 12] + (Math.floor(m / 12) - 1);

  function drawKeyboard(lo, hi) {
    const whites = [], blacks = [];
    for (let m = lo; m <= hi; m++) (isWhite(m) ? whites : blacks).push(m);
    const W = Math.max(880, whites.length * 30);
    const ww = W / whites.length;
    const x = m => (isWhite(m) ? whites.indexOf(m) * ww : whites.indexOf(m - 1) * ww + ww * 0.68);
    const svg = $('kbd');
    svg.setAttribute('viewBox', `0 0 ${W} 190`);
    svg.innerHTML =
      whites.map(m => `<rect id="k${m}" x="${x(m) + 1}" y="2" width="${ww - 2}" height="182" rx="5" fill="var(--wk)"/>` +
        `<text id="t${m}" x="${x(m) + ww / 2}" y="172" text-anchor="middle" font-size="11" font-weight="700" fill="#1a0a0d">${m === 60 ? 'C4' : ''}</text>` +
        `<text id="f${m}" x="${x(m) + ww / 2}" y="140" text-anchor="middle" font-size="22" font-weight="800" fill="#1a0a0d"></text>`).join('') +
      blacks.map(m => `<rect id="k${m}" x="${x(m)}" y="2" width="${ww * 0.64}" height="112" rx="4" fill="var(--bk)"/>` +
        `<text id="t${m}" x="${x(m) + ww * 0.32}" y="104" text-anchor="middle" font-size="10" font-weight="700" fill="#1a0a0d"></text>` +
        `<text id="f${m}" x="${x(m) + ww * 0.32}" y="80" text-anchor="middle" font-size="18" font-weight="800" fill="#1a0a0d"></text>`).join('');
  }

  function paintKey(m) {
    const k = $('k' + m);
    if (!k) return;
    const h = on[m];
    k.setAttribute('fill', h === 'r' ? 'var(--red)' : h === 'l' ? 'var(--lh)' : isWhite(m) ? 'var(--wk)' : 'var(--bk)');
    $('t' + m).textContent = h ? noteName(m) : m === 60 ? 'C4' : '';
    $('f' + m).textContent = h && $('fing').checked && fing[m] ? fing[m] : '';
  }
  function clearKeys() {
    for (const m in on) { delete on[m]; paintKey(+m); }
    for (const m in fing) delete fing[m];
  }
  function press(n) {
    n.m.forEach((m, j) => {
      on[m] = n.h;
      fing[m] = (n.f && n.f[j]) || '';
      paintKey(m);
    });
  }

  // ---------- song ----------
  function setSong(def) {
    stop();
    song = PT.parseSong(def);
    $('title').textContent = song.title;
    $('subtitle').textContent = (song.artist ? song.artist + '. ' : '') + 'Нажмите «Играть» или любую ноту на листе — клавиши и пальцы загорятся на клавиатуре.';
    document.title = song.title + ' — пианино-тренажёр';

    let lo = 127, hi = 0;
    for (const p of song.parts) for (const e of p.rh.concat(p.lh)) for (const m of e.m) { lo = Math.min(lo, m); hi = Math.max(hi, m); }
    if (lo > hi) { lo = 48; hi = 72; }
    lo = Math.min(48, lo - (lo % 12));
    hi = Math.max(72, hi + (11 - (hi % 12)));
    drawKeyboard(lo, hi);

    $('what').innerHTML = (song.parts.length > 1 ? '<option value="song">Всю песню</option>' : '') +
      song.parts.map(p => `<option value="${p.id}">${esc(p.title)} по кругу</option>`).join('');
    $('order').innerHTML = song.order.map((k, o) => `<span data-o="${o}">${esc(song.parts[k].title)}</span>`).join('<b>→</b>');
    $('parts').innerHTML = song.parts.map(p => `<div class="part" id="p-${p.id}"><h3>${esc(p.title)}<button type="button" data-loop="${p.id}">▶ Повторять</button></h3>` +
      (p.note ? `<p>${esc(p.note)}</p>` : '') +
      `<div class="bars">${p.chords.map(c => `<div class="ch" style="--u:${(c.d / TPQ).toFixed(2)}" data-p="${p.id}" data-t="${c.t}">${esc(c.s)}</div>`).join('')}</div></div>`).join('');
    $('bpm').value = song.startTempo;
    $('bpmv').textContent = song.startTempo;
    renderSheets();
    build();
    seek(0);
  }

  // ---------- sheet music ----------
  function renderSheets() {
    shown = null;
    lit = null;
    if (!window.ABCJS) {
      $('sheet').innerHTML = '<p>Нотная графика не загрузилась (нужен интернет для библиотеки abcjs). Клавиатура и звук работают.</p>';
      return;
    }
    $('sheet').innerHTML = song.parts.map(p => `<div id="sh-${p.id}" hidden><h3>${esc(p.title)}</h3><div class="score" id="sv-${p.id}"></div></div>`).join('');
    for (const p of song.parts) {
      const els = [];
      const vis = ABCJS.renderAbc('sv-' + p.id, p.abc.replace(/^[TN]:.*(\r?\n|$)/gm, ''), {
        responsive: 'resize', add_classes: true, staffwidth: 900, paddingleft: 0, paddingright: 0,
        clickListener: el => jumpTo(p, els.indexOf(el)),
      })[0];
      for (const line of vis.lines) {
        if (!line.staff) continue;
        for (const el of line.staff[0].voices[0]) {
          if (el.el_type === 'note' && !el.rest && el.pitches && !el.pitches.every(x => x.endTie)) els.push(el);
        }
      }
      SH[p.id] = els.length === p.notes.length ? els : null;
    }
  }
  function showSheet(id) {
    if (!window.ABCJS || shown === id) return;
    if (shown) $('sh-' + shown).hidden = true;
    $('sh-' + id).hidden = false;
    shown = id;
  }
  function mark(id, k) {
    if (lit) lit.forEach(e => e.classList.remove('cur'));
    lit = null;
    const el = SH[id] && SH[id][k];
    if (!el) return;
    lit = el.abselem.elemset;
    lit.forEach(e => e.classList.add('cur'));
    const box = $('sheet'), r = lit[0].getBoundingClientRect(), b = box.getBoundingClientRect();
    if (r.top < b.top + 20 || r.bottom > b.bottom - 20) box.scrollTop += r.top - b.top - box.clientHeight / 3;
  }
  function jumpTo(p, k) {
    if (k < 0 || !T) return;
    const seg = T.segs.find(s => s.id === p.id && s.t <= step && step < s.t + s.len) || T.segs.find(s => s.id === p.id);
    if (!seg) return;
    const was = running;
    stop();
    seek(seg.t + p.notes[k].t);
    mark(p.id, k);
    if (was) start();
    else preview(step);
  }

  // ---------- timeline ----------
  function build() {
    const w = $('what').value;
    const list = w === 'song' ? song.order.map((k, o) => ({ p: song.parts[k], o })) : [{ p: song.parts.find(p => p.id === w), o: -1 }];
    const notes = [], chords = [], segs = [];
    let off = 0;
    for (const { p, o } of list) {
      segs.push({ id: p.id, o, t: off, len: p.len, barLen: p.barLen });
      p.notes.forEach((e, ri) => notes.push({ t: off + e.t, d: e.d, m: e.m, f: e.f, h: 'r', pid: p.id, ri }));
      for (const e of p.lh) if (e.m.length) notes.push({ t: off + e.t, d: e.d, m: e.m, f: e.f, h: 'l' });
      for (const c of p.chords) chords.push({ t: off + c.t, s: c.s, id: p.id, ct: c.t });
      off += p.len;
    }
    notes.sort((a, b) => a.t - b.t);
    T = { notes, chords, segs, len: off, loop: w !== 'song', rh: notes.filter(n => n.h === 'r') };
  }

  function info() {
    let seg = null;
    for (const s of T.segs) if (s.t <= step) seg = s;
    let ci = -1;
    for (let k = 0; k < T.chords.length; k++) if (T.chords[k].t <= step) ci = k;
    const c = T.chords[ci], nx = T.chords[ci + 1] || (T.loop ? T.chords[0] : null);
    $('cur').textContent = c ? c.s : '';
    $('nxt').textContent = nx ? nx.s : '';
    if (seg) {
      const p = song.parts.find(q => q.id === seg.id);
      $('where').textContent = `${p.title} · такт ${Math.floor((step - seg.t) / seg.barLen) + 1} из ${Math.ceil(seg.len / seg.barLen)}`;
    }
    $('bar').style.width = (100 * step / Math.max(1, T.len)) + '%';
    document.querySelectorAll('.ch.hit,.part.on,.order span.on').forEach(e => e.classList.remove('hit', 'on'));
    if (c) document.querySelector(`.ch[data-p="${c.id}"][data-t="${c.ct}"]`)?.classList.add('hit');
    if (seg) {
      showSheet(seg.id);
      $('p-' + seg.id)?.classList.add('on');
      if (seg.o >= 0) document.querySelector(`.order span[data-o="${seg.o}"]`)?.classList.add('on');
    }
  }

  // ---------- player ----------
  const tickSec = () => 60 / +$('bpm').value / TPQ;
  const gainOf = n => (n.h === 'l' ? 0.13 : 0.09);
  let running = false;

  // Wait mode: the player stops on each right-hand note until it is played (keys, MIDI, mic).
  // If the player plays the next note early, it jumps there: the music follows the player.
  const waitOn = () => $('wait').checked;
  let doneT = -1;        // tick of the last right-hand note the player has played
  let holding = null;    // the note the player is waiting on, or null
  let tgt = null;        // the note expected next (waited on, or coming up)
  let since = 0;         // when tgt became the expected note (performance.now, ms)
  let hits = {};         // midi -> time of the player's strike since tgt was set
  const target = () => T.rh.find(n => n.t >= step && n.t > doneT) || null;
  function expectNext() {
    tgt = running && waitOn() ? target() : null;
    since = performance.now();
    hits = {};
    PT.input.expect(tgt ? tgt.m : []);
    showAsk();
  }
  function showAsk() {
    if (!tgt) { $('ask').textContent = ''; return; }
    $('ask').textContent = (holding ? 'Сыграйте: ' : 'Дальше: ') +
      tgt.m.map((m, j) => noteName(m) + (tgt.f && tgt.f[j] ? ` (${tgt.f[j]})` : '')).join(' + ');
    $('ask').classList.toggle('on', !!holding);
  }

  function tick() {
    const dt = tickSec(), lh = $('lhon').checked, waiting = waitOn();
    for (let k = active.length - 1; k >= 0; k--) {
      if (active[k].end <= step) {
        for (const m of active[k].m) if (on[m] === active[k].h) { delete on[m]; paintKey(m); }
        active.splice(k, 1);
      }
    }
    if (waiting) {
      const tg = target();
      if (tg && tg.t === step && doneT !== step) {
        holding = tg;
        if (tgt !== tg) expectNext();
        press(tg);
        mark(tg.pid, tg.ri);
        info();
        showAsk();
        return; // no next tick: accept() continues
      }
    }
    while (ni < T.notes.length && T.notes[ni].t < step) ni++;
    while (ni < T.notes.length && T.notes[ni].t === step) {
      const n = T.notes[ni++];
      if (n.h === 'l' && !lh) continue;
      if (n.h === 'r') mark(n.pid, n.ri);
      press(n);
      active.push({ end: step + n.d, m: n.m, h: n.h });
      // In wait mode the right hand is the player's own: don't play it for them.
      if ($('snd').checked && !(waiting && n.h === 'r')) {
        const at = PT.audio.now() + 0.01;
        for (const m of n.m) PT.audio.tone(m, at, n.d * dt * 0.95, gainOf(n));
      }
    }
    info();
    step++;
    if (step >= T.len) {
      if (T.loop) { seek(0); expectNext(); }
      else { stop(); return; }
    }
    timer = setTimeout(tick, dt * 1000);
  }

  function accept(tg) {
    clearTimeout(timer);
    holding = null;
    doneT = tg.t;
    if (step < tg.t) {
      step = tg.t;
      for (const a of active) for (const m of a.m) if (on[m] === a.h) { delete on[m]; paintKey(m); }
      active.length = 0;
    }
    tick();
    expectNext();
  }

  function flash(m, ok) {
    const k = $('k' + m);
    if (!k) return;
    k.setAttribute('stroke', ok ? '#3ccf7a' : '#ffb020');
    k.setAttribute('stroke-width', '5');
    clearTimeout(k._t);
    k._t = setTimeout(() => k.removeAttribute('stroke'), 350);
  }

  // A note the player struck, from any source.
  function hit(m, src) {
    if (src !== 'mic' && src !== 'midi' && $('snd').checked && PT.audio.unlock()) PT.audio.tone(m, PT.audio.now() + 0.005, 0.5, 0.1);
    if (!T) return;
    if (waitOn() && !running) { start(); }
    if (!tgt) { flash(m, true); return; }
    if (!tgt.m.includes(m)) {
      flash(m, false);
      $('heard').textContent = 'Не та нота: ' + noteName(m);
      return;
    }
    flash(m, true);
    const t = performance.now();
    hits[m] = t;
    // A chord counts when all its notes were struck within a second.
    if (tgt.m.every(x => hits[x] && t - hits[x] < 1000)) {
      $('heard').textContent = '';
      accept(tgt);
    }
  }
  PT.input.onHit = hit;
  PT.input.onHeard = (m, level) => {
    $('lvl').style.setProperty('--l', level.toFixed(2));
    if (m !== undefined && m !== null) $('heard').textContent = 'Слышу: ' + noteName(m);
  };
  PT.input.onStatus = text => { $('instat').textContent = text; };

  function preview(s) {
    PT.audio.unlock();
    clearKeys();
    const lh = $('lhon').checked, at = PT.audio.now() + 0.01, dt = tickSec();
    for (const n of T.notes) {
      if (n.t > s) break;
      if (s >= n.t + n.d || (n.h === 'l' && !lh)) continue;
      press(n);
      if ($('snd').checked && n.t === s) for (const m of n.m) PT.audio.tone(m, at, Math.min(n.d * dt, 1.2), gainOf(n));
    }
  }

  function seek(s) {
    step = s;
    ni = 0;
    doneT = -1;
    holding = null;
    active.length = 0;
    clearKeys();
    info();
  }
  function stop() {
    clearTimeout(timer);
    timer = null;
    running = false;
    holding = null;
    expectNext();
    $('play').textContent = '▶ Играть';
  }
  function start() {
    PT.audio.unlock();
    clearTimeout(timer);
    running = true;
    $('play').textContent = '❚❚ Пауза';
    if (step >= T.len) seek(0);
    active.length = 0;
    clearKeys();
    expectNext();
    tick();
  }

  // ---------- user notes ----------
  function loadUser(text, name) {
    const abc = text.trim();
    if (!/[A-Ga-g]/.test(abc)) { $('loadmsg').textContent = 'Не вижу нот в этом тексте.'; return; }
    try {
      const def = { id: 'user', title: '', abc };
      const parsed = PT.parseSong(def);
      if (!parsed.parts.some(p => p.notes.length)) throw new Error('no notes');
      def.title = parsed.title || name || 'Мои ноты';
      store.set(USER_KEY, abc);
      addUserOption(def.title);
      $('song').value = 'user';
      setSong(def);
      $('loadmsg').textContent = `Загружено: ${parsed.parts.length} ${parsed.parts.length === 1 ? 'часть' : 'частей'}.`;
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      $('loadmsg').textContent = 'Не получилось прочитать ноты. Проверьте, что это формат ABC.';
    }
  }
  function addUserOption(title) {
    let o = $('song').querySelector('option[value="user"]');
    if (!o) { o = document.createElement('option'); o.value = 'user'; $('song').appendChild(o); }
    o.textContent = 'Мои ноты: ' + title;
  }
  function userDef() {
    const abc = store.get(USER_KEY);
    if (!abc) return null;
    const p = PT.parseSong({ abc });
    return { id: 'user', title: p.title || 'Мои ноты', abc };
  }

  // ---------- events ----------
  $('play').addEventListener('click', () => (running ? stop() : start()));
  $('back').addEventListener('click', () => { const was = running; stop(); seek(0); if (was) start(); });
  $('what').addEventListener('change', () => { const was = running; stop(); build(); seek(0); if (was) start(); });
  $('bpm').addEventListener('input', () => { $('bpmv').textContent = $('bpm').value; });
  $('fing').addEventListener('change', () => { for (const m in on) paintKey(+m); });
  $('wait').addEventListener('change', () => {
    if (waitOn()) PT.input.startMidi();
    if (running && holding && !waitOn()) { holding = null; doneT = step; tick(); }
    expectNext();
  });
  $('mic').addEventListener('click', async () => {
    if (PT.input.micOn()) {
      PT.input.stopMic();
    } else {
      try {
        if (!(await PT.input.startMic())) throw new Error('no audio');
        $('snd').checked = false;
        if (!waitOn()) { $('wait').checked = true; PT.input.startMidi(); }
        PT.input.onStatus('Слушаю. Звук тренажёра выключен, чтобы микрофон его не слышал.');
      } catch (e) {
        PT.input.onStatus('Микрофон недоступен: разрешите доступ к нему в браузере.');
      }
    }
    const onMic = PT.input.micOn();
    $('mic').setAttribute('aria-pressed', onMic);
    $('mic').textContent = onMic ? '🎤 Слушаю — выключить' : '🎤 Слушать пианино';
    $('senslbl').hidden = !onMic;
    document.body.classList.toggle('listening', onMic);
    if (!onMic) { $('heard').textContent = ''; PT.input.onStatus(''); }
    expectNext();
  });
  $('sens').addEventListener('input', () => { PT.input.sensitivity = +$('sens').value; });
  $('kbd').addEventListener('pointerdown', e => {
    const k = e.target.closest('rect');
    if (k && /^k\d+$/.test(k.id)) hit(+k.id.slice(1), 'mouse');
  });
  $('song').addEventListener('change', () => {
    const v = $('song').value;
    store.set(PREFS_KEY, v);
    setSong(v === 'user' ? userDef() : PT.songs.find(s => s.id === v));
  });
  $('parts').addEventListener('click', e => {
    const b = e.target.closest('[data-loop]');
    if (b) { stop(); $('what').value = b.dataset.loop; build(); seek(0); start(); return; }
    const c = e.target.closest('.ch');
    if (!c) return;
    const seg = T.segs.find(s => s.id === c.dataset.p);
    if (!seg) return;
    const was = running;
    stop();
    seek(seg.t + +c.dataset.t);
    if (was) start();
    else preview(step);
  });
  $('file').addEventListener('change', () => {
    const f = $('file').files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => { $('abcin').value = r.result; loadUser(String(r.result), f.name.replace(/\.[^.]+$/, '')); };
    r.readAsText(f);
  });
  $('load').addEventListener('click', () => loadUser($('abcin').value, ''));
  document.addEventListener('keydown', e => {
    if (e.code === 'Space' && !/^(INPUT|SELECT|BUTTON|A|TEXTAREA)$/.test(e.target.tagName)) {
      e.preventDefault();
      running ? stop() : start();
    }
  });

  // ---------- start ----------
  $('song').innerHTML = PT.songs.map(s => `<option value="${esc(s.id)}">${esc(s.title)}${s.artist ? ' — ' + esc(s.artist) : ''}</option>`).join('');
  const u = userDef();
  if (u) { addUserOption(u.title); $('abcin').value = u.abc; }
  const last = store.get(PREFS_KEY);
  const first = (last === 'user' && u) || PT.songs.find(s => s.id === last) || PT.songs[0] || u;
  if (first) {
    $('song').value = first.id;
    setSong(first);
  } else {
    $('sheet').innerHTML = '<p>Песен пока нет. Загрузите свои ноты ниже.</p>';
  }
})();

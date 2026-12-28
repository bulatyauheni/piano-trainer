// Run: node tests/abc.test.js
'use strict';
const assert = require('assert');
const path = require('path');
const fs = require('fs');

globalThis.PT = { songs: [] };
require(path.join(__dirname, '../js/abc.js'));
new Function(fs.readFileSync(path.join(__dirname, '../songs/kraina.js'), 'utf8'))();
const PT = globalThis.PT;
const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];
const nm = m => NAMES[m % 12] + (Math.floor(m / 12) - 1);
let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('ok -', name);
}

test('key signatures', () => {
  assert.deepStrictEqual(PT.keySignature('C'), {});
  assert.deepStrictEqual(PT.keySignature('G'), { F: 1 });
  assert.deepStrictEqual(PT.keySignature('Dm'), { B: -1 });
  assert.deepStrictEqual(PT.keySignature('Eb'), { B: -1, E: -1, A: -1 });
});

test('notes, octaves, accidentals carried through the bar', () => {
  const p = PT.parseTune('X:1\nL:1/4\nK:C\nC, C c c\' | ^F F =F F | _B B | B');
  assert.deepStrictEqual(p.notes.map(e => nm(e.m[0])).join(' '),
    'C3 C4 C5 C6 F#4 F#4 F4 F4 Bb4 Bb4 B4');
  assert.strictEqual(p.notes[0].d, 12);
});

test('key signature applies to notes, natural cancels it', () => {
  const p = PT.parseTune('X:1\nL:1/4\nK:D\nF C =F F | F');
  assert.deepStrictEqual(p.notes.map(e => nm(e.m[0])).join(' '), 'F#4 C#4 F4 F4 F#4');
});

test('lengths, tuplets, ties, rests', () => {
  const p = PT.parseTune('X:1\nL:1/8\nK:C\nC2 D/ E/ F3/2 z/ | (3GAB c4- | c2');
  assert.deepStrictEqual(p.notes.map(e => e.d), [12, 3, 3, 9, 4, 4, 4, 36]);
  assert.strictEqual(p.len, 12 + 3 + 3 + 9 + 3 + 12 + 24 + 12);
});

test('two voices and fingering', () => {
  const p = PT.parseTune('X:1\nL:1/4\nK:C\nV:RH\n!1!C [!1!C!3!E!5!G] "Am"!2!A z |\nV:LH\nC,4 |');
  assert.deepStrictEqual(p.notes.map(e => e.f.join('')), ['1', '135', '2']);
  assert.deepStrictEqual(p.chords.map(c => c.s), ['Am']);
  assert.strictEqual(p.lh.length, 1);
  assert.strictEqual(p.lh[0].d, 48);
});

test('song: Краіна крывавых дажджоў', () => {
  const s = PT.parseSong(PT.songs[0]);
  assert.deepStrictEqual(s.parts.map(p => p.title), ['Вступление', 'Куплет', 'Подводка', 'Припев', 'Конец']);
  // note counts and lengths match the original trainer (in 16ths: 64, 96, 96, 128, 96)
  assert.deepStrictEqual(s.parts.map(p => p.notes.length), [41, 59, 55, 45, 27]);
  assert.deepStrictEqual(s.parts.map(p => p.len / 3), [64, 96, 96, 128, 96]);
  for (const p of s.parts) {
    assert.strictEqual(p.lh.reduce((a, e) => a + e.d, 0), p.len, p.title + ': left hand fills the part');
    for (const e of p.notes) assert.strictEqual(e.f.join('').length, e.m.length, p.title + ': every note has a finger');
  }
  const verse = s.parts[1];
  assert.deepStrictEqual(verse.notes.filter(e => e.t >= 64 * 3 && e.t < 80 * 3).map(e => e.m.map(nm).join('+')).join(' '),
    'A3+C4 A3+C4 A3+C4 A3 Bb3+D4 Bb3 Bb3 Bb3+D4 D4');
  const chorusRun = s.parts[3].notes.filter(e => e.t >= 16 * 3 && e.t < 32 * 3).map(e => e.m.map(nm).join('+')).join(' ');
  assert.strictEqual(chorusRun, 'A3+C4 A3+C4+F4 F3 G3 G#3 A3 Bb3 B3 C4');
  assert.strictEqual(s.order.length, 12);
  assert.strictEqual(s.bpm, 63);
});

console.log(`\n${passed} tests passed`);

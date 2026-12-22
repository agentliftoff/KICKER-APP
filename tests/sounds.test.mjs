import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GOAL_SOUNDS, MILESTONE_SOUNDS, MAX_SOUND_SEC, soundDuration, createShuffleBag, milestoneSoundFor } from '../js/sound-library.js';
import { careerGoalCounts, milestoneReached } from '../js/stats.js';
import { mulberry32 } from '../js/sim.js';

test('Genau 50 verschiedene Tor-Sounds, jeder höchstens 3 Sekunden', () => {
  assert.equal(MAX_SOUND_SEC, 3);
  assert.equal(GOAL_SOUNDS.length, 50);
  assert.equal(new Set(GOAL_SOUNDS.map((s) => s.id)).size, 50);
  assert.equal(new Set(GOAL_SOUNDS.map((s) => s.name)).size, 50);
  for (const s of [...GOAL_SOUNDS, ...MILESTONE_SOUNDS]) {
    const d = soundDuration(s);
    assert.ok(d > 0.2 && d <= MAX_SOUND_SEC, `${s.name}: ${d}s`);
  }
});

test('Alle Sound-Parameter sind gültig', () => {
  const okF = (f) => (typeof f === 'number' ? f > 0 : f.every(([t, v]) => t >= 0 && v > 0));
  for (const s of [...GOAL_SOUNDS, ...MILESTONE_SOUNDS]) {
    for (const p of s.parts) {
      assert.ok(['tone', 'noise'].includes(p.kind), s.name);
      assert.ok(p.at >= 0 && p.dur > 0 && p.gain > 0 && p.gain <= 1, s.name);
      if (p.kind === 'tone') assert.ok(okF(p.f), `${s.name}: Frequenz`);
      if (p.filter) assert.ok(okF(p.filter.f), `${s.name}: Filter`);
    }
  }
});

test('Zufallsauswahl spielt alle 50 durch, ohne direkt zu wiederholen', () => {
  const next = createShuffleBag(50, mulberry32(1));
  const seen = [];
  for (let i = 0; i < 500; i++) seen.push(next());
  assert.equal(new Set(seen.slice(0, 50)).size, 50);
  for (let i = 1; i < seen.length; i++) assert.notEqual(seen[i], seen[i - 1]);
});

test('Meilensteine bei 100, 200, 300 … Toren', () => {
  assert.equal(milestoneReached(99, 100), 100);
  assert.equal(milestoneReached(100, 101), null);
  assert.equal(milestoneReached(199, 200), 200);
  assert.equal(milestoneReached(0, 1), null);
  assert.equal(milestoneReached(298, 301), 300);
  assert.equal(milestoneReached(100, 100), null);
  assert.equal(milestoneSoundFor(1000).id, 'trophy');
  assert.notEqual(milestoneSoundFor(100).id, milestoneSoundFor(200).id);
});

test('Karriere-Tore zählen nur echte Tore aus beendeten Spielen', () => {
  const games = [
    { winner: 'A', goals: [{ scorer: 'kay' }, { scorer: 'kay' }, { scorer: 'max', ownGoal: true }, { scorer: null }] },
    { winner: null, goals: [{ scorer: 'kay' }] },
    { winner: 'B', goals: [{ scorer: 'max' }] },
  ];
  assert.deepEqual(careerGoalCounts(games), { kay: 2, max: 1 });
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { load, save, update, toBackup, parseBackup, emptyData, KEY } from '../store.js';

const fake = (init = {}) => ({ m: { ...init }, getItem(k) { return this.m[k] ?? null; }, setItem(k, v) { this.m[k] = String(v); } });
const sample = () => {
  const d = emptyData();
  d.settings.rates = [{ from: '2026-01-01', rate: 150.5 }];
  d.shifts = [{ id: 'a', date: '2026-12-01', from: '10:00', to: '18:00', tip: 20, holiday: false, note: '<b>x</b>' }];
  return d;
};

test('empty storage gives defaults', () => {
  assert.deepEqual(load(fake()), { data: emptyData(), error: null });
});

test('damaged data is reported and left alone', () => {
  const s = fake({ [KEY]: '{xx' });
  assert.ok(load(s).error);
  assert.equal(s.m[KEY], '{xx');
});

test('backup and save round-trip', () => {
  const d = sample(), s = fake();
  assert.deepEqual(parseBackup(toBackup(d)), d);
  save(s, d);
  assert.deepEqual(load(s), { data: d, error: null });
});

test('bad backup is refused', () => {
  const broken = change => { const d = sample(); change(d); return JSON.stringify(d); };
  for (const text of [
    '{}', 'nonsense', 'null',
    broken(d => { d.shifts[0].date = 'abc'; }),
    broken(d => { d.shifts[0].to = '25:00'; }),
    broken(d => { d.shifts[0].tip = 'x'; }),
    broken(d => { d.settings.taxRate = null; }),
    broken(d => { d.settings.rates = [{ from: '2026-01-01' }]; }),
  ]) assert.throws(() => parseBackup(text), /záloh/i, text);
});

test('data that could not be loaded again is not saved', () => {
  const s = fake(), d = sample();
  save(s, d);
  d.shifts[0].date = '20266-12-01';
  assert.throws(() => save(s, d), /hodnoty/);
  assert.equal(load(s).data.shifts[0].date, '2026-12-01');
});

test('a second open copy does not erase shifts', () => {
  const s = fake();
  const add = id => d => ({ ...d, shifts: [...d.shifts, { ...sample().shifts[0], id }] });
  update(s, add('a'));
  update(s, add('b'));
  assert.deepEqual(load(s).data.shifts.map(x => x.id), ['a', 'b']);
  const bad = fake({ [KEY]: '{xx' });
  assert.throws(() => update(bad, add('c')));
  assert.equal(bad.m[KEY], '{xx');
});

test('a change not yet backed up stays marked after reload', () => {
  const s = fake(), d = { ...sample(), unsaved: true };
  save(s, d);
  assert.equal(load(s).data.unsaved, true);
});

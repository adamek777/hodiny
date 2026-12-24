import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, isHoliday, calcShift, calcMonth } from '../calc.js';

const S = (o = {}) => ({ ...DEFAULTS, rates: [{ from: '2026-01-01', rate: 200 }], contribution: 10, ...o });
const sh = (date, from, to, o = {}) => ({ id: date + from, date, from, to, tip: 0, holiday: false, note: '', ...o });
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} != ${b}`);

test('night, weekend and holiday premiums', () => {
  for (const [d, f, t, paid, gross] of [
    ['2026-03-12', '18:00', '23:00', 300, 1020],     // one night hour
    ['2026-03-15', '10:00', '15:00', 300, 1100],     // Sunday, no break
    ['2026-07-06', '18:00', '01:00', 390, 2470],     // holiday until midnight
    ['2026-02-28', '18:00', '01:00', 390, 1485.71],  // weekend across the month end
  ]) {
    const r = calcShift(sh(d, f, t), S());
    assert.equal(r.paidMin, paid);
    near(r.gross, gross);
  }
});

test('break starts above 6 hours', () => {
  assert.equal(calcShift(sh('2026-12-01', '10:00', '16:00'), S()).breakMin, 0);
  assert.equal(calcShift(sh('2026-12-01', '10:00', '16:01'), S()).breakMin, 30);
});

test('rate is taken by date', () => {
  const s = S({ rates: [{ from: '2026-06-01', rate: 200 }, { from: '2026-01-01', rate: 100 }] });
  assert.equal(calcShift(sh('2026-05-31', '10:00', '11:00'), s).rate, 100);
  assert.equal(calcShift(sh('2026-06-01', '10:00', '11:00'), s).rate, 200);
});

test('Easter holidays', () => {
  assert.ok(isHoliday('2027-03-26'));
  assert.ok(isHoliday('2027-03-29'));
  assert.ok(!isHoliday('2027-03-30'));
});

// one daytime weekday hour, so gross equals the rate
const month = (gross, o = {}, date = '2026-12-01') =>
  calcMonth([sh(date, '10:00', '11:00')], date.slice(0, 7), S({ rates: [{ from: '2026-01-01', rate: gross }], ...o }));

test('tax and contributions', () => {
  const a = month(10250.40);
  assert.deepEqual([a.taxBefore, a.tax, a.social], [1545, 0, 0]);
  near(a.net, 10250.40);
  near(a.total, 10260.40);
  assert.equal(month(11999.99).social, 0);
  const b = month(12000);
  assert.deepEqual([b.social, b.health, b.overLimit], [852, 540, true]);
  assert.equal(month(1000.50, { declaration: false }).tax, 150);
  assert.equal(month(12000, {}, '2027-12-01').social, 0);
});

const contract = (type, amount, o = {}, date = '2026-12-01') =>
  calcMonth([sh(date, '10:00', '11:00')], date.slice(0, 7), S({ rates: [{ from: '2026-01-01', rate: amount, type }], contribution: 0, ...o }));

test('DPČ pays contributions from its own limit', () => {
  assert.equal(contract('dpc', 4499).social, 0);
  const a = contract('dpc', 4500, { insured: true });
  assert.deepEqual([a.social, a.health], [320, 203]);
  assert.equal(contract('dpc', 4999, {}, '2027-12-01').social, 0);
});

test('employment always pays, with a health top-up to the minimum wage', () => {
  const a = contract('hpp', 10000);
  assert.deepEqual([a.social, a.health, a.tax], [710, 2124, 0]);
  near(a.net, 7166);
  assert.equal(contract('hpp', 10000, { insured: true }).health, 450);
  const b = contract('hpp', 30000);
  assert.deepEqual([b.social, b.health, b.tax], [2130, 1350, 1930]);
});

test('monthly salary counts once, without premiums', () => {
  const s = S({ rates: [{ from: '2026-01-01', rate: 30000, type: 'salary' }] });
  const two = [sh('2026-12-05', '22:00', '23:00'), sh('2026-12-07', '10:00', '11:00')];
  assert.equal(calcMonth(two, '2026-12', s).gross, 30000);
  assert.equal(calcMonth([], '2026-12', s).gross, 0);
  assert.equal(calcShift(two[0], s).gross, 0);
});

test('without declaration the tax is rounded up from 2027', () => {
  assert.equal(contract('dpp', 1000.50, { declaration: false }).tax, 150);
  assert.equal(contract('dpp', 1000.50, { declaration: false }, '2027-12-01').tax, 151);
});

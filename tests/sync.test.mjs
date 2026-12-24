import test from 'node:test';
import assert from 'node:assert/strict';
import { createSync, markChanges } from '../sync.js';
import { emptyData, load, save, update } from '../store.js';

const tick = () => new Promise(r => setTimeout(r, 5));
const fake = () => ({ m: {}, getItem(k) { return this.m[k] ?? null; }, setItem(k, v) { this.m[k] = String(v); }, removeItem(k) { delete this.m[k]; } });
const shift = (id, to = '18:00') => ({ id, date: '2026-12-01', from: '10:00', to, tip: 0, holiday: false, note: '' });

// one shared cloud; each device has its own connection
function cloud() {
  const docs = new Map(), watchers = new Set();
  const notify = () => watchers.forEach(w => w());
  return () => {
    let online = true, queue = [];
    const write = fn => new Promise(done => { const run = () => { fn(); notify(); done(); }; online ? run() : queue.push(run); });
    return {
      put: (path, value) => write(() => docs.set(path, structuredClone(value))),
      del: path => write(() => docs.delete(path)),
      get: async path => { if (!online) throw new Error('offline'); return docs.get(path) ?? null; },
      watch(uid, onShifts, onSettings) {
        const w = () => {
          if (!online) return;
          onShifts([...docs].filter(([p]) => p.startsWith(`users/${uid}/shifts/`)).map(([, v]) => structuredClone(v)));
          onSettings(docs.get(`users/${uid}/meta/settings`) ?? null);
        };
        watchers.add(w); w();
        return () => watchers.delete(w);
      },
      offline() { online = false; },
      online() { online = true; queue.splice(0).forEach(f => f()); notify(); },
    };
  };
}

function device(connect, { shifts = [], rate } = {}) {
  const storage = fake(), net = connect(), data = emptyData();
  data.shifts = shifts;
  if (rate) data.settings.rates = [{ from: '2026-01-01', rate }];
  save(storage, data);
  const sync = createSync({ storage, net, changed() {}, confirm: () => true });
  return {
    net, sync, storage,
    ids: () => load(storage).data.shifts.map(s => s.id).sort(),
    data: () => load(storage).data,
    change(fn) { update(storage, d => sync.linked() ? markChanges(d, fn(d)) : fn(d)); sync.flush(); },
  };
}
const add = s => d => ({ ...d, shifts: [...d.shifts.filter(x => x.id !== s.id), s] });
const remove = id => d => ({ ...d, shifts: d.shifts.filter(x => x.id !== id) });

test('two devices end up with the same shifts and settings', async () => {
  const connect = cloud();
  const phone = device(connect, { shifts: [shift('a')], rate: 150 });
  const pc = device(connect, { shifts: [shift('b')] });
  await phone.sync.signedIn('u'); await tick();
  await pc.sync.signedIn('u'); await tick();
  assert.deepEqual(phone.ids(), ['a', 'b']);
  assert.deepEqual(pc.ids(), ['a', 'b']);
  assert.equal(pc.data().settings.rates[0].rate, 150);
  pc.change(remove('a')); phone.change(add(shift('c'))); await tick();
  assert.deepEqual(phone.ids(), ['b', 'c']);
  assert.deepEqual(pc.ids(), ['b', 'c']);
});

test('changes made offline survive and are sent later', async () => {
  const connect = cloud();
  const phone = device(connect, { shifts: [shift('a'), shift('b')] });
  const pc = device(connect);
  await phone.sync.signedIn('u'); await pc.sync.signedIn('u'); await tick();
  phone.net.offline();
  phone.change(add(shift('c'))); phone.change(remove('a'));
  pc.change(add(shift('d'))); await tick();
  assert.deepEqual(phone.ids(), ['b', 'c']);
  phone.net.online(); await tick();
  assert.deepEqual(phone.ids(), ['b', 'c', 'd']);
  assert.deepEqual(pc.ids(), ['b', 'c', 'd']);
  assert.deepEqual(phone.data().pending, {});
});

test('a change made while signed out is not lost on the next sign in', async () => {
  const connect = cloud();
  const phone = device(connect, { shifts: [shift('a')] });
  await phone.sync.signedIn('u'); await tick();
  phone.sync.signedOut();
  phone.change(add(shift('b'))); phone.change(remove('a'));
  await phone.sync.signedIn('u'); await tick();
  assert.deepEqual(phone.ids(), ['b']);
});

test('another account does not get the entries without consent', async () => {
  const connect = cloud();
  const storage = fake(), net = connect();
  const d = emptyData(); d.shifts = [shift('a')]; save(storage, d);
  const sync = createSync({ storage, net, changed() {}, confirm: () => false });
  await sync.signedIn('u'); await tick();
  sync.signedOut();
  assert.equal(await sync.signedIn('other'), false);
  assert.equal(await net.get('users/other/shifts/a'), null);
});

test('settings saved by the previous version are still taken over', async () => {
  const connect = cloud();
  const old = emptyData().settings;
  old.rates = [{ from: '2026-01-01', rate: 150 }];
  delete old.insured;
  await connect().put('users/u/meta/settings', old);
  const pc = device(connect);
  await pc.sync.signedIn('u'); await tick();
  assert.equal(pc.data().settings.rates[0]?.rate, 150);
});

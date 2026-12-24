// Keeps local storage and the cloud in step. The phone's copy stays the one the app reads;
// `pending` lists what the cloud has not confirmed yet, and those local versions win.
import { load, update, validShift, validSettings } from './store.js';
import { DEFAULTS } from './calc.js';

const UID = 'hodiny.uid';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// an older version of the app may not have saved every setting
const complete = s => s && { ...structuredClone(DEFAULTS), ...s };

export function markChanges(prev, next) {
  const pending = { ...next.pending };
  const before = new Map(prev.shifts.map(s => [s.id, s]));
  const after = new Map(next.shifts.map(s => [s.id, s]));
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    if (!same(before.get(id), after.get(id))) pending[id] = Date.now();
  }
  if (!same(prev.settings, next.settings)) pending.settings = Date.now();
  return { ...next, pending };
}

function withRemoteShifts(data, remote) {
  const shifts = new Map(remote.filter(validShift).map(s => [s.id, s]));
  for (const id of Object.keys(data.pending)) {
    if (id === 'settings') continue;
    const mine = data.shifts.find(s => s.id === id);
    mine ? shifts.set(id, mine) : shifts.delete(id);
  }
  return { ...data, shifts: [...shifts.values()] };
}

// net: { put(path, value), del(path), get(path), watch(uid, onShifts, onSettings) -> stop }
export function createSync({ storage, net, changed, confirm }) {
  let uid = null, stop = null;
  const sending = new Set();
  const linked = () => { try { return !!storage.getItem(UID); } catch { return false; } };
  const settingsPath = id => `users/${id}/meta/settings`;

  function apply(change) {
    const before = load(storage).data;
    const next = update(storage, change);
    if (!same(before.shifts, next.shifts) || !same(before.settings, next.settings)) changed(before, next);
  }

  function flush() {
    if (!uid) return;
    const { data, error } = load(storage);
    if (error) return;
    for (const [id, stamp] of Object.entries(data.pending)) {
      const key = `${uid}/${id}/${stamp}`;
      if (sending.has(key)) continue;
      sending.add(key);
      const shift = data.shifts.find(s => s.id === id);
      const sent = id === 'settings' ? net.put(settingsPath(uid), data.settings)
        : shift ? net.put(`users/${uid}/shifts/${id}`, shift) : net.del(`users/${uid}/shifts/${id}`);
      sent.then(() => update(storage, d => {
        if (d.pending[id] !== stamp) return d;
        const pending = { ...d.pending };
        delete pending[id];
        return { ...d, pending };
      })).catch(e => console.error(e)).finally(() => sending.delete(key));
    }
  }

  async function signedIn(user) {
    if (uid === user) return true;
    const previous = storage.getItem(UID);
    const { data, error } = load(storage);
    if (error) return false;
    if (previous !== user) {
      // first time this phone meets this account: what is here gets added to it
      if (previous && data.shifts.length && !confirm(`Přidat ${data.shifts.length} zápisů z tohoto zařízení do účtu?`)) return false;
      const theirs = complete(await net.get(settingsPath(user))); // needs a connection
      apply(d => {
        const pending = Object.fromEntries(d.shifts.map(s => [s.id, Date.now()]));
        if (theirs && validSettings(theirs)) return { ...d, settings: theirs, pending };
        if (d.settings.rates.length) pending.settings = Date.now();
        return { ...d, pending };
      });
      storage.setItem(UID, user);
    }
    uid = user;
    stop = net.watch(user,
      remote => apply(d => withRemoteShifts(d, remote)),
      value => {
        const remote = complete(value);
        if (remote && validSettings(remote)) apply(d => (d.pending.settings ? d : { ...d, settings: remote }));
      });
    flush();
    return true;
  }

  function signedOut() {
    stop?.();
    stop = uid = null;
  }

  return { signedIn, signedOut, flush, linked };
}

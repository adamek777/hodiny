import { DEFAULTS } from './calc.js';

export const KEY = 'hodiny.v1';
export const emptyData = () => ({ version: 1, settings: structuredClone(DEFAULTS), shifts: [], lastBackup: null, pending: {} });

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const num = x => Number.isFinite(x) && x >= 0;

export const validShift = x => x && typeof x.id === 'string' && DATE.test(x.date) && !Number.isNaN(Date.parse(x.date))
  && TIME.test(x.from) && TIME.test(x.to) && num(x.tip) && typeof x.holiday === 'boolean' && typeof x.note === 'string';

export const TYPES = ['dpp', 'dpc', 'hpp', 'salary'];

export function validSettings(s) {
  return Object.entries(DEFAULTS).every(([k, v]) =>
      typeof v === 'number' ? num(s[k]) : typeof v === 'boolean' ? typeof s[k] === 'boolean' : true)
    && TIME.test(s.nightFrom) && TIME.test(s.nightTo)
    && Array.isArray(s.rates) && s.rates.every(r => r && DATE.test(r.from) && num(r.rate) && TYPES.includes(r.type ?? 'dpp'))
    && Array.isArray(s.limits) && s.limits.every(l => l && num(l.fromYear) && num(l.limit));
}

export const toBackup = data => JSON.stringify(data);

// ids of changes not yet confirmed by the cloud
const cleanPending = p => Object.fromEntries(Object.entries(p ?? {}).filter(([, v]) => Number.isFinite(v)));

export function parseBackup(text) {
  const fail = () => { throw new Error('Tohle není platná záloha této aplikace.'); };
  let d;
  try { d = JSON.parse(text); } catch { fail(); }
  if (d?.version !== 1 || !d.settings || !Array.isArray(d.shifts)) fail();
  const settings = { ...structuredClone(DEFAULTS), ...d.settings };
  if (!validSettings(settings) || !d.shifts.every(validShift)) fail();
  return { version: 1, settings, shifts: d.shifts, lastBackup: d.lastBackup ?? null, pending: cleanPending(d.pending) };
}

export function load(storage) {
  try {
    const raw = storage.getItem(KEY);
    return { data: raw === null ? emptyData() : parseBackup(raw), error: null };
  } catch {
    return { data: emptyData(), error: 'Uložená data se nepodařilo přečíst. Nic se nepřepsalo.' };
  }
}

export function save(storage, data) {
  const text = toBackup(data);
  try { parseBackup(text); } catch { throw new Error('Zkontroluj zadané hodnoty (třeba rok v datu).'); }
  storage.setItem(KEY, text);
}

// always change the freshest copy: the app may be open twice
export function update(storage, change) {
  const { data, error } = load(storage);
  if (error) throw new Error(error);
  const next = change(data);
  save(storage, next);
  return next;
}

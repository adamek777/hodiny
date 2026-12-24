import { calcShift, calcMonth, isHoliday } from './calc.js';
import { KEY, load, save, update, toBackup, parseBackup } from './store.js';
import { createSync, markChanges } from './sync.js';

const CONTRACTS = [['dpp', 'DPP, za hodinu'], ['dpc', 'DPČ, za hodinu'], ['hpp', 'Pracovní poměr, za hodinu'], ['salary', 'Pracovní poměr, měsíční plat']];
const LIMIT_NAMES = { dpp: 'Limit DPP', dpc: 'Limit DPČ' };
const MONTHS = ['Leden', 'Únor', 'Březen', 'Duben', 'Květen', 'Červen', 'Červenec', 'Srpen', 'Září', 'Říjen', 'Listopad', 'Prosinec'];
const $ = id => document.getElementById(id);
const main = $('main'), dialog = $('dialog'), tour = $('tour');

const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const money = x => x.toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' Kč';
const hours = min => { const m = Math.round(min); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
const czDate = d => new Date(d + 'T00:00:00Z').toLocaleDateString('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric', timeZone: 'UTC' });
const parseNum = s => (s.trim() === '' ? NaN : Number(s.replace(/\s/g, '').replace(',', '.')));
const show = n => String(Math.round(n * 1e6) / 1e6).replace('.', ',');

// all texts go in as text nodes, so notes can never become HTML
function h(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children.flat().filter(c => c !== null && c !== false && c !== undefined));
  return el;
}
const row = (label, value, cls = '') => h('div', { className: 'row ' + cls }, h('span', {}, label), h('span', {}, value));
const field = (label, input, hint) => h('label', {}, label, input, hint && h('small', {}, hint));
// which settings parts the user left open or closed, kept on this device
const OPEN = 'hodiny.sections';
function opened() {
  try { return JSON.parse(storage.getItem(OPEN)) ?? {}; } catch { return {}; }
}
// a titled part of the settings; its description shows even while it is closed
function section(title, about, open, ...content) {
  const box = h('details', { className: 'card section', open: opened()[title] ?? open });
  // the click comes before the part flips, hence the negation
  const remember = () => { try { storage.setItem(OPEN, JSON.stringify({ ...opened(), [title]: !box.open })); } catch {} };
  box.append(h('summary', { onclick: remember }, h('b', {}, title), h('div', { className: 'muted' }, about)), ...content.flat().filter(Boolean));
  return box;
}
const input = (props) => h('input', props);

let storage;
try { storage = window.localStorage; } catch { storage = { getItem: () => { throw new Error(); }, setItem: () => { throw new Error(); } }; }
let { data, error } = load(storage);
// where the user was and what they used last, kept on this device only
const UI = 'hodiny.ui';
function ui() {
  try { return JSON.parse(storage.getItem(UI)) ?? {}; } catch { return {}; }
}
function remember(values) {
  try { storage.setItem(UI, JSON.stringify({ ...ui(), ...values })); } catch {}
}
const last = ui();
// another month only until tomorrow, so the app never greets you with an old one
let month = last.day === today() && /^\d{4}-\d{2}$/.test(last.month) ? last.month : today().slice(0, 7);
let tab = !data.settings.rates.length ? 'settings' : ['shifts', 'year', 'settings'].includes(last.tab) ? last.tab : 'shifts';
const scrolls = {};
// the settings form as built; with unsaved typing it is shown again instead of a fresh one
let form = null, draft = null;

// a setting of this phone only, so it stays out of the data and backups
const THEME = 'hodiny.theme';
function savedTheme() {
  try { return storage.getItem(THEME) ?? ''; } catch { return ''; }
}
function setTheme(value) {
  document.documentElement.dataset.theme = value;
  try { storage.setItem(THEME, value); } catch {}
}
setTheme(savedTheme());

function attempt(write) {
  try {
    data = write();
  } catch (e) {
    alert('Uložení se nepovedlo. ' + (e.name === 'Error' ? e.message : 'Nejspíš je plná paměť nebo anonymní okno.'));
    return false;
  }
  error = null;
  return true;
}
function persist(change) {
  const ok = attempt(() => update(storage, d => (sync?.linked() || linkedBefore() ? markChanges(d, change(d)) : change(d))));
  if (ok) sync?.flush();
  return ok;
}

// account and syncing; the app works the same without them
let sync = null, cloud = null, user = null, cloudState = 'loading';
function linkedBefore() {
  try { return !!storage.getItem('hodiny.uid'); } catch { return false; }
}

function changedByCloud(before, next) {
  data = next;
  if (JSON.stringify(before.settings) !== JSON.stringify(next.settings)) draft = null;
  // a new phone: the settings just arrived, so leave the empty form
  if (!before.settings.rates.length && next.settings.rates.length && tab === 'settings' && !dialog.open && !tour.open) return go('shifts');
  if (!dialog.open && !tour.open && tab !== 'settings') render();
}

async function onUser(u) {
  user = u;
  if (u) {
    try {
      if (!await sync.signedIn(u.uid)) return cloud.signOut();
    } catch (e) {
      console.error(e);
      cloudState = 'offline';
    }
  } else sync.signedOut();
  paintAccount();
}

async function startCloud() {
  cloudState = 'loading';
  try {
    const { connect } = await import('./firebase.js');
    cloud = await connect();
    sync = createSync({ storage, net: cloud, changed: changedByCloud, confirm: text => window.confirm(text) });
    cloudState = 'ready';
    cloud.onUser(onUser);
  } catch (e) {
    console.error(e);
    cloudState = 'offline';
  }
  paintAccount();
}
// shortcut: a phone that started offline picks syncing up on the next connection or restart
addEventListener('online', () => {
  if (!cloud) return startCloud();
  if (user) onUser(user);
  sync?.flush();
});

const AUTH_ERRORS = {
  'auth/invalid-credential': 'E-mail nebo heslo nesedí.',
  'auth/email-already-in-use': 'Účet s tímhle e-mailem už existuje, přihlas se.',
  'auth/weak-password': 'Heslo musí mít aspoň 6 znaků.',
  'auth/invalid-email': 'Tohle není platný e-mail.',
  'auth/missing-password': 'Vyplň heslo.',
  'auth/network-request-failed': 'Nejde se připojit k internetu.',
  'auth/too-many-requests': 'Moc pokusů, zkus to za chvíli.',
};

// repainted on its own, so typing elsewhere in the settings is not lost
function paintAccount(box = $('account')) {
  if (!box) return;
  if (cloudState !== 'ready') {
    box.replaceChildren(h('p', { className: 'muted' }, cloudState === 'loading' ? 'Připojuji…' : 'Bez připojení. Zápisy se uloží v telefonu a odešlou se později.'));
    return;
  }
  if (user) {
    box.replaceChildren(
      h('p', {}, 'Přihlášen: ' + user.email),
      h('p', { className: 'muted' }, 'Směny a nastavení se ukládají na internet a jsou na všech tvých zařízeních.'),
      h('button', { onclick: () => cloud.signOut() }, 'Odhlásit'));
    return;
  }
  // the password field lives in its own window: next to the wage field, the browser took that for a user name
  box.replaceChildren(
    h('p', { className: 'muted' }, 'Účet je dobrovolný. Se stejným účtem uvidíš směny v telefonu i v počítači. Uložená data může vidět i správce aplikace.'),
    h('button', { onclick: openLogin }, 'Přihlásit nebo vytvořit účet'));
}

function openLogin() {
  const email = input({ type: 'email', name: 'email', autocomplete: 'username' });
  const password = input({ type: 'password', name: 'password', autocomplete: 'current-password' });
  const problem = h('p', { className: 'warn', role: 'alert' });
  const run = async (action, done) => {
    problem.textContent = '';
    try {
      await action();
      if (done) return problem.textContent = done;
      dialog.close();
      render(); // the account's settings may already be here
    } catch (e) {
      problem.textContent = AUTH_ERRORS[e.code] ?? 'Nepovedlo se to. Zkus to znovu.';
    }
  };
  const signIn = event => {
    event.preventDefault();
    run(() => cloud.signIn(email.value.trim(), password.value));
  };
  dialog.replaceChildren(
    h('h1', {}, 'Účet'),
    h('form', { onsubmit: signIn, noValidate: true },
      field('E-mail', email),
      field('Heslo', password),
      h('button', { className: 'primary', type: 'submit' }, 'Přihlásit'),
      h('div', { className: 'cols account-more' },
        h('button', { type: 'button', onclick: () => run(() => cloud.register(email.value.trim(), password.value)) }, 'Vytvořit účet'),
        h('button', { type: 'button', onclick: () => run(() => cloud.reset(email.value.trim()), 'Poslali jsme e-mail na změnu hesla. Koukni i do spamu.') }, 'Zapomenuté heslo')),
      problem,
      h('button', { type: 'button', onclick: () => dialog.close() }, 'Zavřít')));
  dialog.showModal();
}

// pick up what another open copy saved; an open form is left alone
function refresh() {
  if (dialog.open || tour.open || tab === 'settings') return;
  ({ data, error } = load(storage));
  render();
}
addEventListener('storage', refresh);
document.addEventListener('visibilitychange', () => document.hidden || refresh());

const TABS = ['shifts', 'year', 'settings'];
const calm = matchMedia('(prefers-reduced-motion: reduce)');

// from: -1 slides in from the left, 1 from the right
function slide(from) {
  // the tour measures positions, so nothing may move under it
  if (from && !calm.matches && !tour.open) main.animate?.(
    [{ opacity: 0, transform: `translateX(${from * 32}px)` }, { opacity: 1, transform: 'none' }],
    { duration: 240, easing: 'ease-out' });
}

function go(to) {
  const from = Math.sign(TABS.indexOf(to) - TABS.indexOf(tab));
  scrolls[tab] = scrollY;
  tab = to;
  render();
  scrollTo(0, scrolls[to] ?? 0);
  slide(from);
}

function render() {
  remember({ tab, month, day: today() });
  for (const b of $('nav').children) b.ariaCurrent = b.dataset.tab === tab ? 'page' : null;
  main.replaceChildren(...[banners(), { shifts: shiftsView, year: yearView, settings: settingsView }[tab]()].flat(Infinity).filter(Boolean), ...(tab === 'settings' ? [h('footer', { className: 'credit' }, 'Vytvořil Adam Pánek')] : []));
  paintAccount();
}

function banners() {
  const out = [];
  if (error) out.push(h('div', { className: 'card warn' }, error + ' Obnov data ze zálohy v Nastavení.',
    h('button', { onclick: () => download(storage.getItem(KEY) ?? '', 'hodiny-poskozena-data.json') }, 'Stáhnout poškozená data')));
  // on a phone, until the app is on the home screen or the card is closed
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (!standalone && matchMedia('(pointer: coarse)').matches && !installClosed()) {
    out.push(h('div', { className: 'card install' },
      h('b', {}, 'Dej si aplikaci na plochu'),
      installStep(),
      h('button', { onclick: () => { try { storage.setItem(INSTALL, '1'); } catch {} render(); } }, 'Zavřít')));
  }
  return out;
}

const INSTALL = 'hodiny.install';
function installClosed() {
  try { return !!storage.getItem(INSTALL); } catch { return false; }
}

function summary(m) {
  const used = m.limit ? Math.min(100, m.gross / m.limit * 100) : 100;
  const tile = (label, value) => h('div', { className: 'card tile' }, h('div', { className: 'muted' }, label), h('b', {}, value));
  return [
    h('div', { className: 'hero' + (m.overLimit ? ' over' : '') },
      h('div', {}, 'Čistě celkem'),
      h('div', { className: 'amount' }, money(m.total)),
      LIMIT_NAMES[m.type] && [
        h('div', { className: 'bar', ariaHidden: 'true' }, h('div', { style: `width:${used}%` })),
        h('div', {}, m.remaining === 0 ? 'Limit dosažen'
          : (m.overLimit ? 'Limit překročen o ' : 'Do limitu zbývá ') + money(Math.abs(m.remaining)))]),
    h('div', { className: 'tiles' },
      tile('Čistá mzda', money(m.net)),
      tile('Hrubá mzda', money(m.gross)),
      tile('Hodiny', hours(m.paidMin))),
    h('details', { className: 'card', open: !!ui().details },
      h('summary', { onclick: e => remember({ details: !e.currentTarget.parentElement.open }) }, 'Podrobnosti'),
      row('Sociální pojištění', '− ' + money(m.social)),
      row('Zdravotní pojištění', '− ' + money(m.health)),
      row('Daň před slevou', money(m.taxBefore)),
      row('Sleva na poplatníka', money(m.discount)),
      row('Daň', '− ' + money(m.tax)),
      row('Čistý příspěvek', '+ ' + money(m.contribution)),
      row('Spropitné (zvlášť)', money(m.tips)),
      LIMIT_NAMES[m.type] && row(LIMIT_NAMES[m.type], money(m.limit)),
      h('div', { className: 'muted' }, 'Jen odhad, přesnou částku určí výplatní páska.')),
  ];
}

function shiftsView() {
  const list = data.shifts.filter(s => s.date.startsWith(month))
    .sort((a, b) => (b.date + b.from).localeCompare(a.date + a.from));
  const picker = input({ type: 'month', value: month, ariaLabel: 'Měsíc', onchange: e => { month = e.target.value || month; render(); } });
  return [
    h('h1', {}, MONTHS[Number(month.slice(5)) - 1] + ' ' + month.slice(0, 4)),
    h('div', { className: 'cols month' },
      h('button', { ariaLabel: 'Předchozí měsíc', onclick: () => step(-1) }, '‹'),
      picker,
      h('button', { ariaLabel: 'Další měsíc', onclick: () => step(1) }, '›')),
    summary(calcMonth(data.shifts, month, data.settings)),
    h('button', { className: 'primary add', disabled: !!error, onclick: () => editShift() }, '+ Přidat směnu'),
    h('h2', {}, 'Směny'),
    list.length ? list.map(shiftItem) : h('p', { className: 'muted' }, 'Tento měsíc zatím nic.'),
  ];
}

function step(n) {
  const d = new Date(month + '-01T00:00:00Z');
  d.setUTCMonth(d.getUTCMonth() + n);
  month = d.toISOString().slice(0, 7);
  render();
  slide(n);
}

function shiftItem(s) {
  const r = calcShift(s, data.settings);
  return h('button', { className: 'shift', onclick: () => editShift(s) },
    row(h('b', {}, czDate(s.date) + (s.holiday || isHoliday(s.date) ? ' ★' : '')), r.rate ? h('b', {}, money(r.gross)) : ''),
    row(`${s.from}–${s.to}` + (r.breakMin ? ` · pauza ${r.breakMin} min` : ''), hours(r.paidMin) + ' h', 'muted'),
    s.note && h('div', { className: 'muted' }, s.note));
}

function editShift(old) {
  if (!data.settings.rates.length) {
    alert('Nejdřív v Nastavení vyplň smlouvu a mzdu.');
    return go('settings');
  }
  const date = input({ type: 'date', value: old?.date ?? today() });
  const from = input({ type: 'time', value: old?.from ?? ui().from ?? '' });
  const to = input({ type: 'time', value: old?.to ?? ui().to ?? '' });
  const tip = input({ inputMode: 'decimal', value: old?.tip ? show(old.tip) : '' });
  const holiday = input({ type: 'checkbox', checked: old?.holiday ?? false });
  const note = input({ value: old?.note ?? '' });
  const problem = h('p', { className: 'warn', role: 'alert' });

  const submit = () => {
    const tipValue = tip.value.trim() ? parseNum(tip.value) : 0;
    if (!date.value || !from.value || !to.value) return problem.textContent = 'Vyplň datum, od a do.';
    if (from.value === to.value) return problem.textContent = 'Čas „od“ a „do“ nemůže být stejný.';
    if (!(tipValue >= 0)) return problem.textContent = 'Spropitné musí být číslo.';
    const shift = { id: old?.id ?? Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      date: date.value, from: from.value.slice(0, 5), to: to.value.slice(0, 5), tip: tipValue, holiday: holiday.checked, note: note.value.trim() };
    if (!persist(d => ({ ...d, shifts: [...d.shifts.filter(s => s.id !== shift.id), shift] }))) return;
    month = shift.date.slice(0, 7);
    if (!old) remember({ from: shift.from, to: shift.to });
    dialog.close();
    render();
  };
  const remove = () => {
    if (!confirm('Smazat tuhle směnu?')) return;
    if (!persist(d => ({ ...d, shifts: d.shifts.filter(s => s.id !== old.id) }))) return;
    dialog.close();
    render();
  };

  dialog.replaceChildren(
    h('h1', {}, old ? 'Upravit směnu' : 'Nová směna'),
    field('Datum', date),
    h('div', { className: 'cols' }, field('Od', from), field('Do', to)),
    field('Spropitné (Kč)', tip),
    h('label', { className: 'check' }, holiday, 'Počítat jako svátek'),
    field('Poznámka', note),
    problem,
    h('button', { className: 'primary', onclick: submit }, 'Uložit'),
    h('div', { className: 'cols' },
      h('button', { onclick: () => dialog.close() }, 'Zrušit'),
      old && h('button', { className: 'danger', onclick: remove }, 'Smazat')));
  dialog.showModal();
}

function yearView() {
  const year = month.slice(0, 4);
  const months = MONTHS.map((name, i) => [name, `${year}-${String(i + 1).padStart(2, '0')}`]);
  const results = months.map(([, ym]) => calcMonth(data.shifts, ym, data.settings));
  const sum = key => results.reduce((a, m) => a + m[key], 0);
  return [
    h('h1', {}, 'Přehled ' + year),
    h('div', { className: 'cols' },
      h('button', { onclick: () => { month = `${year - 1}-${month.slice(5)}`; render(); } }, '‹ ' + (year - 1)),
      h('button', { onclick: () => { month = `${+year + 1}-${month.slice(5)}`; render(); } }, (+year + 1) + ' ›')),
    h('div', { className: 'card' },
      row('Čistě za rok', money(sum('total')), 'big'),
      row('Odpracováno', hours(sum('paidMin')) + ' h'),
      row('Hrubá mzda', money(sum('gross'))),
      row('Spropitné', money(sum('tips')))),
    months.map(([name, ym], i) => results[i].paidMin > 0 &&
      h('button', { className: 'shift', onclick: () => { month = ym; go('shifts'); } },
        row(name, money(results[i].total)),
        row(hours(results[i].paidMin) + ' h', 'hrubá ' + money(results[i].gross)))),
  ];
}

function settingsView() {
  if (draft) {
    draft.find(n => n.classList?.contains('problem')).textContent = 'Máš neuložené změny. Potvrď je tlačítkem Uložit nastavení.';
    return draft;
  }
  const s = data.settings;
  const text = value => input({ inputMode: 'decimal', value });
  const numbers = {
    contribution: ['Čistý příspěvek (Kč/h)', 1], weekend: ['Příplatek víkend (%)', 100],
    holiday: ['Příplatek svátek (%)', 100], night: ['Příplatek noční (%)', 100],
    breakHours: ['Pauza, když je směna delší než (h)', 1], breakMin: ['Délka pauzy (min)', 1],
    taxRate: ['Daň z příjmu (%)', 100], discount: ['Sleva na poplatníka (Kč/měsíc)', 1],
    social: ['Sociální pojištění (%)', 100], health: ['Zdravotní pojištění (%)', 100],
  };
  const values = { ...s, breakHours: s.breakAfterMin / 60 };
  const inputs = Object.fromEntries(Object.entries(numbers).map(([k, [, scale]]) => [k, text(show(values[k] * scale))]));
  const nightFrom = input({ type: 'time', value: s.nightFrom });
  const nightTo = input({ type: 'time', value: s.nightTo });
  const declaration = input({ type: 'checkbox', checked: s.declaration });

  // editable "valid from" rows
  const table = (rows, first, second, makeFirst) => {
    const box = h('div');
    const add = (a = '', b = '') => {
      const x = makeFirst(a), y = text(b);
      const line = h('div', { className: 'cols' }, field(first, x), field(second, y),
        h('button', { ariaLabel: 'Odebrat řádek', onclick: () => line.remove() }, '✕'));
      line.pair = [x, y];
      box.append(line);
    };
    rows.forEach(r => add(...r));
    return { box, add, read: () => [...box.children].map(l => l.pair.map(i => i.value)).filter(p => p[0] || p[1]) };
  };
  const rates = h('div', { className: 'rates' });
  const addRate = (r = {}) => {
    const from = input({ type: 'date', value: r.from ?? '' });
    const amount = text(r.rate ? show(r.rate) : '');
    const type = h('select', {}, CONTRACTS.map(([value, label]) => h('option', { value }, label)));
    type.value = r.type ?? 'dpp';
    const line = h('div', { className: 'card' },
      field('Smlouva', type),
      h('div', { className: 'cols' }, field('Platí od', from), field('Hrubá částka (Kč)', amount),
        h('button', { ariaLabel: 'Odebrat', onclick: () => line.remove() }, '✕')));
    line.read = () => ({ from: from.value, rate: parseNum(amount.value), type: type.value });
    rates.append(line);
  };
  s.rates.forEach(addRate);
  if (!s.rates.length) addRate({ from: today().slice(0, 4) + '-01-01' });
  const insured = input({ type: 'checkbox', checked: s.insured });
  const limits = table(s.limits.map(l => [String(l.fromYear), show(l.limit)]), 'Od roku', 'Limit (Kč/měsíc)', v => input({ inputMode: 'numeric', value: v }));

  const HINTS = {
    contribution: 'Peníze navíc za hodinu, které se nedaní, třeba na jídlo. Když nic nedostáváš, nech 0.',
    weekend: 'O kolik víc dostaneš za sobotu a neděli.',
    holiday: 'O kolik víc dostaneš za státní svátek. Svátky aplikace pozná sama.',
    night: 'O kolik víc dostaneš za hodiny v noční době.',
    breakHours: 'Delší směně se odečte neplacená pauza.',
    breakMin: 'Kolik minut se odečte. Když se pauza neodečítá, dej 0.',
    taxRate: 'Běžně 15 %.',
    discount: 'Odečte se od daně, jen s podepsaným prohlášením.',
    social: 'Kolik se ti strhává z hrubé mzdy. Běžně 7,1 %.',
    health: 'Kolik se ti strhává z hrubé mzdy. Běžně 4,5 %.',
  };
  const number = k => field(numbers[k][0], inputs[k], HINTS[k]);
  const problem = h('p', { className: 'warn problem', role: 'alert' });
  const submit = () => {
    const next = { ...s, nightFrom: nightFrom.value, nightTo: nightTo.value, declaration: declaration.checked, insured: insured.checked };
    for (const [key, [label, scale]] of Object.entries(numbers)) {
      const n = parseNum(inputs[key].value);
      if (!(n >= 0)) return inputs[key].closest('details').open = true, problem.textContent = 'Zkontroluj pole: ' + label;
      if (key === 'breakHours') next.breakAfterMin = n * 60;
      else next[key] = n / scale;
    }
    next.rates = [...rates.children].map(line => line.read());
    next.limits = limits.read().map(([y, limit]) => ({ fromYear: parseNum(y), limit: parseNum(limit) }));
    if (!next.rates.length || next.rates.some(r => !r.from || !(r.rate > 0))) return problem.textContent = 'Vyplň částku a od kdy platí.';
    if (next.limits.some(l => !(l.fromYear >= 0 && l.limit >= 0))) return problem.textContent = 'Zkontroluj limity DPP.';
    if (!next.nightFrom || !next.nightTo) return problem.textContent = 'Vyplň noční dobu.';
    if (persist(d => ({ ...d, settings: next }))) draft = null, go('shifts');
  };

  const file = input({ type: 'file', accept: '.json,.txt,application/json,text/plain', hidden: true, onchange: restore });
  const theme = h('select', { className: 'theme', onchange: e => setTheme(e.target.value) },
    [['', 'Podle telefonu'], ['light', 'Světlý'], ['dark', 'Tmavý']].map(([value, label]) => h('option', { value }, label)));
  theme.value = savedTheme();

  const account = h('div', { id: 'account' });
  paintAccount(account);

  return form = [
    h('h1', {}, 'Nastavení'),
    h('p', { className: 'muted' }, 'Na začátek stačí první dvě části. Zbytek je předvyplněný a upravíš ho, jen když to máš v práci jinak.'),
    section('Smlouva a mzda', 'Jak jsi zaměstnaný a kolik bereš.', true,
      rates,
      h('button', { onclick: () => addRate() }, '+ Změna smlouvy nebo mzdy'),
      h('p', { className: 'muted' }, 'Když ti přidají nebo změníš smlouvu, přidej nový řádek. Staré měsíce zůstanou, jak byly.')),
    section('O tobě', 'Má vliv na daň a pojištění.', true,
      h('label', { className: 'check' }, declaration, 'Mám podepsané prohlášení k dani'),
      h('label', { className: 'check' }, insured, 'Jsem student do 26 let nebo za mě pojištění platí stát')),
    section('Příplatky', 'Víkend, svátek, noc a příspěvek na jídlo.', false,
      ['weekend', 'holiday', 'night', 'contribution'].map(number)),
    section('Pauza a noční doba', 'Kdy se odečítá pauza a od kdy do kdy je noc.', false,
      number('breakHours'), number('breakMin'),
      h('div', { className: 'cols' }, field('Noční od', nightFrom), field('Noční do', nightTo))),
    section('Daně a odvody', 'Sazby a limity podle zákona. Obvykle není potřeba měnit.', false,
      ['taxRate', 'discount', 'social', 'health'].map(number),
      h('p', { className: 'muted' }, 'Od jaké částky měsíčně se u DPP platí odvody:'),
      limits.box,
      h('button', { onclick: () => limits.add() }, '+ Nový limit')),
    problem,
    h('button', { className: 'primary save', disabled: !!error, onclick: submit }, 'Uložit nastavení'),
    h('h2', {}, 'Ostatní'),
    section('Účet a propojení', 'Stejná data v telefonu i v počítači.', !user, account),
    section('Záloha', 'Uložit nebo načíst všechna data ze souboru.', false,
      data.lastBackup && h('p', { className: 'muted' }, 'Poslední záloha ' + new Date(data.lastBackup).toLocaleDateString('cs-CZ')),
      h('div', { className: 'cols backup-box' },
        h('button', { disabled: !!error, onclick: () => backup() }, 'Stáhnout zálohu'),
        h('button', { onclick: () => file.click() }, 'Obnovit ze zálohy')),
      file),
    section('Vzhled a návod', 'Světlý nebo tmavý režim, průvodce aplikací.', false,
      field('Vzhled', theme),
      h('button', { onclick: () => tutorial() }, 'Ukázat návod')),
  ];
}

const SEEN = 'hodiny.tutorial';
// the user picks their phone and sees only that way
function installStep() {
  const ways = {
    iOS: 'Klepni na Sdílet (čtvereček se šipkou nahoru): v Chromu je nahoře vedle adresy, v Safari dole, případně pod ⋯. Potom klepni na „View More“ (Zobrazit více), sjeď dolů a vyber „Přidat na plochu“.',
    Android: 'V Chromu klepni vpravo nahoře na ⋮, v nabídce sjeď níž a vyber „Přidat na plochu“ (někdy „Nainstalovat aplikaci“).',
  };
  const how = h('p', {});
  const buttons = Object.keys(ways).map(phone => h('button', { onclick: () => {
    how.textContent = ways[phone];
    for (const b of buttons) b.ariaPressed = String(b.textContent === phone);
    if (how.closest('.bubble')) point(null); // the bubble grew, so place it again
  } }, phone));
  return [h('p', { className: 'warn' }, 'Otevřel jsi odkaz z Instagramu nebo Messengeru? Nejdřív v menu (⋯) vyber „Otevřít v prohlížeči“ a pokračuj v Safari nebo Chromu.'),
    h('p', {}, 'Jaký máš telefon?'), h('div', { className: 'cols pick' }, buttons), how];
}
// tab to show, element to point at, title, text
const STEPS = [
  [null, null, 'Vítej v Hodinách', 'Zapíšeš si směny a aplikace spočítá hrubou a čistou mzdu. Zápisy zůstávají v telefonu. Když si v Nastavení založíš účet, budou i v počítači.'],
  [null, null, 'Dej si ji na plochu', installStep],
  ['settings', '.rates label', 'Vyplň svou smlouvu', 'Musíš tady vybrat SVŮJ typ smlouvy, napsat svou mzdu a od kdy platí. Jinak ti výplatu nespočítá správně.'],
  ['settings', '.save', 'Zkontroluj a ulož', 'Zaškrtni, co pro tebe platí (prohlášení k dani, student). V části „Příplatky“ nastav, co dostáváš ty. Potom klepni sem.'],
  ['settings', '#account', 'Přihlas se, ať o nic nepřijdeš', 'Doporučuju založit si účet. Bez něj jsou směny jen v telefonu a ztratí se s ním. S účtem je uvidíš i na počítači. Dej si nové heslo.'],
  ['shifts', '.add', 'Nová směna', 'Tady zapíšeš datum, od a do. Klepnutím na zapsanou směnu ji upravíš nebo smažeš.'],
  ['shifts', '.hero', 'Kolik máš', 'Čistě celkem za vybraný měsíc. Proužek ukazuje, jak blízko jsi limitu u dohody.'],
  ['shifts', '.month', 'Měsíce', 'Šipkami listuješ po měsících, nebo měsíc vybereš uprostřed.'],
  ['settings', '.backup-box', 'Záloha', 'Když chceš, stáhni si tady zálohu všech dat. Zpátky ji načteš přes „Obnovit ze zálohy“.'],
  ['shifts', '[data-tab=year]', 'Přehled', 'Součet za celý rok a za jednotlivé měsíce.'],
  ['shifts', '[data-tab=settings]', 'Nastavení', 'Mzda, vzhled, účet pro propojení s počítačem, obnovení ze zálohy a tenhle návod znovu.'],
];

let spot, bubble, tourStep = 0;

function tutorial(i = 0) {
  tourStep = i;
  const [to, selector, title, text] = STEPS[i];
  const last = i === STEPS.length - 1;
  if (!tour.open) {
    spot = h('div', { className: 'spot' });
    bubble = h('div', { className: 'bubble' });
    tour.replaceChildren(spot, bubble);
    tour.showModal();
    // closing in any way (also the Android back button) counts as seen
    tour.addEventListener('close', () => {
      try { storage.setItem(SEEN, '1'); } catch {}
      go(data.settings.rates.length ? 'shifts' : 'settings');
    }, { once: true });
  }
  if (to && to !== tab) go(to);
  bubble.replaceChildren(...[
    h('div', { className: 'arrow' }),
    h('div', { className: 'muted' }, `${i + 1} z ${STEPS.length}`),
    h('h1', {}, title),
    ...(typeof text === 'function' ? text() : [h('p', {}, text)]),
    h('button', { className: 'primary', onclick: () => (last ? tour.close() : tutorial(i + 1)) }, last ? 'Začít' : 'Další'),
    h('div', { className: 'cols' },
      [i > 0 && h('button', { onclick: () => tutorial(i - 1) }, 'Zpět'),
      !last && h('button', { onclick: () => tour.close() }, 'Přeskočit návod')].filter(Boolean))]);
  point(selector);
}

// lights up the element and puts the bubble with an arrow next to it
function point(selector) {
  const target = selector && document.querySelector(selector);
  const arrow = bubble.firstElementChild;
  const part = target?.closest('details');
  if (part) part.open = true;
  target?.scrollIntoView({ block: 'center' });
  let r = target?.getBoundingClientRect();
  // no room under or above it: move the target to the top, so the bubble fits below
  const room = bubble.offsetHeight + 18;
  if (r && r.bottom + room > innerHeight && r.top < room) {
    scrollBy(0, r.top - 12);
    r = target.getBoundingClientRect();
  }
  const pad = 6, gap = 18, height = bubble.offsetHeight;
  spot.classList.toggle('none', !r);
  Object.assign(spot.style, r
    ? { left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + pad * 2 + 'px', height: r.height + pad * 2 + 'px' }
    : { left: '50%', top: '50%', width: '0px', height: '0px' });
  const below = r && r.bottom + gap + height <= innerHeight;
  const top = !r ? (innerHeight - height) / 2 : below ? r.bottom + gap : Math.max(8, r.top - gap - height);
  bubble.style.top = top + 'px';
  arrow.className = 'arrow' + (!r ? ' hidden' : below ? ' up' : ' down');
  if (r) {
    const box = bubble.getBoundingClientRect();
    arrow.style.left = Math.min(box.width - 32, Math.max(16, r.left + r.width / 2 - box.left - 8)) + 'px';
  }
}
addEventListener('resize', () => tour.open && point(STEPS[tourStep][1]));

function download(text, name) {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'application/json' })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function backup() {
  const stamp = new Date().toISOString();
  const stamped = { ...data, lastBackup: stamp };
  // Android refuses to share .json files
  const name = `hodiny-zaloha-${today()}.txt`;
  const share = { files: [new File([toBackup(stamped)], name, { type: 'text/plain' })] };
  // the share sheet is for phones; a home-screen app on iPhone cannot always download
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.(share)) {
    try { await navigator.share(share); } catch (e) {
      if (e.name === 'AbortError') return;
      download(toBackup(stamped), name);
    }
  } else download(toBackup(stamped), name);
  if (persist(d => ({ ...d, lastBackup: stamp }))) render();
}

async function restore(event) {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  draft = null;
  let next;
  try { next = parseBackup(await file.text()); } catch (e) { return alert(e.message); }
  // a file that holds only shifts leaves the settings alone
  if (!next.settings.rates.length) next.settings = data.settings;
  // with an account, restoring only adds: replacing would delete shifts on the other devices too
  if (linkedBefore() && !error) {
    if (!confirm(`Přidat ze zálohy ${next.shifts.length} směn k současným? Stejné směny se přepíšou.`)) return;
    // the same day and times already typed in by hand count as the same shift
    const when = s => s.date + s.from + s.to;
    const coming = new Set(next.shifts.map(when));
    const merge = d => ({ ...d, settings: next.settings.rates.length ? next.settings : d.settings,
      shifts: [...new Map([...d.shifts.filter(s => !coming.has(when(s))), ...next.shifts].map(s => [s.id, s])).values()] });
    if (persist(merge)) go('shifts');
    return;
  }
  if (!confirm(`Nahradit současná data (${data.shifts.length} směn) zálohou (${next.shifts.length} směn)?`)) return;
  if (attempt(() => (save(storage, next), next))) go('shifts');
}

// typing or adding a row in the settings makes the form worth keeping
function keep(event) {
  const el = event.target;
  if (tab !== 'settings' || el.closest('#account') || el.type === 'file' || el.classList.contains('theme')) return;
  if (event.type !== 'click' || el.textContent.startsWith('+') || el.ariaLabel?.startsWith('Odebrat')) draft = form;
}
for (const type of ['input', 'change', 'click']) main.addEventListener(type, keep);
for (const b of $('nav').children) b.onclick = () => go(b.dataset.tab);
render();
let seen = true;
try { seen = !!storage.getItem(SEEN); } catch {}
if (!seen && !data.shifts.length && !error) tutorial();
navigator.serviceWorker?.register('sw.js');
startCloud();

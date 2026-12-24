import { calcShift, calcMonth, isHoliday } from './calc.js';
import { KEY, load, save, update, toBackup, parseBackup } from './store.js';

const MONTHS = ['Leden', 'Únor', 'Březen', 'Duben', 'Květen', 'Červen', 'Červenec', 'Srpen', 'Září', 'Říjen', 'Listopad', 'Prosinec'];
const $ = id => document.getElementById(id);
const main = $('main'), dialog = $('dialog');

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
const field = (label, input) => h('label', {}, label, input);
const input = (props) => h('input', props);

let storage;
try { storage = window.localStorage; } catch { storage = { getItem: () => { throw new Error(); }, setItem: () => { throw new Error(); } }; }
let { data, error } = load(storage);
let month = today().slice(0, 7);
let tab = data.settings.rates.length ? 'shifts' : 'settings';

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
const persist = change => attempt(() => update(storage, change));

// pick up what another open copy saved; an open form is left alone
function refresh() {
  if (dialog.open || tab === 'settings') return;
  ({ data, error } = load(storage));
  render();
}
addEventListener('storage', refresh);
document.addEventListener('visibilitychange', () => document.hidden || refresh());

function go(to) {
  tab = to;
  render();
  scrollTo(0, 0);
}

function render() {
  for (const b of $('nav').children) b.ariaCurrent = b.dataset.tab === tab ? 'page' : null;
  main.replaceChildren(...[banners(), { shifts: shiftsView, year: yearView, settings: settingsView }[tab]()].flat(Infinity).filter(Boolean), h('footer', { className: 'credit' }, 'Vytvořil Aďoš Páňoš'));
}

function banners() {
  const out = [];
  if (error) out.push(h('div', { className: 'card warn' }, error + ' Obnov data ze zálohy v Nastavení.',
    h('button', { onclick: () => download(storage.getItem(KEY) ?? '', 'hodiny-poskozena-data.json') }, 'Stáhnout poškozená data')));
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (/iPhone|iPad/.test(navigator.userAgent) && !standalone) out.push(h('div', { className: 'card warn' },
    'Na iPhonu nejdřív klepni na Sdílet → Přidat na plochu a zapisuj až v aplikaci z plochy.'));
  const old = !data.lastBackup || Date.now() - Date.parse(data.lastBackup) > 30 * 864e5;
  if (tab === 'shifts' && data.shifts.length && old) out.push(h('div', { className: 'card' },
    'Zálohu už dlouho nemáš. ', h('button', { onclick: backup }, 'Zálohovat')));
  return out;
}

function summary(m) {
  const used = m.limit ? Math.min(100, m.gross / m.limit * 100) : 100;
  const tile = (label, value) => h('div', { className: 'card tile' }, h('div', { className: 'muted' }, label), h('b', {}, value));
  return [
    h('div', { className: 'hero' + (m.overLimit ? ' over' : '') },
      h('div', {}, 'Čistě celkem'),
      h('div', { className: 'amount' }, money(m.total)),
      h('div', { className: 'bar', ariaHidden: 'true' }, h('div', { style: `width:${used}%` })),
      h('div', {}, (m.overLimit ? 'Limit DPP překročen o ' : 'Do limitu zbývá ') + money(Math.abs(m.remaining)))),
    h('div', { className: 'tiles' },
      tile('Čistá mzda', money(m.net)),
      tile('Hrubá mzda', money(m.gross)),
      tile('Hodiny', hours(m.paidMin))),
    h('details', { className: 'card' },
      h('summary', {}, 'Podrobnosti'),
      row('Sociální pojištění', '− ' + money(m.social)),
      row('Zdravotní pojištění', '− ' + money(m.health)),
      row('Daň před slevou', money(m.taxBefore)),
      row('Sleva na poplatníka', money(m.discount)),
      row('Daň', '− ' + money(m.tax)),
      row('Čistý příspěvek', '+ ' + money(m.contribution)),
      row('Spropitné (zvlášť)', money(m.tips)),
      row('Limit DPP', money(m.limit)),
      h('div', { className: 'muted' }, 'Jen odhad, přesnou částku určí výplatní páska.')),
  ];
}

function shiftsView() {
  const list = data.shifts.filter(s => s.date.startsWith(month))
    .sort((a, b) => (b.date + b.from).localeCompare(a.date + a.from));
  const picker = input({ type: 'month', value: month, ariaLabel: 'Měsíc', onchange: e => { month = e.target.value || month; render(); } });
  return [
    h('h1', {}, MONTHS[Number(month.slice(5)) - 1] + ' ' + month.slice(0, 4)),
    h('div', { className: 'cols' },
      h('button', { ariaLabel: 'Předchozí měsíc', onclick: () => step(-1) }, '‹'),
      picker,
      h('button', { ariaLabel: 'Další měsíc', onclick: () => step(1) }, '›')),
    summary(calcMonth(data.shifts, month, data.settings)),
    h('button', { className: 'primary', disabled: !!error, onclick: () => editShift() }, '+ Přidat směnu'),
    h('h2', {}, 'Směny'),
    list.length ? list.map(shiftItem) : h('p', { className: 'muted' }, 'Tento měsíc zatím nic.'),
  ];
}

function step(n) {
  const d = new Date(month + '-01T00:00:00Z');
  d.setUTCMonth(d.getUTCMonth() + n);
  month = d.toISOString().slice(0, 7);
  render();
}

function shiftItem(s) {
  const r = calcShift(s, data.settings);
  return h('button', { className: 'shift', onclick: () => editShift(s) },
    row(h('b', {}, czDate(s.date) + (s.holiday || isHoliday(s.date) ? ' ★' : '')), h('b', {}, money(r.gross))),
    row(`${s.from}–${s.to}` + (r.breakMin ? ` · pauza ${r.breakMin} min` : ''), hours(r.paidMin) + ' h', 'muted'),
    s.note && h('div', { className: 'muted' }, s.note));
}

function editShift(old) {
  if (!data.settings.rates.length) {
    alert('Nejdřív v Nastavení vyplň hodinovou mzdu.');
    return go('settings');
  }
  const date = input({ type: 'date', value: old?.date ?? today() });
  const from = input({ type: 'time', value: old?.from ?? '' });
  const to = input({ type: 'time', value: old?.to ?? '' });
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
  const rates = table(s.rates.map(r => [r.from, show(r.rate)]), 'Platí od', 'Kč/h hrubého', v => input({ type: 'date', value: v }));
  if (!s.rates.length) rates.add(today().slice(0, 4) + '-01-01');
  const limits = table(s.limits.map(l => [String(l.fromYear), show(l.limit)]), 'Od roku', 'Limit (Kč/měsíc)', v => input({ inputMode: 'numeric', value: v }));

  const problem = h('p', { className: 'warn', role: 'alert' });
  const submit = () => {
    const next = { ...s, nightFrom: nightFrom.value, nightTo: nightTo.value, declaration: declaration.checked };
    for (const [key, [label, scale]] of Object.entries(numbers)) {
      const n = parseNum(inputs[key].value);
      if (!(n >= 0)) return problem.textContent = 'Zkontroluj pole: ' + label;
      if (key === 'breakHours') next.breakAfterMin = n * 60;
      else next[key] = n / scale;
    }
    next.rates = rates.read().map(([from, rate]) => ({ from, rate: parseNum(rate) }));
    next.limits = limits.read().map(([y, limit]) => ({ fromYear: parseNum(y), limit: parseNum(limit) }));
    if (!next.rates.length || next.rates.some(r => !r.from || !(r.rate > 0))) return problem.textContent = 'Vyplň hodinovou mzdu a od kdy platí.';
    if (next.limits.some(l => !(l.fromYear >= 0 && l.limit >= 0))) return problem.textContent = 'Zkontroluj limity DPP.';
    if (!next.nightFrom || !next.nightTo) return problem.textContent = 'Vyplň noční dobu.';
    if (persist(d => ({ ...d, settings: next }))) go('shifts');
  };

  const file = input({ type: 'file', accept: '.json,.txt,application/json,text/plain', hidden: true, onchange: restore });
  const theme = h('select', { onchange: e => setTheme(e.target.value) },
    [['', 'Podle telefonu'], ['light', 'Světlý'], ['dark', 'Tmavý']].map(([value, label]) => h('option', { value }, label)));
  theme.value = savedTheme();

  return [
    h('h1', {}, 'Nastavení'),
    field('Vzhled', theme),
    h('button', { onclick: () => tutorial() }, 'Ukázat návod'),
    h('h2', {}, 'Hodinová mzda'), rates.box,
    h('button', { onclick: () => rates.add() }, '+ Nová sazba'),
    h('h2', {}, 'Příplatky a pauza'),
    ['contribution', 'weekend', 'holiday', 'night'].map(k => field(numbers[k][0], inputs[k])),
    h('div', { className: 'cols' }, field('Noční od', nightFrom), field('Noční do', nightTo)),
    ['breakHours', 'breakMin'].map(k => field(numbers[k][0], inputs[k])),
    h('h2', {}, 'Daně a odvody (DPP)'),
    h('label', { className: 'check' }, declaration, 'Mám podepsané prohlášení k dani'),
    ['taxRate', 'discount', 'social', 'health'].map(k => field(numbers[k][0], inputs[k])),
    limits.box,
    h('button', { onclick: () => limits.add() }, '+ Nový limit'),
    problem,
    h('button', { className: 'primary', disabled: !!error, onclick: submit }, 'Uložit nastavení'),
    h('h2', {}, 'Záloha'),
    h('p', { className: 'muted' }, 'Zápisy jsou jen v tomhle telefonu. Zálohu si občas ulož jinam.'),
    h('div', { className: 'cols' },
      h('button', { disabled: !!error, onclick: backup }, 'Zálohovat'),
      h('button', { onclick: () => file.click() }, 'Obnovit ze zálohy')),
    file,
  ];
}

const SEEN = 'hodiny.tutorial';
const STEPS = [
  ['Vítej v Hodinách', 'Zapíšeš si směny a aplikace spočítá hrubou a čistou mzdu. Všechno zůstává jen ve tvém telefonu.'],
  ['Dej si ji na plochu', 'iPhone: v Safari klepni na Sdílet → Přidat na plochu. Android: v Chromu klepni na ⋮ → Přidat na plochu. Zapisuj pak už jen v aplikaci z plochy.'],
  ['Nejdřív Nastavení', 'Vyplň hodinovou mzdu a od kdy platí. Zkontroluj příplatky, příspěvek a prohlášení k dani, potom klepni na Uložit nastavení.'],
  ['Zapisování směn', 'Na záložce Směny klepni na „+ Přidat směnu“ a vyplň datum, od a do. Klepnutím na směnu ji upravíš nebo smažeš. Šipkami přepínáš měsíce.'],
  ['Zálohuj', 'Dole v Nastavení je tlačítko Zálohovat. Soubor si ulož mimo telefon. Když o data přijdeš, načteš ho přes Obnovit ze zálohy.'],
];

function tutorial(i = 0) {
  const [title, text] = STEPS[i];
  const last = i === STEPS.length - 1;
  dialog.replaceChildren(
    h('p', { className: 'muted' }, `${i + 1} z ${STEPS.length}`),
    h('h1', {}, title),
    h('p', {}, text),
    h('button', { className: 'primary', onclick: () => (last ? dialog.close() : tutorial(i + 1)) }, last ? 'Začít' : 'Další'),
    h('div', { className: 'cols' },
      [i > 0 && h('button', { onclick: () => tutorial(i - 1) }, 'Zpět'),
      !last && h('button', { onclick: () => dialog.close() }, 'Přeskočit návod')].filter(Boolean)));
  if (!dialog.open) {
    dialog.showModal();
    // closing in any way (also the Android back button) counts as seen
    dialog.addEventListener('close', () => { try { storage.setItem(SEEN, '1'); } catch {} }, { once: true });
  }
}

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
  let next;
  try { next = parseBackup(await file.text()); } catch (e) { return alert(e.message); }
  if (!confirm(`Nahradit současná data (${data.shifts.length} směn) zálohou (${next.shifts.length} směn)?`)) return;
  if (attempt(() => (save(storage, next), next))) go('shifts');
}

for (const b of $('nav').children) b.onclick = () => go(b.dataset.tab);
render();
let seen = true;
try { seen = !!storage.getItem(SEEN); } catch {}
if (!seen && !data.shifts.length && !error) tutorial();
navigator.serviceWorker?.register('sw.js');

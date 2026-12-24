export const DEFAULTS = {
  rates: [], contribution: 0, weekend: 0.10, holiday: 1.00, night: 0.10,
  nightFrom: '22:00', nightTo: '06:00', breakAfterMin: 360, breakMin: 30,
  declaration: true, insured: false, taxRate: 0.15, discount: 2570, social: 0.071, health: 0.045,
  limits: [{ fromYear: 2026, limit: 12000 }, { fromYear: 2027, limit: 12500 }],
};

// thresholds the user does not edit; the DPP one is in the settings
const DPC_LIMITS = [{ fromYear: 2026, limit: 4500 }, { fromYear: 2027, limit: 5000 }];
const MIN_WAGE = [{ fromYear: 2026, wage: 22400 }, { fromYear: 2027, wage: 24900 }];

const DAY = 1440;
const toMin = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const utc = d => new Date(d + 'T00:00:00Z');
const addDays = (d, n) => new Date(utc(d).getTime() + n * 864e5).toISOString().slice(0, 10);
const isWeekend = d => utc(d).getUTCDay() % 6 === 0;
// rounding first keeps float noise from adding a whole crown
const round4 = x => Math.round(x * 1e4) / 1e4;
const ceil = x => Math.ceil(round4(x));
const floor = x => Math.floor(round4(x));

function easterSunday(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return new Date(Date.UTC(y, Math.floor(n / 31) - 1, (n % 31) + 1)).toISOString().slice(0, 10);
}

const FIXED = ['01-01', '05-01', '05-08', '07-05', '07-06', '09-28', '10-28', '11-17', '12-24', '12-25', '12-26'];

export function isHoliday(date) {
  const easter = easterSunday(Number(date.slice(0, 4)));
  return FIXED.includes(date.slice(5)) || date === addDays(easter, -2) || date === addDays(easter, 1);
}

// last entry that already applies; before the first one the first one is used
function effective(list, key, value) {
  const sorted = [...list].sort((a, b) => (a[key] < b[key] ? -1 : 1));
  return sorted.filter(e => e[key] <= value).pop() ?? sorted[0];
}

export function calcShift(shift, s) {
  const start = toMin(shift.from);
  const length = (toMin(shift.to) - start + DAY) % DAY;
  const breakMin = length > s.breakAfterMin ? Math.min(s.breakMin, length) : 0;
  const paidMin = length - breakMin;
  const share = length ? paidMin / length : 0;

  const nf = toMin(s.nightFrom);
  let nt = toMin(s.nightTo);
  if (nt <= nf) nt += DAY;
  let night = 0;
  for (const k of [-1, 0, 1]) {
    night += Math.max(0, Math.min(start + length, nt + k * DAY) - Math.max(start, nf + k * DAY));
  }

  const first = Math.min(length, DAY - start);
  const next = addDays(shift.date, 1);
  const split = (today, tomorrow) => (today ? first : 0) + (tomorrow ? length - first : 0);
  const weekendMin = split(isWeekend(shift.date), isWeekend(next)) * share;
  const holidayMin = split(shift.holiday || isHoliday(shift.date), isHoliday(next)) * share;
  const nightMin = night * share;

  const pay = effective(s.rates, 'from', shift.date);
  // a monthly salary is added per month, hours are only recorded
  const rate = pay?.type === 'salary' ? 0 : pay?.rate ?? 0;
  const premium = rate / 60 * (nightMin * s.night + weekendMin * s.weekend + holidayMin * s.holiday);
  return {
    paidMin, breakMin, nightMin, weekendMin, holidayMin, rate, premium,
    gross: paidMin / 60 * rate + premium,
    contribution: paidMin / 60 * s.contribution,
  };
}

export function calcMonth(shifts, ym, s) {
  let paidMin = 0, gross = 0, contribution = 0, tips = 0, salary = 0;
  for (const shift of shifts) {
    if (!shift.date.startsWith(ym)) continue;
    const r = calcShift(shift, s);
    const pay = effective(s.rates, 'from', shift.date);
    if (pay?.type === 'salary') salary = pay.rate;
    paidMin += r.paidMin;
    gross += r.gross;
    contribution += r.contribution;
    tips += shift.tip;
  }
  gross += salary;
  const year = Number(ym.slice(0, 4));
  // shortcut: one contract per month, the one valid at its end; split the month if people switch mid-month
  const type = effective(s.rates, 'from', ym + '-31')?.type ?? 'dpp';
  const employed = type === 'hpp' || type === 'salary';
  const limit = employed ? 0
    : effective(type === 'dpc' ? DPC_LIMITS : s.limits, 'fromYear', year)?.limit ?? Infinity;
  const overLimit = round4(gross) >= limit;
  const social = overLimit ? ceil(gross * s.social) : 0;
  let health = overLimit ? ceil(gross * s.health) : 0;
  // below the minimum wage the employee pays the whole 13.5 % of the difference, unless the state pays for them
  const minimum = effective(MIN_WAGE, 'fromYear', year).wage;
  if (overLimit && type !== 'dpp' && !s.insured && gross > 0 && gross < minimum) health += ceil((minimum - gross) * 3 * s.health);
  // shortcut: 15 % only; the 23 % band starts near 147 000 Kč a month
  const advance = ceil(ceil(gross / 100) * 100 * s.taxRate);
  // small agreements without a declaration: withholding tax until 2026, a rounded-up advance from 2027
  const taxBefore = !s.declaration && !overLimit
    ? (year < 2027 ? floor(floor(gross) * s.taxRate) : ceil(ceil(gross) * s.taxRate))
    : advance;
  const discount = s.declaration ? Math.min(s.discount, taxBefore) : 0;
  const tax = taxBefore - discount;
  const net = gross - social - health - tax;
  return {
    paidMin, gross, social, health, taxBefore, discount, tax, net, contribution,
    total: net + contribution, tips, limit, remaining: limit - gross, overLimit, type,
  };
}

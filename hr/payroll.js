/*
 * Пресметка на часови и плата (чисти функции — без датотеки и мрежа).
 * Сите стапки доаѓаат од подесувањата; ништо законско не е вградено во формулите.
 */
const TZ = 'Europe/Skopje';
const DTF = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });

// ── Датуми и време ──
function local(ts) {
  const p = {};
  for (const x of DTF.formatToParts(new Date(ts))) p[x.type] = x.value;
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, sec: Number(p.second) };
}
// Локално време во Скопје → UTC милисекунди (точно и при поместување на часовникот)
function toUtc(date, time) {
  const want = Date.parse(`${date}T${time}:00Z`);
  let t = want;
  for (let i = 0; i < 3; i++) {
    const l = local(t);
    t += want - Date.parse(`${l.date}T${l.time}:00Z`) - (t % 60000);
  }
  return t;
}
function addDays(date, n) { return new Date(Date.parse(date + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10); }
function weekday(date) { return new Date(date + 'T12:00:00Z').getUTCDay(); }
function diffDays(a, b) { return Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5); }
function monthDays(month) {
  const out = [];
  for (let d = month + '-01'; d.slice(0, 7) === month; d = addDays(d, 1)) out.push(d);
  return out;
}
function addMonths(month, n) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}
function weekStart(date) { return addDays(date, -((weekday(date) + 6) % 7)); }

// ── Стапки: последниот запис што важи од тој месец (или најстариот, ако месецот е порано) ──
function ratesFor(settings, month) {
  const list = settings.rates.slice().sort((a, b) => a.from.localeCompare(b.from));
  let r = list[0];
  for (const x of list) if (x.from <= month) r = x;
  return r;
}

// ── Бруто → нето ──
function netFromGross(gross, r, allowance = true) {
  const base = Math.min(gross, r.maxBase);
  const part = (pct) => Math.round(base * pct / 100);
  const c = { pension: part(r.pension), health: part(r.health), injury: part(r.injury), unemployment: part(r.unemployment) };
  const contributions = c.pension + c.health + c.injury + c.unemployment;
  const allow = allowance ? r.allowance : 0;
  const taxBase = Math.max(0, gross - contributions - allow);
  const tax = Math.round(taxBase * r.tax / 100);
  return { ...c, contributions, taxBase, tax, net: gross - contributions - tax };
}
// Најмалото бруто што дава барем толку нето
function grossUp(net, r, allowance = true) {
  if (net <= 0) return 0;
  let lo = 0, hi = Math.ceil(net * 3) + 1000;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (netFromGross(mid, r, allowance).net >= net) hi = mid; else lo = mid + 1;
  }
  return lo;
}

// ── Часови ──
const overlap = (a1, a2, b1, b2) => Math.max(0, Math.min(a2, b2) - Math.max(a1, b1));

// Минути во една смена: work + official + признат дел од паузата
function shiftMinutes(shift, settings) {
  const out = { work: 0, break: 0, private: 0, official: 0, night: 0, open: false };
  const ns = settings.nightFrom, ne = settings.nightTo;
  for (const s of shift.segs) {
    if (!s.end) { out.open = true; continue; }
    const a = Date.parse(s.start), b = Date.parse(s.end);
    out[s.kind] += (b - a) / 60000;
    if (s.kind === 'work' || s.kind === 'official') {
      const last = local(b).date;
      for (let d = addDays(local(a).date, -1); d <= last; d = addDays(d, 1)) {
        out.night += overlap(a, b, toUtc(d, ns), toUtc(addDays(d, 1), ne)) / 60000;
      }
    }
  }
  return out;
}

function employedOn(emp, date) { return date >= emp.start && (!emp.end || date <= emp.end); }
function leaveOn(leave, empId, date) { return leave.find((l) => l.empId === empId && l.from <= date && l.to >= date); }

// Вкупна должина на едно боледување, спојувајќи надоврзани записи
function sickSpan(leave, entry) {
  let from = entry.from, to = entry.to;
  for (let again = true; again;) {
    again = false;
    for (const l of leave) {
      if (l.empId !== entry.empId || l.type !== 'sick') continue;
      if (l.to < from && addDays(l.to, 1) === from) { from = l.from; again = true; }
      if (l.from > to && addDays(to, 1) === l.from) { to = l.to; again = true; }
    }
  }
  return { from, to, days: diffDays(from, to) + 1 };
}
function sickPct(settings, span, date) {
  if (diffDays(span.from, date) + 1 > 30) return 0; // над 30 дена — на товар на Фондот
  if (span.days <= 7) return settings.sick7;
  if (span.days <= 15) return settings.sick15;
  return settings.sick30;
}

// Еден ден на еден вработен
function dayInfo(data, emp, date, today) {
  const s = data.settings;
  const need = emp.hoursPerDay * 60;
  const holiday = s.holidays.find((h) => h.date === date);
  const workday = s.workdays.includes(weekday(date));
  const shifts = data.shifts.filter((x) => x.empId === emp.id && x.date === date).sort((a, b) => a.segs[0].start.localeCompare(b.segs[0].start));
  const lv = leaveOn(data.leave, emp.id, date);
  const d = {
    date, workday, holiday: holiday ? holiday.name : null, leave: lv ? lv.type : null, shifts: shifts.length,
    first: null, last: null, brk: 0, priv: 0, official: 0, worked: 0, night: 0, open: false,
    regular: 0, holidayPaid: 0, holidayWork: 0, overtime: 0, rest: 0, leavePaid: 0, sick: 0, sickPct: 0,
    short: 0, late: 0, absent: false, conflict: false,
  };
  if (!employedOn(emp, date)) { d.outside = true; d.conflict = shifts.length > 0; return d; }
  for (const sh of shifts) {
    const m = shiftMinutes(sh, s);
    d.brk += m.break; d.priv += m.private; d.official += m.official; d.night += m.night;
    d.worked += m.work + m.official;
    if (m.open) d.open = true;
    const end = sh.segs[sh.segs.length - 1].end;
    if (!d.first) d.first = sh.segs[0].start;
    d.last = end || null;
  }
  d.worked += Math.min(d.brk, s.paidBreak);
  if (!emp.clock && !shifts.length && !lv && workday && !holiday && date <= today) d.worked = need;
  d.worked = Math.round(d.worked); d.night = Math.round(d.night);
  const otRound = (min) => Math.floor(min / s.otStep) * s.otStep;

  if (shifts.length && workday && !holiday && emp.startTime) {
    const late = (Date.parse(d.first) - toUtc(date, emp.startTime)) / 60000;
    if (late > s.lateAfter) d.late = Math.round(late);
  }
  if (lv) {
    if (d.worked) d.conflict = true;
    if (workday) {
      if (holiday && lv.type !== 'sick' && lv.type !== 'unpaid' && lv.type !== 'fund') d.holidayPaid = need; // празник не троши одмор
      else if (lv.type === 'annual' || lv.type === 'paid') d.leavePaid = need;
      else if (lv.type === 'sick') { d.sick = need; d.sickPct = sickPct(s, sickSpan(data.leave, lv), date); }
    }
    return d;
  }
  if (holiday) {
    if (workday) d.holidayPaid = need;
    d.holidayWork = d.worked;
    d.overtime = workday ? otRound(Math.max(0, d.worked - need)) : d.worked;
  } else if (!workday) {
    d.overtime = otRound(d.worked);
  } else if (d.worked) {
    d.regular = Math.min(d.worked, need);
    const missing = need - d.regular;
    if (missing > 0) {
      if (missing <= s.shortTolerance || !s.deductShort) d.regular = need;
      else d.short = missing;
    }
    d.overtime = otRound(Math.max(0, d.worked - need));
  } else if (!shifts.length && date < today) {
    d.absent = true; d.short = need;
  }
  if (weekday(date) === s.restDay && d.worked) d.rest = d.holidayWork || d.overtime;
  return d;
}

function salaryFor(emp, month) {
  let r = null;
  for (const x of emp.salaries.slice().sort((a, b) => a.from.localeCompare(b.from))) if (x.from <= month) r = x;
  return r;
}
function seniorityYears(emp, date) {
  let y = Number(date.slice(0, 4)) - Number(emp.start.slice(0, 4));
  if (date.slice(5) < emp.start.slice(5)) y--;
  return Math.max(0, y) + (emp.priorYears || 0);
}
function activeItems(data, empId, month) {
  return data.items.filter((i) => i.empId === empId && (i.type === 'penalty'
    ? month >= i.month && month < addMonths(i.month, i.months || 1) : i.month === month));
}
const sum = (a, f) => a.reduce((t, x) => t + f(x), 0);

// Плата за еден вработен и месец. today = локален датум денес.
function payFor(data, emp, month, today) {
  const s = data.settings, r = ratesFor(s, month);
  const dates = monthDays(month), last = dates[dates.length - 1];
  const upTo = last < today ? last : today;
  const days = dates.filter((d) => d <= upTo).map((d) => dayInfo(data, emp, d, last < today || today === last ? addDays(last, 1) : today));
  const warnings = [], blocks = [];
  const sal = salaryFor(emp, month);
  const fundHours = dates.filter((d) => s.workdays.includes(weekday(d))).length * emp.hoursPerDay;
  const allowance = emp.allowance !== false;

  const opens = days.filter((d) => d.open);
  if (opens.length) blocks.push('Нема одјава на: ' + opens.map((d) => dm(d.date)).join(', '));
  const conf = days.filter((d) => d.conflict);
  if (conf.length) blocks.push('Часови внесени на ден на отсуство или надвор од работниот однос: ' + conf.map((d) => dm(d.date)).join(', '));
  const abs = days.filter((d) => d.absent);
  if (abs.length) warnings.push('Без часови и без внесено отсуство (не е платено): ' + abs.map((d) => dm(d.date)).join(', '));
  if (!sal) blocks.push('Нема внесена плата за овој месец.');

  // Законски граници за прекувремена работа
  const year = month.slice(0, 4);
  const byWeek = {};
  for (let d = weekStart(month + '-01'); d <= upTo; d = addDays(d, 1)) {
    const o = dayInfo(data, emp, d, today).overtime;
    if (o) byWeek[weekStart(d)] = (byWeek[weekStart(d)] || 0) + o;
  }
  for (const [w, m] of Object.entries(byWeek)) if (m > s.otWeek * 60) warnings.push(`Прекувремено над ${s.otWeek} ч. во неделата од ${dm(w)}: ${hm(m)}`);
  let otYear = 0;
  for (const d of new Set(data.shifts.filter((x) => x.empId === emp.id && x.date.startsWith(year) && x.date <= upTo).map((x) => x.date))) otYear += dayInfo(data, emp, d, today).overtime;
  if (otYear > s.otYear * 60) warnings.push(`Годишна прекувремена работа ${hm(otYear)} — над границата од ${s.otYear} ч.`);
  else if (otYear >= s.otYear * 60 * 0.8) warnings.push(`Годишна прекувремена работа ${hm(otYear)} — блиску до границата од ${s.otYear} ч.`);
  if (r.from.slice(0, 4) !== year) warnings.push(`Стапките се од ${r.from} — провери ги за ${year} во Подесувања.`);

  const row = {
    empId: emp.id, name: emp.name, code: emp.code, position: emp.position, month, fundHours,
    hours: {
      regular: sum(days, (d) => d.regular), holidayPaid: sum(days, (d) => d.holidayPaid), holidayWork: sum(days, (d) => d.holidayWork),
      overtime: sum(days, (d) => d.overtime), night: sum(days, (d) => d.night), rest: sum(days, (d) => d.rest),
      leavePaid: sum(days, (d) => d.leavePaid), sick: sum(days, (d) => d.sick), short: sum(days, (d) => d.short),
    },
    late: days.filter((d) => d.late).length, absent: abs.length, otYear,
    lines: [], gross: 0, contributions: 0, tax: 0, net: 0, penalties: 0, advances: 0, deductions: 0, payout: 0, items: [], warnings, blocks,
  };
  if (!sal) return row;

  const agreed = sal.unit === 'hour' ? sal.amount * fundHours : sal.amount;
  const agreedGross = sal.basis === 'net' ? grossUp(Math.round(agreed), r, allowance) : agreed;
  const years = seniorityYears(emp, last), sen = years * s.seniority / 100;
  const base = emp.seniorityIncluded !== false ? agreedGross / (1 + sen) : agreedGross;
  const rate = base / fundHours; // основна плата по час
  row.agreed = { amount: sal.amount, basis: sal.basis, unit: sal.unit, gross: Math.round(agreedGross) };
  row.hourRate = Math.round(rate * 100) / 100; row.seniorityYears = years;
  if (agreedGross < r.minWage * emp.hoursPerDay / 8 - 1) warnings.push('Договорената плата е под минималната.');

  let raw = 0;
  const line = (label, min, pct, r0 = rate) => {
    if (!min || !pct) return;
    const amount = min / 60 * r0 * pct / 100;
    raw += amount;
    row.lines.push({ label, hours: Math.round(min / 60 * 100) / 100, pct, amount: Math.round(amount) });
  };
  const h = row.hours;
  line('Редовна работа', h.regular, 100);
  line('Платен празник', h.holidayPaid, 100);
  line('Годишен одмор / платено отсуство', h.leavePaid, 100);
  for (const p of [...new Set(days.filter((d) => d.sick).map((d) => d.sickPct))]) line('Боледување', sum(days, (d) => d.sickPct === p ? d.sick : 0), p, rate * (1 + sen));
  line('Работа на празник', h.holidayWork, 100 + s.addHoliday);
  const otPlain = sum(days, (d) => d.holidayWork ? 0 : d.overtime), otHol = h.overtime - otPlain;
  line('Прекувремена работа', otPlain, 100 + s.addOvertime);
  line('Додаток: прекувремено на празник', otHol, s.addOvertime);
  line('Додаток: ноќна работа', h.night, s.addNight);
  line('Додаток: ден на неделен одмор', h.rest, s.addRest);
  if (sen) line(`Минат труд (${years} год.)`, h.regular + h.holidayPaid + h.leavePaid, Math.round(sen * 10000) / 100);

  const items = activeItems(data, emp.id, month);
  row.items = items.map(({ id, type, amount, basis, reason, date, months, by }) => ({ id, type, amount, basis, reason, date, months, by }));
  let gross = Math.round(raw);
  for (const b of items.filter((i) => i.type === 'bonus' && i.basis === 'gross')) { gross += b.amount; row.lines.push({ label: 'Бонус: ' + b.reason, amount: b.amount }); }
  const netBonus = sum(items.filter((i) => i.type === 'bonus' && i.basis === 'net'), (i) => i.amount);
  if (netBonus) {
    const g2 = grossUp(netFromGross(gross, r, allowance).net + netBonus, r, allowance);
    row.lines.push({ label: `Бонуси договорени во нето (${netBonus})`, amount: g2 - gross });
    gross = g2;
  }
  const n = netFromGross(gross, r, allowance);
  Object.assign(row, { gross, ...n });
  if (gross && gross < r.minBase * emp.hoursPerDay / 8) warnings.push('Бруто-платата е под најниската основица за придонеси — придонесите ги проверува сметководител.');
  if (days.some((d) => d.sick && d.sickPct === 0)) warnings.push('Боледување над 30 дена — на товар на Фондот, не е пресметано.');

  row.penalties = sum(items.filter((i) => i.type === 'penalty'), (i) => i.amount);
  row.advances = sum(items.filter((i) => i.type === 'advance'), (i) => i.amount);
  row.deductions = sum(items.filter((i) => i.type === 'deduction'), (i) => i.amount);
  if (row.penalties) {
    const prev = lastClosedNet(data, emp.id, month);
    const ref = prev == null ? n.net : prev, cap = Math.floor(ref * s.penaltyMax / 100);
    row.penaltyCap = cap;
    if (row.penalties > cap) warnings.push(`Казните (${row.penalties} МКД) се над законските ${s.penaltyMax}% од последната нето-плата (${cap} МКД).`);
  }
  row.payout = n.net - row.penalties - row.advances - row.deductions;
  if (row.payout < 0) blocks.push('Задршките се поголеми од нето-платата.');
  return row;
}
function lastClosedNet(data, empId, month) {
  for (const m of Object.keys(data.months).filter((x) => x < month).sort().reverse()) {
    const row = data.months[m].rows.find((x) => x.empId === empId);
    if (row && row.net) return row.net;
  }
  return null;
}
function dm(date) { return date.slice(8) + '.' + date.slice(5, 7); }
function hm(min) { return `${Math.floor(min / 60)}:${String(Math.round(min % 60)).padStart(2, '0')}`; }

// Искористен годишен одмор (работни денови без празници)
function annualUsed(data, empId, year) {
  let n = 0;
  for (const l of data.leave) {
    if (l.empId !== empId || l.type !== 'annual') continue;
    for (let d = l.from; d <= l.to; d = addDays(d, 1)) {
      if (d.startsWith(year) && data.settings.workdays.includes(weekday(d)) && !data.settings.holidays.some((h) => h.date === d)) n++;
    }
  }
  return n;
}

module.exports = { local, toUtc, addDays, addMonths, weekday, diffDays, monthDays, ratesFor, netFromGross, grossUp, shiftMinutes, dayInfo, payFor, employedOn, annualUsed, activeItems, lastClosedNet, hm };

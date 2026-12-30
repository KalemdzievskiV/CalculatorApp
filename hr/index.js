/*
 * Вработени: посебна датотека (hr.json), посебна најава, дневник на промени.
 * Ништо од овде не влегува во db.json, во /api/config ниту во резервната копија на цените.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const P = require('./payroll.js');
const defaults = require('./defaults.js');

class Err extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = (msg) => { throw new Err(400, msg); };
const newId = () => crypto.randomBytes(8).toString('hex');

// ── Лозинки и PIN: scrypt со посебна сол ──
function hash(secret) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(String(secret), salt, 32).toString('hex');
}
function check(secret, stored) {
  const [salt, h] = String(stored || '').split(':');
  if (!salt || !h) return false;
  return crypto.timingSafeEqual(crypto.scryptSync(String(secret), salt, 32), Buffer.from(h, 'hex'));
}
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

const KINDS = ['work', 'break', 'private', 'official'];
const LEAVE = ['annual', 'sick', 'paid', 'unpaid', 'fund'];
const ITEMS = ['bonus', 'penalty', 'advance', 'deduction'];
const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, MONTH = /^20\d\d-(0[1-9]|1[0-2])$/, TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const FORGOTTEN_H = 16; // отворена смена постара од ова = заборавена одјава

const str = (v, n, what, required = true) => {
  const s = String(v == null ? '' : v).trim().slice(0, n);
  if (required && !s) bad(`Недостасува: ${what}.`);
  return s;
};
const num = (v, min, max, what) => {
  const n = typeof v === 'string' && !v.trim() ? NaN : Number(v);
  if (!Number.isFinite(n) || n < min || n > max) bad(`Неважечка вредност: ${what}.`);
  return n;
};
const isDate = (v, what) => {
  if (!DATE.test(v || '') || P.addDays(v, 0) !== v) bad(`Неважечки датум: ${what}.`);
  return v;
};
const isMonth = (v) => (MONTH.test(v || '') ? v : bad('Неважечки месец.'));
const oneOf = (v, list, what) => (list.includes(v) ? v : bad(`Неважечки избор: ${what}.`));

module.exports = function createHr({ file, getAdminPassword, now = () => Date.now() }) {
  // ── База ──
  const blank = () => ({ schema: 1, users: [], devices: [], settings: defaults(), employees: [], shifts: [], leave: [], items: [], months: {}, log: [] });
  let data = blank();
  if (fs.existsSync(file)) {
    data = Object.assign(blank(), JSON.parse(fs.readFileSync(file, 'utf8')));
    data.settings = Object.assign(defaults(), data.settings);
  }
  const write = (f, text) => {
    fs.writeFileSync(f + '.tmp', text, { mode: 0o600 });
    fs.renameSync(f + '.tmp', f);
  };
  function save() {
    // Прва промена во денот: копија од претходната состојба (последните 14 дена)
    const dir = path.join(path.dirname(file), 'hr-backups');
    const copy = path.join(dir, `hr-${P.local(now()).date}.json`);
    if (fs.existsSync(file) && !fs.existsSync(copy)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      write(copy, fs.readFileSync(file, 'utf8'));
      fs.readdirSync(dir).filter((f) => /^hr-\d{4}-\d\d-\d\d\.json$/.test(f)).sort().slice(0, -14).forEach((f) => fs.unlinkSync(path.join(dir, f)));
    }
    write(file, JSON.stringify(data));
  }
  const today = () => P.local(now()).date;
  function log(who, action, what, before, after, reason) {
    data.log.push({ at: new Date(now()).toISOString(), who, action, what, before, after, reason });
  }

  // ── Најава (траење: 12 часа најмногу, 2 часа без активност) ──
  const sessions = new Map();
  const fails = new Map(); // клуч = сметка или вработен, НЕ IP адреса
  function guard(key, max) {
    const f = fails.get(key);
    if (f && now() - f.at > 15 * 60e3) fails.delete(key);
    else if (f && f.n >= max) throw new Err(429, 'Премногу погрешни обиди. Обиди се повторно за 15 минути.');
  }
  function miss(key) {
    if (fails.size > 5000) fails.clear();
    const f = fails.get(key) || { n: 0 };
    fails.set(key, { n: f.n + 1, at: now() });
  }
  function openSession(user) {
    for (const [k, s] of sessions) if (now() - s.last > 2 * 3600e3) sessions.delete(k);
    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(sha(token), { user: user.id, start: now(), last: now() });
    return { token, name: user.name };
  }
  function auth(req) {
    const key = sha(String(req.headers.authorization || '').replace('Bearer ', ''));
    const s = sessions.get(key);
    const user = s && data.users.find((u) => u.id === s.user);
    if (!user || now() - s.last > 2 * 3600e3 || now() - s.start > 12 * 3600e3) { sessions.delete(key); throw new Err(401, 'Најавете се.'); }
    s.last = now();
    return { key, user, name: user.name };
  }
  const goodPassword = (p) => (typeof p === 'string' && p.length >= 10 && p.length <= 200 ? p : bad('Лозинката мора да има најмалку 10 знаци.'));

  // ── Помошни ──
  const empOf = (id) => data.employees.find((e) => e.id === id) || (() => { throw new Err(404, 'Вработениот не постои.'); })();
  const openMonth = (m) => { if (data.months[m]) throw new Err(409, `Месецот ${m} е затворен. Прво отвори го повторно.`); };
  const lastOf = (list) => list[list.length - 1];
  const pubEmp = ({ pin, ...e }) => ({ ...e, hasPin: !!pin });
  const openShift = (empId) => data.shifts.filter((s) => s.empId === empId && !lastOf(s.segs).end).sort((a, b) => b.segs[0].start.localeCompare(a.segs[0].start))[0];
  const fresh = (sh) => sh && now() - Date.parse(sh.segs[0].start) < FORGOTTEN_H * 3600e3;
  const status = (empId) => { const sh = openShift(empId); return fresh(sh) ? lastOf(sh.segs).kind : 'out'; };

  // Смена од локални времиња; крај пред почеток = следниот ден
  function buildSegs(date, list) {
    if (!Array.isArray(list) || !list.length || list.length > 30) bad('Внеси барем еден интервал.');
    let prev = 0;
    return list.map((x, i) => {
      const kind = oneOf(x.kind, KINDS, 'вид');
      if (!TIME.test(x.start || '')) bad('Неважечко време на почеток.');
      if (x.end && !TIME.test(x.end)) bad('Неважечко време на крај.');
      if (!x.end && i < list.length - 1) bad('Само последниот интервал може да биде отворен.');
      let a = P.toUtc(date, x.start);
      if (prev && a < prev) a = P.toUtc(P.addDays(date, 1), x.start);
      if (prev && a < prev) bad('Интервалите се преклопуваат.');
      let b = null;
      if (x.end) {
        const day = P.local(a).date;
        b = P.toUtc(day, x.end);
        if (b === a) bad('Почетокот и крајот се исти.');
        if (b < a) b = P.toUtc(P.addDays(day, 1), x.end);
        if (b > now() + 60e3) bad('Времето е во иднина.');
        prev = b;
      } else if (a > now() + 60e3) bad('Времето е во иднина.');
      return { kind, start: new Date(a).toISOString(), end: b ? new Date(b).toISOString() : null };
    });
  }
  function noOverlap(sh) {
    const range = (x) => [Date.parse(x.segs[0].start), lastOf(x.segs).end ? Date.parse(lastOf(x.segs).end) : Date.parse(lastOf(x.segs).start) + 1];
    const [a, b] = range(sh);
    if (b - a > 24 * 3600e3) bad('Смената не може да трае повеќе од 24 часа.');
    for (const o of data.shifts) {
      if (o.empId !== sh.empId || o.id === sh.id) continue;
      const [c, d] = range(o);
      if (a < d && c < b) bad('Се преклопува со друга смена на истиот вработен.');
    }
  }
  const show = (sh) => sh && sh.date + ' ' + sh.segs.map((s) => `${s.kind} ${P.local(s.start).time}-${s.end ? P.local(s.end).time : '?'}`).join(', ');
  const viewShift = (s) => ({ ...s, segs: s.segs.map((x) => ({ ...x, startT: P.local(x.start).time, endT: x.end ? P.local(x.end).time : '' })) });

  function payMonth(month) {
    if (data.months[month]) return { month, ...data.months[month], closed: true };
    const dates = P.monthDays(month);
    const rows = data.employees.filter((e) => e.start <= lastOf(dates) && (!e.end || e.end >= dates[0]))
      .sort((a, b) => a.name.localeCompare(b.name, 'mk')).map((e) => P.payFor(data, e, month, today()));
    return { month, rows, closed: false, canClose: rows.length > 0 && today() >= lastOf(dates) };
  }

  function validSettings(b) {
    const s = defaults(), o = {};
    const n = (k, lo, hi) => { o[k] = num(b[k], lo, hi, k); };
    if (!Array.isArray(b.workdays) || !b.workdays.length || b.workdays.some((d) => ![0, 1, 2, 3, 4, 5, 6].includes(d))) bad('Неважечки работни денови.');
    o.workdays = [...new Set(b.workdays)].sort();
    o.restDay = oneOf(b.restDay, [0, 1, 2, 3, 4, 5, 6], 'ден за одмор');
    for (const k of ['nightFrom', 'nightTo']) { if (!TIME.test(b[k] || '')) bad('Неважечко време за ноќна работа.'); o[k] = b[k]; }
    n('paidBreak', 0, 120); n('lateAfter', 0, 120); n('shortTolerance', 0, 120); n('otStep', 1, 60);
    o.deductShort = !!b.deductShort;
    for (const k of ['addOvertime', 'addNight', 'addHoliday', 'addRest', 'sick7', 'sick15', 'sick30', 'penaltyMax']) n(k, 0, 200);
    n('seniority', 0, 5); n('otWeek', 0, 80); n('otYear', 0, 2000);
    if (!Array.isArray(b.rates) || !b.rates.length) bad('Потребен е барем еден запис со стапки.');
    o.rates = b.rates.slice(0, 100).map((r) => {
      const x = { from: isMonth(r.from) };
      for (const k of ['pension', 'health', 'injury', 'unemployment', 'tax']) x[k] = num(r[k], 0, 60, k);
      for (const k of ['allowance', 'minBase', 'maxBase', 'minWage']) x[k] = num(r[k], 0, 1e8, k);
      return x;
    });
    if (new Set(o.rates.map((r) => r.from)).size !== o.rates.length) bad('Два записа со стапки почнуваат од ист месец.');
    if (!Array.isArray(b.holidays)) bad('Неважечки празници.');
    o.holidays = b.holidays.slice(0, 500).map((h) => ({ date: isDate(h.date, 'празник'), name: str(h.name, 80, 'име на празник') })).sort((x, y) => x.date.localeCompare(y.date));
    return Object.assign(s, o);
  }

  // ── CSV за Excel (точка-запирка, BOM); текст што личи на формула се неутрализира ──
  function csv(rows) {
    return '\ufeff' + rows.map((r) => r.map((v) => {
      if (typeof v === 'number') return String(v).replace('.', ',');
      let s = String(v == null ? '' : v);
      if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
      return '"' + s.replace(/"/g, '""') + '"';
    }).join(';')).join('\r\n');
  }
  const h2 = (min) => Math.round(min / 60 * 100) / 100;
  function payCsv(month) {
    const { rows } = payMonth(month);
    return csv([
      ['Број', 'Име и презиме', 'Работно место', 'Редовни ч.', 'Празник ч.', 'Работа на празник ч.', 'Прекувремени ч.', 'Ноќни ч.', 'Одмор/платено ч.', 'Боледување ч.', 'Неодработени ч.',
        'Бруто', 'ПИО', 'Здравство', 'Доп. здравство', 'Вработување', 'Вкупно придонеси', 'Данок', 'Нето', 'Казни', 'Аконтации', 'Други задршки', 'За исплата', 'Забелешки'],
      ...rows.map((r) => [r.code, r.name, r.position, h2(r.hours.regular), h2(r.hours.holidayPaid), h2(r.hours.holidayWork), h2(r.hours.overtime), h2(r.hours.night), h2(r.hours.leavePaid), h2(r.hours.sick), h2(r.hours.short),
        r.gross, r.pension || 0, r.health || 0, r.injury || 0, r.unemployment || 0, r.contributions, r.tax, r.net, r.penalties, r.advances, r.deductions, r.payout, [...r.blocks, ...r.warnings].join(' | ')]),
    ]);
  }
  function hoursCsv(month) {
    const T = { annual: 'Годишен одмор', sick: 'Боледување', paid: 'Платено отсуство', unpaid: 'Неплатено отсуство', fund: 'На товар на Фонд' };
    const out = [['Датум', 'Број', 'Име и презиме', 'Распоред', 'Влез', 'Излез', 'Пауза (мин)', 'Приватно отсуство (мин)', 'Службено отсуство (мин)', 'Часови', 'Прекувремено', 'Ноќни', 'Забелешка']];
    for (const e of data.employees) for (const d of P.monthDays(month)) {
      if (d > today()) break;
      const x = P.dayInfo(data, e, d, today());
      if (x.outside || (!x.shifts && !x.leave && !x.absent && !x.holiday && !x.worked)) continue;
      out.push([d, e.code, e.name, (e.startTime ? e.startTime + ', ' : '') + e.hoursPerDay + ' ч.', x.first ? P.local(x.first).time : '', x.last ? P.local(x.last).time : '', Math.round(x.brk), Math.round(x.priv), Math.round(x.official), h2(x.worked), h2(x.overtime), h2(x.night),
        x.open ? 'Нема одјава' : x.leave ? T[x.leave] : x.holiday || (x.absent ? 'Без часови' : x.shifts ? '' : 'Без евидентирање')]);
    }
    return csv(out);
  }

  // ══ API за админ ══
  async function hr(req, url, read) {
    const what = url.pathname.slice('/api/hr/'.length), M = req.method, q = url.searchParams;
    const POST = M === 'POST';

    if (what === 'status' && M === 'GET') return { ready: data.users.length > 0 };
    if (what === 'setup' && POST) {
      if (data.users.length) throw new Err(409, 'Веќе е поставено.');
      const b = await read();
      guard('setup', 8);
      const admin = getAdminPassword();
      const remote = req.socket.remoteAddress || '';
      const isLocal = /^(::1|127\.|::ffff:127\.)/.test(remote) && !req.headers['x-forwarded-for'];
      if (!crypto.timingSafeEqual(Buffer.from(sha(b.adminPassword)), Buffer.from(sha(admin)))) { miss('setup'); throw new Err(401, 'Погрешна админ лозинка.'); }
      if (admin === 'admin123' && !isLocal) throw new Err(403, 'Прво смени ја стандардната админ лозинка.');
      const user = { id: newId(), name: str(b.user, 60, 'корисник'), pass: hash(goodPassword(b.password)) };
      if (b.password === admin) bad('Избери лозинка различна од админ лозинката.');
      data.users.push(user);
      log(user.name, 'Поставување', 'Прв корисник'); save();
      return openSession(user);
    }
    if (what === 'login' && POST) {
      const b = await read();
      const name = String(b.user || '').trim().toLowerCase().slice(0, 60);
      const user = data.users.find((u) => u.name.toLowerCase() === name);
      const key = 'u:' + (user ? user.id : '?');
      guard(key, 8);
      if (!check(b.password || '', user ? user.pass : '00:' + '0'.repeat(64)) || !user) { miss(key); throw new Err(401, 'Погрешен корисник или лозинка.'); }
      fails.delete(key);
      return openSession(user);
    }

    const me = auth(req);
    if (what === 'logout' && POST) { sessions.delete(me.key); return { ok: true }; }
    const id = (re) => { const m = what.match(re); return m && m[1]; };
    let x;

    if (M === 'GET') {
      if (what === 'state') {
        const year = today().slice(0, 4);
        return {
          me: me.name, today: today(), settings: data.settings,
          employees: data.employees.map((e) => ({ ...pubEmp(e), annualUsed: P.annualUsed(data, e.id, year) })),
          leave: data.leave, items: data.items, closed: Object.keys(data.months).sort(),
          users: data.users.map(({ id: i, name }) => ({ id: i, name })),
          devices: data.devices.map(({ key, ...d }) => d),
        };
      }
      if (what === 'today') {
        const t = today();
        return data.employees.filter((e) => P.employedOn(e, t)).map((e) => {
          const d = P.dayInfo(data, e, t, t), sh = openShift(e.id);
          const stale = data.shifts.filter((s) => s.empId === e.id && !lastOf(s.segs).end && !fresh(s)).map((s) => s.date);
          const st = status(e.id);
          const expected = d.workday && !d.holiday && !d.leave && e.clock;
          const missing = expected && !d.shifts && st === 'out' && (!e.startTime || now() > P.toUtc(t, e.startTime) + data.settings.lateAfter * 60e3);
          return { id: e.id, name: e.name, position: e.position, clock: e.clock, status: st, since: fresh(sh) ? P.local(lastOf(sh.segs).start).time : '', first: d.first ? P.local(d.first).time : '', last: d.last ? P.local(d.last).time : '', worked: d.worked, late: d.late, leave: d.leave, holiday: d.holiday, workday: d.workday, missing, stale };
        });
      }
      if (what === 'shifts') {
        const m = isMonth(q.get('month')), e = empOf(q.get('emp'));
        return {
          closed: !!data.months[m],
          days: P.monthDays(m).map((d) => {
            const i = P.dayInfo(data, e, d, today());
            return { ...i, first: i.first ? P.local(i.first).time : '', last: i.last ? P.local(i.last).time : '', list: data.shifts.filter((s) => s.empId === e.id && s.date === d).map(viewShift) };
          }),
        };
      }
      if (what === 'pay') return payMonth(isMonth(q.get('month')));
      if (what === 'pay.csv') return { csv: payCsv(isMonth(q.get('month'))) };
      if (what === 'hours.csv') return { csv: hoursCsv(isMonth(q.get('month'))) };
      if (what === 'log') return data.log.slice(-500).reverse();
      if (what === 'export') {
        const { users, devices, ...rest } = data;
        return { kind: 'mda-hr', ...rest, employees: data.employees.map(({ pin, ...e }) => e) };
      }
      throw new Err(404, 'not found');
    }

    if (POST) {
      const b = await read();
      if (what === 'employee') {
        const old = b.id ? empOf(b.id) : null;
        const e = {
          id: old ? old.id : newId(), code: str(b.code, 20, 'број', false), name: str(b.name, 100, 'име и презиме'), position: str(b.position, 100, 'работно место', false),
          phone: str(b.phone, 40, 'телефон', false), start: isDate(b.start, 'почеток'), end: b.end ? isDate(b.end, 'крај') : '',
          contractEnd: b.contractEnd ? isDate(b.contractEnd, 'истек на договор') : '',
          hoursPerDay: num(b.hoursPerDay, 1, 12, 'часови дневно'), startTime: b.startTime ? (TIME.test(b.startTime) ? b.startTime : bad('Неважечко време.')) : '',
          clock: b.clock !== false, leaveDays: num(b.leaveDays, 0, 60, 'денови одмор'), leaveCarry: {}, priorYears: num(b.priorYears || 0, 0, 60, 'претходен стаж'),
          seniorityIncluded: b.seniorityIncluded !== false, allowance: b.allowance !== false, note: str(b.note, 500, 'белешка', false),
          salaries: old ? old.salaries : [], pin: old ? old.pin : null,
        };
        for (const [y, n] of Object.entries(b.leaveCarry || {})) if (/^20\d\d$/.test(y)) e.leaveCarry[y] = num(n, -60, 60, 'пренесени денови');
        if (e.end && e.end < e.start) bad('Крајот е пред почетокот.');
        if (e.code && data.employees.some((o) => o.id !== e.id && o.code === e.code)) bad('Тој број веќе се користи.');
        if (old) {
          data.employees[data.employees.indexOf(old)] = e;
          const diff = (a) => Object.fromEntries(Object.keys(e).filter((k) => k !== 'pin' && k !== 'salaries' && JSON.stringify(old[k]) !== JSON.stringify(e[k])).map((k) => [k, a[k]]));
          log(me.name, 'Изменет вработен', e.name, diff(old), diff(e));
        } else { data.employees.push(e); log(me.name, 'Нов вработен', e.name); }
        save(); return pubEmp(e);
      }
      if ((x = id(/^employee\/([a-f0-9]+)\/pin$/))) {
        const e = empOf(x);
        if (!/^\d{4,6}$/.test(b.pin || '')) bad('PIN мора да има 4 до 6 цифри.');
        if (/^(\d)\1+$/.test(b.pin) || '0123456789'.includes(b.pin)) bad('Избери потежок PIN.');
        e.pin = hash(b.pin); fails.delete('p:' + e.id);
        log(me.name, 'Нов PIN', e.name); save(); return { ok: true };
      }
      if ((x = id(/^employee\/([a-f0-9]+)\/salary$/))) {
        const e = empOf(x), from = isMonth(b.from);
        const lastClosed = lastOf(Object.keys(data.months).sort());
        if (lastClosed && from <= lastClosed && data.months[lastClosed].rows.some((r) => r.empId === e.id)) throw new Err(409, `Месецот ${lastClosed} е затворен. Промената мора да важи од подоцнежен месец.`);
        const before = e.salaries.find((s) => s.from === from);
        const s = { from, amount: num(b.amount, 1, 1e7, 'износ'), basis: oneOf(b.basis, ['net', 'gross'], 'нето/бруто'), unit: oneOf(b.unit, ['month', 'hour'], 'месечно/по час'), by: me.name };
        e.salaries = e.salaries.filter((o) => o.from !== from).concat(s).sort((p, r) => p.from.localeCompare(r.from));
        log(me.name, 'Плата', e.name, before, s); save(); return pubEmp(e);
      }
      if (what === 'shift') {
        const e = empOf(b.empId), old = b.id ? data.shifts.find((s) => s.id === b.id) : null;
        if (b.id && (!old || old.empId !== e.id)) throw new Err(404, 'Смената не постои.');
        const date = isDate(b.date, 'ден');
        if (date > today()) bad('Денот е во иднина.');
        openMonth(date.slice(0, 7)); if (old) openMonth(old.date.slice(0, 7));
        const reason = str(b.reason, 200, 'причина за измената');
        const sh = { id: old ? old.id : newId(), empId: e.id, date, segs: buildSegs(date, b.segs), edited: true };
        noOverlap(sh);
        if (old) data.shifts[data.shifts.indexOf(old)] = sh; else data.shifts.push(sh);
        log(me.name, old ? 'Изменети часови' : 'Рачно внесени часови', e.name, show(old), show(sh), reason);
        save(); return viewShift(sh);
      }
      if (what === 'leave') {
        const e = empOf(b.empId), type = oneOf(b.type, LEAVE, 'вид'), from = isDate(b.from, 'од'), to = isDate(b.to, 'до');
        if (to < from) bad('Крајот е пред почетокот.');
        if (P.diffDays(from, to) > 400) bad('Периодот е предолг.');
        for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = P.addMonths(m, 1)) openMonth(m);
        if (data.leave.some((l) => l.empId === e.id && l.from <= to && l.to >= from)) bad('Се преклопува со веќе внесено отсуство.');
        const l = { id: newId(), empId: e.id, type, from, to, note: str(b.note, 200, 'белешка', false), by: me.name };
        data.leave.push(l); log(me.name, 'Внесено отсуство', e.name, undefined, `${type} ${from} – ${to}`); save(); return l;
      }
      if (what === 'item') {
        const e = empOf(b.empId), type = oneOf(b.type, ITEMS, 'вид'), month = isMonth(b.month);
        const it = { id: newId(), empId: e.id, type, month, amount: Math.round(num(b.amount, 1, 1e7, 'износ')), date: isDate(b.date, 'датум'), reason: str(b.reason, 200, 'причина', type !== 'advance'), by: me.name };
        if (type === 'bonus') it.basis = oneOf(b.basis, ['net', 'gross'], 'нето/бруто');
        if (type === 'penalty') it.months = num(b.months || 1, 1, 6, 'број на месеци (1–6)') | 0;
        if (type === 'deduction' && b.consent !== true) bad('За оваа задршка е потребна писмена согласност од работникот.');
        for (let i = 0; i < (it.months || 1); i++) openMonth(P.addMonths(month, i));
        data.items.push(it); log(me.name, 'Внесено: ' + type, e.name, undefined, `${it.amount} МКД, ${month}`, it.reason); save();
        const row = P.payFor(data, e, month, today());
        return { item: it, warning: row.warnings.find((w) => w.startsWith('Казните')) || '' };
      }
      if (what === 'pay/close') {
        const m = isMonth(b.month); openMonth(m);
        const pm = payMonth(m);
        if (!pm.canClose) bad('Месецот може да се затвори на последниот ден или подоцна.');
        const blocked = pm.rows.filter((r) => r.blocks.length);
        if (blocked.length) throw new Err(409, 'Прво реши: ' + blocked.map((r) => `${r.name} — ${r.blocks[0]}`).join(' '));
        data.months[m] = { closedAt: new Date(now()).toISOString(), closedBy: me.name, rows: pm.rows };
        log(me.name, 'Затворен месец', m); save(); return payMonth(m);
      }
      if (what === 'pay/reopen') {
        const m = isMonth(b.month);
        if (!data.months[m]) throw new Err(404, 'Месецот не е затворен.');
        const reason = str(b.reason, 200, 'причина');
        log(me.name, 'Повторно отворен месец', m, { payout: data.months[m].rows.reduce((t, r) => t + r.payout, 0) }, undefined, reason);
        delete data.months[m]; save(); return payMonth(m);
      }
      if (what === 'settings') {
        const s = validSettings(b);
        const diff = (o) => Object.fromEntries(Object.keys(s).filter((k) => JSON.stringify(s[k]) !== JSON.stringify(data.settings[k])).map((k) => [k, k === 'holidays' ? o[k].length : o[k]]));
        if (Object.keys(diff(s)).length) log(me.name, 'Подесувања', '', diff(data.settings), diff(s));
        data.settings = s; save(); return { ok: true };
      }
      if (what === 'device') {
        const key = crypto.randomBytes(24).toString('hex');
        const d = { id: newId(), name: str(b.name, 60, 'име на уред'), empId: b.empId ? empOf(b.empId).id : '', key: sha(key), at: today() };
        data.devices.push(d); log(me.name, 'Поврзан уред', d.name); save();
        return { id: d.id, key }; // клучот се прикажува само сега
      }
      if (what === 'user') {
        const name = str(b.name, 60, 'корисник');
        if (data.users.some((u) => u.name.toLowerCase() === name.toLowerCase())) bad('Корисникот веќе постои.');
        data.users.push({ id: newId(), name, pass: hash(goodPassword(b.password)) });
        log(me.name, 'Нов корисник', name); save(); return { ok: true };
      }
      if (what === 'password') {
        guard('pw:' + me.user.id, 8);
        if (!check(b.old || '', me.user.pass)) { miss('pw:' + me.user.id); throw new Err(403, 'Сегашната лозинка е погрешна.'); }
        me.user.pass = hash(goodPassword(b.password));
        for (const [k, s] of sessions) if (s.user === me.user.id && k !== me.key) sessions.delete(k);
        log(me.name, 'Сменета лозинка', me.name); save(); return { ok: true };
      }
      if (what === 'import') {
        if (b.kind !== 'mda-hr' || ['employees', 'shifts', 'leave', 'items', 'log'].some((k) => !Array.isArray(b[k])) || !b.months || typeof b.months !== 'object') bad('Ова не е резервна копија на вработени.');
        const settings = validSettings(b.settings || {});
        const okId = (l) => l.every((o) => o && /^[a-f0-9]{16}$/.test(o.id));
        if (![b.employees, b.shifts, b.leave, b.items].every(okId) || !Object.keys(b.months).every((m) => MONTH.test(m))) bad('Оштетена резервна копија.');
        if (!b.employees.every((e) => typeof e.name === 'string' && DATE.test(e.start || '') && Array.isArray(e.salaries)) || !b.shifts.every((s) => DATE.test(s.date || '') && Array.isArray(s.segs) && s.segs.length)) bad('Оштетена резервна копија.');
        const pins = new Map(data.employees.map((e) => [e.id, e.pin]));
        const { employees, shifts, leave, items, months, log: oldLog } = b;
        data = { ...data, settings, shifts, leave, items, months, log: oldLog, employees: employees.map((e) => ({ ...e, pin: pins.get(e.id) || null })) };
        log(me.name, 'Внесена резервна копија', ''); save(); return { ok: true };
      }
      throw new Err(404, 'not found');
    }

    if (M === 'DELETE') {
      if ((x = id(/^shift\/([a-f0-9]+)$/))) {
        const sh = data.shifts.find((s) => s.id === x);
        if (!sh) throw new Err(404, 'Смената не постои.');
        openMonth(sh.date.slice(0, 7));
        const reason = str(q.get('reason'), 200, 'причина');
        data.shifts = data.shifts.filter((s) => s !== sh);
        log(me.name, 'Избришани часови', empOf(sh.empId).name, show(sh), undefined, reason); save(); return { ok: true };
      }
      if ((x = id(/^leave\/([a-f0-9]+)$/))) {
        const l = data.leave.find((o) => o.id === x);
        if (!l) throw new Err(404, 'Не постои.');
        for (let m = l.from.slice(0, 7); m <= l.to.slice(0, 7); m = P.addMonths(m, 1)) openMonth(m);
        data.leave = data.leave.filter((o) => o !== l);
        log(me.name, 'Избришано отсуство', empOf(l.empId).name, `${l.type} ${l.from} – ${l.to}`); save(); return { ok: true };
      }
      if ((x = id(/^item\/([a-f0-9]+)$/))) {
        const it = data.items.find((o) => o.id === x);
        if (!it) throw new Err(404, 'Не постои.');
        for (let i = 0; i < (it.months || 1); i++) openMonth(P.addMonths(it.month, i));
        data.items = data.items.filter((o) => o !== it);
        log(me.name, 'Избришано: ' + it.type, empOf(it.empId).name, `${it.amount} МКД, ${it.month}`, undefined, it.reason); save(); return { ok: true };
      }
      if ((x = id(/^employee\/([a-f0-9]+)$/))) {
        const e = empOf(x);
        if (data.shifts.some((s) => s.empId === x) || data.leave.some((s) => s.empId === x) || data.items.some((s) => s.empId === x) || Object.values(data.months).some((m) => m.rows.some((r) => r.empId === x))) throw new Err(409, 'Вработениот има евиденција. Внеси датум на крај наместо бришење.');
        data.employees = data.employees.filter((o) => o !== e);
        data.devices = data.devices.filter((d) => d.empId !== x);
        log(me.name, 'Избришан вработен', e.name); save(); return { ok: true };
      }
      if ((x = id(/^device\/([a-f0-9]+)$/))) {
        const d = data.devices.find((o) => o.id === x);
        if (!d) throw new Err(404, 'Не постои.');
        data.devices = data.devices.filter((o) => o !== d);
        log(me.name, 'Исклучен уред', d.name); save(); return { ok: true };
      }
      if ((x = id(/^user\/([a-f0-9]+)$/))) {
        const u = data.users.find((o) => o.id === x);
        if (!u) throw new Err(404, 'Не постои.');
        if (u.id === me.user.id) bad('Не можеш да се избришеш себеси.');
        data.users = data.users.filter((o) => o !== u);
        log(me.name, 'Избришан корисник', u.name); save(); return { ok: true };
      }
    }
    throw new Err(404, 'not found');
  }

  // ══ Пријава со PIN — само од поврзан уред, никогаш не враќа плата ══
  async function clock(req, url, read) {
    const key = sha(req.headers['x-device-key'] || '');
    const dev = data.devices.find((d) => d.key === key);
    if (!dev) throw new Err(401, 'Уредот не е поврзан.');
    const what = url.pathname.slice('/api/clock/'.length), t = today();
    if (what === 'state' && req.method === 'GET') {
      return { device: dev.name, people: data.employees.filter((e) => e.pin && e.clock && P.employedOn(e, t) && (!dev.empId || dev.empId === e.id)).sort((a, b) => a.name.localeCompare(b.name, 'mk')).map((e) => ({ id: e.id, name: e.name, status: status(e.id) })) };
    }
    if (what === 'punch' && req.method === 'POST') {
      const b = await read();
      const e = data.employees.find((o) => o.id === b.empId);
      if (!e || !e.pin || !e.clock || !P.employedOn(e, t) || (dev.empId && dev.empId !== e.id)) throw new Err(404, 'Вработениот не е на овој уред.');
      guard('p:' + e.id, 5);
      if (!check(b.pin || '', e.pin)) { miss('p:' + e.id); throw new Err(401, 'Погрешен PIN.'); }
      fails.delete('p:' + e.id);
      const st = status(e.id);
      if (b.action === 'check') return { status: st };
      const iso = new Date(now()).toISOString(), time = P.local(now()).time;
      if (b.action === 'in') {
        if (st !== 'out') throw new Err(409, 'Веќе си пријавен.');
        openMonth(t.slice(0, 7));
        data.shifts.push({ id: newId(), empId: e.id, date: t, segs: [{ kind: 'work', start: iso, end: null }], device: dev.name });
      } else {
        if (st === 'out') throw new Err(409, 'Прво пријави доаѓање.');
        const sh = openShift(e.id), next = { break: 'break', private: 'private', official: 'official', back: 'work', out: null }[b.action];
        openMonth(sh.date.slice(0, 7));
        if (next === undefined) bad('Непозната акција.');
        if (next === st) throw new Err(409, 'Веќе е запишано.');
        if (next && next !== 'work' && st !== 'work') throw new Err(409, 'Прво пријави враќање.');
        const l = lastOf(sh.segs);
        if (l.start === iso) sh.segs.pop(); else l.end = iso;
        if (next) sh.segs.push({ kind: next, start: iso, end: null });
        if (!sh.segs.length) data.shifts = data.shifts.filter((s) => s !== sh);
      }
      save();
      return { status: status(e.id), time };
    }
    throw new Err(404, 'not found');
  }

  // Враќа true ако барањето е за овој модул
  return async function handle(req, res, url) {
    const area = url.pathname.startsWith('/api/hr/') ? hr : url.pathname.startsWith('/api/clock/') ? clock : null;
    if (!area) return false;
    const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    const read = () => new Promise((resolve, reject) => {
      const max = url.pathname === '/api/hr/import' ? 60e6 : 2e5, parts = []; let size = 0;
      req.on('data', (c) => { size += c.length; if (size > max) { reject(new Err(413, 'Премногу податоци.')); req.pause(); } else parts.push(c); });
      req.on('end', () => {
        try { const v = JSON.parse(Buffer.concat(parts).toString('utf8') || '{}'); if (!v || typeof v !== 'object') throw 0; resolve(v); } catch { reject(new Err(400, 'Неважечко барање.')); }
      });
      req.on('error', reject);
    });
    try { send(200, await area(req, url, read)); } catch (e) {
      if (!e.status) console.error('HR:', e);
      send(e.status || 500, { error: e.status ? e.message : 'Грешка на серверот.' });
    }
    return true;
  };
};
module.exports.hash = hash;

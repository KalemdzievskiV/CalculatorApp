/* node --test test/hr.test.js — пресметка, приватност и текот на еден месец, со измислени вработени. */
const test = require('node:test'), assert = require('node:assert'), http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const P = require('../hr/payroll.js'), createHr = require('../hr'), defaults = require('../hr/defaults.js');
const R = defaults().rates[0];

test('бруто-нето', () => {
  assert.equal(P.netFromGross(50000, R).net, 33493);
  assert.equal(P.netFromGross(38507, R).net, 26046);
  for (const n of [5000, 26046, 40000, 90000, 800000]) { const g = P.grossUp(n, R); assert.ok(P.netFromGross(g, R).net >= n && P.netFromGross(g - 1, R).net < n); }
  assert.equal(P.netFromGross(1500000, R).pension, Math.round(R.maxBase * 0.188));
});
test('локално време низ летно/зимско', () => {
  assert.equal(new Date(P.toUtc('2026-01-15', '08:00')).toISOString(), '2026-01-15T07:00:00.000Z');
  assert.equal(new Date(P.toUtc('2026-07-15', '08:00')).toISOString(), '2026-07-15T06:00:00.000Z');
});

const emp = (o) => ({ id: 'a', name: 'Тест', code: '', position: '', start: '2026-01-01', end: '', hoursPerDay: 8, startTime: '08:00', clock: true, priorYears: 0, seniorityIncluded: true, allowance: true, salaries: [{ from: '2026-01', amount: 50000, basis: 'gross', unit: 'month' }], ...o });
const mk = (date, a, b, kind = 'work') => ({ id: date + a, empId: 'a', date, segs: [{ kind, start: new Date(P.toUtc(date, a)).toISOString(), end: new Date(P.toUtc(b < a ? P.addDays(date, 1) : date, b)).toISOString() }] });
const base = (o = {}) => ({ settings: defaults(), employees: [], shifts: [], leave: [], items: [], months: {}, ...o });
const wdays = (m) => P.monthDays(m).filter((d) => [1, 2, 3, 4, 5].includes(P.weekday(d)));
const T = '2026-12-30';

test('полн месец со празник = точно договорената плата', () => {
  const s = wdays('2026-09').filter((d) => d !== '2026-09-08').map((d) => mk(d, '08:00', '16:00'));
  const r = P.payFor(base({ shifts: s }), emp(), '2026-09', T);
  assert.equal(r.gross, 50000); assert.equal(r.payout, 33493); assert.deepEqual(r.blocks, []); assert.deepEqual(r.warnings, []);
  const n = P.payFor(base({ shifts: s }), emp({ priorYears: 10, salaries: [{ from: '2026-01', amount: 40000, basis: 'net', unit: 'month' }] }), '2026-09', T);
  assert.equal(n.net, 40000);
});
test('прекувремено, празник, недела, ноќна', () => {
  const s = wdays('2026-09').filter((d) => d !== '2026-09-08').map((d) => mk(d, '08:00', d === '2026-09-01' ? '18:05' : '16:00'));
  const rate = 50000 / 176;
  assert.equal(P.payFor(base({ shifts: s }), emp(), '2026-09', T).gross, Math.round(50000 + 2 * rate * 1.35));
  assert.equal(P.payFor(base({ shifts: [...s, mk('2026-09-08', '08:00', '12:00')] }), emp(), '2026-09', T).gross, Math.round(50000 + 2 * rate * 1.35 + 4 * rate * 1.5));
  assert.equal(P.payFor(base({ shifts: [...s, mk('2026-09-13', '08:00', '12:00')] }), emp(), '2026-09', T).gross, Math.round(50000 + 2 * rate * 1.35 + 4 * rate * 1.85));
  const d = P.dayInfo(base({ shifts: [mk('2026-09-15', '20:00', '04:00')] }), emp(), '2026-09-15', T);
  assert.equal(d.night, 360); assert.equal(d.regular, 480);
});
test('отсуства, кусо време, неоправдан ден', () => {
  const w = wdays('2026-09').filter((d) => d !== '2026-09-08');
  const s = w.slice(3).map((d) => mk(d, '08:00', '16:00')), rate = 50000 / 176;
  const L = (type) => [{ id: '1', empId: 'a', type, from: w[0], to: w[2] }];
  assert.equal(P.payFor(base({ shifts: s, leave: L('annual') }), emp(), '2026-09', T).gross, 50000);
  assert.equal(P.payFor(base({ shifts: s, leave: L('sick') }), emp(), '2026-09', T).gross, Math.round(50000 - 24 * rate * 0.3));
  assert.equal(P.payFor(base({ shifts: s, leave: L('unpaid') }), emp(), '2026-09', T).gross, Math.round(50000 - 24 * rate));
  const a = P.payFor(base({ shifts: s }), emp(), '2026-09', T);
  assert.equal(a.gross, Math.round(50000 - 24 * rate)); assert.match(a.warnings[0], /Без часови/);
  assert.equal(P.dayInfo(base({ shifts: [mk('2026-09-15', '08:20', '16:00')] }), emp(), '2026-09-15', T).short, 20);
  assert.equal(P.dayInfo(base({ shifts: [mk('2026-09-15', '08:10', '16:00')] }), emp(), '2026-09-15', T).short, 0);
});
test('долго боледување: 90% и Фонд по 30 дена', () => {
  const data = base({ leave: [{ id: '1', empId: 'a', type: 'sick', from: '2026-09-01', to: '2026-10-10' }] });
  assert.equal(P.dayInfo(data, emp(), '2026-09-01', T).sickPct, 90);
  assert.equal(P.dayInfo(data, emp(), '2026-09-30', T).sickPct, 90);
  assert.equal(P.dayInfo(data, emp(), '2026-10-01', T).sickPct, 0);
});
test('бонус нето, казна над 15%, аконтација', () => {
  const s = wdays('2026-09').map((d) => mk(d, '08:00', '16:00')).filter((x) => x.date !== '2026-09-08');
  const I = (type, amount, o) => ({ id: type, empId: 'a', type, month: '2026-09', amount, reason: 'x', ...o });
  const r = P.payFor(base({ shifts: s, items: [I('bonus', 3000, { basis: 'net' }), I('penalty', 6000, { months: 2 }), I('advance', 10000)] }), emp(), '2026-09', T);
  assert.equal(r.net, 36493); assert.equal(r.payout, 36493 - 16000);
  assert.ok(r.warnings.some((w) => /15%/.test(w)));
  assert.equal(P.payFor(base({ items: [I('penalty', 100, { months: 2 })] }), emp(), '2026-10', T).penalties, 100);
  assert.equal(P.payFor(base({ items: [I('penalty', 100, { months: 2 })] }), emp(), '2026-11', T).penalties, 0);
});

// ── API ──
async function boot(admin = 'adminpass1') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hr-')), file = path.join(dir, 'hr.json');
  let t = P.toUtc('2026-10-31', '08:00');
  const opt = { file, getAdminPassword: () => admin, now: () => t };
  let handle = createHr(opt);
  const srv = http.createServer(async (q, s) => { if (!(await handle(q, s, new URL(q.url, 'http://x')))) { s.writeHead(404); s.end(); } });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const o = { file, dir, token: '', device: '', set: (d, h) => { t = P.toUtc(d, h); }, restart: () => { handle = createHr(opt); }, stop: () => srv.close() };
  o.call = async (p, method = 'GET', body, headers = {}) => {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/${p}`, { method, headers: { Authorization: 'Bearer ' + o.token, 'X-Device-Key': o.device, ...headers }, body: body && JSON.stringify(body) });
    return { code: r.status, d: await r.json() };
  };
  return o;
}
test('цел тек преку API', async () => {
  const a = await boot();
  try {
    assert.equal((await a.call('hr/setup', 'POST', { adminPassword: 'x', user: 'Шеф', password: 'dolga-lozinka' })).code, 401);
    a.token = (await a.call('hr/setup', 'POST', { adminPassword: 'adminpass1', user: 'Шеф', password: 'dolga-lozinka' })).d.token;
    assert.equal((await a.call('hr/setup', 'POST', { adminPassword: 'adminpass1', user: 'Друг', password: 'dolga-lozinka' })).code, 409);
    const e = (await a.call('hr/employee', 'POST', { name: '=Тест Еден', start: '2026-10-01', hoursPerDay: 8, startTime: '08:00', leaveDays: 20 })).d;
    assert.ok(!('pin' in e));
    await a.call(`hr/employee/${e.id}/salary`, 'POST', { from: '2026-10', amount: 40000, basis: 'net', unit: 'month' });
    assert.equal((await a.call(`hr/employee/${e.id}/pin`, 'POST', { pin: '1234' })).code, 400);
    assert.equal((await a.call(`hr/employee/${e.id}/pin`, 'POST', { pin: '7391' })).code, 200);
    // PIN не работи без поврзан уред
    assert.equal((await a.call('clock/state')).code, 401);
    a.device = (await a.call('hr/device', 'POST', { name: 'Таблет' })).d.key;
    const st = (await a.call('clock/state')).d;
    assert.deepEqual(Object.keys(st.people[0]).sort(), ['id', 'name', 'status']);
    // ноемвриска смена преку полноќ со пауза
    a.set('2026-11-02', '08:00');
    a.token = (await a.call('hr/login', 'POST', { user: 'шеф', password: 'dolga-lozinka' })).d.token;
    const punch = (action, pin = '7391') => a.call('clock/punch', 'POST', { empId: e.id, pin, action });
    assert.equal((await punch('out')).code, 409);
    assert.equal((await punch('in')).d.status, 'work'); assert.equal((await punch('in')).code, 409);
    a.set('2026-11-02', '12:00'); assert.equal((await punch('break')).d.status, 'break'); assert.equal((await punch('private')).code, 409);
    a.set('2026-11-02', '12:30'); assert.equal((await punch('back')).d.status, 'work');
    a.set('2026-11-02', '16:00'); assert.equal((await punch('out')).d.status, 'out');
    a.token = (await a.call('hr/login', 'POST', { user: 'Шеф', password: 'dolga-lozinka' })).d.token;
    let day = (await a.call(`hr/shifts?month=2026-11&emp=${e.id}`)).d.days[1];
    assert.equal(day.worked, 480); assert.equal(day.brk, 30);
    // заборавена одјава: следниот ден се почнува нова смена, старата е означена
    a.set('2026-11-03', '08:00'); await punch('in'); a.set('2026-11-04', '08:10'); assert.equal((await punch('check')).d.status, 'out'); await punch('in');
    a.token = (await a.call('hr/login', 'POST', { user: 'Шеф', password: 'dolga-lozinka' })).d.token;
    const td = (await a.call('hr/today')).d[0]; assert.deepEqual(td.stale, ['2026-11-03']); assert.equal(td.late, 10);
    a.set('2026-11-04', '16:00'); await punch('out');
    // PIN се заклучува и по точен обид
    for (let i = 0; i < 5; i++) assert.equal((await punch('check', '0000')).code, 401);
    assert.equal((await punch('check')).code, 429);

    a.set('2026-12-01', '09:00');
    a.token = (await a.call('hr/login', 'POST', { user: 'Шеф', password: 'dolga-lozinka' })).d.token;
    assert.equal((await a.call('hr/pay/close', 'POST', { month: '2026-11' })).code, 409);
    const open = (await a.call(`hr/shifts?month=2026-11&emp=${e.id}`)).d.days[2].list[0];
    const fix = { id: open.id, empId: e.id, date: '2026-11-03', segs: [{ kind: 'work', start: '08:00', end: '16:00' }] };
    assert.equal((await a.call('hr/shift', 'POST', fix)).code, 400); // без причина
    assert.equal((await a.call('hr/shift', 'POST', { ...fix, reason: 'заборавил' })).code, 200);
    assert.equal((await a.call('hr/shift', 'POST', { ...fix, id: undefined, reason: 'x', segs: [{ kind: 'work', start: '10:00', end: '11:00' }] })).code, 400);
    assert.match((await a.call('hr/log')).d[0].before, /08:00-\?/);
    assert.equal((await a.call('hr/leave', 'POST', { empId: e.id, type: 'annual', from: '2026-11-05', to: '2026-11-30' })).code, 200);
    const pay = (await a.call('hr/pay?month=2026-11')).d; assert.equal(pay.rows[0].net, 40000);
    assert.equal((await a.call('hr/item', 'POST', { empId: e.id, type: 'penalty', month: '2026-11', amount: 7000, date: '2026-11-10', reason: 'x' })).d.warning.includes('15%'), true);
    assert.equal((await a.call('hr/item', 'POST', { empId: e.id, type: 'deduction', month: '2026-11', amount: 10, date: '2026-11-10', reason: 'x' })).code, 400);
    const c = (await a.call('hr/pay/close', 'POST', { month: '2026-11' })).d; assert.equal(c.rows[0].payout, 33000);
    for (const [p, b] of [['shift', { ...fix, reason: 'x' }], ['item', { empId: e.id, type: 'bonus', basis: 'net', month: '2026-11', amount: 1, date: '2026-11-10', reason: 'x' }], ['leave', { empId: e.id, type: 'sick', from: '2026-10-31', to: '2026-11-01' }], [`employee/${e.id}/salary`, { from: '2026-11', amount: 1, basis: 'net', unit: 'month' }]]) assert.equal((await a.call('hr/' + p, 'POST', b)).code, 409, p);
    // промена на плата од декември не го менува затворениот месец
    assert.equal((await a.call(`hr/employee/${e.id}/salary`, 'POST', { from: '2026-12', amount: 60000, basis: 'net', unit: 'month' })).code, 200);
    assert.equal((await a.call('hr/pay?month=2026-11')).d.rows[0].payout, 33000);
    const s = (await a.call('hr/pay.csv?month=2026-11')).d.csv; assert.ok(s.includes(`"'=Тест Еден"`));
    assert.ok((await a.call('hr/hours.csv?month=2026-11')).d.csv.includes('"08:00";"16:00";30'));
    // стапки од 2026 → предупредување за 2027
    a.set('2027-01-05', '09:00'); a.token = (await a.call('hr/login', 'POST', { user: 'Шеф', password: 'dolga-lozinka' })).d.token;
    assert.ok((await a.call('hr/pay?month=2027-01')).d.rows[0].warnings.some((w) => /2027/.test(w)));
    // копија: без тајни; враќање ги чува PIN-овите
    const ex = (await a.call('hr/export')).d; assert.ok(!/"pin"|"pass"|"key"/.test(JSON.stringify(ex)));
    assert.equal((await a.call('hr/import', 'POST', ex)).code, 200);
    assert.equal((await punch('check')).code, 200);
    assert.equal((await a.call('hr/import', 'POST', { materials: [] })).code, 400);
    // трајност и одјава
    const raw = fs.readFileSync(a.file, 'utf8'); assert.ok(!raw.includes('dolga-lozinka') && !raw.includes('7391"') && !raw.includes(a.device));
    assert.equal(fs.statSync(a.file).mode & 0o077, 0);
    assert.ok(fs.readdirSync(path.join(a.dir, 'hr-backups')).length > 1);
    assert.equal((await a.call('hr/logout', 'POST', {})).code, 200); assert.equal((await a.call('hr/state')).code, 401);
    a.restart(); a.token = (await a.call('hr/login', 'POST', { user: 'Шеф', password: 'dolga-lozinka' })).d.token;
    assert.equal((await a.call('hr/state')).d.employees.length, 1);
    a.set('2027-01-05', '11:01'); assert.equal((await a.call('hr/state')).code, 401); // 2 ч. без активност
  } finally { a.stop(); }
});
test('заклучување по сметка, не по IP; стандардна админ лозинка само локално', async () => {
  const a = await boot('admin123');
  try {
    const b = { adminPassword: 'admin123', user: 'Шеф', password: 'dolga-lozinka' };
    assert.equal((await a.call('hr/setup', 'POST', b, { 'X-Forwarded-For': '1.2.3.4' })).code, 403);
    assert.equal((await a.call('hr/setup', 'POST', b)).code, 200);
    for (let i = 0; i < 8; i++) assert.equal((await a.call('hr/login', 'POST', { user: 'Шеф', password: 'x' }, { 'X-Forwarded-For': '9.9.9.' + i })).code, 401);
    assert.equal((await a.call('hr/login', 'POST', { user: 'Шеф', password: 'dolga-lozinka' }, { 'X-Forwarded-For': '8.8.8.8' })).code, 429);
    for (const p of ['state', 'today', 'pay?month=2026-10', 'export', 'log', 'pay.csv?month=2026-10']) assert.equal((await a.call('hr/' + p)).code, 401);
  } finally { a.stop(); }
});

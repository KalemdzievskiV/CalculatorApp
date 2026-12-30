/* Вработени — засебна страница со своја најава. Пресметките ги прави серверот (hr/). */
(function () {
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const den = (n) => new Intl.NumberFormat('mk-MK', { maximumFractionDigits: 0 }).format(n || 0);
  const hm = (m) => (m ? Math.floor(m / 60) + ':' + String(Math.round(m % 60)).padStart(2, '0') : '–');
  const dmy = (d) => (d ? d.split('-').reverse().join('.') : '');
  const when = (iso) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Europe/Skopje', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(/\//g, '.');
  const DAYS = ['нед', 'пон', 'вто', 'сре', 'чет', 'пет', 'саб'];
  const wd = (d) => new Date(d + 'T12:00:00Z').getUTCDay();
  const KIND = { work: 'Работа', break: 'Пауза', private: 'Приватно отсуство', official: 'Службено отсуство' };
  const LEAVE = { annual: 'Годишен одмор', sick: 'Боледување', paid: 'Платено отсуство', unpaid: 'Неплатено отсуство', fund: 'На товар на Фонд' };
  const ITEM = { bonus: 'Бонус', penalty: 'Казна', advance: 'Аконтација', deduction: 'Друга задршка' };
  let token = sessionStorage.getItem('mdaHr') || '', S = null, tab = 'today', month = '', empSel = '', setup = false;

  async function api(path, method = 'GET', body) {
    const r = await fetch('/api/hr/' + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const d = await r.json().catch(() => ({}));
    if (r.status === 401 && token) { token = ''; sessionStorage.removeItem('mdaHr'); showLogin(); }
    if (!r.ok) throw new Error(d.error || 'Грешка ' + r.status);
    return d;
  }
  let ft;
  function flash(msg, err) { const f = $('#flash'); f.textContent = msg; f.className = 'save-flash show' + (err ? ' err' : ''); clearTimeout(ft); ft = setTimeout(() => f.classList.remove('show'), err ? 6000 : 2200); }
  const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { flash(e.message, true); } };

  // ── Најава ──
  async function showLogin() {
    $('#app').hidden = true; $('#login').hidden = false; $('#modal').classList.remove('open');
    setup = !(await api('status')).ready;
    $('#adminRow').hidden = !setup;
    $('#loginTitle').textContent = setup ? 'Вработени — прво поставување' : 'Вработени';
    $('#lPassLabel').textContent = setup ? 'Нова лозинка (најмалку 10 знаци)' : 'Лозинка';
    $('#lPass').autocomplete = setup ? 'new-password' : 'current-password';
    $('#loginHint').textContent = setup ? 'Потврди ја админ лозинката и избери посебна лозинка за платите. Кој ја знае само админ лозинката, не гледа плати.' : 'Овој дел има посебна лозинка.';
  }
  $('#loginForm').onsubmit = async (e) => {
    e.preventDefault(); $('#loginErr').hidden = true;
    try {
      const b = { user: $('#lUser').value, password: $('#lPass').value, adminPassword: $('#lAdmin').value };
      token = (await api(setup ? 'setup' : 'login', 'POST', b)).token;
      sessionStorage.setItem('mdaHr', token); $('#lPass').value = $('#lAdmin').value = '';
      await start();
    } catch (x) { $('#loginErr').textContent = x.message; $('#loginErr').hidden = false; }
  };
  $('#logout').onclick = async (e) => { e.preventDefault(); try { await api('logout', 'POST', {}); } catch { /* веќе одјавен */ } token = ''; sessionStorage.removeItem('mdaHr'); S = null; $('#view').innerHTML = $('#slip').innerHTML = ''; showLogin(); };
  async function reload() { S = await api('state'); }
  async function start() {
    await reload();
    month = month || S.today.slice(0, 7);
    $('#login').hidden = true; $('#app').hidden = false; $('#meName').textContent = S.me;
    await render();
  }
  const VIEWS = {};
  const render = guard(async () => {
    $$('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    await VIEWS[tab]($('#view'));
  });
  $$('#tabs button').forEach((b) => { b.onclick = () => { tab = b.dataset.tab; render(); }; });
  const refresh = async (msg) => { await reload(); await render(); if (msg) flash(msg); };

  // ── Модал ──
  function modal(title, html, onSave, saveLabel = 'Зачувај') {
    const f = $('#modalForm');
    f.innerHTML = `<div class="modal-head"><h3>${esc(title)}</h3><button type="button" class="x-close" data-x aria-label="Затвори">×</button></div>
      <div class="modal-body">${html}<div class="error-note" data-err hidden></div></div>
      <div class="modal-foot"><button type="button" class="btn ghost" data-x>${onSave ? 'Откажи' : 'Затвори'}</button>${onSave ? `<button class="btn accent">${esc(saveLabel)}</button>` : ''}</div>`;
    $$('[data-x]', f).forEach((b) => { b.onclick = close; });
    f.onsubmit = async (e) => {
      e.preventDefault(); if (!onSave) return;
      const btn = $('.modal-foot .accent', f); btn.disabled = true;
      try { if (await onSave(f) !== false) close(); } catch (x) { const n = $('[data-err]', f); n.textContent = x.message; n.hidden = false; }
      btn.disabled = false;
    };
    $('#modal').classList.add('open');
    const first = $('.modal-body input, .modal-body select', f); if (first) first.focus();
    return f;
  }
  const close = () => { $('#modal').classList.remove('open'); $('#modalForm').innerHTML = ''; };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  const v = (f, n) => { const el = f.elements[n]; return el.type === 'checkbox' ? el.checked : el.value; };
  const inp = (label, name, val = '', type = 'text', extra = '') => `<div class="field"><label for="f_${name}">${label}</label><input id="f_${name}" name="${name}" type="${type}" value="${esc(val)}" ${extra}></div>`;
  const sel = (label, name, opts, val) => `<div class="field"><label for="f_${name}">${label}</label><select id="f_${name}" name="${name}">${Object.entries(opts).map(([k, t]) => `<option value="${esc(k)}" ${String(val) === k ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></div>`;
  const chk = (label, name, on) => `<label><input type="checkbox" name="${name}" ${on ? 'checked' : ''}> ${label}</label>`;
  const active = () => S.employees.filter((e) => !e.end || e.end >= S.today).sort((a, b) => a.name.localeCompare(b.name, 'mk'));
  const empOpts = (all) => Object.fromEntries((all ? S.employees : active()).map((e) => [e.id, e.name]));
  const nameOf = (id) => (S.employees.find((e) => e.id === id) || {}).name || '—';
  const needPeople = (el) => { if (S.employees.length) return false; el.innerHTML = '<div class="card empty">Сè уште нема вработени.<br><button class="btn accent" id="goP">Додади вработен</button></div>'; $('#goP').onclick = () => { tab = 'people'; render(); editEmp(); }; return true; };
  const monthPick = () => `<div class="field"><label for="mon">Месец</label><input type="month" id="mon" value="${month}"></div>`;
  const bindMonth = () => { $('#mon').onchange = (e) => { if (/^20\d\d-\d\d$/.test(e.target.value)) { month = e.target.value; render(); } }; };

  // ══ ДЕНЕС ══
  VIEWS.today = async (el) => {
    if (needPeople(el)) return;
    const L = await api('today');
    const n = (f) => L.filter(f).length;
    const state = (r) => {
      if (r.status !== 'out') return `<span class="tag ${r.status === 'work' ? 'ok' : 'warn'}">${{ work: 'на работа', break: 'пауза', private: 'приватно отсуство', official: 'службено отсуство' }[r.status]}</span>`;
      if (r.leave) return `<span class="tag">${LEAVE[r.leave]}</span>`;
      if (r.missing) return '<span class="tag bad">не дошол/ла</span>';
      if (r.first) return '<span class="tag">заврши</span>';
      if (!r.clock) return '<span class="tag">без евидентирање</span>';
      return `<span class="tag">${r.holiday ? 'празник' : !r.workday ? 'неработен ден' : 'се чека'}</span>`;
    };
    el.innerHTML = `<div class="toolbar"><h2>Денес, ${dmy(S.today)}</h2><span class="grow"></span><button class="btn ghost small" id="ref">Освежи</button></div>
      <div class="sum"><div><b>${n((r) => r.status === 'work' || r.status === 'official')}</b><span>на работа</span></div><div><b>${n((r) => r.status === 'break' || r.status === 'private')}</b><span>на пауза или излезени</span></div><div><b>${n((r) => r.late)}</b><span>доцнеле</span></div><div><b>${n((r) => r.missing)}</b><span>не дошле</span></div><div><b>${n((r) => r.leave)}</b><span>на отсуство</span></div></div>
      <div class="card scroll"><table class="data"><thead><tr><th>Вработен</th><th>Состојба</th><th>Дојде</th><th>Си отиде</th><th class="num">Часови</th><th>За проверка</th></tr></thead><tbody>
      ${L.map((r) => `<tr><td><b>${esc(r.name)}</b><br><span class="hint">${esc(r.position)}</span></td><td>${state(r)}${r.since ? ` <span class="hint">од ${r.since}</span>` : ''}</td><td>${r.first || '–'}</td><td>${r.last || '–'}</td><td class="num">${r.clock ? hm(r.worked) : '–'}</td>
        <td>${r.late ? `<span class="tag warn">доцни ${r.late} мин</span> ` : ''}${r.stale.map((d) => `<button class="link" data-fix="${r.id}" data-d="${d}">нема одјава на ${dmy(d)} — поправи</button>`).join('')}</td></tr>`).join('')}
      </tbody></table></div>`;
    $('#ref').onclick = render;
    $$('[data-fix]').forEach((b) => { b.onclick = () => { empSel = b.dataset.fix; month = b.dataset.d.slice(0, 7); tab = 'hours'; render(); }; });
  };

  // ══ ВРАБОТЕНИ ══
  const salNow = (e) => e.salaries.filter((s) => s.from <= S.today.slice(0, 7)).slice(-1)[0];
  const salText = (s) => (s ? `${den(s.amount)} МКД ${s.basis === 'net' ? 'нето' : 'бруто'} ${s.unit === 'hour' ? '/ час' : '/ месец'}` : '');
  VIEWS.people = async (el) => {
    const y = S.today.slice(0, 4);
    const soon = new Date(Date.parse(S.today) + 30 * 864e5).toISOString().slice(0, 10);
    const L = S.employees.slice().sort((a, b) => (!!a.end - !!b.end) || a.name.localeCompare(b.name, 'mk'));
    el.innerHTML = `<div class="toolbar"><h2>Вработени</h2><span class="grow"></span><button class="btn accent small" id="add">+ Нов вработен</button></div>` + (L.length ? `
      <div class="card scroll"><table class="data"><thead><tr><th>Бр.</th><th>Име</th><th>Од</th><th>Плата</th><th class="num">Одмор ${y}</th><th>Состојба</th><th></th></tr></thead><tbody>
      ${L.map((e) => { const s = salNow(e), left = e.leaveDays + (e.leaveCarry[y] || 0) - e.annualUsed; return `<tr class="${e.end && e.end < S.today ? 'dim' : ''}"><td>${esc(e.code)}</td><td><b>${esc(e.name)}</b><br><span class="hint">${esc(e.position)}</span></td><td>${dmy(e.start)}${e.end ? '<br>до ' + dmy(e.end) : ''}</td>
        <td>${s ? salText(s) : '<span class="tag bad">нема плата</span>'}</td><td class="num" title="преостанати од вкупно">${left} / ${e.leaveDays + (e.leaveCarry[y] || 0)}</td>
        <td>${e.clock && !e.hasPin ? '<span class="tag warn">нема PIN</span> ' : ''}${e.contractEnd && e.contractEnd <= soon ? `<span class="tag warn">договор до ${dmy(e.contractEnd)}</span>` : ''}</td>
        <td class="links"><button data-e="${e.id}">Уреди</button><button data-s="${e.id}">Плата</button>${e.clock ? `<button data-p="${e.id}">PIN</button>` : ''}</td></tr>`; }).join('')}</tbody></table></div>` : '<div class="card empty">Додади го првиот вработен, па внеси плата и PIN.</div>');
    $('#add').onclick = () => editEmp();
    const by = (id) => S.employees.find((e) => e.id === id);
    $$('[data-e]').forEach((b) => { b.onclick = () => editEmp(by(b.dataset.e)); });
    $$('[data-s]').forEach((b) => { b.onclick = () => editSalary(by(b.dataset.s)); });
    $$('[data-p]').forEach((b) => { b.onclick = () => editPin(by(b.dataset.p)); });
  };
  function editEmp(e) {
    const y = S.today.slice(0, 4), x = e || { name: '', code: '', position: '', phone: '', start: S.today, end: '', contractEnd: '', hoursPerDay: 8, startTime: '08:00', clock: true, leaveDays: 20, leaveCarry: {}, priorYears: 0, seniorityIncluded: true, allowance: true, note: '' };
    const f = modal(e ? e.name : 'Нов вработен', `
      <div class="grid2">${inp('Име и презиме', 'name', x.name, 'text', 'required')}${inp('Работно место', 'position', x.position)}</div>
      <div class="grid3">${inp('Број', 'code', x.code)}${inp('Телефон', 'phone', x.phone, 'tel')}${inp('Почеток', 'start', x.start, 'date', 'required')}</div>
      <div class="grid3">${inp('Договор до (ако е определено)', 'contractEnd', x.contractEnd, 'date')}${inp('Последен ден', 'end', x.end, 'date')}${inp('Часови дневно', 'hoursPerDay', x.hoursPerDay, 'number', 'step="0.5" min="1" max="12" required')}</div>
      <div class="grid3">${inp('Почнува во', 'startTime', x.startTime, 'time')}${inp('Одмор, денови годишно', 'leaveDays', x.leaveDays, 'number', 'min="0" required')}${inp('Пренесени денови во ' + y, 'carry', x.leaveCarry[y] || 0, 'number')}</div>
      <div class="grid3">${inp('Стаж пред MDA (години)', 'priorYears', x.priorYears, 'number', 'min="0"')}</div>
      <div class="checks">${chk('Се пријавува со PIN (исклучи за платен по полн фонд, без евидентирање)', 'clock', x.clock)}
      ${chk('Минатиот труд е веќе вклучен во договорената плата', 'seniorityIncluded', x.seniorityIncluded)}
      ${chk('Личното даночно ослободување се користи кај нас', 'allowance', x.allowance)}</div>
      ${inp('Белешка', 'note', x.note)}${e ? '<div><button type="button" class="btn danger small" id="delE">Избриши</button></div>' : ''}`, async (fm) => {
      const b = { id: e && e.id, leaveCarry: { ...x.leaveCarry, [y]: v(fm, 'carry') || 0 } };
      for (const k of ['name', 'position', 'code', 'phone', 'start', 'contractEnd', 'end', 'hoursPerDay', 'startTime', 'leaveDays', 'priorYears', 'clock', 'seniorityIncluded', 'allowance', 'note']) b[k] = v(fm, k);
      const saved = await api('employee', 'POST', b);
      await refresh('Зачувано');
      if (!e) { editSalary(S.employees.find((o) => o.id === saved.id)); return false; }
    });
    if (e) $('#delE', f).onclick = guard(async () => { if ($('#delE').dataset.sure) { await api('employee/' + e.id, 'DELETE'); close(); await refresh('Избришано'); } else { $('#delE').dataset.sure = 1; $('#delE').textContent = 'Притисни пак за бришење'; } });
  }
  function editSalary(e) {
    const s = e.salaries.slice(-1)[0] || { amount: '', basis: 'net', unit: 'month' };
    modal('Плата — ' + e.name, `<div class="grid2">${inp('Износ (МКД)', 'amount', s.amount, 'number', 'min="1" required')}${inp('Важи од месец', 'from', e.salaries.length ? S.today.slice(0, 7) : e.start.slice(0, 7), 'month', 'required')}</div>
      <div class="grid2">${sel('Договорено како', 'basis', { net: 'Нето', gross: 'Бруто' }, s.basis)}${sel('За', 'unit', { month: 'Месец', hour: 'Час' }, s.unit)}</div>
      ${e.salaries.length ? `<div class="hint"><b>Историја</b><br>${e.salaries.slice().reverse().map((o) => `од ${o.from}: ${salText(o)}`).join('<br>')}</div>` : ''}`, async (f) => {
      await api(`employee/${e.id}/salary`, 'POST', { amount: v(f, 'amount'), from: v(f, 'from'), basis: v(f, 'basis'), unit: v(f, 'unit') });
      await refresh('Платата е зачувана');
      if (!e.salaries.length && e.clock && !e.hasPin) { editPin(e); return false; }
    });
  }
  function editPin(e) {
    modal('PIN — ' + e.name, `${inp('Нов PIN (4 до 6 цифри)', 'pin', '', 'text', 'inputmode="numeric" pattern="[0-9]{4,6}" autocomplete="off" required')}<div class="hint">Кажи му го PIN-от на вработениот. Подоцна не може да се прочита, само да се смени.</div>`, async (f) => { await api(`employee/${e.id}/pin`, 'POST', { pin: v(f, 'pin') }); await refresh('PIN е зачуван'); });
  }

  // ══ ЧАСОВИ ══
  VIEWS.hours = async (el) => {
    if (needPeople(el)) return;
    if (!S.employees.some((e) => e.id === empSel)) empSel = (active()[0] || S.employees[0]).id;
    const d = await api(`shifts?month=${month}&emp=${empSel}`);
    const t = (k) => d.days.reduce((a, x) => a + x[k], 0);
    const note = (x) => [x.open ? '<span class="tag bad">нема одјава</span>' : '', x.conflict ? '<span class="tag bad">часови на ден на отсуство</span>' : '', x.late ? `<span class="tag warn">доцни ${x.late} мин</span>` : '', x.absent ? '<span class="tag bad">без часови</span>' : '', x.leave ? `<span class="tag">${LEAVE[x.leave]}</span>` : '', x.holiday ? `<span class="tag">${esc(x.holiday)}</span>` : '', x.list.some((s) => s.edited) ? '<span class="tag">рачно</span>' : ''].join(' ');
    el.innerHTML = `<div class="toolbar"><h2>Часови</h2><span class="grow"></span>${sel('Вработен', 'emp', empOpts(true), empSel)}${monthPick()}<button class="btn ghost small" id="csv">Табела за сите (CSV)</button></div>
      ${d.closed ? '<p class="hint">Месецот е затворен, часовите не може да се менуваат.</p>' : ''}
      <div class="sum"><div><b>${hm(t('worked'))}</b><span>работени часови</span></div><div><b>${hm(t('overtime'))}</b><span>прекувремени</span></div><div><b>${hm(t('night'))}</b><span>ноќни</span></div><div><b>${hm(t('short'))}</b><span>неодработени</span></div></div>
      <div class="card scroll"><table class="data"><thead><tr><th>Ден</th><th>Влез</th><th>Излез</th><th class="num">Пауза</th><th class="num">Часови</th><th class="num">Прекувр.</th><th></th><th></th></tr></thead><tbody>
      ${d.days.map((x) => `<tr class="${!x.workday || x.outside || x.date > S.today ? 'dim' : ''}"><td>${dmy(x.date).slice(0, 5)} ${DAYS[wd(x.date)]}</td><td>${x.first || '–'}</td><td>${x.last || '–'}</td><td class="num">${hm(x.brk)}</td><td class="num">${hm(x.worked)}</td><td class="num">${hm(x.overtime)}</td><td>${note(x)}</td>
        <td class="links">${d.closed || x.date > S.today || (x.outside && !x.list.length) ? '' : (x.list.map((s, i) => `<button data-sh="${s.id}">Поправи${x.list.length > 1 ? ' ' + (i + 1) : ''}</button>`).join('') + `<button data-new="${x.date}">+ Внеси</button>`)}</td></tr>`).join('')}
      </tbody></table></div>`;
    bindMonth(); $('#f_emp').onchange = (e) => { empSel = e.target.value; render(); };
    $('#csv').onclick = guard(async () => download(`casovi-${month}.csv`, (await api('hours.csv?month=' + month)).csv));
    const all = d.days.flatMap((x) => x.list);
    $$('[data-sh]').forEach((b) => { b.onclick = () => editShift(all.find((s) => s.id === b.dataset.sh)); });
    $$('[data-new]').forEach((b) => { b.onclick = () => editShift({ date: b.dataset.new, segs: [{ kind: 'work', startT: S.employees.find((e) => e.id === empSel).startTime || '08:00', endT: '' }] }); });
  };
  function editShift(sh) {
    const row = (s) => `<div class="seg-row"><div class="field"><label>Вид</label><select data-k aria-label="Вид">${Object.entries(KIND).map(([k, t]) => `<option value="${k}" ${k === s.kind ? 'selected' : ''}>${t}</option>`).join('')}</select></div><div class="field"><label>Од</label><input type="time" data-a value="${s.startT || ''}" required aria-label="Од"></div><div class="field"><label>До</label><input type="time" data-b value="${s.endT || ''}" aria-label="До"></div><button type="button" class="btn ghost small" data-rm aria-label="Отстрани">×</button></div>`;
    const f = modal(`${nameOf(empSel)}, ${dmy(sh.date)}`, `<div class="stack" id="segs">${sh.segs.map(row).join('')}</div><div><button type="button" class="btn ghost small" id="more">+ Интервал</button></div>
      <div class="hint">Ако смената заврши по полноќ, внеси го само времето; се брои како следниот ден.</div>${inp('Причина за измената', 'reason', '', 'text', 'required')}
      ${sh.id ? '<div><button type="button" class="btn danger small" id="delS">Избриши ја смената</button></div>' : ''}`, async (fm) => {
      const segs = $$('.seg-row', fm).map((r) => ({ kind: $('[data-k]', r).value, start: $('[data-a]', r).value, end: $('[data-b]', r).value }));
      await api('shift', 'POST', { id: sh.id, empId: empSel, date: sh.date, segs, reason: v(fm, 'reason') });
      await refresh('Часовите се зачувани');
    });
    const bind = () => $$('[data-rm]', f).forEach((b) => { b.onclick = () => { if ($$('.seg-row', f).length > 1) b.closest('.seg-row').remove(); }; });
    bind();
    $('#more').onclick = () => { const l = $$('.seg-row', f).pop(); $('#segs').insertAdjacentHTML('beforeend', row({ kind: $('[data-k]', l).value === 'work' ? 'break' : 'work', startT: $('[data-b]', l).value, endT: '' })); bind(); };
    if (sh.id) $('#delS').onclick = async () => { const n = $('[data-err]', f); try { if (!v(f, 'reason').trim()) throw new Error('Прво внеси причина.'); await api(`shift/${sh.id}?reason=${encodeURIComponent(v(f, 'reason'))}`, 'DELETE'); close(); await refresh('Избришано'); } catch (x) { n.textContent = x.message; n.hidden = false; } };
  }

  // ══ ОТСУСТВА ══
  VIEWS.leave = async (el) => {
    if (needPeople(el)) return;
    const y = S.today.slice(0, 4), L = S.leave.slice().sort((a, b) => b.from.localeCompare(a.from));
    el.innerHTML = `<div class="toolbar"><h2>Отсуства</h2><span class="grow"></span><button class="btn accent small" id="add">+ Внеси отсуство</button></div>
      <div class="section"><h3>Преостанат годишен одмор во ${y}</h3><div class="card scroll"><table class="data"><thead><tr><th>Вработен</th><th class="num">Вкупно</th><th class="num">Искористени</th><th class="num">Преостанати</th></tr></thead><tbody>${active().map((e) => { const all = e.leaveDays + (e.leaveCarry[y] || 0); return `<tr><td>${esc(e.name)}</td><td class="num">${all}</td><td class="num">${e.annualUsed}</td><td class="num"><b>${all - e.annualUsed}</b></td></tr>`; }).join('')}</tbody></table></div></div>
      <div class="section"><h3>Внесени отсуства</h3>${L.length ? `<div class="card scroll"><table class="data"><thead><tr><th>Вработен</th><th>Вид</th><th>Од</th><th>До</th><th>Белешка</th><th></th></tr></thead><tbody>${L.map((l) => `<tr><td>${esc(nameOf(l.empId))}</td><td>${LEAVE[l.type]}</td><td>${dmy(l.from)}</td><td>${dmy(l.to)}</td><td>${esc(l.note)}</td><td class="links"><button data-del="${l.id}">Избриши</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="card empty">Нема внесени отсуства.</div>'}</div>`;
    $('#add').onclick = () => modal('Внеси отсуство', `${sel('Вработен', 'empId', empOpts(), empSel)}${sel('Вид', 'type', LEAVE, 'annual')}<div class="grid2">${inp('Од', 'from', S.today, 'date', 'required')}${inp('До (вклучително)', 'to', S.today, 'date', 'required')}</div>${inp('Белешка', 'note')}<div class="hint">Не пишувај дијагноза. За боледување е доволен видот и датумите.</div>`, async (f) => {
      await api('leave', 'POST', { empId: v(f, 'empId'), type: v(f, 'type'), from: v(f, 'from'), to: v(f, 'to'), note: v(f, 'note') }); await refresh('Отсуството е внесено');
    });
    bindDel('leave');
  };
  function bindDel(kind) { $$('[data-del]').forEach((b) => { b.onclick = guard(async () => { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Сигурно?'; return; } await api(`${kind}/${b.dataset.del}`, 'DELETE'); await refresh('Избришано'); }); }); }

  // ══ БОНУСИ И КАЗНИ ══
  const addM = (m, n) => { const [y, k] = m.split('-').map(Number); return new Date(Date.UTC(y, k - 1 + n, 1)).toISOString().slice(0, 7); };
  VIEWS.items = async (el) => {
    if (needPeople(el)) return;
    const L = S.items.filter((i) => month >= i.month && month < addM(i.month, i.months || 1));
    el.innerHTML = `<div class="toolbar"><h2>Бонуси и казни</h2><span class="grow"></span>${monthPick()}${Object.entries(ITEM).map(([k, t]) => `<button class="btn ${k === 'bonus' ? 'accent' : 'ghost'} small" data-add="${k}">+ ${t}</button>`).join('')}</div>
      ${L.length ? `<div class="card scroll"><table class="data"><thead><tr><th>Вработен</th><th>Вид</th><th class="num">Износ</th><th>Причина</th><th>Датум</th><th>Внесе</th><th></th></tr></thead><tbody>${L.map((i) => `<tr><td>${esc(nameOf(i.empId))}</td><td><span class="tag ${i.type === 'bonus' ? 'ok' : i.type === 'penalty' ? 'bad' : ''}">${ITEM[i.type]}</span></td><td class="num">${den(i.amount)}${i.basis ? (i.basis === 'net' ? ' нето' : ' бруто') : ''}</td><td>${esc(i.reason)}${i.months > 1 ? `<br><span class="hint">${i.months} месеци, од ${i.month}</span>` : ''}</td><td>${dmy(i.date)}</td><td>${esc(i.by)}</td><td class="links"><button data-del="${i.id}">Избриши</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="card empty">Нема ставки за овој месец.</div>'}`;
    bindMonth(); bindDel('item');
    $$('[data-add]').forEach((b) => { b.onclick = () => addItem(b.dataset.add); });
  };
  function addItem(type) {
    modal(ITEM[type], `${sel('Вработен', 'empId', empOpts(true), empSel)}<div class="grid3">${inp(type === 'penalty' ? 'Износ месечно (МКД)' : 'Износ (МКД)', 'amount', '', 'number', 'min="1" required')}${inp('Датум', 'date', S.today, 'date', 'required')}${inp('Месец на плата', 'month', month, 'month', 'required')}</div>
      ${type === 'bonus' ? sel('Износот е', 'basis', { net: 'Нето — толку добива вработениот', gross: 'Бруто — пред придонеси и данок' }, 'net') : ''}
      ${type === 'penalty' ? inp('Колку месеци (1–6)', 'months', 1, 'number', 'min="1" max="6" required') : ''}
      ${inp('Причина', 'reason', '', 'text', type === 'advance' ? '' : 'required')}
      ${type === 'penalty' ? `<div class="hint">Законот дозволува најмногу ${S.settings.penaltyMax}% од последната месечна нето-плата, од 1 до 6 месеци. Потребна е и писмена одлука.</div>` : ''}
      ${type === 'deduction' ? `<div class="checks">${chk('Имам писмена согласност од вработениот', 'consent', false)}</div>` : ''}`, async (f) => {
      const b = { type }; for (const k of ['empId', 'amount', 'date', 'month', 'basis', 'months', 'reason', 'consent']) if (f.elements[k]) b[k] = v(f, k);
      const r = await api('item', 'POST', b); month = b.month; await refresh(); flash(r.warning || 'Зачувано', !!r.warning);
    });
  }

  // ══ ПЛАТИ ══
  const total = (rows, k) => rows.reduce((a, r) => a + (r[k] || 0), 0);
  const notes = (r) => `<ul class="notes">${r.blocks.map((t) => `<li class="b">${esc(t)}</li>`).join('')}${r.warnings.map((t) => `<li class="w">${esc(t)}</li>`).join('')}</ul>`;
  VIEWS.pay = async (el) => {
    if (needPeople(el)) return;
    const p = await api('pay?month=' + month);
    el.innerHTML = `<div class="toolbar"><h2>Плати</h2>${p.closed ? `<span class="tag ok">затворен на ${dmy(p.closedAt.slice(0, 10))}</span>` : `<span class="tag warn">${month === S.today.slice(0, 7) ? 'месецот е во тек, износите се до денес' : 'отворен'}</span>`}<span class="grow"></span>${monthPick()}
      <button class="btn ghost small" id="csv">Табела за сметководител (CSV)</button><button class="btn ghost small" id="slips">Сите ливчиња</button>${p.closed ? '<button class="btn ghost small" id="reopen">Отвори повторно</button>' : `<button class="btn accent small" id="closeM" ${p.canClose ? '' : 'disabled title="Од последниот ден на месецот"'}>Затвори месец</button>`}</div>
      <div class="sum"><div><b>${den(total(p.rows, 'gross'))}</b><span>бруто, МКД</span></div><div><b>${den(total(p.rows, 'contributions') + total(p.rows, 'tax'))}</b><span>придонеси и данок</span></div><div><b>${den(total(p.rows, 'net'))}</b><span>нето</span></div><div><b>${den(total(p.rows, 'payout'))}</b><span>за исплата</span></div></div>
      ${p.rows.length ? `<div class="card scroll"><table class="data"><thead><tr><th>Вработен</th><th class="num">Часови</th><th class="num">Прекувр.</th><th class="num">Бруто</th><th class="num">Придонеси</th><th class="num">Данок</th><th class="num">Нето</th><th class="num">Задршки</th><th class="num">За исплата</th><th>За проверка</th><th></th></tr></thead><tbody>
      ${p.rows.map((r, i) => `<tr><td><b>${esc(r.name)}</b></td><td class="num">${hm(r.hours.regular + r.hours.holidayWork)}</td><td class="num">${hm(r.hours.overtime)}</td><td class="num">${den(r.gross)}</td><td class="num">${den(r.contributions)}</td><td class="num">${den(r.tax)}</td><td class="num">${den(r.net)}</td><td class="num">${den(r.penalties + r.advances + r.deductions)}</td><td class="num"><b>${den(r.payout)}</b></td><td style="min-width:220px">${notes(r)}</td><td class="links"><button data-row="${i}">Детали</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="card empty">Нема вработени во овој месец.</div>'}
      <p class="hint">Пресметката е за проверка. Официјалната пресметка (МПИН) ја поднесува сметководителот.</p>`;
    bindMonth();
    $('#csv').onclick = guard(async () => download(`plati-${month}.csv`, (await api('pay.csv?month=' + month)).csv));
    $('#slips').onclick = () => print(p.rows.filter((r) => r.agreed), p.closed);
    $$('[data-row]').forEach((b) => { b.onclick = () => { const r = p.rows[b.dataset.row]; const f = modal(`${r.name}, ${month}`, (r.agreed ? slip(r) : '') + notes(r) + (r.agreed ? '<div><button type="button" class="btn ghost small" id="pr">Печати ливче</button></div>' : '')); if (r.agreed) $('#pr', f).onclick = () => print([r], p.closed); }; });
    if (p.closed) $('#reopen').onclick = () => modal('Отвори повторно ' + month, `<div class="hint">Износите пак ќе се менуваат со часовите и ставките. Затворената пресметка се брише.</div>${inp('Причина', 'reason', '', 'text', 'required')}`, async (f) => { await api('pay/reopen', 'POST', { month, reason: v(f, 'reason') }); await refresh('Месецот е отворен'); }, 'Отвори');
    else $('#closeM').onclick = () => {
      const w = p.rows.filter((r) => r.warnings.length);
      modal('Затвори ' + month, `<div>Часовите, отсуствата и ставките за овој месец ќе се заклучат. За исплата: <b>${den(total(p.rows, 'payout'))} МКД</b>.</div>${w.length ? `<div><b>Прочитај пред затворање</b>${w.map((r) => `<div style="margin-top:8px">${esc(r.name)}${notes(r)}</div>`).join('')}</div>` : ''}`, async () => { await api('pay/close', 'POST', { month }); await refresh('Месецот е затворен'); }, 'Затвори месец');
    };
  };
  function slip(r) {
    const li = (a, b, c = '', cls = '') => `<tr class="${cls}"><td>${a}</td><td class="n num">${c}</td><td class="n num">${b}</td></tr>`;
    return `<table class="data"><thead><tr><th>Ставка</th><th class="n num">Часови</th><th class="n num">МКД</th></tr></thead><tbody>
      ${r.lines.map((l) => li(esc(l.label) + (l.pct && l.pct !== 100 ? ` (${l.pct}%)` : ''), den(l.amount), l.hours ?? '')).join('')}
      ${li('<b>Бруто</b>', `<b>${den(r.gross)}</b>`)}${li('ПИО', '−' + den(r.pension))}${li('Здравствено', '−' + den(r.health))}${li('Дополнително здравствено', '−' + den(r.injury))}${li('Вработување', '−' + den(r.unemployment))}${li('Персонален данок', '−' + den(r.tax))}
      ${li('<b>Нето</b>', `<b>${den(r.net)}</b>`)}${r.items.filter((i) => i.type !== 'bonus').map((i) => li(ITEM[i.type] + (i.reason ? ': ' + esc(i.reason) : ''), '−' + den(i.amount))).join('')}
      ${li('За исплата', den(r.payout), '', 'tot')}</tbody></table>`;
  }
  function print(rows, closed) {
    if (!rows.length) return flash('Нема што да се печати.', true);
    $('#slip').innerHTML = rows.map((r) => `<div class="p"><h1>Пресметка на плата за ${r.month.split('-').reverse().join('.')}</h1><div>Modular Design Architects${closed ? '' : ' · НАЦРТ, месецот не е затворен'}</div><p><b>${esc(r.name)}</b>${r.position ? ', ' + esc(r.position) : ''}${r.code ? ', бр. ' + esc(r.code) : ''}<br>Месечен фонд: ${r.fundHours} ч.</p>${slip(r)}<div class="sign"><span>Издал: ______________</span><span>Примил: ______________</span></div></div>`).join('');
    document.body.classList.add('slip'); window.print();
  }
  window.addEventListener('afterprint', () => { document.body.classList.remove('slip'); $('#slip').innerHTML = ''; });
  function download(name, text, type = 'text/csv;charset=utf-8') { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }

  // ══ ПОДЕСУВАЊА ══
  const NUMS = { paidBreak: 'Платена пауза дневно (мин)', lateAfter: 'Доцнење се бележи по (мин)', shortTolerance: 'Кусо време што не се одбива (мин)', otStep: 'Прекувремено се брои на секои (мин)', addOvertime: 'Додаток прекувремено %', addNight: 'Додаток ноќна %', addHoliday: 'Додаток празник %', addRest: 'Додаток неделен одмор %', seniority: 'Минат труд % по година', otWeek: 'Граница прекувремено, ч. неделно', otYear: 'Граница прекувремено, ч. годишно', penaltyMax: 'Најголема казна, % од нето', sick7: 'Боледување до 7 дена %', sick15: 'Боледување до 15 дена %', sick30: 'Боледување до 30 дена %' };
  const RATE = { from: 'Од месец', pension: 'ПИО %', health: 'Здрав. %', injury: 'Доп. здр. %', unemployment: 'Вработ. %', tax: 'Данок %', allowance: 'Ослободување', minBase: 'Најниска основица', maxBase: 'Највисока основица', minWage: 'Мин. плата бруто' };
  VIEWS.settings = async (el) => {
    const s = S.settings;
    const rrow = (r) => `<tr class="r">${Object.keys(RATE).map((k) => `<td class="field"><input aria-label="${RATE[k]}" data-r="${k}" type="${k === 'from' ? 'month' : 'number'}" step="any" value="${esc(r[k])}" style="min-width:${k === 'from' ? 140 : 88}px"></td>`).join('')}<td class="links"><button type="button" data-rm>×</button></td></tr>`;
    const hrow = (h) => `<tr class="h"><td class="field"><input aria-label="Датум" type="date" value="${esc(h.date)}"></td><td class="field"><input aria-label="Празник" type="text" value="${esc(h.name)}"></td><td class="links"><button type="button" data-rm>×</button></td></tr>`;
    el.innerHTML = `<div class="toolbar"><h2>Подесувања</h2></div>
      <div class="section card"><div class="card-head"><h3>Уреди за пријава</h3><button class="btn accent small" id="addDev">+ Поврзи уред</button></div><div class="card-body"><p class="hint" style="margin-top:0">PIN работи само на поврзан уред: заеднички таблет или телефон на еден вработен.</p>${S.devices.length ? `<table class="data"><tbody>${S.devices.map((d) => `<tr><td>${esc(d.name)}</td><td>${d.empId ? 'само ' + esc(nameOf(d.empId)) : 'сите вработени'}</td><td>од ${dmy(d.at)}</td><td class="links"><button data-del="${d.id}">Исклучи</button></td></tr>`).join('')}</tbody></table>` : '<b>Нема поврзани уреди.</b>'}</div></div>
      <form class="section card" id="setF"><div class="card-head"><h3>Правила и стапки</h3><button class="btn accent small">Зачувај</button></div><div class="card-body stack">
        <p class="hint" style="margin:0">Почетните вредности се за 2026. Платената пауза, ноќното време и боледувањето нека ги потврди сметководителот. За нова година додај нов ред со стапки, без да го менуваш стариот.</p>
        <div class="checks" style="grid-template-columns:repeat(auto-fit,minmax(70px,1fr))">${[1, 2, 3, 4, 5, 6, 0].map((d) => `<label><input type="checkbox" data-wd="${d}" ${s.workdays.includes(d) ? 'checked' : ''}> ${DAYS[d]}</label>`).join('')}</div>
        <div class="grid3">${sel('Неделен одмор', 'restDay', { 0: 'недела', 1: 'понеделник', 2: 'вторник', 3: 'среда', 4: 'четврток', 5: 'петок', 6: 'сабота' }, s.restDay)}${inp('Ноќна работа од', 'nightFrom', s.nightFrom, 'time')}${inp('Ноќна работа до', 'nightTo', s.nightTo, 'time')}${Object.entries(NUMS).map(([k, t]) => inp(t, k, s[k], 'number', 'step="any" min="0" required')).join('')}</div>
        <div class="checks">${chk('Неодработеното време не се плаќа', 'deductShort', s.deductShort)}</div>
        <h3>Стапки</h3><div class="scroll"><table class="data"><thead><tr>${Object.values(RATE).map((t) => `<th>${t}</th>`).join('')}<th></th></tr></thead><tbody id="rates">${s.rates.map(rrow).join('')}</tbody></table></div><div><button type="button" class="btn ghost small" id="addR">+ Нови стапки</button></div>
        <h3>Празници</h3><div class="scroll" style="max-height:320px;overflow-y:auto"><table class="data"><tbody id="hols">${s.holidays.map(hrow).join('')}</tbody></table></div><div><button type="button" class="btn ghost small" id="addH">+ Празник</button></div>
      </div></form>
      <div class="section card"><div class="card-head"><h3>Кој смее да гледа плати</h3><button class="btn ghost small" id="addU">+ Корисник</button></div><div class="card-body"><table class="data"><tbody>${S.users.map((u) => `<tr><td>${esc(u.name)}</td><td class="links">${u.name === S.me ? '<button id="chPw">Смени лозинка</button>' : `<button data-du="${u.id}">Избриши</button>`}</td></tr>`).join('')}</tbody></table></div></div>
      <div class="section card"><div class="card-head"><h3>Резервна копија на вработени</h3></div><div class="card-body stack"><div class="hint">Одделна е од копијата на цените и содржи плати, затоа чувај ја на сигурно. PIN-овите, лозинките и уредите не се во неа.</div><div style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn ghost small" id="exp">Симни копија</button><button class="btn ghost small" id="imp">Врати од копија…</button><input type="file" id="impF" accept=".json" hidden></div></div></div>`;
    bindDel('device');
    const bindRm = () => $$('[data-rm]', el).forEach((b) => { b.onclick = () => b.closest('tr').remove(); }); bindRm();
    $('#addR').onclick = () => { $('#rates').insertAdjacentHTML('beforeend', rrow({ ...s.rates[s.rates.length - 1], from: Number(S.today.slice(0, 4)) + 1 + '-01' })); bindRm(); };
    $('#addH').onclick = () => { $('#hols').insertAdjacentHTML('beforeend', hrow({ date: '', name: '' })); bindRm(); $('#hols tr:last-child input').focus(); };
    $('#setF').onsubmit = guard(async (e) => {
      e.preventDefault(); const f = e.target, b = { restDay: Number(v(f, 'restDay')), nightFrom: v(f, 'nightFrom'), nightTo: v(f, 'nightTo'), deductShort: v(f, 'deductShort') };
      for (const k of Object.keys(NUMS)) b[k] = v(f, k);
      b.workdays = $$('[data-wd]', f).filter((c) => c.checked).map((c) => Number(c.dataset.wd));
      b.rates = $$('tr.r', f).map((r) => Object.fromEntries($$('[data-r]', r).map((i) => [i.dataset.r, i.value])));
      b.holidays = $$('tr.h', f).map((r) => { const [d, n] = $$('input', r); return { date: d.value, name: n.value }; });
      await api('settings', 'POST', b); await refresh('Подесувањата се зачувани');
    });
    $('#addDev').onclick = () => modal('Поврзи уред', `${inp('Име на уредот', 'name', '', 'text', 'required placeholder="Таблет во работилница"')}${sel('Кој се пријавува', 'empId', { '': 'Сите вработени (заеднички таблет)', ...empOpts() }, '')}`, async (f) => {
      const d = await api('device', 'POST', { name: v(f, 'name'), empId: v(f, 'empId') }); await refresh();
      const link = location.origin + '/clock.html#' + d.key;
      const m = modal('Отвори го линкот на уредот', `<div class="devlink">${esc(link)}</div><div><button type="button" class="btn accent small" id="cp">Копирај линк</button></div><div class="hint">Линкот се прикажува само сега. Отвори го еднаш на тој уред; потоа уредот останува поврзан.</div>`);
      $('#cp', m).onclick = guard(async () => { await navigator.clipboard.writeText(link); flash('Копирано'); }); return false;
    }, 'Поврзи');
    $('#addU').onclick = () => modal('Нов корисник', `<div class="hint">Овој корисник ќе ги гледа сите плати.</div>${inp('Корисник', 'name', '', 'text', 'required')}${inp('Лозинка (најмалку 10 знаци)', 'password', '', 'password', 'minlength="10" autocomplete="new-password" required')}`, async (f) => { await api('user', 'POST', { name: v(f, 'name'), password: v(f, 'password') }); await refresh('Корисникот е додаден'); });
    $('#chPw').onclick = () => modal('Смени лозинка', `${inp('Сегашна лозинка', 'old', '', 'password', 'required')}${inp('Нова лозинка (најмалку 10 знаци)', 'password', '', 'password', 'minlength="10" autocomplete="new-password" required')}`, async (f) => { await api('password', 'POST', { old: v(f, 'old'), password: v(f, 'password') }); flash('Лозинката е сменета'); });
    $$('[data-du]').forEach((b) => { b.onclick = guard(async () => { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Сигурно?'; return; } await api('user/' + b.dataset.du, 'DELETE'); await refresh('Избришано'); }); });
    $('#exp').onclick = guard(async () => download(`mda-vraboteni-${S.today}.json`, JSON.stringify(await api('export')), 'application/json'));
    $('#imp').onclick = () => $('#impF').click();
    $('#impF').onchange = guard(async (e) => { const file = e.target.files[0]; if (!file) return; let d; try { d = JSON.parse(await file.text()); } catch { throw new Error('Датотеката не е резервна копија.'); } e.target.value = ''; modal('Врати од копија', `<div>Сите сегашни податоци за вработени ќе се заменат со <b>${esc(file.name)}</b> (${(d.employees || []).length} вработени).</div>`, async () => { await api('import', 'POST', d); await refresh('Копијата е вратена'); }, 'Замени ги податоците'); });
  };

  // ══ ДНЕВНИК ══
  VIEWS.log = async (el) => {
    const L = await api('log'), words = { ...KIND, ...LEAVE, ...ITEM }, mk = (x) => String(x).replace(/\b(work|break|private|official|annual|sick|paid|unpaid|fund|bonus|penalty|advance|deduction)\b/g, (w) => words[w]), t = (x) => (x == null ? '' : typeof x === 'string' ? mk(x) : Object.entries(x).map(([k, o]) => `${k}: ${typeof o === 'object' ? JSON.stringify(o) : o}`).join(', '));
    el.innerHTML = `<div class="toolbar"><h2>Дневник на промени</h2></div><div class="card scroll"><table class="data"><thead><tr><th>Кога</th><th>Кој</th><th>Што</th><th>Пред</th><th>Потоа</th><th>Причина</th></tr></thead><tbody>${L.map((l) => `<tr><td style="white-space:nowrap">${when(l.at)}</td><td>${esc(l.who)}</td><td>${esc(mk(l.action))}${l.what ? '<br><b>' + esc(l.what) + '</b>' : ''}</td><td>${esc(t(l.before))}</td><td>${esc(t(l.after))}</td><td>${esc(l.reason || '')}</td></tr>`).join('')}</tbody></table></div>`;
  };

  if (token) start().catch(() => showLogin()); else showLogin();
})();

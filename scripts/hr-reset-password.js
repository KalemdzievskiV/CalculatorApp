#!/usr/bin/env node
/*
 * Нова лозинка за делот „Вработени“, ако е заборавена. Запри го серверот, па:
 *   node scripts/hr-reset-password.js "Корисник" "нова-лозинка"
 */
const fs = require('fs');
const path = require('path');
const { hash } = require('../hr');
const file = process.env.MDA_HR_FILE || path.join(path.dirname(process.env.MDA_DB_FILE || path.join(__dirname, '..', 'data', 'db.json')), 'hr.json');
const [name, pass] = process.argv.slice(2);
if (!name || !pass || pass.length < 10) { console.error('Употреба: node scripts/hr-reset-password.js "Корисник" "лозинка од најмалку 10 знаци"'); process.exit(1); }
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
const user = data.users.find((u) => u.name.toLowerCase() === name.toLowerCase());
if (!user) { console.error('Нема таков корисник. Постојат: ' + data.users.map((u) => u.name).join(', ')); process.exit(1); }
user.pass = hash(pass);
data.log.push({ at: new Date().toISOString(), who: 'сервер', action: 'Ресетирана лозинка', what: user.name });
fs.writeFileSync(file + '.tmp', JSON.stringify(data), { mode: 0o600 });
fs.renameSync(file + '.tmp', file);
console.log('Лозинката е сменета. Стартувај го серверот повторно.');

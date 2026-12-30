// Start everything: node src/run.mjs, then open http://127.0.0.1:8100
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { enrolText } from '../web/message.js';
import { ATTACKS, repair, TARGETS } from './attacks.mjs';
import { call, every, PORTS, refuse, serve } from './http.mjs';
import { newKey, sign } from './keys.mjs';
import { makeStaff, publicPart } from './people.mjs';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
rmSync('run', { recursive: true, force: true }); mkdirSync('run/guard', { recursive: true });
const pem = k => ({ ...k, priv: k.priv.export({ type: 'pkcs8', format: 'pem' }) });
const save = (f, d) => writeFileSync(`run/${f}`, JSON.stringify(d), { mode: 0o600 });
const staff = makeStaff(), guardKey = newKey(), officers = ['Officer Lang', 'Officer Roth'].map(user => ({ user, ...newKey() })), roles = publicPart(staff);
save('people.json', staff.map(pem)); save('roles.json', roles); save('guard-public.json', { pub: guardKey.pub }); save('guard/guard.json', pem(guardKey));
save('guard/seed.json', { officers: officers.map(o => ({ user: o.user, key: o.pub })), approvers: roles });

const running = {}; let closing = false;
const start = name => {
  const child = running[name] = spawn(process.execPath, ['src/service.mjs', name], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  child.on('exit', code => { if (running[name] === child) delete running[name]; if (code && !closing) console.error(`${name} stopped with code ${code}`); });
};
const stopAll = () => { closing = true; Object.values(running).forEach(c => c.kill()); process.exit(); };
process.on('SIGINT', stopAll).on('SIGTERM', stopAll);
for (const s of ['rail', 'gate', 'bankA', 'bankB']) start(s);
setTimeout(() => start('people'), 1500);

const state = { started: Date.now(), attack: null, series: [], banks: null, guard: null, requests: [] };
const quiet = p => p.catch(() => null);
every(500, async () => {
  const [stats, a, b, events, requests] = await Promise.all([call(PORTS.rail, '/stats'), call(PORTS.bankA, '/counts'), call(PORTS.bankB, '/counts'), quiet(call(PORTS.gate, '/events')), quiet(call(PORTS.gate, '/requests'))]);
  state.banks = { a: { ...stats.a, status: a }, b: { ...stats.b, status: b } };
  state.refused = stats.refused.n;
  state.guard = events ? { up: true, ...events } : { ...state.guard, up: false };
  state.requests = requests?.map(({ code, user, role }) => ({ code, user, role })) ?? [];
  state.series.push([Date.now(), stats.a.stolen, stats.b.stolen]); if (state.series.length > 360) state.series.shift();
  const at = state.attack;
  if (at && !at.alarm && events) { const f = await call(PORTS.gate, `/first?since=${at.at}`); if (f.at) at.alarm = { after: f.at - at.at, kind: f.kind, reason: JSON.parse(f.data).reason ?? '' };
    else if (stats.refused.last >= at.at) at.alarm = { after: stats.refused.last - at.at, kind: 'refused by the payment rail', reason: 'no valid release from the guard' }; }
  if (at) { at.stolenA = stats.a.stolen - at.baseA; at.stolenB = stats.b.stolen - at.baseB; }
});

let busy = false;
const withBank = async (which, job) => { const db = new DatabaseSync(`run/${which}.db`, { timeout: 5000 }); try { return await job(db); } finally { db.close(); } };
serve(PORTS.control, {
  'GET /state': () => ({ ...state, now: Date.now(), attacks: Object.entries(ATTACKS).map(([id, a]) => ({ id, name: a.name, story: a.story })) }),
  'POST /attack': async b => {
    const attack = Object.hasOwn(ATTACKS, b.id) ? ATTACKS[b.id] : refuse('No such attack.');
    if (busy || !state.banks) refuse('Please wait a moment.');
    busy = true;
    try {
      const now = Date.now(), stolen = Object.fromEntries(TARGETS.map(t => [t, { maker: staff.find(s => s.account === t && s.user === 'Mara'), checker: staff.find(s => s.account === t && s.user === 'Cem') }]));
      state.attack = { id: b.id, name: attack.name, at: now, baseA: state.banks.a.stolen, baseB: state.banks.b.stolen, stolenA: 0, stolenB: 0, alarm: null };
      await Promise.all([['bankA', '/a/pay'], ['bankB', '/b/pay']].map(([w, path]) => withBank(w, db => attack.run({ db, now, stolen, rail: (payment, token) => call(PORTS.rail, path, { payment, token }) }))));
    } finally { busy = false; }
  },
  'POST /repair': async () => { for (const w of ['bankA', 'bankB']) await withBank(w, db => repair(db, roles)); state.attack = null; },
  'POST /guard': b => { if (b.on && !running.gate) start('gate'); if (!b.on) running.gate?.kill(); },
  'GET /check': () => quiet(call(PORTS.gate, '/check')).then(r => r ?? { ok: false, reason: 'the guard is switched off' }),
  // The control room plays the two security officers. In real life they are two people with their own devices.
  'POST /officers': async b => {
    const r = (await call(PORTS.gate, '/requests')).find(x => x.code === b.code) ?? refuse('No such request.');
    return call(PORTS.gate, '/enrol', { code: b.code, sigs: officers.map(o => ({ user: o.user, sig: sign(o.priv, enrolText(r)) })) });
  },
}, { '/': 'control.html', '/control.js': 'control.js', '/message.js': 'message.js', '/ui.js': 'ui.js', '/style.css': 'style.css' });
console.log('Ready: http://127.0.0.1:8100');

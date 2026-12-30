// Start everything: node src/run.mjs, then open http://127.0.0.1:8100
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { enrolText } from '../web/message.js';
import { ATTACKS, repair, TARGETS } from './attacks.mjs';
import { call, every, GUARDS, PORTS, refuse, serve } from './http.mjs';
import { newKey, sign } from './keys.mjs';
import { makeStaff, publicPart } from './people.mjs';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
rmSync('run', { recursive: true, force: true }); for (const g of GUARDS) mkdirSync(`run/${g}`, { recursive: true });
const pem = k => ({ ...k, priv: k.priv.export({ type: 'pkcs8', format: 'pem' }) });
const save = (f, d) => writeFileSync(`run/${f}`, JSON.stringify(d), { mode: 0o600 });
const staff = makeStaff(), guardKeys = GUARDS.map(newKey), officers = ['Officer Lang', 'Officer Roth'].map(user => ({ user, ...newKey() })), roles = publicPart(staff);
save('people.json', staff.map(pem)); save('roles.json', roles); save('guard-public.json', { pubs: guardKeys.map(k => k.pub) });
GUARDS.forEach((g, i) => { save(`${g}/key.json`, pem(guardKeys[i])); save(`${g}/seed.json`, { officers: officers.map(o => ({ user: o.user, key: o.pub })), approvers: roles }); });

const running = {}; let closing = false;
const start = name => {
  const child = running[name] = spawn(process.execPath, ['src/service.mjs', name], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  child.on('exit', code => { if (running[name] === child) delete running[name]; if (code && !closing) console.error(`${name} stopped with code ${code}`); });
};
const stopAll = () => { closing = true; Object.values(running).forEach(c => c.kill()); process.exit(); };
process.on('SIGINT', stopAll).on('SIGTERM', stopAll);
for (const s of ['rail', ...GUARDS, 'bankA', 'bankB']) start(s);
setTimeout(() => start('people'), 1500);

const state = { started: Date.now(), attack: null, incident: null, series: [], banks: null, guards: [], requests: [] };
const quiet = p => p.catch(() => null);
const anyGuard = async path => { for (const g of GUARDS) { const r = await quiet(call(PORTS[g], path)); if (r) return r; } return null; };
every(500, async () => {
  const [stats, a, b, events, requests] = await Promise.all([call(PORTS.rail, '/stats'), call(PORTS.bankA, '/counts'), call(PORTS.bankB, '/counts'), Promise.all(GUARDS.map(g => quiet(call(PORTS[g], '/events')))), quiet(call(PORTS.guard1, '/requests'))]);
  state.banks = { a: { ...stats.a, status: a }, b: { ...stats.b, status: b, refused: stats.refused.n } };
  state.guards = events.map((e, i) => ({ up: !!e, drift: e?.drift ?? 0, counts: e?.counts ?? state.guards[i]?.counts ?? {} }));
  state.events = events.find(Boolean)?.events ?? state.events ?? [];
  state.requests = requests?.map(({ code, user, role }) => ({ code, user, role })) ?? [];
  state.series.push([Date.now(), stats.a.stolen, stats.b.stolen]); if (state.series.length > 360) state.series.shift();
  const at = state.attack;
  if (!at) return;
  if (!at.alarm) { const f = await anyGuard(`/first?since=${at.at}`);
    if (f?.at) at.alarm = { after: f.at - at.at, kind: f.kind, reason: JSON.parse(f.data).reason ?? '' };
    else if (stats.refused.last >= at.at) at.alarm = { after: stats.refused.last - at.at, kind: 'refused by the payment rail', reason: 'not released by two guards' }; }
  Object.assign(at, { stolenA: stats.a.stolen - at.baseA, stolenB: stats.b.stolen - at.baseB, refused: stats.refused.n - at.baseRefused });
  if (at.alarm) state.incident = { name: at.name, at: at.at, alarm: at.alarm, stolenA: at.stolenA, stolenB: at.stolenB, refused: at.refused, ...await anyGuard(`/incident?from=${at.at}`) };
});

let busy = false;
const withBank = async (which, job) => { const db = new DatabaseSync(`run/${which}.db`, { timeout: 5000 }); try { return await job(db); } finally { db.close(); } };
serve(PORTS.control, {
  'GET /state': () => ({ ...state, now: Date.now(), attacks: Object.entries(ATTACKS).map(([id, a]) => ({ id, name: a.name, story: a.story, stop: a.stop })) }),
  'POST /attack': async b => {
    const attack = Object.hasOwn(ATTACKS, b.id) ? ATTACKS[b.id] : refuse('No such attack.');
    if (busy || !state.banks) refuse('Please wait a moment.');
    busy = true;
    try {
      const now = Date.now(), stolen = Object.fromEntries(TARGETS.map(t => [t, { maker: staff.find(s => s.account === t && s.user === 'Mara'), checker: staff.find(s => s.account === t && s.user === 'Cem') }]));
      state.attack = { id: b.id, name: attack.name, at: now, baseA: state.banks.a.stolen, baseB: state.banks.b.stolen, baseRefused: state.banks.b.refused, stolenA: 0, stolenB: 0, refused: 0, alarm: null };
      state.incident = null;
      await Promise.all([['bankA', '/a/pay'], ['bankB', '/b/pay']].map(([w, path]) => withBank(w, db => attack.run({ db, now, stolen, guardKey: guardKeys[0].priv, rail: (payment, tokens) => call(PORTS.rail, path, { payment, tokens }) }))));
    } finally { busy = false; }
  },
  'POST /repair': async () => { for (const w of ['bankA', 'bankB']) await withBank(w, db => repair(db, roles)); state.attack = null; },
  'POST /guard': b => { const g = GUARDS[b.n] ?? refuse('No such guard.'); if (b.on && !running[g]) start(g); if (!b.on) running[g]?.kill(); },
  'GET /check': () => Promise.all(GUARDS.map(g => quiet(call(PORTS[g], '/check')).then(r => r ?? { ok: false, reason: 'switched off' }))),
  // The control room plays the two security officers. In real life they are two people with their own devices.
  'POST /officers': async b => {
    const { code, ...request } = (await call(PORTS.guard1, '/requests')).find(x => x.code === b.code) ?? refuse('No such request.');
    if (state.guards.some(g => !g.up)) refuse('Please switch on all three guards first.');
    const sigs = officers.map(o => ({ user: o.user, sig: sign(o.priv, enrolText(request)) }));
    await Promise.all([...GUARDS].reverse().map(g => call(PORTS[g], '/enrol', { request, sigs })));
    await call(PORTS.bankB, '/users', request);
  },
}, { '/': 'control.html', '/control.js': 'control.js', '/flow.js': 'flow.js', '/lines.svg': 'lines.svg', '/attacks.json': '../results/attacks.json', '/message.js': 'message.js', '/ui.js': 'ui.js', '/style.css': 'style.css' });
console.log('Ready: http://127.0.0.1:8100');

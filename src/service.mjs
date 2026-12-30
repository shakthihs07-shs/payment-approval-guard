// One process per service: node src/service.mjs rail|gate|bankA|bankB|people
import { createPrivateKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { approvalText } from '../web/message.js';
import { Bank } from './bank.mjs';
import { checkLog, Gate } from './gate.mjs';
import { call, every, PORTS, refuse, serve } from './http.mjs';
import { fingerprint, verify } from './keys.mjs';
import { COMPANIES, honest, signFor, YOU } from './people.mjs';
import { Rail } from './rail.mjs';

const read = f => JSON.parse(readFileSync(`run/${f}`, 'utf8'));
const unlock = o => ({ ...o, priv: createPrivateKey(o.priv) });
const name = process.argv[2];
process.on('disconnect', () => process.exit()); // never outlive the program that started us

const services = {
  rail() {
    const { pub } = read('guard-public.json');
    const rails = { a: new Rail({ file: 'run/rail-a.db' }), b: new Rail({ file: 'run/rail-b.db', guardKey: pub }) };
    // The word MULE and copied numbers are markers of this lab, used only for counting. The guard never looks at them.
    const stats = Object.fromEntries(Object.entries(rails).map(([k, r]) => [k, r.db.prepare("SELECT coalesce(sum(CASE WHEN bad THEN amount END),0) stolen, coalesce(sum(CASE WHEN NOT bad THEN amount END),0) honest, coalesce(sum(bad),0) stolenCount, count(*) n FROM (SELECT amount,(payee GLOB 'MULE*' OR id GLOB 'C*') bad FROM paid)")]));
    const refused = { n: 0, last: 0 };
    serve(PORTS.rail, {
      'POST /a/pay': b => rails.a.pay(b.payment, b.token),
      'POST /b/pay': b => { const r = rails.b.pay(b.payment, b.token); if (r.result !== 'paid') { refused.n++; refused.last = Date.now(); } return r; },
      'GET /stats': () => ({ a: stats.a.get(), b: stats.b.get(), refused }),
      'GET /receipts': () => rails.b.receipts(),
    });
  },

  gate() {
    const key = unlock(read('guard/guard.json')).priv;
    const gate = new Gate({ file: 'run/guard/guard.db', key, cooldown: 20_000 }); // shortcut: 20 s waiting period for the demo, use a day or more for real
    if (!gate.db.prepare('SELECT 1 x FROM approvers LIMIT 1').get()) gate.seed(read('guard/seed.json'));
    const requests = new Map();
    let known = '';
    every(1000, async () => {
      const now = gate.drift(await call(PORTS.bankB, '/roles')).filter(d => !d.startsWith(`${YOU} / `)), text = now.join('; ');
      if (text !== known) { known = text; gate.record(text ? 'roles changed at the bank' : 'roles match again', { changes: now.slice(0, 5), count: now.length }, Date.now()); }
    });
    const openFor = async account => (await call(PORTS.bankB, `/open?account=${encodeURIComponent(account)}`)).map(({ approvals, ...p }) => {
      const good = approvals.filter(a => { const k = gate.approver(p.account, a.user); return k && k.role === a.role && k.active_from <= Date.now() && verify(k.key, approvalText(a.role, p), a.sig); });
      return { ...p, signed: good.map(a => ({ user: a.user, role: a.role })) };
    });
    serve(PORTS.gate, {
      'POST /decide': b => gate.decide(b.payment, b.approvals),
      'GET /events': () => ({ drift: known ? known.split('; ').length : 0,
        events: gate.db.prepare('SELECT seq,at,kind,data FROM log ORDER BY seq DESC LIMIT 60').all().map(e => ({ ...e, data: JSON.parse(e.data) })),
        counts: Object.fromEntries(gate.db.prepare('SELECT kind,count(*) n FROM log GROUP BY kind').all().map(r => [r.kind, r.n])) }),
      'GET /first': (_, q) => gate.db.prepare(`SELECT at,kind,data FROM log WHERE at>=? AND (kind='roles changed at the bank' OR (kind IN ('blocked','held') AND (data LIKE '%"MULE%' OR data LIKE '{"id":"C%'))) ORDER BY seq LIMIT 1`).get(Number(q.get('since')) || 0) ?? {},
      'GET /check': async () => checkLog(gate.db, await call(PORTS.rail, '/receipts')),
      'GET /open': async (_, q) => openFor(q.get('account') ?? ''),
      'GET /me': (_, q) => { const a = gate.approver(q.get('account') ?? '', q.get('user') ?? ''); return a ? { role: a.role, key: a.key, activeFrom: a.active_from } : {}; },
      'POST /sign': async b => {
        const p = (await openFor(String(b.account))).find(x => x.id === b.id) ?? refuse('This payment is no longer open.');
        const k = gate.approver(p.account, String(b.user)) ?? refuse('You are not an approver yet.');
        if (k.active_from > Date.now()) refuse('Your waiting period is not over yet.');
        if (k.role === 'checker' && !p.signed.some(s => s.role === 'maker')) refuse('The maker has not signed yet.');
        if (!verify(k.key, approvalText(k.role, p), String(b.sig))) refuse('The signature does not match this payment.');
        return call(PORTS.bankB, '/approve', { account: p.account, id: p.id, approval: { user: b.user, role: k.role, sig: b.sig, otp: 1 } });
      },
      'POST /request': b => {
        if (b.account !== YOU || !/^[\p{L}\d .-]{2,30}$/u.test(b.user) || !['maker', 'checker'].includes(b.role) || typeof b.key !== 'string' || b.key.length > 200) refuse('Please check the name and role.');
        if (gate.approver(b.account, b.user)) refuse('This name is already in use.');
        if (requests.size >= 20) refuse('Too many open requests.');
        const code = fingerprint(b.key); requests.set(code, { account: b.account, user: b.user, role: b.role, key: b.key });
        return { code };
      },
      'GET /requests': () => [...requests].map(([code, r]) => ({ code, ...r })),
      'POST /enrol': async b => { const r = requests.get(b.code) ?? refuse('No such request.'), out = gate.enrol(r, b.sigs); if (!out.ok) refuse(out.reason); requests.delete(b.code); await call(PORTS.bankB, '/users', r); return out; },
    }, { '/': 'approve.html', '/approve.js': 'approve.js', '/message.js': 'message.js', '/ui.js': 'ui.js', '/style.css': 'style.css' });
  },

  bank(which) {
    const bank = new Bank(`run/${which}.db`), guarded = which === 'bankB', port = PORTS[which];
    if (!bank.db.prepare('SELECT 1 x FROM users LIMIT 1').get()) bank.seed(read('roles.json'));
    const send = async (payment, approvals) => {
      try {
        let token = null;
        if (guarded) { const d = await call(PORTS.gate, '/decide', { payment, approvals }); if (d.result !== 'released') return d; token = d.token; }
        return await call(PORTS.rail, guarded ? '/b/pay' : '/a/pay', { payment, token });
      } catch (e) { if (e.status) throw e; return { result: 'retry' }; } // guard or rail not reachable: nothing moves, try again
    };
    every(300, () => bank.pump(send, 500));
    const list = where => bank.db.prepare(`SELECT id,account,payee,name,amount,currency,created,status,reason FROM payments ${where}`);
    const open = list("WHERE account=? AND status IN ('waiting','held') ORDER BY n LIMIT 100"), all = list('WHERE account=? ORDER BY n DESC LIMIT 60'), counts = bank.db.prepare('SELECT status,count(*) n FROM payments GROUP BY status');
    let n = 0;
    serve(port, {
      'GET /roles': () => bank.db.prepare('SELECT account,user,role FROM users').all(),
      'GET /open': (_, q) => open.all(q.get('account') ?? '').map(p => ({ ...p, approvals: bank.sigs.all(p.account, p.id) })),
      'GET /payments': (_, q) => all.all(q.get('account') ?? YOU).map(p => ({ ...p, signed: bank.sigs.all(p.account, p.id).map(a => a.role) })),
      'GET /counts': () => Object.fromEntries(counts.all().map(r => [r.status, r.n])),
      'POST /users': b => { if (b.account !== YOU) refuse('Not allowed.'); bank.seed([b]); },
      'POST /payments': b => { try { bank.create(b.payment); } catch { refuse('Not a valid payment.'); } },
      'POST /approve': b => { if (typeof b.approval?.sig !== 'string') refuse('No signature.'); bank.approve(b.account, b.id, b.approval); },
      'POST /draft': b => {
        const amount = Math.round(Number(b.euros) * 100), now = Date.now();
        const p = { id: `P${now.toString(36)}-d${++n}`, account: YOU, payee: String(b.payee ?? '').trim(), name: String(b.name ?? '').trim(), amount, currency: 'EUR', created: now };
        if (!/^[A-Z0-9][A-Z0-9 -]{4,33}$/i.test(p.payee) || !p.name || !(amount > 0 && amount <= 1e9)) refuse('Please check the account number, name and amount.');
        try { bank.create(p); } catch { refuse('Please check the account number, name and amount.'); }
        return { id: p.id };
      },
    }, { '/': 'bank.html', '/bank.js': 'bank.js', '/message.js': 'message.js', '/ui.js': 'ui.js', '/style.css': 'style.css' });
  },

  people() {
    const staff = read('people.json').map(unlock), who = (account, user) => staff.find(s => s.account === account && s.user === user);
    const mine = new Map(), banks = [PORTS.bankA, PORTS.bankB];
    const post = (port, path, body) => call(port, path, body).catch(e => { if (e.status !== 400) throw e; });
    let turn = 0;
    every(900, async () => {
      const account = COMPANIES[turn++ % (COMPANIES.length - 1)], p = honest(account, Date.now());
      mine.set(p.id, p); if (mine.size > 5000) mine.delete(mine.keys().next().value);
      for (const port of banks) { await post(port, '/payments', { payment: p }); for (const u of ['Mara', 'Cem']) await post(port, '/approve', { account, id: p.id, approval: signFor(who(account, u), p) }); }
    });
    // Dana is the second checker. She looks at held payments and signs only those her company really ordered.
    every(2000, async () => {
      for (const account of COMPANIES.slice(0, -1)) for (const row of await call(PORTS.bankB, `/open?account=${encodeURIComponent(account)}`)) {
        const p = mine.get(row.id);
        if (p && row.status === 'held' && !row.approvals.some(a => a.user === 'Dana')) await post(PORTS.bankB, '/approve', { account, id: p.id, approval: signFor(who(account, 'Dana'), p) });
      }
    });
    // Mara also prepares payments for the company you play, and waits for you to approve them.
    every(15_000, async () => {
      if ((await call(PORTS.bankB, `/open?account=${encodeURIComponent(YOU)}`)).length >= 3) return;
      const p = honest(YOU, Date.now(), true);
      await post(PORTS.bankB, '/payments', { payment: p }); await post(PORTS.bankB, '/approve', { account: YOU, id: p.id, approval: signFor(who(YOU, 'Mara'), p) });
    });
  },
};
name.startsWith('bank') ? services.bank(name) : services[name]();

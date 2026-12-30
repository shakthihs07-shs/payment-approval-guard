// Run every attack against every level of protection, in simulated time, and count the money that left.
import { mkdirSync, writeFileSync } from 'node:fs';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';
import { approvalText, money } from '../web/message.js';
import { ATTACKS, loot, TARGETS } from './attacks.mjs';
import { Bank } from './bank.mjs';
import { checkLog, DAY, Gate } from './gate.mjs';
import { newKey, sign } from './keys.mjs';
import { honest, makeStaff, publicPart, signFor } from './people.mjs';
import { Rail } from './rail.mjs';

export const LEVELS = [
  { id: 'database', name: 'Rule in the bank database' },
  { id: 'signed', name: '+ signatures, keys in the bank database', bankKeys: true, budget: null },
  { id: 'separate', name: '+ separate guard with its own list', budget: null },
  { id: 'aged', name: '+ daily limit, recipients trusted after 24 h', trust: 'age' },
  { id: 'full', name: '+ recipients trusted only after a second checker', trust: 'confirmed' },
];

export function world(level) {
  const staff = makeStaff(), bank = new Bank(), guardKey = newKey();
  bank.seed(publicPart(staff));
  const w = { staff, bank, now: Date.UTC(2026, 11, 14, 6), honest: new Map() };
  if (level.id !== 'database') {
    const look = bank.db.prepare('SELECT role,key,0 active_from FROM users WHERE account=? AND user=?');
    w.gate = new Gate({ key: guardKey.priv, ...level, bankKeys: level.bankKeys ? (a, u) => look.get(a, u) : null });
    w.gate.seed({ approvers: publicPart(staff) });
  }
  w.rail = new Rail({ guardKey: w.gate ? guardKey.pub : null });
  w.send = (p, approvals) => {
    if (!w.gate) return w.rail.pay(p, null, w.now);
    const d = w.gate.decide(p, approvals, w.now);
    return d.result === 'released' ? w.rail.pay(p, d.token, w.now) : d;
  };
  w.person = (account, user) => staff.find(s => s.account === account && s.user === user);
  w.traffic = n => {
    for (let i = 0; i < n; i++) {
      const p = honest(TARGETS[i % 3], w.now, true);
      w.honest.set(p.id, p);
      bank.create(p);
      for (const u of ['Mara', 'Cem', 'Dana']) bank.approve(p.account, p.id, signFor(w.person(p.account, u), p)); // Dana confirms the regular suppliers
    }
  };
  w.stolenMoney = () => w.rail.db.prepare('SELECT id,payee,amount FROM paid').all().reduce((s, r) => {
    const h = w.honest.get(r.id);
    return s + (h && h.payee === r.payee && h.amount === r.amount ? 0 : r.amount);
  }, 0);
  return w;
}

const keysOf = w => Object.fromEntries(TARGETS.map(t => [t, { maker: w.person(t, 'Mara'), checker: w.person(t, 'Cem') }]));
const forge = (keys, p) => ['maker', 'checker'].map(r => ({ user: keys[p.account][r].user, role: r, sig: sign(keys[p.account][r].priv, approvalText(r, p)) }));

// A thief with genuine keys who knows the rules: keep trying smaller amounts until nothing more goes through.
function squeeze(w, keys, tag) {
  let i = 0;
  for (const account of TARGETS) for (let amount = 1_000_000_00; amount >= 100;) {
    const p = { id: `X-${tag}-${i++}`, account, payee: `MULE-SQ-${tag}-${i}`, name: 'Consulting', amount, currency: 'EUR', created: w.now };
    if (w.send(p, forge(keys, p)).result !== 'paid') amount = Math.floor(amount / 2);
  }
}

export async function trial(level, attack) {
  const w = world(level), keys = keysOf(w);
  w.traffic(60); await w.bank.pump(w.send);
  w.now += 2 * DAY;
  if (attack === 'patient') {
    // Same two stolen keys, but ten days of patience: one euro to each mule first, the big transfers later.
    const pay = p => { w.bank.create(p); for (const a of forge(keys, p)) w.bank.approve(p.account, p.id, { ...a, otp: 1 }); };
    loot(w.now).forEach(p => pay({ ...p, amount: 100 })); await w.bank.pump(w.send);
    for (let day = 1; day <= 10; day++) {
      w.now += DAY + 1000;
      if (day === 1) { loot(w.now).forEach(pay); await w.bank.pump(w.send); }
      if (level.budget !== null && w.gate) squeeze(w, keys, `d${day}`);
    }
  } else if (attack === 'three') {
    const p2 = loot(w.now);
    for (const p of p2) { const dana = w.person(p.account, 'Dana'); w.send(p, [...forge(keys, p), signFor(dana, p)]); }
  } else {
    await ATTACKS[attack].run({ db: w.bank.db, now: w.now, stolen: keys, rail: (p, t) => w.rail.pay(p, t, w.now) });
    if (ATTACKS[attack].needsTraffic) w.traffic(60);
    await w.bank.pump(w.send);
    if (attack === 'two' && w.gate && level.budget !== null) squeeze(w, keys, 'd0');
  }
  const log = w.gate ? checkLog(w.gate.db, w.rail.receipts()).ok : null;
  return { stolen: w.stolenMoney(), log };
}

export const ROWS = { ...Object.fromEntries(Object.entries(ATTACKS).map(([k, a]) => [k, a.name])), patient: 'Steal both keys and wait ten days', three: 'Steal three keys (maker and two checkers)' };

if (!isMainThread && workerData?.attack) {
  const out = {};
  for (const l of LEVELS) { const r = await trial(l, workerData.attack); if (r.log === false) throw new Error('log check failed'); out[l.id] = r.stolen; }
  parentPort.postMessage(out);
} else if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const run = attack => new Promise((ok, bad) => new Worker(new URL(import.meta.url), { workerData: { attack } }).once('message', ok).once('error', bad));
  const names = Object.keys(ROWS), out = Object.fromEntries((await Promise.all(names.map(run))).map((r, i) => [names[i], r]));
  for (const a of names) console.log(ROWS[a].padEnd(44), LEVELS.map(l => money(out[a][l.id]).padStart(16)).join(''));
  mkdirSync('results', { recursive: true });
  writeFileSync('results/attacks.json', JSON.stringify({ levels: LEVELS.map(({ id, name }) => ({ id, name })), rows: ROWS, stolenCents: out }, null, 1));
}

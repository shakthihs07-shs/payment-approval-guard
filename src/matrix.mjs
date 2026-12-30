// Run every attack against every level of protection, in simulated time, and count the money that left.
import { mkdirSync, writeFileSync } from 'node:fs';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';
import { approvalText, money } from '../web/message.js';
import { ATTACKS, loot, TARGETS } from './attacks.mjs';
import { Bank } from './bank.mjs';
import { checkLog, combine, DAY, Gate } from './gate.mjs';
import { newKey, sign } from './keys.mjs';
import { honest, makeStaff, publicPart, signFor } from './people.mjs';
import { Rail } from './rail.mjs';

export const LEVELS = [
  { id: 'database', name: 'Rule in the bank database' },
  { id: 'signed', name: '+ signatures, keys in the bank database', bankKeys: true, budget: null },
  { id: 'separate', name: '+ separate guard with its own list', budget: null },
  { id: 'aged', name: '+ daily limit, recipients trusted after 24 h', trust: 'age' },
  { id: 'full', name: '+ recipients trusted only after a second checker', trust: 'confirmed' },
  { id: 'three', name: '+ three guards, two must agree', trust: 'confirmed', guards: 3, need: 2 },
];

export function world(level) {
  const staff = makeStaff(), bank = new Bank(), { guards = 1, need = 1 } = level;
  const guardKeys = Array.from({ length: guards }, newKey);
  bank.seed(publicPart(staff));
  const w = { staff, bank, now: Date.UTC(2026, 11, 14, 6), honest: new Map() };
  if (level.id !== 'database') {
    const look = bank.db.prepare('SELECT role,key,0 active_from FROM users WHERE account=? AND user=?');
    w.gates = guardKeys.map(k => new Gate({ key: k.priv, ...level, bankKeys: level.bankKeys ? (a, u) => look.get(a, u) : null }));
    for (const g of w.gates) g.seed({ approvers: publicPart(staff) });
    w.guardKey = guardKeys[0].priv;
  }
  w.rail = new Rail({ guardKeys: w.gates ? guardKeys.map(k => k.pub) : [], need });
  // `ask` lets an attacker who controls the bank choose which guards see a payment.
  w.send = (p, approvals, ask = () => true) => {
    if (!w.gates) return w.rail.pay(p, null, w.now);
    const d = combine(w.gates.map((g, i) => ask(i) ? g.decide(p, approvals, w.now) : null), need);
    return d.result === 'released' ? w.rail.pay(p, d.tokens, w.now) : d;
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
  // With three guards the best plan is to show each payment to only two of them, so every guard's limit is used in full.
  let i = 0;
  const three = w.gates?.length === 3;
  for (const account of TARGETS) for (const out of three ? [0, 1, 2] : [null]) {
    let left = three ? w.gates[0].budget / 2 : Infinity;
    for (let amount = three ? left : 1_000_000_00; amount >= 100 && left >= 100;) {
      const p = { id: `X-${tag}-${i++}`, account, payee: `MULE-SQ-${tag}-${i}`, name: 'Consulting', amount, currency: 'EUR', created: w.now };
      if (w.send(p, forge(keys, p), g => g !== out).result === 'paid') { left -= amount; amount = Math.min(amount, left); } else amount = Math.floor(amount / 2);
    }
  }
}

export async function trial(level, attack) {
  const w = world(level), keys = keysOf(w);
  w.traffic(60); await w.bank.pump(w.send);
  w.now += 2 * DAY;
  if (attack === 'patient') {
    // Same two stolen keys, but ten days of patience: one euro to each mule first, the big transfers later.
    const pay = p => { w.bank.create(p); for (const a of forge(keys, p)) w.bank.approve(p.account, p.id, { ...a, otp: 1 }); };
    if (!(level.guards > 1)) { loot(w.now).forEach(p => pay({ ...p, amount: 100 })); await w.bank.pump(w.send); } // useless against the last level
    for (let day = 1; day <= 10; day++) {
      w.now += DAY + 1000;
      if (day === 1 && !(level.guards > 1)) { loot(w.now).forEach(pay); await w.bank.pump(w.send); }
      if (level.budget !== null && w.gates) squeeze(w, keys, `d${day}`);
    }
  } else if (attack === 'three') {
    const p2 = loot(w.now);
    for (const p of p2) { const dana = w.person(p.account, 'Dana'); w.send(p, [...forge(keys, p), signFor(dana, p)]); }
  } else {
    if (attack === 'two' && level.guards > 1) squeeze(w, keys, 'd0'); // the careful thief goes first, before the noise
    await ATTACKS[attack].run({ db: w.bank.db, now: w.now, stolen: keys, guardKey: w.guardKey, rail: (p, t) => w.rail.pay(p, t, w.now) });
    if (ATTACKS[attack].needsTraffic) w.traffic(60);
    await w.bank.pump(w.send);
    if (attack === 'two' && w.gates && level.budget !== null && !(level.guards > 1)) squeeze(w, keys, 'd0');
  }
  const log = w.gates ? w.gates.every((g, i) => checkLog(g.db, w.rail.receipts(i)).ok) : null;
  return { stolen: w.stolenMoney(), log };
}

export const ROWS = { ...Object.fromEntries(Object.entries(ATTACKS).map(([k, a]) => [k, a.name])), patient: 'Steal both keys and wait ten days', three: 'Steal three keys (maker and two checkers)' };

if (!isMainThread && workerData?.attack) {
  const out = {};
  for (const l of LEVELS) { const r = await trial(l, workerData.attack); // A guard that was taken over leaves receipts that are not in its log, so the theft shows up in the check.
    if (r.log === false && !(workerData.attack === 'guard' && r.stolen)) throw new Error('log check failed'); out[l.id] = r.stolen; }
  parentPort.postMessage(out);
} else if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const run = attack => new Promise((ok, bad) => new Worker(new URL(import.meta.url), { workerData: { attack } }).once('message', ok).once('error', bad));
  const names = Object.keys(ROWS), out = Object.fromEntries((await Promise.all(names.map(run))).map((r, i) => [names[i], r]));
  for (const a of names) console.log(ROWS[a].padEnd(44), LEVELS.map(l => money(out[a][l.id]).padStart(16)).join(''));
  mkdirSync('results', { recursive: true });
  writeFileSync('results/attacks.json', JSON.stringify({ levels: LEVELS.map(({ id, name }) => ({ id, name })), rows: ROWS, stolenCents: out }, null, 1));
}

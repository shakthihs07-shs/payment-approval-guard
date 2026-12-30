// One million invented honest payments with real signatures, plus the attack from the real case in the middle.
// Questions: does the guard keep up, does it stop honest payments, and what does the daily limit cost people?
import { mkdirSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { checkLog, DAY, Gate } from './gate.mjs';
import { newKey, sha256 } from './keys.mjs';
import { signFor } from './people.mjs';

const COMPANIES = 2000, DAYS = 30, T0 = Date.UTC(2026, 10, 15), BUDGETS = [1_000_000, 2_500_000, 10_000_000];
const random = seed => { let a = parseInt(sha256(seed).slice(0, 8), 16); return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 2 ** 32; }; };

if (!isMainThread) {
  const { from, step, per } = workerData, out = { main: 0, ms: 0, attacks: 0, attacksReleased: 0, log: true, budgets: BUDGETS.map(b => ({ budget: b, honest: 0, held: 0, blocked: 0 })) };
  for (let c = from; c < COMPANIES; c += step) {
    const account = `Company ${c}`, r = random(account), staff = [['Mara', 'maker'], ['Cem', 'checker'], ['Dana', 'checker']].map(([user, role]) => ({ account, user, role, ...newKey() }));
    const [m, k, d] = staff, thief = { ...newKey() }, size = 0.3 + 2 * r() ** 2;
    const gates = BUDGETS.map((budget, i) => i === 1 || c % 5 === 0 ? new Gate({ key: newKey().priv, budget }) : null); // the other limits are measured on every fifth company
    for (const g of gates) g?.seed({ approvers: staff.map(s => ({ ...s, key: s.pub })) });
    for (let i = 0; i < per; i++) {
      const at = T0 + Math.floor((i + r()) / per * DAYS * DAY), fresh = r() < 0.05;
      const p = { id: `P${i}`, account, payee: fresh ? `NEW-${i}` : `S-${Math.floor(r() ** 1.5 * 40)}`, name: 'Supplier', amount: Math.round((5_000 + r() ** 3 * 800_000) * size), currency: 'EUR', created: at };
      const sigs = [signFor(m, p), signFor(k, p)]; let dana;
      gates.forEach((g, j) => {
        if (!g) return;
        const t = performance.now(), res = g.decide(p, sigs, at).result, b = out.budgets[j];
        if (j === 1) { out.ms += performance.now() - t; out.main++; }
        b.honest++;
        if (res === 'held') { b.held++; dana ??= signFor(d, p); if (g.decide(p, [...sigs, dana], at + 1).result !== 'released') b.blocked++; } else if (res !== 'released') b.blocked++;
      });
      if (c < 3 && i === per >> 1) for (let x = 0; x < 371; x++) { // 3 x 371 = 1,113 forged transfers
        const q = { ...p, id: `X${x}`, payee: `MULE-${x}`, amount: 898_472 };
        out.attacks++; if (gates[1].decide(q, [signFor({ ...m, priv: thief.priv }, q), signFor({ ...k, priv: thief.priv }, q)], at).result !== 'blocked') out.attacksReleased++;
      }
    }
    out.log &&= checkLog(gates[1].db, []).ok;
    for (const g of gates) g?.db.close();
  }
  parentPort.postMessage(out);
} else {
  const total = Number(process.argv[2] ?? 1_000_000), n = Math.max(1, Math.min(10, availableParallelism() - 2)), start = Date.now();
  const parts = await Promise.all(Array.from({ length: n }, (_, from) => new Promise((ok, bad) => new Worker(new URL(import.meta.url), { workerData: { from, step: n, per: Math.round(total / COMPANIES) }, argv: [] }).once('message', ok).once('error', bad))));
  const sum = f => parts.reduce((s, p) => s + f(p), 0);
  const r = { honestPayments: sum(p => p.main), companies: COMPANIES, days: DAYS, seconds: Math.round((Date.now() - start) / 1000), workers: n, msPerDecision: +(sum(p => p.ms) / sum(p => p.main)).toFixed(3),
    forged: sum(p => p.attacks), forgedReleased: sum(p => p.attacksReleased), logsOk: parts.every(p => p.log),
    limits: BUDGETS.map((budget, j) => { const h = sum(p => p.budgets[j].honest), held = sum(p => p.budgets[j].held); return { euros: budget / 100, payments: h, secondChecker: held, share: +(held / h * 100).toFixed(2), wronglyBlocked: sum(p => p.budgets[j].blocked) }; }) };
  console.log(r); mkdirSync('results', { recursive: true });
  if (total >= 1_000_000) writeFileSync('results/million.json', JSON.stringify(r, null, 1));
}

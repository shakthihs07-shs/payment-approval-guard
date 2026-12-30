import assert from 'node:assert/strict';
import { test } from 'node:test';
import { enrolText } from '../web/message.js';
import { checkLog, combine, DAY, Gate } from '../src/gate.mjs';
import { newKey, sign } from '../src/keys.mjs';
import { signFor } from '../src/people.mjs';
import { Rail } from '../src/rail.mjs';

const now = Date.UTC(2026, 11, 20), A = 'Firma';
const person = (user, role) => ({ account: A, user, role, ...newKey() });
function setup(opts = {}) {
  const guard = newKey(), m = person('Mara', 'maker'), c = person('Cem', 'checker'), d = person('Dana', 'checker');
  const o1 = { user: 'O1', ...newKey() }, o2 = { user: 'O2', ...newKey() };
  const gate = new Gate({ key: guard.priv, ...opts });
  gate.seed({ officers: [o1, o2].map(o => ({ user: o.user, key: o.pub })), approvers: [m, c, d].map(p => ({ ...p, key: p.pub })) });
  return { gate, rail: new Rail({ guardKeys: [guard.pub] }), m, c, d, o1, o2 };
}
const one = r => [{ guard: 0, ...r.token }];
let n = 0;
const pay = (over = {}) => ({ id: `P${++n}`, account: A, payee: 'DE-1', name: 'Supplier', amount: 1000, currency: 'EUR', created: now, ...over });

test('two genuine signatures release the payment and the rail pays it once', () => {
  const { gate, rail, m, c } = setup(), p = pay();
  const r = gate.decide(p, [signFor(m, p), signFor(c, p)], now);
  assert.equal(r.result, 'released');
  assert.deepEqual(rail.pay(p, one(r), now), { result: 'paid' });
  const again = gate.decide(p, [signFor(m, p), signFor(c, p)], now);
  assert.equal(rail.pay(p, one(again), now).repeat, true);
  assert.equal(rail.db.prepare('SELECT count(*) n FROM paid').get().n, 1);
});
test('changing any field after signing blocks the payment', () => {
  const { gate, m, c } = setup();
  for (const change of [{ id: 'other' }, { payee: 'MULE' }, { name: 'x' }, { amount: 1001 }, { created: now - 1 }]) {
    const p = pay(), sigs = [signFor(m, p), signFor(c, p)];
    assert.equal(gate.decide({ ...p, ...change }, sigs, now).result, 'blocked', JSON.stringify(change));
  }
});
test('one person cannot be both, and a role cannot be claimed', () => {
  const { gate, m, c } = setup(), p = pay();
  assert.equal(gate.decide(p, [signFor(m, p)], now).reason, 'second signature is missing');
  assert.equal(gate.decide(p, [signFor(c, p), signFor({ ...c, role: 'maker' }, p)], now).result, 'blocked');
  assert.equal(gate.decide(p, [signFor(m, p), { ...signFor(m, p), role: 'checker' }], now).result, 'blocked');
});
test('a payment number cannot be used for a different payment', () => {
  const { gate, m, c } = setup(), p = pay(), q = { ...p, amount: 5 };
  gate.decide(p, [signFor(m, p), signFor(c, p)], now);
  assert.equal(gate.decide(q, [signFor(m, q), signFor(c, q)], now).reason, 'payment number was already used');
});
test('broken input is blocked and never throws', () => {
  const { gate, m, c } = setup(), p = pay();
  for (const bad of [null, {}, 'x', [], { ...p, amount: -1 }, { ...p, amount: 1.5 }, { ...p, amount: '10' }, { ...p, payee: 'a\nb' }, { ...p, currency: 'USD' }]) assert.equal(gate.decide(bad, [], now).result, 'blocked');
  for (const sigs of [null, 'x', [null], [{}], [{ user: 'Mara', role: 'maker', sig: 5 }], [{ user: 'Mara', role: 'maker', sig: '%%' }]]) assert.equal(gate.decide(p, sigs, now).result, 'blocked');
  assert.equal(gate.decide(p, [signFor(m, p), signFor(c, p)], now + 8 * DAY).reason, 'approval is too old');
});
test('unconfirmed recipients share one daily limit; a second checker lifts it', () => {
  const { gate, m, c, d } = setup({ budget: 2500 });
  const go = (p, ...who) => gate.decide(p, who.map(w => signFor(w, p)), now).result;
  assert.equal(go(pay({ payee: 'N1' }), m, c), 'released');
  assert.equal(go(pay({ payee: 'N2' }), m, c), 'released');
  const p = pay({ payee: 'N3' });
  assert.equal(go(p, m, c), 'held');
  assert.equal(go(p, m, c, d), 'released');
  assert.equal(go(pay({ payee: 'N3', amount: 9e6 }), m, c), 'released'); // confirmed from now on
  assert.equal(go(pay({ payee: 'N1' }), m, c), 'held'); // paid before, but never confirmed
});
test('a new approver needs two officers and the waiting period', () => {
  const { gate, m, o1, o2 } = setup(), e = person('Eva', 'checker'), r = { account: A, user: 'Eva', role: 'checker', key: e.pub };
  const s = o => ({ user: o.user, sig: sign(o.priv, enrolText(r)) });
  assert.equal(gate.enrol(r, [s(o1)], now).ok, false);
  assert.equal(gate.enrol(r, [s(o1), s(o1)], now).ok, false);
  assert.equal(gate.enrol({ ...r, role: 'maker' }, [s(o1), s(o2)], now).ok, false);
  assert.equal(gate.enrol(r, [s(o1), s(o2)], now).ok, true);
  const p = pay();
  assert.equal(gate.decide(p, [signFor(m, p), signFor(e, p)], now).reason, 'approver is still in the waiting period');
  assert.equal(gate.decide(p, [signFor(m, p), signFor(e, p)], now + DAY).result, 'released');
  assert.equal(gate.enrol({ ...r, user: 'Eva2' }, [], now).ok, false);
});
test('the rail refuses a missing, forged or reused release', () => {
  const { gate, rail, m, c } = setup(), p = pay(), [token] = one(gate.decide(p, [signFor(m, p), signFor(c, p)], now));
  assert.equal(rail.pay(p, null, now).result, 'blocked');
  assert.equal(rail.pay(p, [{ ...token, sig: sign(newKey().priv, 'x') }], now).result, 'blocked');
  assert.equal(rail.pay({ ...p, payee: 'MULE' }, [token], now).result, 'blocked');
});
test('changing, removing or rebuilding the log is noticed', () => {
  for (const attack of ['change', 'remove', 'cut end', 'rebuild']) {
    const { gate, rail, m, c } = setup();
    for (let i = 0; i < 3; i++) { const p = pay(); rail.pay(p, one(gate.decide(p, [signFor(m, p), signFor(c, p)], now)), now); }
    assert.equal(checkLog(gate.db, rail.receipts()).ok, true);
    if (attack === 'change') gate.db.exec("UPDATE log SET data='{}' WHERE seq=2");
    if (attack === 'remove') gate.db.exec('DELETE FROM log WHERE seq=2');
    if (attack === 'cut end') gate.db.exec('DELETE FROM log WHERE seq=3');
    if (attack === 'rebuild') { gate.db.exec('DELETE FROM log'); gate.seq = 0; gate.head = '0'.repeat(64); for (let i = 0; i < 3; i++) gate.record('released', { fake: i }, now); }
    assert.equal(checkLog(gate.db, rail.receipts()).ok, false, attack);
  }
});
test('role changes at the bank are visible', () => {
  const { gate } = setup();
  assert.deepEqual(gate.drift([{ account: A, user: 'Mara', role: 'maker' }]), []);
  assert.equal(gate.drift([{ account: A, user: 'TMPX', role: 'checker' }, { account: A, user: 'Mara', role: 'checker' }]).length, 2);
});
test('two of three guards must agree, and one signature does not count twice', () => {
  const p = pay(), staff = [person('Mara', 'maker'), person('Cem', 'checker')], keys = [newKey(), newKey(), newKey()];
  const gates = keys.map(k => { const g = new Gate({ key: k.priv }); g.seed({ approvers: staff.map(s => ({ ...s, key: s.pub })) }); return g; });
  const rail = new Rail({ guardKeys: keys.map(k => k.pub), need: 2 }), sigs = staff.map(s => signFor(s, p)), [a, b] = gates.map(g => g.decide(p, sigs, now));
  const t = (guard, r) => ({ guard, ...r.token });
  assert.equal(rail.pay(p, [t(0, a)], now).result, 'blocked');
  assert.equal(rail.pay(p, [t(0, a), t(0, a), t(1, a), t(7, a)], now).result, 'blocked');
  assert.equal(rail.pay(p, [t(0, a), t(1, b)], now).result, 'paid');
});
test('combining the answers of three guards', () => {
  const yes = { result: 'released', token: {} }, no = { result: 'blocked', reason: 'x' }, wait = { result: 'held', reason: 'y' };
  assert.equal(combine([yes, yes, null], 2).result, 'released'); // one guard down: business goes on
  assert.equal(combine([yes, null, null], 2).result, 'retry');   // two down: nothing moves
  assert.equal(combine([yes, no, no], 2).result, 'blocked');
  assert.equal(combine([yes, wait, wait], 2).result, 'held');
  assert.equal(combine([yes, no, null], 2).result, 'retry');
});

// Runs every attack against the running application and fails if the guard lets money out that it should stop.
import { call, PORTS } from './http.mjs';
import { money } from '../web/message.js';
const C = PORTS.control, wait = s => new Promise(r => setTimeout(r, s * 1000)), state = () => call(C, '/state');
let bad = 0;
const expect = (ok, text) => { console.log(ok ? 'ok  ' : 'FAIL', text); if (!ok) bad++; };
// Wait until the attack has an alarm, both queues are empty and no more money moves (at most 20 seconds).
async function settled() {
  for (let i = 0, last = -1, calm = 0; i < 40 && calm < 3; i++) {
    await wait(0.5); const { attack: t, banks } = await state();
    calm = t.alarm && t.stolenA > 0 && t.stolenA === last && (banks.b.status.waiting ?? 0) <= 8 ? calm + 1 : 0; last = t.stolenA;
  }
}
await call(C, '/repair', {});
for (const a of (await state()).attacks) {
  await call(C, '/attack', { id: a.id }); await settled();
  const { attack: t } = await state(), limit = a.id === 'two' ? 11_250_000 : 0;
  expect(t.stolenA > 0 && t.stolenB <= limit && t.alarm, `${a.name}: ${money(t.stolenA)} / ${money(t.stolenB)}, alarm ${t.alarm ? `after ${t.alarm.after} ms` : 'none'}`);
  await call(C, '/repair', {}); await wait(1);
}
await wait(5);
await call(C, '/guard', { n: 1, on: false }); await wait(2);
const one = await state(); await wait(4); const on = await state();
expect(!on.guards[1].up && on.banks.b.n > one.banks.b.n, 'one guard off: payments continue');
await call(C, '/guard', { n: 2, on: false }); await wait(2);
const off = await state(); await wait(4); const still = await state();
expect(still.guards.filter(g => g.up).length === 1 && still.banks.b.n === off.banks.b.n && still.banks.a.n > off.banks.a.n, 'two guards off: the guarded bank pays nothing');
for (const n of [1, 2]) await call(C, '/guard', { n, on: true }); await wait(6);
const back = await state();
expect(back.guards.every(g => g.up) && back.banks.b.n > still.banks.b.n + 3, `guards on again: ${back.banks.b.n - still.banks.b.n} waiting payments followed`);
for (const [i, log] of (await call(C, '/check')).entries()) expect(log.ok, `log of guard ${i + 1}: ${log.ok ? `${log.entries} entries` : log.reason}`);
await wait(4); const end = await state(), open = Math.abs(end.banks.a.honest - end.banks.b.honest);
console.log('honest money', money(end.banks.a.honest), money(end.banks.b.honest), 'statuses', JSON.stringify(end.banks.b.status), 'difference', money(open));
process.exit(bad ? 1 : 0);

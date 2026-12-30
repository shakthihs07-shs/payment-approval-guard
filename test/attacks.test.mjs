import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ATTACKS } from '../src/attacks.mjs';
import { LEVELS, trial, world } from '../src/matrix.mjs';

const [database] = LEVELS, full = LEVELS.at(-1);
for (const a of Object.keys(ATTACKS)) test(`${a}: works on the plain bank, not on the guarded one`, async () => {
  assert.ok((await trial(database, a)).stolen > 0);
  const r = await trial(full, a);
  assert.ok(r.stolen <= (a === 'two' ? 11_250_000 : 0), `stolen ${r.stolen}`);
  assert.equal(r.log, true);
});
test('honest payments all go through the guard', async () => {
  const w = world(full); w.traffic(50); await w.bank.pump(w.send);
  assert.equal(w.rail.db.prepare('SELECT count(*) n FROM paid').get().n, 50);
  assert.equal(w.stolenMoney(), 0);
});

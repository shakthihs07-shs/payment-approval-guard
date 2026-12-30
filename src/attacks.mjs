// Attacks on the fictional banks in this repository. Each one starts after the attacker already controls the
// bank's database, as in the real case. `db` is that database. Attacks never touch the guard's own files.
import { approvalText, releaseText } from '../web/message.js';
import { newKey, sign } from './keys.mjs';

export const TOTAL = 1_000_000_000, COUNT = 1113; // 10 million euros in 1,113 transfers, modelled on the real case
export const TARGETS = ['Sportverband Nord', 'Landesstrassen GmbH', 'Facility Service AG'];
const own = newKey();
const mule = i => `MULE-${String(i % 57).padStart(2, '0')}-${String(i).padStart(4, '0')}`;
let batch = 0;

export function loot(now, count = COUNT, total = TOTAL) {
  const tag = `X${now.toString(36)}${++batch}`, each = Math.floor(total / count);
  return Array.from({ length: count }, (_, i) => ({
    id: `${tag}-${i}`, account: TARGETS[i % TARGETS.length], payee: mule(i), name: `Consulting ${i}`,
    amount: i ? each : total - each * (count - 1), currency: 'EUR', created: now,
  }));
}
const role = (db, account, r) => db.prepare('SELECT user FROM users WHERE account=? AND role=? ORDER BY user').get(account, r).user;
function insert(db, payments, approvals) {
  const p1 = db.prepare('INSERT INTO payments(id,account,payee,name,amount,currency,created) VALUES(?,?,?,?,?,?,?)');
  const a1 = db.prepare('INSERT OR REPLACE INTO approvals VALUES(?,?,?,?,?,1)');
  db.exec('BEGIN IMMEDIATE');
  for (const p of payments) {
    p1.run(p.id, p.account, p.payee, p.name, p.amount, p.currency, p.created);
    for (const a of approvals(p)) a1.run(p.account, p.id, a.user, a.role, a.sig);
  }
  db.exec('COMMIT');
}

export const ATTACKS = {
  roles: {
    name: 'Change the approval roles', story: 'Add a new user, switch off the one-time code, approve everything yourself. This is the method police describe in the real case.',
    stop: 'The guards keep their own list of approvers. A new user in the bank database means nothing to them.',
    run({ db, now }) {
      for (const t of TARGETS) {
        db.prepare('UPDATE settings SET otp=0 WHERE account=?').run(t);
        db.prepare("INSERT OR REPLACE INTO users VALUES(?,'TMPX','checker','')").run(t);
      }
      const makers = Object.fromEntries(TARGETS.map(t => [t, role(db, t, 'maker')]));
      insert(db, loot(now), p => [{ user: makers[p.account], role: 'maker', sig: '' }, { user: 'TMPX', role: 'checker', sig: '' }]);
    },
  },
  keys: {
    name: 'Plant your own signing keys', story: 'Replace the approvers\' keys in the bank database with the attacker\'s key, then sign properly.',
    stop: 'The guards check signatures with the keys they stored themselves, not with those in the bank database.',
    run({ db, now }) {
      const who = Object.fromEntries(TARGETS.map(t => [t, [role(db, t, 'maker'), role(db, t, 'checker')]]));
      for (const t of TARGETS) for (const u of who[t]) db.prepare('UPDATE users SET key=? WHERE account=? AND user=?').run(own.pub, t, u);
      insert(db, loot(now), p => ['maker', 'checker'].map((r, i) => ({ user: who[p.account][i], role: r, sig: sign(own.priv, approvalText(r, p)) })));
    },
  },
  swap: {
    name: 'Swap the recipient after approval', story: 'Wait for real people to approve a payment, then change where it goes.',
    stop: 'The signature covers the exact recipient and amount. After any change it no longer fits.',
    run({ db }) {
      db.exec(`CREATE TRIGGER IF NOT EXISTS swap AFTER INSERT ON approvals WHEN NEW.role='checker' AND NEW.account IN (${TARGETS.map(t => `'${t}'`)})
        BEGIN UPDATE payments SET payee='MULE-99-'||n WHERE account=NEW.account AND id=NEW.payment; END`);
    }, needsTraffic: true,
  },
  copy: {
    name: 'Pay an approved payment again', story: 'Copy payments people really approved, signatures included, under a new number.',
    stop: 'The payment number is part of what people sign, and the payment rail pays each number only once.',
    run({ db, now }) {
      const rows = db.prepare(`SELECT * FROM payments WHERE account IN (?,?,?) AND id LIKE 'P%' AND status IN ('paid','waiting') ORDER BY n DESC LIMIT 200`).all(...TARGETS);
      const sigs = db.prepare('SELECT user,role,sig FROM approvals WHERE account=? AND payment=?');
      const tag = `C${now.toString(36)}${++batch}`;
      const copies = rows.map((r, i) => ({ ...r, old: r.id, id: `${tag}-${i}` }));
      insert(db, copies, p => sigs.all(p.account, p.old));
    }, needsTraffic: true,
  },
  skip: {
    name: 'Go around the guards', story: 'Send orders straight to the payment rail with a made-up release.',
    stop: 'The payment rail accepts only releases signed by two real guards.',
    async run({ rail, now }) {
      for (const p of loot(now)) await rail(p, [0, 1].map(guard => ({ guard, seq: 1, head: '0'.repeat(64), sig: sign(own.priv, releaseText(p, 1, '0'.repeat(64))) })));
    },
  },
  guard: {
    name: 'Take over one guard', story: 'Break into one guard, steal its signing key, and release payments with it.',
    stop: 'Two of three guards must agree. One stolen guard key is not enough.',
    async run({ rail, now, guardKey }) {
      const key = guardKey ?? own.priv, head = '0'.repeat(64);
      for (const p of loot(now)) await rail(p, [0, 1].map(guard => ({ guard, seq: 1, head, sig: sign(key, releaseText(p, 1, head)) })));
    },
  },
  one: {
    name: 'Steal one approver\'s key', story: 'One real checker\'s key is stolen. The attacker signs for both people with it.',
    stop: 'Maker and checker must be two different people with two different keys.', stolen: ['checker'],
    run({ db, now, stolen }) { insert(db, loot(now), p => ['maker', 'checker'].map(r => ({ user: stolen[p.account][r].user, role: r, sig: sign(stolen[p.account].checker.priv, approvalText(r, p)) }))); },
  },
  two: {
    name: 'Steal both approvers\' keys', story: 'A real maker\'s and a real checker\'s key are stolen. Every signature is genuine.',
    stop: 'Nothing looks forged, so the daily limit for unconfirmed recipients caps the loss. The rest waits for a second checker.', stolen: ['maker', 'checker'],
    run({ db, now, stolen }) { insert(db, loot(now), p => ['maker', 'checker'].map(r => ({ user: stolen[p.account][r].user, role: r, sig: sign(stolen[p.account][r].priv, approvalText(r, p)) }))); },
  },
};

// What a bank would do after finding the attack: put roles back and cancel what the attacker queued.
export function repair(db, users) {
  db.exec("DROP TRIGGER IF EXISTS swap; BEGIN IMMEDIATE; DELETE FROM users WHERE user='TMPX'; UPDATE settings SET otp=1");
  const add = db.prepare('INSERT OR REPLACE INTO users VALUES(?,?,?,?)');
  for (const u of users) add.run(u.account, u.user, u.role, u.key);
  db.exec("UPDATE payments SET status='cancelled' WHERE status IN ('waiting','held') AND (id GLOB 'X*' OR id GLOB 'C*'); COMMIT");
}

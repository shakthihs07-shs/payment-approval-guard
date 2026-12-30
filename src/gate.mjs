// The guard. Runs apart from the bank, keeps its own list of approvers, and signs a release only
// when the right people signed this exact payment. It never trusts what the bank says about roles.
import { DatabaseSync } from 'node:sqlite';
import { approvalText, enrolText, releaseText, FIELDS } from '../web/message.js';
import { readKey, sha256, sign, verify } from './keys.mjs';

export const DAY = 86_400_000;
const text = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v);
export const validPayment = p => !!p && text(p.id, 64) && text(p.account, 64) && text(p.payee, 64) && text(p.name, 140)
  && Number.isSafeInteger(p.amount) && p.amount > 0 && p.currency === 'EUR' && Number.isSafeInteger(p.created);

export class Gate {
  // budget: cents per account per day that may go to recipients nobody has confirmed (null = no limit)
  // trust: 'confirmed' = a recipient is trusted once a second checker signed; 'age' = trusted 24 h after its first payment
  // bankKeys: only for the experiment, look approver keys up in the bank's own database
  constructor({ file = ':memory:', key, budget = 2_500_000, trust = 'confirmed', cooldown = DAY, bankKeys = null }) {
    Object.assign(this, { key, budget, trust, cooldown, bankKeys });
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS approvers(account TEXT, user TEXT, role TEXT, key TEXT, active_from INT, PRIMARY KEY(account,user), UNIQUE(account,key));
      CREATE TABLE IF NOT EXISTS officers(user TEXT PRIMARY KEY, key TEXT UNIQUE);
      CREATE TABLE IF NOT EXISTS released(account TEXT, id TEXT, payee TEXT, amount INT, at INT, counted INT, confirmed INT, seq INT, PRIMARY KEY(account,id)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS by_payee ON released(account,payee,confirmed,at);
      CREATE INDEX IF NOT EXISTS by_budget ON released(account,at) WHERE counted>0;
      CREATE TABLE IF NOT EXISTS log(seq INTEGER PRIMARY KEY, at INT, kind TEXT, data TEXT, prev TEXT, hash TEXT);`);
    const q = s => this.db.prepare(s);
    this.q = {
      approver: q('SELECT role,key,active_from FROM approvers WHERE account=? AND user=?'),
      seen: q('SELECT l.seq,l.hash,l.data,r.confirmed FROM released r JOIN log l ON l.seq=r.seq WHERE r.account=? AND r.id=?'),
      confirmed: q('SELECT 1 x FROM released WHERE account=? AND payee=? AND confirmed=1 LIMIT 1'),
      aged: q('SELECT 1 x FROM released WHERE account=? AND payee=? AND confirmed IN (0,1) AND at<=? LIMIT 1'),
      spent: q('SELECT coalesce(sum(counted),0) n FROM released WHERE account=? AND at>? AND counted>0'),
      release: q('INSERT INTO released VALUES(?,?,?,?,?,?,?,?)'),
      last: q('SELECT seq,hash FROM log ORDER BY seq DESC LIMIT 1'),
      log: q('INSERT INTO log VALUES(?,?,?,?,?,?)'),
    };
    const last = this.q.last.get();
    this.seq = last?.seq ?? 0; this.head = last?.hash ?? '0'.repeat(64);
  }

  record(kind, data, now) {
    const body = JSON.stringify(data), seq = this.seq + 1;
    const hash = sha256(JSON.stringify([seq, now, kind, body, this.head]));
    this.q.log.run(seq, now, kind, body, this.head, hash);
    this.seq = seq; this.head = hash;
  }

  // Setup only: the first officers and approvers are entered before the bank goes live.
  seed({ officers = [], approvers = [] }) {
    for (const o of officers) this.db.prepare('INSERT INTO officers VALUES(?,?)').run(o.user, o.key);
    for (const a of approvers) this.db.prepare('INSERT INTO approvers VALUES(?,?,?,?,0)').run(a.account, a.user, a.role, a.key);
  }

  approver(account, user) {
    return this.bankKeys ? this.bankKeys(account, user) : this.q.approver.get(account, user);
  }

  decide(p, approvals, now = Date.now()) {
    if (!validPayment(p)) return { result: 'blocked', reason: 'not a valid payment' };
    const block = reason => {
      this.record('blocked', { id: p.id, account: p.account, payee: p.payee, amount: p.amount, reason }, now);
      return { result: 'blocked', reason };
    };
    if (p.created > now + 300_000 || p.created < now - 7 * DAY) return block('approval is too old');

    const makers = new Set(), checkers = new Set();
    let why = 'no signatures';
    for (const a of (Array.isArray(approvals) ? approvals : []).slice(0, 6)) {
      const known = text(a?.user, 64) && this.approver(p.account, a.user);
      if (!known) { why = 'signed by someone who is not an approver'; continue; }
      if (known.role !== a.role) { why = 'signed in a role this person does not have'; continue; }
      if (known.active_from > now) { why = 'approver is still in the waiting period'; continue; }
      if (typeof a.sig !== 'string' || !verify(known.key, approvalText(a.role, p), a.sig)) { why = 'signature does not match this payment'; continue; }
      if (a.role === 'maker') makers.add(a.user);
      if (a.role === 'checker') checkers.add(a.user);
    }
    if (!makers.size || !checkers.size) return block(why === 'no signatures' && (makers.size || checkers.size) ? 'second signature is missing' : why);

    // Same payment again, for example after a lost connection: repeat the old release. The rail pays each number once.
    const old = this.q.seen.get(p.account, p.id);
    if (old) {
      if (JSON.stringify(JSON.parse(old.data).payment) !== JSON.stringify(FIELDS.map(f => p[f]))) return block('payment number was already used');
      if (checkers.size >= 2 && !old.confirmed) this.db.prepare('UPDATE released SET confirmed=1,counted=0 WHERE account=? AND id=?').run(p.account, p.id);
      return { result: 'released', token: { seq: old.seq, head: old.hash, sig: sign(this.key, releaseText(p, old.seq, old.hash)) } };
    }

    const second = checkers.size >= 2;
    let counted = 0;
    if (this.budget !== null && !second) {
      const trusted = this.trust === 'age' ? this.q.aged.get(p.account, p.payee, now - DAY) : this.q.confirmed.get(p.account, p.payee);
      if (!trusted) counted = p.amount;
      if (counted && this.q.spent.get(p.account, now - DAY).n + counted > this.budget) {
        const reason = 'daily limit for unconfirmed recipients: a second checker must sign';
        this.record('held', { id: p.id, account: p.account, payee: p.payee, amount: p.amount, reason }, now);
        return { result: 'held', reason };
      }
    }
    this.db.exec('BEGIN IMMEDIATE');
    const before = [this.seq, this.head];
    try {
      this.q.release.run(p.account, p.id, p.payee, p.amount, now, counted, second ? 1 : 0, this.seq + 1);
      this.record('released', { payment: FIELDS.map(f => p[f]), by: [...makers, ...checkers] }, now);
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); [this.seq, this.head] = before; throw e; }
    return { result: 'released', token: { seq: this.seq, head: this.head, sig: sign(this.key, releaseText(p, this.seq, this.head)) } };
  }

  // A new approver needs two officers and then waits, so people have time to notice.
  enrol(r, officerSigs, now = Date.now()) {
    if (!(text(r?.account, 64) && text(r.user, 64) && ['maker', 'checker'].includes(r.role) && text(r.key, 200))) return { ok: false, reason: 'not a valid request' };
    try { readKey(r.key); } catch { return { ok: false, reason: 'not a valid key' }; }
    const yes = new Set();
    for (const s of (Array.isArray(officerSigs) ? officerSigs : []).slice(0, 6)) {
      const o = text(s?.user, 64) && this.db.prepare('SELECT key FROM officers WHERE user=?').get(s.user);
      if (o && typeof s.sig === 'string' && verify(o.key, enrolText(r), s.sig)) yes.add(s.user);
    }
    const info = { account: r.account, user: r.user, role: r.role };
    if (yes.size < 2) { this.record('enrol refused', info, now); return { ok: false, reason: 'two officers must sign' }; }
    try { this.db.prepare('INSERT INTO approvers VALUES(?,?,?,?,?)').run(r.account, r.user, r.role, r.key, now + this.cooldown); }
    catch { return { ok: false, reason: 'this person or key is already enrolled' }; }
    this.record('enrolled', { ...info, activeFrom: now + this.cooldown }, now);
    return { ok: true, activeFrom: now + this.cooldown };
  }

  // Compare the bank's role table with our own list. Returns what does not match.
  drift(bankRoles) {
    const own = new Map(this.db.prepare('SELECT account,user,role FROM approvers').all().map(a => [`${a.account} / ${a.user}`, a.role]));
    const out = [], theirs = new Set();
    for (const b of bankRoles) {
      const id = `${b.account} / ${b.user}`; theirs.add(id);
      if (!own.has(id)) out.push(`${id}: ${b.role} at the bank, unknown to the guard`);
      else if (own.get(id) !== b.role) out.push(`${id}: ${b.role} at the bank, ${own.get(id)} in the guard`);
    }
    return out;
  }
}

// Several guards, each with its own key, list and log. A payment needs `need` of them to agree.
// `answers` holds one entry per guard: its decision, or null when it cannot be reached.
export function combine(answers, need) {
  const tokens = answers.flatMap((a, guard) => a?.result === 'released' ? [{ guard, ...a.token }] : []);
  if (tokens.length >= need) return { result: 'released', tokens };
  if (answers.filter(Boolean).length < need) return { result: 'retry', reason: 'too few guards can be reached' };
  const no = answers.find(a => a?.result === 'held') ?? answers.find(a => a?.result === 'blocked');
  // One guard may be missing while another still says yes: wait for it instead of refusing the payment.
  return tokens.length && answers.includes(null) && no.result !== 'held' ? { result: 'retry', reason: 'waiting for another guard' } : { result: no.result, reason: no.reason };
}

// Recompute the whole log and compare it with what the payment rail received with each release.
export function checkLog(db, receipts) {
  let prev = '0'.repeat(64), n = 0;
  const heads = new Map();
  for (const r of db.prepare('SELECT * FROM log ORDER BY seq').iterate()) {
    n++;
    if (r.seq !== n) return { ok: false, reason: `entry ${n} is missing` };
    if (r.prev !== prev || r.hash !== sha256(JSON.stringify([r.seq, r.at, r.kind, r.data, r.prev]))) return { ok: false, reason: `entry ${n} was changed` };
    prev = r.hash; heads.set(r.seq, r.hash);
  }
  for (const r of receipts) if (heads.get(r.seq) !== r.head) return { ok: false, reason: `entry ${r.seq} does not match the receipt held by the payment rail` };
  return { ok: true, entries: n };
}

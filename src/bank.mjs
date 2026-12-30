// The fictional bank's payment platform. Like many real ones, it keeps the "two people must approve" rule
// in its own database. Both demo banks run exactly this code.
import { DatabaseSync } from 'node:sqlite';
import { validPayment } from './gate.mjs';

export class Bank {
  constructor(file = ':memory:') {
    this.db = new DatabaseSync(file, { timeout: 5000 });
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
      CREATE TABLE IF NOT EXISTS users(account TEXT, user TEXT, role TEXT, key TEXT, PRIMARY KEY(account,user));
      CREATE TABLE IF NOT EXISTS settings(account TEXT PRIMARY KEY, otp INT);
      CREATE TABLE IF NOT EXISTS payments(n INTEGER PRIMARY KEY, id TEXT, account TEXT, payee TEXT, name TEXT, amount INT, currency TEXT, created INT, status TEXT DEFAULT 'waiting', reason TEXT DEFAULT '', UNIQUE(account,id));
      CREATE INDEX IF NOT EXISTS by_status ON payments(status);
      CREATE TABLE IF NOT EXISTS approvals(account TEXT, payment TEXT, user TEXT, role TEXT, sig TEXT, otp INT, PRIMARY KEY(account,payment,user));`);
    // The bank's own rule: a maker and a different checker, both with that role in the users table, and a one-time code.
    this.ready = this.db.prepare(`SELECT p.* FROM payments p JOIN settings s ON s.account=p.account WHERE p.status='waiting'
      AND EXISTS(SELECT 1 FROM approvals a JOIN users u ON u.account=a.account AND u.user=a.user AND u.role=a.role WHERE a.account=p.account AND a.payment=p.id AND a.role='maker' AND (a.otp=1 OR s.otp=0))
      AND EXISTS(SELECT 1 FROM approvals a JOIN users u ON u.account=a.account AND u.user=a.user AND u.role=a.role WHERE a.account=p.account AND a.payment=p.id AND a.role='checker' AND (a.otp=1 OR s.otp=0))
      ORDER BY p.n LIMIT ?`);
    this.sigs = this.db.prepare('SELECT user,role,sig FROM approvals WHERE account=? AND payment=?');
    this.done = this.db.prepare('UPDATE payments SET status=?,reason=? WHERE n=?');
    this.addPayment = this.db.prepare('INSERT INTO payments(id,account,payee,name,amount,currency,created) VALUES(?,?,?,?,?,?,?)');
    this.addApproval = this.db.prepare('INSERT OR REPLACE INTO approvals VALUES(?,?,?,?,?,?)');
  }
  seed(users) {
    for (const u of users) {
      this.db.prepare('INSERT OR REPLACE INTO users VALUES(?,?,?,?)').run(u.account, u.user, u.role, u.key);
      this.db.prepare('INSERT OR IGNORE INTO settings VALUES(?,1)').run(u.account);
    }
  }
  create(p) {
    if (!validPayment(p)) throw new Error('not a valid payment');
    this.addPayment.run(p.id, p.account, p.payee, p.name, p.amount, p.currency, p.created);
  }
  approve(account, id, a) {
    this.addApproval.run(account, id, a.user, a.role, a.sig, a.otp ? 1 : 0);
    this.db.prepare("UPDATE payments SET status='waiting' WHERE account=? AND id=? AND status='held'").run(account, id);
  }
  // Send every payment that passes the bank's own rule. `send` is the guard plus the rail, or the rail alone.
  async pump(send, limit = 100_000) {
    const rows = this.ready.all(limit);
    for (const row of rows) {
      const { n, status, reason, ...p } = row;
      const r = await send(p, this.sigs.all(p.account, p.id));
      if (r.result !== 'retry') this.done.run(r.result, r.reason ?? '', n);
      else break;
    }
    return rows.length;
  }
}

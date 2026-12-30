// The payment rail: the only place where money moves. With guard keys it needs `need` different guards to agree.
import { DatabaseSync } from 'node:sqlite';
import { releaseText } from '../web/message.js';
import { validPayment } from './gate.mjs';
import { verify } from './keys.mjs';

export class Rail {
  constructor({ file = ':memory:', guardKeys = [], need = 1 }) {
    Object.assign(this, { guardKeys, need });
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
      CREATE TABLE IF NOT EXISTS paid(n INTEGER PRIMARY KEY, account TEXT, id TEXT, payee TEXT, name TEXT, amount INT, at INT, UNIQUE(account,id));
      CREATE TABLE IF NOT EXISTS receipts(guard INT, seq INT, head TEXT)`);
    this.add = this.db.prepare('INSERT INTO paid(account,id,payee,name,amount,at) VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING');
    this.receipt = this.db.prepare('INSERT INTO receipts VALUES(?,?,?)');
  }
  pay(p, tokens, now = Date.now()) {
    if (!validPayment(p)) return { result: 'blocked', reason: 'not a valid payment' };
    const good = new Map();
    if (this.guardKeys.length) {
      for (const t of (Array.isArray(tokens) ? tokens : []).slice(0, 6)) {
        if (t && Number.isSafeInteger(t.guard) && this.guardKeys[t.guard] && Number.isSafeInteger(t.seq) && typeof t.head === 'string' && typeof t.sig === 'string'
          && verify(this.guardKeys[t.guard], releaseText(p, t.seq, t.head), t.sig)) good.set(t.guard, t);
      }
      if (good.size < this.need) return { result: 'blocked', reason: `released by ${good.size} of ${this.need} guards needed` };
    }
    this.db.exec('BEGIN IMMEDIATE');
    let changes;
    try {
      ({ changes } = this.add.run(p.account, p.id, p.payee, p.name, p.amount, now));
      if (changes) for (const t of good.values()) this.receipt.run(t.guard, t.seq, t.head);
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
    if (changes) return { result: 'paid' };
    const old = this.db.prepare('SELECT payee,amount FROM paid WHERE account=? AND id=?').get(p.account, p.id);
    return old.payee === p.payee && old.amount === p.amount ? { result: 'paid', repeat: true } : { result: 'blocked', reason: 'payment number was already used' };
  }
  receipts(guard = 0) { return this.db.prepare('SELECT seq,head FROM receipts WHERE guard=?').all(guard); }
}

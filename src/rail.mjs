// The payment rail: the only place where money moves. With a guard key it accepts only guard releases.
import { DatabaseSync } from 'node:sqlite';
import { releaseText } from '../web/message.js';
import { validPayment } from './gate.mjs';
import { verify } from './keys.mjs';

export class Rail {
  constructor({ file = ':memory:', guardKey = null }) {
    this.guardKey = guardKey;
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
      CREATE TABLE IF NOT EXISTS paid(n INTEGER PRIMARY KEY, account TEXT, id TEXT, payee TEXT, name TEXT, amount INT, at INT, seq INT, head TEXT, UNIQUE(account,id))`);
    this.add = this.db.prepare('INSERT INTO paid(account,id,payee,name,amount,at,seq,head) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING');
  }
  pay(p, token, now = Date.now()) {
    if (!validPayment(p)) return { result: 'blocked', reason: 'not a valid payment' };
    if (this.guardKey && !(token && Number.isSafeInteger(token.seq) && typeof token.head === 'string' && typeof token.sig === 'string'
      && verify(this.guardKey, releaseText(p, token.seq, token.head), token.sig))) return { result: 'blocked', reason: 'no valid release from the guard' };
    const { changes } = this.add.run(p.account, p.id, p.payee, p.name, p.amount, now, token?.seq ?? null, token?.head ?? null);
    if (changes) return { result: 'paid' };
    const old = this.db.prepare('SELECT payee,amount FROM paid WHERE account=? AND id=?').get(p.account, p.id);
    return old.payee === p.payee && old.amount === p.amount ? { result: 'paid', repeat: true } : { result: 'blocked', reason: 'payment number was already used' };
  }
  receipts() { return this.db.prepare('SELECT seq,head FROM paid WHERE seq IS NOT NULL').all(); }
}

// The fictional customers and their staff.
import { approvalText } from '../web/message.js';
import { TARGETS } from './attacks.mjs';
import { newKey, sign } from './keys.mjs';

export const YOU = 'Your Company GmbH';
export const COMPANIES = [...TARGETS, 'Backhaus Weber', 'Kita Verbund Sued', 'Solarpark Elbe', YOU];
const STAFF = [['Mara', 'maker'], ['Cem', 'checker'], ['Dana', 'checker']];
export const makeStaff = () => COMPANIES.flatMap(account => STAFF.map(([user, role]) => ({ account, user, role, ...newKey() })));
export const publicPart = staff => staff.map(({ account, user, role, pub }) => ({ account, user, role, key: pub }));
export const signFor = (person, p) => ({ user: person.user, role: person.role, otp: 1, sig: sign(person.priv, approvalText(person.role, p)) });
export const SUPPLIERS = ['Papier Krause', 'Stadtwerke Muster', 'IT Haus Lang', 'Buero Falk', 'Reinigung Ost', 'Druckerei Hahn', 'Telefon Plus', 'Moebel Stern'];
let n = 0;
export function honest(account, now, known = Math.random() < 0.9) {
  const i = Math.floor(Math.random() * SUPPLIERS.length);
  return {
    id: `P${now.toString(36)}-${++n}`, account, payee: known ? `DE-DEMO-${account.length}-${i}` : `DE-DEMO-NEW-${now.toString(36)}-${n}`,
    name: known ? SUPPLIERS[i] : 'New supplier', amount: 5_000 + Math.floor(Math.random() ** 3 * 800_000), currency: 'EUR', created: now,
  };
}

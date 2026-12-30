// The exact text people sign. Used by the browser and by the guard, so both always build the same bytes.
export const FIELDS = ['id', 'account', 'payee', 'name', 'amount', 'currency', 'created'];
export const approvalText = (role, p) => `payment-approval-guard/1\napprove as ${role}\n${JSON.stringify(FIELDS.map(f => p[f]))}`;
export const enrolText = r => `payment-approval-guard/1\nenrol\n${JSON.stringify([r.account, r.user, r.role, r.key])}`;
export const releaseText = (p, seq, head) => `payment-approval-guard/1\nrelease\n${JSON.stringify([...FIELDS.map(f => p[f]), seq, head])}`;
export const money = cents => new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' }).format(cents / 100);

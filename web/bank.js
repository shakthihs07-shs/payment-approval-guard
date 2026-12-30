import { money } from './message.js';
import { $, api, attempt, el, poll, say, time } from './ui.js';
const words = { waiting: 'Waiting for signatures', held: 'Second checker needed', paid: 'Paid', blocked: 'Blocked', cancelled: 'Cancelled' };
$('form').onsubmit = attempt(async () => { await api('/draft', { name: $('name').value, payee: $('payee').value, euros: $('euros').value }); say('Prepared. Now sign it in the approval app as maker, then as checker.', 'ok'); await show(); });
async function show() {
  const rows = await api('/payments');
  $('rows').replaceChildren(...rows.map(p => el('tr', {}, el('td', { textContent: time(p.created) }), el('td', { textContent: p.name }), el('td', { textContent: p.payee }), el('td', { className: 'num', textContent: money(p.amount) }),
    el('td', { textContent: p.signed.join(', ') || 'nobody yet' }), el('td', {}, el('span', { className: `tag ${p.status}`, textContent: words[p.status] ?? p.status }), p.status === 'blocked' ? ` ${p.reason}` : ''))));
}
poll(1500, show);

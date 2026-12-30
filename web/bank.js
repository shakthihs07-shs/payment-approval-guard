import { money } from './message.js';
import { $, api, attempt, el, poll, say, time } from './ui.js';
$('form').onsubmit = attempt(async () => { await api('/draft', { name: $('name').value, payee: $('payee').value, euros: $('euros').value }); say('Prepared. Now sign it in the approval app, first as maker, then as checker.', 'ok'); await show(); });
let shown = '';
const last = { waiting: ['', 'Paid'], held: ['hold', 'Second checker needed'], paid: ['done', 'Paid'], blocked: ['stop', 'Blocked'], cancelled: ['stop', 'Cancelled'] };
async function show() {
  const rows = await api('/payments'), sum = JSON.stringify(rows); if (sum === shown) return; shown = sum;
  $('rows').replaceChildren(...(rows.length ? rows.slice(0, 24).map(p => {
    const [cls, word] = last[p.status] ?? ['', p.status], step = (t, c) => el('li', { className: c, textContent: t });
    return el('article', { className: 'slip' }, el('div', { className: 'amount', textContent: money(p.amount) }), el('p', {}, el('strong', { textContent: p.name }), el('br'), el('span', { className: 'soft', textContent: `${p.payee}, prepared ${time(p.created)}` })),
      el('ol', { className: 'track' }, step('Prepared', 'done'), step('Maker', p.signed.includes('maker') ? 'done' : ''), step('Checker', p.signed.includes('checker') ? 'done' : ''), step(word, cls)), ...(p.status === 'blocked' ? [el('p', { className: 'soft', textContent: `Reason: ${p.reason}` })] : []));
  }) : [el('p', { textContent: 'No payments yet.' })]));
}
poll(1200, show);

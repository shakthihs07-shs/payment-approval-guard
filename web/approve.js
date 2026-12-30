import { approvalText, money } from './message.js';
import { $, api, attempt, el, poll, say, time } from './ui.js';
const ACCOUNT = 'Your Company GmbH', b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));

// Keys stay in the browser's own storage and are marked as not exportable.
const open = new Promise((ok, bad) => { const r = indexedDB.open('approver', 1); r.onupgradeneeded = () => r.result.createObjectStore('people', { keyPath: 'user' }); r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error); });
const store = async (mode, job) => { const s = (await open).transaction('people', mode).objectStore('people'); return new Promise((ok, bad) => { const r = job(s); r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error); }); };
let people = [], shown = '';

async function load(pick) {
  people = await store('readonly', s => s.getAll());
  const now = pick ?? $('who').value;
  $('who').replaceChildren(...people.map(p => el('option', { value: p.user, textContent: `${p.user} (${p.role})` })));
  if (people.some(p => p.user === now)) $('who').value = now;
  $('who').disabled = !people.length; shown = ''; await show();
}
$('who').onchange = attempt(() => { shown = ''; return show(); });
$('form').onsubmit = attempt(async () => {
  const user = $('user').value.trim(), role = $('role').value;
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
  const key = b64(await crypto.subtle.exportKey('spki', pair.publicKey));
  const { code } = await api('/request', { account: ACCOUNT, user, role, key });
  await store('readwrite', s => s.put({ user, role, key, code, priv: pair.privateKey }));
  $('form').reset(); say('Key created. Two officers must confirm it in the control room.', 'ok'); await load(user);
});
async function show() {
  const me = people.find(p => p.user === $('who').value);
  if (!me) { $('status').textContent = 'Nobody yet. Add a person first.'; $('list').textContent = 'Nothing to sign.'; return; }
  const g = await api(`/me?account=${encodeURIComponent(ACCOUNT)}&user=${encodeURIComponent(me.user)}`);
  const wait = g.key === me.key ? Math.ceil((g.activeFrom - Date.now()) / 1000) : null;
  $('status').textContent = wait === null ? (g.key ? 'This name belongs to another key.' : `Waiting for two officers. Your code: ${me.code}`) : wait > 0 ? `Confirmed. You can sign in ${wait} seconds.` : 'Ready to sign.';
  const list = (await api(`/open?account=${encodeURIComponent(ACCOUNT)}`)).filter(p => !p.signed.some(s => s.user === me.user) && (me.role === 'maker' ? !p.signed.some(s => s.role === 'maker') : p.signed.some(s => s.role === 'maker')));
  const ready = wait !== null && wait <= 0, sum = JSON.stringify([me.user, ready, list]);
  if (sum === shown) return; shown = sum;
  $('list').replaceChildren(...(list.length ? [el('div', { className: 'scroll' }, el('table', {}, el('thead', {}, el('tr', {}, ...['Time', 'Recipient', 'Account number', 'Amount', 'Already signed', ''].map(t => el('th', { textContent: t })))), el('tbody', {}, ...list.map(p => {
    const b = el('button', { textContent: 'Sign', disabled: !ready });
    b.setAttribute('aria-label', `Sign ${money(p.amount)} to ${p.name}`);
    b.onclick = attempt(async () => {
      b.disabled = true;
      try {
        const sig = b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, me.priv, new TextEncoder().encode(approvalText(me.role, p)))); // signs exactly the row on screen
        await api('/sign', { account: p.account, id: p.id, user: me.user, sig }); say(`Signed: ${money(p.amount)} to ${p.name}.`, 'ok');
      } finally { shown = ''; await show(); }
    });
    return el('tr', {}, el('td', { textContent: time(p.created) }), el('td', { textContent: p.name }), el('td', { textContent: p.payee }), el('td', { textContent: money(p.amount) }), el('td', { textContent: p.signed.map(s => `${s.user} (${s.role})`).join(', ') || 'nobody yet' }), el('td', {}, b));
  }))))] : ['Nothing to sign right now.']));
}
await load(); poll(1500, show);

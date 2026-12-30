import { Flow } from './flow.js';
import { money } from './message.js';
import { $, api, attempt, el, poll, say, time } from './ui.js';
const live = ['127.0.0.1', 'localhost'].includes(location.hostname) && !new URLSearchParams(location.search).has('replay');
const flows = { a: new Flow($('flowA'), false), b: new Flow($('flowB'), true) }, num = n => (n ?? 0).toLocaleString('en');
let state, frames, frame = 0, last = '', chosen, before, reportKey = '', shownEvents = '', shownGuards = '';
const act = (path, body, text) => attempt(async () => { await api(path, body); say(text, 'ok'); await tick(); });

$('repair').onclick = act('/repair', {}, 'Roles are back and waiting attack payments are cancelled. Money that already left the first bank stays lost.');
$('check').onclick = attempt(async () => { const r = await api('/check'), all = r.every(x => x.ok); say(r.map((x, i) => `Guard ${i + 1}: ${x.ok ? `${num(x.entries)} entries, complete` : x.reason}`).join('. ') + '.', all ? 'ok' : ''); });
$('start').onclick = attempt(async () => { $('start').disabled = true; try { await api('/attack', { id: chosen }); say('Attack started.'); scrollTo({ top: $('flowA').closest('section').offsetTop - 10, behavior: 'smooth' }); } finally { $('start').disabled = false; } });
$('save').onclick = () => { const a = el('a', { href: URL.createObjectURL(new Blob([reportText(state.incident)], { type: 'text/plain' })), download: 'incident-report.txt' }); a.click(); URL.revokeObjectURL(a.href); };

function pick(id) {
  chosen = id; const a = state.attacks.find(x => x.id === id);
  $('aname').textContent = a.name; $('astory').textContent = a.story; $('astop').textContent = a.stop;
  for (const b of $('pick').children) b.setAttribute('aria-pressed', b.dataset.id === id);
}

// The incident report, once as data and used for both the page and the text file.
const reportParts = r => ({
  summary: `${r.name}. Forged orders tried to move ${money((r.cents ?? 0) + r.stolenB)}${r.refused ? `, and the payment rail refused ${num(r.refused)} orders` : ''}. ${r.stolenB ? `${money(r.stolenB)} left the bank with guards` : 'No money left the bank with guards'}; ${money(r.stolenA)} left the bank without them.`,
  timeline: [`${time(r.at)}: the attack begins`, `${time(r.at + r.alarm.after)}: first alarm after ${(r.alarm.after / 1000).toFixed(1)} seconds, ${r.alarm.kind}${r.alarm.reason ? ` (${r.alarm.reason})` : ''}`,
    ...(r.roles ?? []).map(x => `${time(x.at)}: roles changed at the bank (${x.changes[0]}${x.changes.length > 1 ? ` and ${x.changes.length - 1} more` : ''})`), ...(r.lastAt ? [`${time(r.lastAt)}: last stopped order so far`] : [])],
  scope: [`${num(r.orders)} orders stopped or held, to ${num(r.recipients)} different recipients`, ...(r.customers ?? []).slice(0, 5).map(([c, n]) => `${c}: ${num(n)} orders`)],
  reasons: (r.reasons ?? []).slice(0, 4).map(([c, n]) => `${num(n)} × ${c}`),
  next: [...(r.roles?.length ? ['Restore the changed roles from a trusted copy, and find out who could write to the database.'] : []),
    ...(r.reasons?.some(([c]) => c.startsWith('daily limit')) ? ['The signatures are genuine: block the keys of the affected approvers now and call them.'] : []),
    ...(r.refused ? ['Orders reached the payment rail directly: check who can connect to it, and compare all guard logs with the receipts.'] : []),
    'Call the affected customers before releasing anything that is on hold.', 'Keep a copy of the guard logs as evidence.'],
});
const reportText = r => { const p = reportParts(r), block = (t, l) => `${t}\n${l.map(x => `- ${x}`).join('\n')}\n`; return `INCIDENT REPORT (fictional bank)\n${new Date(r.at).toLocaleString('en-GB')}\n\n${p.summary}\n\n${[block('Timeline', p.timeline), block('Scope', p.scope), block('Why orders were stopped', p.reasons), block('Next steps', p.next)].join('\n')}`; };
function showReport(r) {
  $('incident').hidden = !r; const key = JSON.stringify(r); if (!r || key === reportKey) return; reportKey = key;
  const p = reportParts(r), list = (t, l, tag = 'ul') => el('div', {}, el('h3', { textContent: t }), el(tag, {}, ...l.map(x => el('li', { textContent: x }))));
  $('report').replaceChildren(el('div', {}, el('h3', { textContent: 'Summary' }), el('p', { textContent: p.summary })), list('Timeline', p.timeline, 'ol'), list('Scope', p.scope), list('Why orders were stopped', p.reasons.length ? p.reasons : ['The payment rail refused them before a guard was asked.']), list('Next steps', p.next));
}
function move(now) {
  const b = before; before = now; if (!b) return;
  const d = (k, f) => Math.max(0, f(now.banks[k]) - f(b.banks[k])), good = x => x.n - x.stolenCount, max = (s, k) => Math.max(...s.guards.map(g => g.counts[k] ?? 0));
  flows.a.send('good', ['staff', 'bank', 'rail', 'good'], d('a', good)); flows.a.send('bad', ['bank', 'rail', 'thief'], d('a', x => x.stolenCount));
  flows.b.send('good', ['staff', 'bank', 'guard', 'rail', 'good'], d('b', good)); flows.b.send('bad', ['bank', 'guard', 'rail', 'thief'], d('b', x => x.stolenCount));
  flows.b.send('bad', ['bank', 'guard'], Math.max(0, max(now, 'blocked') - max(b, 'blocked')), true); flows.b.send('wait', ['bank', 'guard'], d('b', x => x.status.held ?? 0), true); flows.b.send('bad', ['thief', 'rail'], d('b', x => x.refused), true);
}
function show(s) {
  state = s; if (!s.banks) return;
  move(s); flows.b.setGuards(s.guards.map(g => g.up));
  for (const [k, K] of [['a', 'A'], ['b', 'B']]) { $(`stolen${K}`).textContent = money(s.banks[k].stolen); $(`honest${K}`).textContent = money(s.banks[k].honest); }
  $('stopped').textContent = num((s.banks.b.status.blocked ?? 0) + s.banks.b.refused); $('held').textContent = num(s.banks.b.status.held);
  const at = s.attack, key = at && JSON.stringify([at.at, at.stolenA, at.stolenB, at.alarm]);
  if (at && key !== last) { last = key; say(`${at.name}: ${money(at.stolenA)} left the bank without guards, ${money(at.stolenB)} left the bank with guards. ${at.alarm ? `First alarm after ${(at.alarm.after / 1000).toFixed(1)} seconds.` : 'No alarm yet.'}`, at.stolenA > at.stolenB ? 'bad' : ''); }
  if (!$('pick').childElementCount) { $('pick').append(...s.attacks.map(a => { const b = el('button', { textContent: a.name, onclick: () => pick(a.id) }); b.dataset.id = a.id; return b; })); pick(at?.id ?? s.attacks[0].id); }
  const gk = JSON.stringify(s.guards.map(g => g.up));
  if (live && gk !== shownGuards) { shownGuards = gk; $('guards').replaceChildren(...s.guards.map((g, n) => el('button', { className: g.up ? '' : 'plain', textContent: `Guard ${n + 1}: ${g.up ? 'on, switch off' : 'off, switch on'}`, onclick: act('/guard', { n, on: !g.up }, `Guard ${n + 1} is switched ${g.up ? 'off' : 'on'}.`) }))); }
  $('requestbox').hidden = !s.requests.length;
  if ($('requests').dataset.k !== JSON.stringify(s.requests)) { $('requests').dataset.k = JSON.stringify(s.requests); $('requests').replaceChildren(...s.requests.map(r => el('p', { className: 'row' }, el('strong', { textContent: `${r.user} (${r.role})` }), el('code', { textContent: r.code }), el('button', { textContent: 'Both officers confirm', onclick: act('/officers', { code: r.code }, `${r.user} is confirmed and can sign after a 20 second waiting period.`) })))); }
  showReport(s.incident);
  const ek = String(s.events?.[0]?.seq); if (ek === shownEvents) return; shownEvents = ek;
  $('events').replaceChildren(...(s.events ?? []).slice(0, 14).map(e => {
    const d = e.data, p = d.payment ? { account: d.payment[1], payee: d.payment[2], amount: d.payment[4] } : d, alarm = e.kind.startsWith('roles changed');
    return el('tr', {}, el('td', { textContent: time(e.at) }), el('td', {}, el('span', { className: `tag ${alarm ? 'alarm' : e.kind}`, textContent: e.kind })), el('td', { textContent: p.account ?? '' }), el('td', { textContent: p.payee ?? p.user ?? '' }), el('td', { className: 'num', textContent: p.amount ? money(p.amount) : '' }), el('td', { textContent: d.reason ?? (d.by ? `signed by ${d.by.join(' and ')}` : (d.changes ?? []).join('; ')) }));
  }));
}
async function worth() {
  const r = await api('attacks.json'), heads = ['Rule in the bank database', 'Signatures', 'Separate guard with its own list', 'Daily limit, first version', 'Daily limit, final', 'Three guards'];
  const cell = c => el('td', { className: c === 0 ? 'none' : c >= 5e8 ? 'all' : 'some', textContent: c === 0 ? '€0' : c >= 1e8 ? `€${(c / 1e8).toFixed(1)}m` : `€${Math.round(c / 1e5)}k` });
  $('worth').replaceChildren(el('thead', {}, el('tr', {}, el('th', { textContent: 'Attack' }), ...heads.map(h => el('th', { textContent: h })))), el('tbody', {}, ...Object.entries(r.rows).map(([k, n]) => el('tr', {}, el('td', { textContent: n }), ...r.levels.map(l => cell(r.stolenCents[k][l.id]))))));
}
async function tick() { show(live ? await api('/state') : (frame % frames.length === 0 && (before = null), frames[frame++ % frames.length])); }
if (!live) {
  frames = await (await fetch('recording.json')).json();
  $('lead').textContent = 'This page replays a real recorded run. Two fictional banks receive the same payments, and the attacker already controls both databases. Only the second bank asks three independent guards before money moves.';
  document.querySelector('nav').replaceChildren(el('a', { href: 'risk-assessment.html', textContent: 'Risk assessment' }), el('a', { href: 'https://github.com/shakthihs07-shs/payment-approval-guard', textContent: 'Project on GitHub' }));
  $('toolbox').hidden = $('start').hidden = $('save').hidden = true; $('attackbox').querySelector('h2').textContent = 'The eight attacks'; $('attackhint').textContent = 'Download the project to start them yourself.';
}
worth().catch(() => {}); poll(live ? 600 : 700, tick);

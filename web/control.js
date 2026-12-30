import { money } from './message.js';
import { $, api, attempt, el, poll, say, time } from './ui.js';
const live = ['127.0.0.1', 'localhost'].includes(location.hostname) && !new URLSearchParams(location.search).has('replay');
let state, frames, frame = 0, last = '';
const act = (path, body, text) => attempt(async () => { await api(path, body); say(text, 'ok'); await tick(); });

$('repair').onclick = act('/repair', {}, 'Roles are back and queued attack payments are cancelled. Money that already left bank one stays lost.');
$('power').onclick = attempt(async () => { const on = !state.guard.up; await api('/guard', { on }); say(on ? 'The guard is starting again. Waiting payments will follow.' : 'The guard is off. The second bank now pays nothing at all, which is the safe side.', on ? 'ok' : ''); });
$('check').onclick = attempt(async () => { const r = await api('/check'); say(r.ok ? `The log is complete: ${r.entries} entries, all matching the receipts of the payment rail.` : `Log problem: ${r.reason}.`, r.ok ? 'ok' : 'bad'); });

function chart(series) {
  if (series.length < 2) return;
  const W = 1000, H = 200, L = 70, B = 24, t0 = series[0][0], t1 = series.at(-1)[0], top = Math.max(1e6, ...series.map(s => s[1])) * 1.08;
  const x = t => L + (t - t0) / (t1 - t0) * (W - L - 130), y = v => H - B - v / top * (H - B - 10), ns = 'http://www.w3.org/2000/svg';
  const s = (tag, a, text) => { const e = document.createElementNS(ns, tag); for (const k in a) e.setAttribute(k, a[k]); if (text) e.textContent = text; return e; };
  const short = v => v >= 1e8 ? `€${(v / 1e8).toFixed(1)}m` : `€${Math.round(v / 1e5)}k`, end = series.at(-1), ya = y(end[1]), yb = y(end[2]), gap = Math.abs(ya - yb) < 16;
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Stolen so far: ${money(end[1])} without the guard, ${money(end[2])} with it` });
  for (const v of [0, top / 2.16, top / 1.08]) svg.append(s('line', { class: 'axis', x1: L, x2: W - 130, y1: y(v), y2: y(v) }), s('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, short(v)));
  [1, 2].forEach(i => svg.append(s('polyline', { class: i === 1 ? 'la' : 'lb', points: series.map(p => `${x(p[0]).toFixed(1)},${y(p[i]).toFixed(1)}`).join(' ') })));
  svg.append(s('text', { x: W - 122, y: gap ? ya - 10 : ya + 4 }, 'without guard'), s('text', { x: W - 122, y: yb + 6 }, 'with guard'), s('text', { x: L, y: H - 4 }, time(t0)), s('text', { x: W - 130, y: H - 4, 'text-anchor': 'end' }, time(t1)));
  $('chart').replaceChildren(svg);
}
function show(s) {
  state = s; if (!s.banks) return;
  for (const [k, K] of [['a', 'A'], ['b', 'B']]) { $(`stolen${K}`).textContent = money(s.banks[k].stolen); $(`honest${K}`).textContent = money(s.banks[k].honest); $(`n${K}`).textContent = s.banks[k].n.toLocaleString('en'); }
  $('stopped').textContent = (s.guard.counts?.blocked ?? 0).toLocaleString('en'); $('refused').textContent = (s.refused ?? 0).toLocaleString('en'); $('held').textContent = (s.banks.b.status.held ?? 0).toLocaleString('en');
  $('up').textContent = s.guard.up ? 'guard is on' : 'guard is off'; $('up').className = `tag ${s.guard.up ? 'paid' : 'blocked'}`;
  $('power').textContent = s.guard.up ? 'Switch the guard off' : 'Switch the guard on';
  const at = s.attack, key = at && JSON.stringify([at.at, at.stolenA, at.stolenB, at.alarm, s.guard.up]);
  if (at && key !== last) { last = key; const al = at.alarm;
    say(`Attack "${at.name}": ${money(at.stolenA)} left the bank without the guard, ${money(at.stolenB)} left the bank with it. ${al ? `First alarm after ${(al.after / 1000).toFixed(1)} seconds: ${al.kind}${al.reason ? `, ${al.reason}` : ''}.` : 'The guard has seen nothing yet.'}`, at.stolenA > at.stolenB ? 'bad' : ''); }
  if (!$('attacks').childElementCount) $('attacks').append(...s.attacks.map(a => { const b = el('button', { textContent: 'Start attack' }); b.setAttribute('aria-label', `Start attack: ${a.name}`); b.onclick = act('/attack', { id: a.id }, 'Attack started.'); if (!live) b.hidden = true; return el('article', {}, el('h3', { textContent: a.name }), el('p', { textContent: a.story }), b); }));
  $('requestbox').hidden = !s.requests.length;
  $('requests').replaceChildren(...s.requests.map(r => { const b = el('button', { textContent: 'Both officers confirm' }); b.onclick = act('/officers', { code: r.code }, `${r.user} is confirmed and can sign after a 20 second waiting period.`); return el('p', { className: 'row' }, el('strong', { textContent: `${r.user} (${r.role})` }), el('code', { textContent: r.code }), b); }));
  $('events').replaceChildren(...(s.guard.events ?? []).slice(0, 25).map(e => {
    const d = e.data, p = d.payment ? { account: d.payment[1], payee: d.payment[2], amount: d.payment[4] } : d, alarm = e.kind.startsWith('roles changed');
    return el('tr', {}, el('td', { textContent: time(e.at) }), el('td', {}, el('span', { className: `tag ${alarm ? 'alarm' : e.kind}`, textContent: e.kind })), el('td', { textContent: p.account ?? '' }), el('td', { textContent: p.payee ?? p.user ?? '' }), el('td', { className: 'num', textContent: p.amount ? money(p.amount) : '' }), el('td', { textContent: d.reason ?? (d.by ? `signed by ${d.by.join(' and ')}` : (d.changes ?? []).join('; ')) }));
  }));
  chart(s.series);
}
async function tick() { show(live ? await api('/state') : frames[frame++ % frames.length]); }
if (!live) {
  frames = await (await fetch('recording.json')).json();
  $('lead').textContent = 'This is a recording of a real run on one computer, played in a loop. Download the project to start the attacks yourself. Both fictional banks run the same software and receive the same payments; only the second one has the guard.';
  $('lead').append(' ', el('a', { href: 'https://github.com/shakthihs07-shs/payment-approval-guard', textContent: 'See the project on GitHub.' }));
  $('tools').hidden = true; $('attackbox').querySelector('h2').textContent = 'Attacks you can start yourself'; document.querySelector('nav').hidden = true;
}
poll(live ? 700 : 900, tick);

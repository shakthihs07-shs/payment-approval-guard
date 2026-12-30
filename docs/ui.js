// Small helpers shared by the three screens. Text is always set as text, never as HTML.
export const $ = id => document.getElementById(id);
export function el(tag, props = {}, ...kids) { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; }
export const time = t => new Date(t).toLocaleTimeString('en-GB');
export async function api(path, body) {
  const r = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  const d = await r.json(); if (!r.ok) throw new Error(d.error); return d;
}
export function say(text, kind = '') { const m = $('message'); m.hidden = !text; m.className = `note ${kind}`; m.textContent = text; }
export const attempt = job => async e => { e?.preventDefault?.(); try { await job(e); } catch (x) { say(x.message === 'Failed to fetch' ? 'This service is not reachable right now.' : x.message, 'bad'); } };
export function poll(ms, job) { const loop = async () => { try { await job(); } catch { /* the next round tries again */ } setTimeout(loop, ms); }; loop(); }

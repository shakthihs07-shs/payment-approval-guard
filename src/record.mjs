// Records the running application for the public page: node src/record.mjs (while src/run.mjs is running)
import { writeFileSync } from 'node:fs';
import { call, PORTS } from './http.mjs';
const C = PORTS.control, frames = [], wait = ms => new Promise(r => setTimeout(r, ms));
const watch = async (n, ms = 700) => { for (let i = 0; i < n; i++) { const s = await call(C, '/state'); s.guard.events = s.guard.events?.slice(0, 12); s.series = s.series.slice(-150).filter((_, j) => j % 2 === 0); s.requests = []; frames.push(s); await wait(ms); } };
await watch(5);
for (const id of ['roles', 'two']) { await call(C, '/attack', { id }); await watch(16); await call(C, '/repair', {}); await watch(5); }
writeFileSync('docs/recording.json', JSON.stringify(frames)); console.log(frames.length, 'frames');

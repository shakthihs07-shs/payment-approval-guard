// Records the running application for the public page: node src/record.mjs (while src/run.mjs is running)
import { writeFileSync } from 'node:fs';
import { call, PORTS } from './http.mjs';
const C = PORTS.control, frames = [], wait = ms => new Promise(r => setTimeout(r, ms));
const watch = async (n, ms = 700) => { for (let i = 0; i < n; i++) { const s = await call(C, '/state'); s.events = s.events?.slice(0, 14); s.series = []; s.requests = []; frames.push(s); await wait(ms); } };
await watch(5);
for (const id of ['roles', 'guard', 'two']) { await call(C, '/attack', { id }); await watch(14); await call(C, '/repair', {}); await watch(5); }
writeFileSync('docs/recording.json', JSON.stringify(frames)); console.log(frames.length, 'frames');

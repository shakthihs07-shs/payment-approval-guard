import { readFile } from 'node:fs/promises';
import { Agent, createServer, request } from 'node:http';

export const PORTS = { control: 8100, bankA: 8101, bankB: 8102, guard1: 8110, guard2: 8111, guard3: 8112, rail: 8120 };
export const GUARDS = ['guard1', 'guard2', 'guard3'];
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json', svg: 'image/svg+xml' };
const WEB = new URL('../web/', import.meta.url);

// Small local server. Only this computer can reach it, and other websites cannot send orders to it.
export function serve(port, routes, files = {}) {
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  const server = createServer(async (req, res) => {
    const reply = (code, body, type = TYPES.json) => {
      res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
        'content-security-policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" });
      res.end(type === TYPES.json && typeof body !== 'string' && !Buffer.isBuffer(body) ? JSON.stringify(body) : body);
    };
    try {
      if (!hosts.includes(req.headers.host)) return reply(403, { error: 'wrong host' });
      const url = new URL(req.url, `http://${req.headers.host}`);
      if (req.method === 'GET' && Object.hasOwn(files, url.pathname)) return reply(200, await readFile(new URL(files[url.pathname], WEB)), TYPES[files[url.pathname].split('.').pop()]);
      const name = `${req.method} ${url.pathname}`;
      if (!Object.hasOwn(routes, name)) return reply(404, { error: 'not found' });
      let body;
      if (req.method === 'POST') {
        const origin = req.headers.origin;
        if (req.headers['content-type'] !== 'application/json' || (origin && !hosts.some(h => origin === `http://${h}`))) return reply(403, { error: 'not allowed' });
        let raw = '';
        for await (const chunk of req.setEncoding('utf8')) if ((raw += chunk).length > 65_536) return reply(413, { error: 'too large' });
        try { body = JSON.parse(raw); } catch { return reply(400, { error: 'not JSON' }); }
        if (!body || typeof body !== 'object') return reply(400, { error: 'not an object' });
      }
      reply(200, await routes[name](body, url.searchParams) ?? { ok: true });
    } catch (e) { if (!e.expected) console.error(port, e); if (!res.headersSent) reply(e.expected ? 400 : 500, { error: e.expected ? e.message : 'internal error' }); }
  });
  server.keepAliveTimeout = 60_000; // longer than the caller keeps idle connections, so none is cut in mid-request
  return server.listen(port, '127.0.0.1');
}
export const refuse = message => { throw Object.assign(new Error(message), { expected: true }); };

const agent = new Agent({ keepAlive: true, timeout: 20_000 });
export const call = (port, path, body) => new Promise((ok, bad) => {
  const req = request({ host: '127.0.0.1', port, path, agent, method: body ? 'POST' : 'GET', timeout: 10_000, headers: body ? { 'content-type': 'application/json' } : {} }, async res => {
    try {
      let raw = ''; for await (const c of res.setEncoding('utf8')) raw += c;
      const data = JSON.parse(raw);
      res.statusCode === 200 ? ok(data) : bad(Object.assign(new Error(data.error), { status: res.statusCode, expected: res.statusCode === 400 }));
    } catch (e) { bad(e); }
  });
  req.on('timeout', () => req.destroy(new Error('timeout'))).on('error', bad).end(body && JSON.stringify(body));
});
export const every = (ms, job) => { const loop = async () => { try { await job(); } catch (e) { if (!['ECONNREFUSED', 'ECONNRESET'].includes(e.code)) console.error(e.message); } setTimeout(loop, ms); }; loop(); };

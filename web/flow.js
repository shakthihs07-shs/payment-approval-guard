// Live picture of money moving through one bank. Every dot stands for one payment; large batches show a sample.
const NS = 'http://www.w3.org/2000/svg', still = matchMedia('(prefers-reduced-motion: reduce)');
const s = (tag, a = {}, text) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, a[k]); if (text) e.textContent = text; return e; };

export class Flow {
  constructor(host, guarded) { Object.assign(this, { host, guarded, live: new Set(), up: [true, true, true] }); this.draw(); new ResizeObserver(() => { if ((host.clientWidth < 700) !== this.small) this.draw(); }).observe(host); }
  draw() {
    const small = this.small = this.host.clientWidth < 700, W = small ? 420 : 1100, H = small ? 210 : 190, y = H / 2 - 4;
    this.live.clear();
    const x = small ? { staff: 34, bank: 122, guard: 222, rail: 312, out: 384 } : { staff: 60, bank: 290, guard: 545, rail: 800, out: 1030 };
    this.p = { staff: [x.staff, y], bank: [x.bank, y], guard: [x.guard, y], rail: [x.rail, y], good: [x.out, y - 50], thief: [x.out, y + 50] };
    const svg = this.svg = s('svg', { class: 'flow', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': this.guarded ? 'Payments pass staff, bank, three guards and the payment rail' : 'Payments pass staff, bank and the payment rail, with no guard between' });
    const line = (a, b) => svg.append(s('path', { class: 'pipe', d: `M${a}L${b}` }));
    line(this.p.staff, this.p.bank); line(this.p.bank, this.p.rail); line(this.p.rail, this.p.good); line(this.p.rail, this.p.thief);
    this.dots = s('g'); svg.append(this.dots); const w = small ? 58 : 104, h = 44;
    const box = (at, name) => { svg.append(s('rect', { class: 'box', x: at[0] - w / 2, y: at[1] - h / 2, width: w, height: h, rx: 4 }), s('text', { x: at[0], y: at[1] + 5, 'text-anchor': 'middle' }, name)); };
    box(this.p.staff, 'Staff'); box(this.p.bank, 'Bank'); box(this.p.rail, small ? 'Rail' : 'Payment rail');
    if (this.guarded) this.guards = [-54, 0, 54].map((dy, i) => { const c = s('circle', { cx: x.guard, cy: y + dy, r: small ? 21 : 23 }); svg.append(c, s('text', { x: x.guard, y: y + dy + 5, 'text-anchor': 'middle' }, String(i + 1))); return c; });
    else svg.append(s('rect', { class: 'gap', x: x.guard - w / 2, y: y - 40, width: w, height: 80, rx: 4 }), s('text', { class: 'sub', x: x.guard, y: y + 60, 'text-anchor': 'middle' }, 'no guard'));
    if (this.guarded && !small) svg.append(s('text', { class: 'sub', x: x.guard + 38, y: y - 50 }, 'two of three must agree'));
    svg.append(s('text', { x: x.out, y: y - 66, 'text-anchor': 'middle' }, 'Suppliers'), s('text', { x: x.out, y: y + 78, 'text-anchor': 'middle' }, 'Thief'));
    this.host.replaceChildren(svg); this.setGuards(this.up);
  }
  setGuards(up) { this.up = up; this.guards?.forEach((g, i) => g.setAttribute('class', up[i] ? 'guard' : 'off')); }
  // kind: good | bad | wait, route: names of the points, stop: ends with a cross
  send(kind, route, count, stop = false) {
    if (still.matches || document.hidden) return;
    const n = Math.min(count, 14 - Math.min(13, Math.floor(this.live.size / 10)));
    for (let i = 0; i < n; i++) {
      const pts = route.map(r => { const [a, b] = this.p[r]; const j = kind === 'good' ? 0 : (Math.random() - 0.5) * 26; return r === 'guard' ? [a, b + (Math.floor(Math.random() * 3) - 1) * 54] : [a, b + j * (r === 'rail' ? 0.5 : 1)]; });
      const dot = kind === 'good' ? s('circle', { r: 5.5, class: 'good' }) : s('rect', { x: -5, y: -5, width: 10, height: 10, class: kind, transform: 'rotate(45)' });
      const g = s('g', { opacity: 0 }); g.append(dot); this.dots.append(g);
      this.live.add({ g, pts, start: performance.now() + i / n * 700, stop, speed: this.small ? 230 : 560 });
    }
    if (!this.running) { this.running = true; requestAnimationFrame(t => this.step(t)); }
  }
  step(t) {
    for (const d of this.live) {
      let way = (t - d.start) / 1000 * d.speed; if (way < 0) continue;
      let i = 0, len = 0;
      for (; i < d.pts.length - 1; i++) { len = Math.hypot(d.pts[i + 1][0] - d.pts[i][0], d.pts[i + 1][1] - d.pts[i][1]); if (way <= len) break; way -= len; }
      if (i >= d.pts.length - 1) { this.live.delete(d); d.g.remove(); if (d.stop) { const [x, y] = d.pts.at(-1), c = s('path', { class: 'burst', d: `M${x - 8} ${y - 8}L${x + 8} ${y + 8}M${x + 8} ${y - 8}L${x - 8} ${y + 8}` }); this.svg.append(c); setTimeout(() => c.remove(), 420); } continue; }
      const [a, b] = [d.pts[i], d.pts[i + 1]], f = way / len;
      d.g.setAttribute('opacity', 1); d.g.setAttribute('transform', `translate(${a[0] + (b[0] - a[0]) * f} ${a[1] + (b[1] - a[1]) * f})`);
    }
    if (this.live.size) requestAnimationFrame(n => this.step(n)); else this.running = false;
  }
}

// The same track as a drawing, for a browser without 3D. Trains are left out; the lamps still say what happened.
import { along, rail } from './track.js';
const NS = 'http://www.w3.org/2000/svg';
const el = (name, attrs, text) => { const e = document.createElementNS(NS, name); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (text) e.textContent = text; return e; };

export function createDrawing(host) {
  const svg = el('svg', { role: 'presentation' }); let lamps = new Map(); host.append(svg);
  const box = (x, y, text, fill = '#fff', ink = '#17181c') => { const w = Math.max(1.1, text.length * 0.42 + 0.6), g = el('g', {}); g.append(el('rect', { x: x - w / 2, y: y - 0.5, width: w, height: 1, rx: 0.2, fill, stroke: '#17181c', 'stroke-width': 0.09 }), el('text', { x, y: y + 0.24, 'text-anchor': 'middle', fill: ink, 'font-size': 0.66, 'font-weight': 700 }, text)); return g; };
  function build(track) {
    svg.replaceChildren(); lamps = new Map(); const { x0, x1, z0, z1 } = track.bounds;
    svg.setAttribute('viewBox', `${x0 - 0.2} ${z0 - 1} ${x1 - x0 + 0.4} ${z1 - z0 + 1.2}`);
    svg.append(el('rect', { x: x0, y: z0 - 0.8, width: x1 - x0, height: z1 - z0 + 0.8, rx: 0.8, fill: '#fffdf3', stroke: '#17181c', 'stroke-width': 0.12 }));
    for (const p of track.pads) svg.append(el('rect', { x: p.x0, y: p.z0, width: p.x1 - p.x0, height: p.z1 - p.z0, rx: 0.4, fill: '#c9dcff' }));
    for (const s of track.segs) { const d = s.pts.map(([x, z], i) => `${i ? 'L' : 'M'}${x.toFixed(2)} ${z.toFixed(2)}`).join(''); svg.append(el('path', { d, fill: 'none', stroke: '#17181c', 'stroke-width': 0.62 }), el('path', { d, fill: 'none', stroke: '#fffdf3', 'stroke-width': 0.36 }), el('path', { d, fill: 'none', stroke: '#17181c', 'stroke-width': 0.36, 'stroke-dasharray': '0.1 0.22' })); if (s.loop || s.skip) { const r = rail([s]), p = along(r, r.length / 2); svg.append(el('path', { d: 'M-.3 -.26 L.3 0 L-.3 .26Z', fill: '#e3261c', transform: `translate(${p.x} ${p.z}) rotate(${(-p.a * 180) / Math.PI})` })); } }
    for (const g of track.gates) { const lamp = el('circle', { cx: g.from.x + 0.35, cy: g.z - 0.62, r: 0.2, fill: '#565a63' }); svg.append(box(g.x, g.z - 0.95, g.text), lamp); lamps.set(g.node, lamp); }
    for (const s of track.signs) svg.append(box(s.x, s.z, s.text, '#17181c', '#fff'));
    svg.append(box(track.shed.x, -0.9, 'text', '#1a48d8', '#fff'), box(track.station.x, -0.9, 'match', '#c81e15', '#fff'));
  }
  const clear = () => { for (const l of lamps.values()) l.setAttribute('fill', '#565a63'); };
  return {
    build, stop: clear, frame() {},
    async one(events, { say, matched }) { clear(); for (const e of events) if (e.gate) lamps.get(e.gate)?.setAttribute('fill', e.passed ? '#12a150' : '#e3261c'); const last = events.at(-1); say({ at: matched ? matched.end : last?.at ?? 0, back: events.back, steps: last?.steps }); },
    async many(stages, { say }) { clear(); for (const s of stages) for (const g of s.open ?? []) lamps.get(g)?.setAttribute('fill', '#12a150'); const last = stages.at(-1); say({ at: last.at, steps: last.steps, trains: last.trains }); },
  };
}

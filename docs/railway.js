// The model railway: draws a laid-out track and drives trains along it. It draws only while something moves.
import {
  BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, ConeGeometry, CylinderGeometry, DirectionalLight, ExtrudeGeometry, Group,
  HemisphereLight, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, NoToneMapping, PCFShadowMap, PerspectiveCamera, PlaneGeometry,
  Quaternion, Scene, Shape, SphereGeometry, SRGBColorSpace, Vector3, WebGLRenderer,
} from './vendor/three.js';
import { along, rail, route } from './track.js';

const INK = 0x17181c, RED = 0xe3261c, BLUE = 0x1a48d8, SIZE = 1.25;
const mat = (color, more) => new MeshStandardMaterial({ color, roughness: 0.62, metalness: 0, ...more });

export function createRailway(host, { calm = false } = {}) {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  renderer.outputColorSpace = SRGBColorSpace; renderer.toneMapping = NoToneMapping;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = PCFShadowMap;
  host.append(renderer.domElement);
  const scene = new Scene(), camera = new PerspectiveCamera(20, 1, 1, 400), world = new Group(), trains = new Group();
  scene.add(world, trains, new HemisphereLight(0xffffff, 0xe8d9a8, 1.75));
  const sun = new DirectionalLight(0xfff4dc, 2.1); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.radius = 3; sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);

  const M = {
    board: mat(0xfffdf3), side: mat(INK), rail: mat(INK, { roughness: 0.35 }), sleeper: mat(0x9a7a55), pad: mat(0x9fc0ff), post: mat(INK),
    red: mat(RED), blue: mat(BLUE), dark: mat(INK), brass: mat(0xf2b705, { metalness: 0.3, roughness: 0.35 }), glass: mat(0xdff1ff, { roughness: 0.2 }),
    tree: mat(0x2a9156), tree2: mat(0x57b36b), trunk: mat(0x6e4d2e), house: mat(0xffffff), roof: mat(RED), roof2: mat(BLUE),
    off: mat(0x565a63), go: new MeshBasicMaterial({ color: 0x21c46b }), stop: new MeshBasicMaterial({ color: 0xff3b2f }),
  };
  const G = { sleeper: new BoxGeometry(0.16, 0.08, 0.92), lamp: new SphereGeometry(0.17, 16, 12), post: new CylinderGeometry(0.06, 0.06, 1, 8), wheel: new CylinderGeometry(0.15, 0.15, 0.08, 14).rotateX(Math.PI / 2) };

  // ---- the board and everything standing on it
  let track = null, lamps = new Map(), faces = [], dirty = true, heading = 0, spin = 0, lift = 0;
  const wipe = (group) => { for (const o of [...group.children]) { o.traverse((c) => { if (c.userData.own) { c.geometry?.dispose(); c.userData.own.forEach?.((x) => x.dispose()); } }); group.remove(o); } };

  function ribbon(pts, side, y, w, h) {                  // one rail: a bar with a square section swept along the points
    const n = pts.length, pos = new Float32Array(n * 12), index = [];
    for (let i = 0; i < n; i++) {
      const [ax, az] = pts[Math.max(0, i - 1)], [bx, bz] = pts[Math.min(n - 1, i + 1)], l = Math.hypot(bx - ax, bz - az) || 1, nx = -(bz - az) / l, nz = (bx - ax) / l;
      [[side - w, y], [side - w, y + h], [side + w, y + h], [side + w, y]].forEach(([o, up], k) => pos.set([pts[i][0] + nx * o, up, pts[i][1] + nz * o], i * 12 + k * 3));
      if (i) for (let k = 0; k < 3; k++) { const a = (i - 1) * 4 + k, b = i * 4 + k; index.push(a, b, a + 1, b, b + 1, a + 1); }
    }
    const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(pos, 3)); g.setIndex(index);
    const flat = g.toNonIndexed(); flat.computeVertexNormals(); g.dispose(); return flat;
  }
  function plate(x0, x1, z0, z1, r, depth, top, side) {
    const s = new Shape(); r = Math.min(r, (x1 - x0) / 2, (z1 - z0) / 2);
    s.moveTo(x0 + r, z0); s.lineTo(x1 - r, z0); s.quadraticCurveTo(x1, z0, x1, z0 + r); s.lineTo(x1, z1 - r); s.quadraticCurveTo(x1, z1, x1 - r, z1); s.lineTo(x0 + r, z1); s.quadraticCurveTo(x0, z1, x0, z1 - r); s.lineTo(x0, z0 + r); s.quadraticCurveTo(x0, z0, x0 + r, z0);
    const m = new Mesh(new ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 10 }).rotateX(Math.PI / 2), [top, side]);
    m.receiveShadow = true; m.userData.own = []; return m;
  }
  function sign(text, { ink = '#17181c', back = '#ffffff', h = 0.95, bold = 700 } = {}) {
    const c = document.createElement('canvas'), k = c.getContext('2d'), font = `${bold} 84px "Sometype Mono", monospace`;
    k.font = font; const w = Math.max(128, Math.ceil(k.measureText(text).width) + 56); c.width = w; c.height = 128;
    k.fillStyle = ink; k.beginPath(); k.roundRect(0, 0, w, 128, 26); k.fill(); k.fillStyle = back; k.beginPath(); k.roundRect(9, 9, w - 18, 110, 18); k.fill();
    k.fillStyle = ink; k.font = font; k.textAlign = 'center'; k.textBaseline = 'middle'; k.fillText(text, w / 2, 68);
    const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace; t.anisotropy = 8;
    const m = new Mesh(new PlaneGeometry((h * w) / 128, h), new MeshBasicMaterial({ map: t, transparent: true })); m.userData.own = [t, m.material]; faces.push(m); return m;
  }
  function tree(x, z, s) {
    const g = new Group(), t = new Mesh(new CylinderGeometry(0.07, 0.09, 0.4, 7), M.trunk); t.position.y = 0.2; g.add(t);
    for (const [y, r, h] of [[0.75, 0.46, 0.9], [1.2, 0.34, 0.75]]) { const c = new Mesh(new ConeGeometry(r, h, 10), s > 1 ? M.tree : M.tree2); c.position.y = y; g.add(c); }
    g.position.set(x, 0, z); g.scale.setScalar(s); g.traverse((o) => { o.castShadow = true; if (o.isMesh) o.userData.own = []; }); return g;
  }
  function house(x, z, roof, text) {
    const g = new Group(), body = new Mesh(new BoxGeometry(1.5, 1, 1.2), M.house); body.position.y = 0.5;
    const s = new Shape(); s.moveTo(-0.8, 0); s.lineTo(0.8, 0); s.lineTo(0, 0.7); s.closePath();
    const top = new Mesh(new ExtrudeGeometry(s, { depth: 1.8, bevelEnabled: false }), roof); top.rotation.y = Math.PI / 2; top.position.set(-0.9, 1, 0);
    const door = new Mesh(new BoxGeometry(0.4, 0.62, 0.04), M.dark); door.position.set(0, 0.31, 0.61);
    g.add(body, top, door); g.position.set(x, 0, z); g.traverse((o) => { o.castShadow = o.receiveShadow = true; if (o.isMesh) o.userData.own = []; });
    const n = sign(text, { h: 0.62 }); n.position.set(x, 2.15, z); world.add(g, n);
  }

  function build(next) {
    wipe(world); clearTrains(); lamps = new Map(); faces = []; track = next;
    const { x0, x1, z0, z1 } = track.bounds;
    world.add(plate(x0, x1, z0 - 0.9, z1, 1.1, 0.42, M.board, M.side));
    for (const p of track.pads) { const m = plate(p.x0, p.x1, p.z0, p.z1, 0.5, 0.05, M.pad, M.pad); m.position.y = 0.05; world.add(m); }
    const places = [];
    for (const s of track.segs) {
      for (const side of [-0.27, 0.27]) { const m = new Mesh(ribbon(s.pts, side, 0.13, 0.04, 0.1), M.rail); m.castShadow = true; m.userData.own = []; world.add(m); }
      const r = rail([s]), n = Math.max(1, Math.round(r.length / 0.42));
      for (let i = 0; i < n; i++) places.push(along(r, ((i + 0.5) * r.length) / n));
    }
    const ties = new InstancedMesh(G.sleeper, M.sleeper, places.length), q = new Quaternion(), up = new Vector3(0, 1, 0), one = new Vector3(1, 1, 1), m4 = new Matrix4();
    places.forEach((p, i) => ties.setMatrixAt(i, m4.compose(new Vector3(p.x, 0.09, p.z), q.setFromAxisAngle(up, p.a), one)));
    ties.receiveShadow = true; world.add(ties);
    for (const g of track.gates) {
      const post = new Mesh(G.post, M.post); post.scale.y = 1.25; post.position.set(g.x, 0.62, g.z - 0.72); post.castShadow = true;
      const lamp = new Mesh(G.lamp, M.off); lamp.position.set(g.from.x + 0.35, 0.95, g.z - 0.62);
      const stick = new Mesh(G.post, M.post); stick.scale.y = 0.85; stick.position.set(g.from.x + 0.35, 0.42, g.z - 0.62);
      const face = sign(g.text); face.position.set(g.x, 1.42, g.z - 0.7);
      world.add(post, stick, lamp, face); lamps.set(g.node, { lamp, post, y: 1.42, face });
    }
    for (const s of track.signs) { const face = sign(s.text, { h: 0.6, ink: '#ffffff', back: '#17181c' }); face.position.set(s.x, 0.95, s.z + 0.1); world.add(face); }
    house(track.shed.x, -1.35, M.roof2, 'text'); house(track.station.x, -1.35, M.roof, 'match');
    // trees go where there is no track, always the same for the same pattern
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const busy = [...places, ...track.gates.map((g) => ({ x: g.x, z: g.z - 1 })), { x: track.shed.x, z: -1.4 }, { x: track.station.x, z: -1.4 }];
    for (let i = 0, n = 0; i < 260 && n < 16; i++) {
      const x = x0 + 0.8 + rnd() * (x1 - x0 - 1.6), z = z0 - 0.3 + rnd() * (z1 - z0 - 0.1), s = 0.75 + rnd() * 0.5;
      if (busy.every((b) => Math.hypot(b.x - x, b.z - z) > 1.35)) { world.add(tree(x, z, s)); busy.push({ x, z }); n++; }
    }
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, r = Math.hypot(x1 - x0, z1 - z0) / 2 + 2;
    sun.position.set(cx - r * 0.5, r * 1.5, cz + r * 0.5); sun.target.position.set(cx, 0, cz);
    Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 0.1, far: r * 4 }); sun.shadow.camera.updateProjectionMatrix();
    frame(); dirty = true;
  }

  // ---- the camera: fits the whole board, along the screen on a wide one and up it on a tall one
  const corner = new Vector3();
  function frame() {
    const w = host.clientWidth, h = host.clientHeight; if (!w || !h || !track) return;
    renderer.setSize(w, h, false); camera.aspect = w / h;
    const { x0, x1, z0, z1 } = track.bounds, cx = (x0 + x1) / 2, cz = (z0 - 0.9 + z1) / 2, tall = camera.aspect < 1.05 && x1 - x0 > 9;
    heading = (tall ? 1.02 : -0.14) + spin;
    const pitch = Math.min(1.35, Math.max(0.5, (tall ? 0.86 : 0.82) + lift)), dir = new Vector3(Math.sin(heading) * Math.cos(pitch), Math.sin(pitch), Math.cos(heading) * Math.cos(pitch));
    let lo = 5, hi = 240, mx = 0, my = 0;
    const target = new Vector3(cx, 0.3, cz), right = new Vector3(Math.cos(heading), 0, -Math.sin(heading)), over = new Vector3().crossVectors(dir, right).negate().multiplyScalar(-1);
    const span = (d) => {
      camera.position.copy(target).addScaledVector(dir, d); camera.lookAt(target); camera.updateProjectionMatrix(); camera.updateMatrixWorld();
      let l = 9, r = -9, t = -9, b = 9;
      for (const x of [x0, x1]) for (const z of [z0 - 0.9, z1]) for (const y of [-0.4, z < cz ? 2.3 : 0]) { corner.set(x, y, z).project(camera); l = Math.min(l, corner.x); r = Math.max(r, corner.x); b = Math.min(b, corner.y); t = Math.max(t, corner.y); }
      mx = (l + r) / 2; my = (t + b) / 2; return Math.max((r - l) / 1.93, (t - b) / 1.93);
    };
    for (let i = 0; i < 16; i++) { const mid = (lo + hi) / 2; if (span(mid) > 1) lo = mid; else hi = mid; }
    for (let i = 0; i < 3; i++) { span(hi); const reach = Math.tan((camera.fov * Math.PI) / 360) * hi; target.addScaledVector(right, mx * reach * camera.aspect).addScaledVector(over, my * reach); }
    span(hi);
    // signs always face the reader, and never get smaller than 23 pixels
    const unit = h / (2 * Math.tan((camera.fov * Math.PI) / 360) * hi), size = Math.min(1.9, Math.max(1, 23 / (0.95 * unit)));
    for (const f of faces) { f.quaternion.copy(camera.quaternion); f.scale.setScalar(size); }
    dirty = true;
  }

  // ---- trains
  const pool = { red: [], blue: [] };
  function engine(color) {
    const g = new Group(), body = M[color], add = (geo, m, x, y, z = 0) => { const o = new Mesh(geo, m); o.position.set(x, y, z); o.castShadow = true; g.add(o); return o; };
    add(new BoxGeometry(1.5, 0.16, 0.56), M.dark, 0, 0.42); add(new CylinderGeometry(0.25, 0.25, 0.86, 18).rotateZ(Math.PI / 2), body, 0.2, 0.72);
    add(new BoxGeometry(0.56, 0.74, 0.6), body, -0.44, 0.84); add(new BoxGeometry(0.68, 0.09, 0.7), M.dark, -0.44, 1.24); add(new BoxGeometry(0.3, 0.26, 0.62), M.glass, -0.42, 0.98);
    add(new CylinderGeometry(0.11, 0.08, 0.3, 12), M.dark, 0.42, 1.08); add(new SphereGeometry(0.11, 12, 8), M.brass, 0.08, 0.98); add(new CylinderGeometry(0.1, 0.1, 0.06, 12).rotateZ(Math.PI / 2), M.brass, 0.65, 0.72);
    for (const x of [-0.48, 0, 0.48]) for (const z of [-0.27, 0.27]) add(G.wheel, M.dark, x, 0.33, z);
    return g;
  }
  const take = (color) => { let t = pool[color].find((e) => !e.visible); if (!t) { t = engine(color); pool[color].push(t); trains.add(t); } t.visible = true; t.scale.setScalar(SIZE); t.position.y = 0; return t; };
  const put = (t, p, back = false) => { t.position.x = p.x; t.position.z = p.z; t.rotation.y = p.a; dirty = true; return back; };
  function clearTrains() { for (const e of [...pool.red, ...pool.blue]) e.visible = false; for (const l of lamps.values()) l.lamp.material = M.off; dirty = true; }
  const lamp = (node, state) => { const l = lamps.get(node); if (l) { l.lamp.material = M[state]; dirty = true; } };

  // ---- time
  let run = 0, last = 0; const jobs = new Set();
  const drive = (ms, step) => new Promise((done) => { if (ms <= 0) { step(1); dirty = true; done(); return; } jobs.add({ at: 0, ms, step, done }); });
  let shown = true; new IntersectionObserver(([e]) => { shown = e.isIntersecting; if (shown) { last = performance.now(); dirty = true; requestAnimationFrame(loop); } }).observe(host);
  const loop = (now) => {
    if (!shown) return;
    const dt = Math.min(64, now - last); last = now;
    for (const j of jobs) { j.at += dt; j.step(Math.min(1, j.at / j.ms)); dirty = true; if (j.at >= j.ms) { jobs.delete(j); j.done(); } }
    if (dirty) { dirty = false; renderer.render(scene, camera); }
    requestAnimationFrame(loop);
  };
  const stop = () => { run++; for (const j of jobs) j.done(); jobs.clear(); clearTrains(); };

  const gateOf = (node) => track.gates.find((g) => g.node === node);
  const loopsAfterLastGate = (trail) => { const out = []; let i = trail.length; while (i && trail[i - 1].loop) out.unshift(trail[--i].loop); return [i ? gateOf(trail[i - 1].gate).to : track.shed, out]; };

  /** One train. `events` are the engine's own tries in order; it reverses to the last choice whenever the next one starts further back. */
  async function one(events, { matched, say, more = 0 }) {
    stop(); const mine = run, train = take('red'), stack = []; let here = { x: track.shed.x, z: 0, a: 0 }, back = 0;
    put(train, here);
    const slow = calm ? 0 : 1, over = () => mine !== run;
    for (let i = 0; i < events.length && !over(); i++) {
      const e = events[i], pace = slow * Math.max(12, 460 * 0.945 ** i);
      if (e.start !== undefined) {
        stack.length = 0; here = { x: track.shed.x, z: 0, a: 0 }; put(train, here); say({ at: e.start, start: e.start, steps: e.steps, back }); await drive(pace * 0.5, () => {}); continue;
      }
      // go back along whatever this try does not keep
      const undo = [];
      while (stack.length > e.depth) undo.unshift(...stack.pop());
      if (undo.length || e.stuck) {
        const r = rail([...undo, ...(e.stuck ?? [])]); back++; say({ back });
        await drive(pace * 0.8, (t) => { if (!over()) put(train, along(r, r.length * (1 - t))); }); if (over()) return;
      }
      const way = route(track, e.from, gateOf(e.gate).from, e.loops) ?? [], gate = gateOf(e.gate), through = track.segs.find((s) => s.gate === e.gate);
      const r = rail(way), reach = Math.max(0, r.length - 0.4);
      await drive(pace, (t) => { if (!over()) put(train, along(r, reach * t)); }); if (over()) return;
      say({ at: e.at, steps: e.steps, back }); lamp(e.gate, e.passed ? 'go' : 'stop');
      if (e.passed) { stack.push([...way, through]); const g = rail([through]); await drive(pace * 0.5, (t) => { if (!over()) put(train, along(g, g.length * t)); }); if (over()) return; } else {
        await drive(pace * 0.45, () => {}); if (over()) return;
        if (events[i + 1]) events[i + 1].stuck = way;
      }
      if (pace > 60) lamp(e.gate, 'off'); else if (i % 6 === 0) for (const l of lamps.values()) l.lamp.material = M.off;
      here = gate;
    }
    if (over()) return;
    if (matched && !more) {
      const r = rail(route(track, matched.from, track.station, matched.loops) ?? []); await drive(700 * slow, (t) => { if (!over()) put(train, along(r, r.length * t)); });
    }
  }

  /** A train on every branch. For each character: which gates have a train waiting, which of them open, and where those go next. */
  async function many(stages, { say }) {
    stop(); const mine = run, over = () => mine !== run, pace = calm ? 0 : Math.max(120, Math.min(620, 9000 / stages.length));
    let waiting = new Map();
    for (let i = 0; i < stages.length && !over(); i++) {
      const { moves, open = [], shut = [], at, steps, trains: n, done } = stages[i], next = new Map(), going = [];
      for (const g of open) lamp(g, 'go');
      for (const g of shut) { lamp(g, 'stop'); const t = waiting.get(g); if (t) { waiting.delete(g); going.push([null, t]); } }
      for (const { gate, to, end } of moves) {
        const start = gate ? gateOf(gate).to : track.shed, goal = end ? track.station : gateOf(to).from, way = route(track, start, goal) ?? [];
        const r = rail(gate ? [track.segs.find((s) => s.gate === gate), ...way] : way), key = end ? 'end' : to; let t = gate && waiting.get(gate);
        if (t) waiting.delete(gate); else t = take('blue');
        put(t, along(r, 0)); going.push([{ r, reach: end ? r.length : Math.max(0, r.length - 0.4) }, t]);
        if (next.has(key)) going.at(-1).push(true); else next.set(key, t);
      }
      say({ at, steps, trains: n });
      await drive(pace, (k) => { if (over()) return; for (const [way, t] of going) if (way) put(t, along(way.r, way.reach * k)); else t.scale.setScalar(Math.max(0.001, SIZE * (1 - k * 2))); });
      if (over()) return;
      for (const [way, t, merged] of going) if (!way || merged) t.visible = false;      // two trains on one spot are one train from here on
      for (const t of waiting.values()) t.visible = false;
      waiting = next; await drive(pace * 0.45, () => {}); for (const l of lamps.values()) l.lamp.material = M.off;
      if (done) return;
    }
  }

  // ---- looking round
  const el = renderer.domElement; let held = null;
  el.addEventListener('pointerdown', (e) => { held = { x: e.clientX, y: e.clientY, spin, lift }; el.setPointerCapture(e.pointerId); });
  el.addEventListener('pointermove', (e) => { if (!held) return; spin = held.spin - (e.clientX - held.x) * 0.006; if (e.pointerType === 'mouse') lift = Math.max(-0.3, Math.min(0.5, held.lift + (e.clientY - held.y) * 0.004)); frame(); });
  const drop = () => { held = null; }; el.addEventListener('pointerup', drop); el.addEventListener('pointercancel', drop);
  el.addEventListener('dblclick', () => { spin = lift = 0; frame(); });
  new ResizeObserver(frame).observe(host);
  return { build, one, many, stop, loopsAfterLastGate, frame };
}

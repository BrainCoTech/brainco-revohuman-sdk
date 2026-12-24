// The comparison triangle as a particle scene: the transition from the hero to the system section.
// The canvas fills the whole section; the triangle sits where the SVG fallback would be (.radar box).
// Stages: 0 grid only, 1 ego video, 2 teleoperation trace their outlines, 3 RevoHuman traces its outline and fills
// with light. Values are the Tech Blog benchmark (750 attempts per method), each axis scaled to the best method;
// precision runs from 25 mm contact error at the centre to exact at the edge. Same values as radar.js.
// Axis labels are HTML, projected from the axis tips every frame; RevoHuman's numbers come up on them at stage 3.
import * as THREE from 'three';
import { createStage } from './stage.js';
import { EffectComposer } from '../vendor/postprocessing/EffectComposer.js';
import { RenderPass } from '../vendor/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../vendor/postprocessing/UnrealBloomPass.js';
import { OutputPass } from '../vendor/postprocessing/OutputPass.js';
import { dust } from './fx.js';

// axes: top, lower right, lower left; [en, zh, RevoHuman's value]
const AX = [['Task success', '任务成功率', '99.6%'], ['Precision', '接触精度', '5.26 mm'], ['Demos per hour', '每小时成功示范', '244 / h']];
const SERIES = [                                                          // index = shader series (2 unused)
  { v: [1, (25 - 19.82) / 25, 1], color: [0.72, 0.76, 0.82], style: 'dot' },                 // ego video: 99.6%, 19.82 mm, 262 / h
  { v: [47.1 / 99.6, 1, 59 / 262], color: [0.78, 0.81, 0.86], style: 'dash' },              // teleoperation: 47.1%, exact, 59 / h
  { v: [0, 0, 0], color: [0, 0, 0], style: 'none' },
  { v: [1, (25 - 5.26) / 25, 244 / 262], color: [0.3, 0.62, 1.0], style: 'ours' },          // RevoHuman: 99.6%, 5.26 mm, 244 / h
];
const ORDER = [0, 1, 9, 2];                                               // the stage each series is drawn at (minus one)
const ANG = [90, -30, 210].map((d) => d * Math.PI / 180);   // top, lower right, lower left (y up)
const pt = (i, r) => new THREE.Vector2(Math.cos(ANG[i]) * r, Math.sin(ANG[i]) * r);

const VERT = `
attribute vec3 aStart;
attribute vec3 color;
attribute float aSeries;      // 0..3 the methods, 4 grid, 5 RevoHuman's fill
attribute float aDelay;
attribute float aSize;
attribute float aAlpha;
uniform vec4 uProg;
uniform float uGrid;
uniform float uTime;
uniform float uScale;
uniform float uPulse;
varying vec3 vColor;
varying float vAlpha;
void main() {
  float pr = aSeries > 4.5 ? uProg.w : aSeries > 3.5 ? uGrid : aSeries < 0.5 ? uProg.x : aSeries < 1.5 ? uProg.y : aSeries < 2.5 ? uProg.z : uProg.w;
  float k0 = clamp(pr * 2.4 - aDelay, 0.0, 1.0);
  float k = 1.0 - pow(1.0 - k0, 3.0);
  float isLine = 1.0 - step(3.5, aSeries);                                      // 0..3: the methods' outlines
  float head = isLine * step(0.001, k0) * (1.0 - smoothstep(0.0, 0.3, k0));   // the pen tip: points glow as they are drawn
  vec3 p = mix(aStart, position, k);
  float r = length(position.xy);
  float fill = step(4.5, aSeries);                      // 5 = RevoHuman's fill
  p.z += fill * k * (sin(uTime * 1.3 - r * 9.0) * 0.012 + 0.01);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float ring = fill * uPulse * exp(-pow((r - uPulse * 1.1) * 9.0, 2.0)) * 2.0;   // one bright ring sweeps out when it completes
  gl_PointSize = uScale * aSize * (1.0 + ring * 0.6 + head * 1.2) / -mv.z;
  vColor = color * (1.0 + ring + head * 2.2);
  vAlpha = aAlpha * smoothstep(0.0, 0.35, k);
}`;
const FRAG = `
precision mediump float;
varying vec3 vColor;
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  float a = smoothstep(0.5, 0.05, d) * vAlpha;
  gl_FragColor = vec4(vColor * a, a);
}`;

/** @returns {{stage, setStage(n)}} */
export function initEdge(section, radarBox) {
  const host = section.querySelector('.edge-pin') || section;     // the pinned viewport-high box the scene lives in
  const canvas = document.createElement('canvas');
  canvas.className = 'edge-bg';
  canvas.setAttribute('aria-hidden', 'true');
  host.prepend(canvas);
  const axes = document.createElement('div');
  axes.className = 'edge-axes';
  axes.setAttribute('aria-hidden', 'true');
  const zh = document.documentElement.lang.startsWith('zh');
  axes.innerHTML = AX.map(([en, z, val]) => `<span class="edge-ax"><b>${val}</b><em data-en="${en}" data-zt="${z}">${zh ? z : en}</em></span>`).join('');
  host.append(axes);
  const tags = Array.from(axes.children);

  // ---------- points ----------
  let seed = 3;
  const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const P = [], S = [], C = [], SER = [], DEL = [], SZ = [], AL = [];
  const scatter = (x, y, z, spread) => {               // where a point starts: off the plane, mostly above and in front
    const a = rand() * Math.PI * 2, d = spread * (0.35 + rand());
    return [x + Math.cos(a) * d * 0.8, y + Math.abs(Math.sin(a)) * d * 0.9 + 0.25 * spread, z + (0.2 + rand()) * spread];
  };
  const add = (x, y, z, ser, delay, size, alpha, col, spread) => {
    P.push(x, y, z); S.push(...scatter(x, y, z, spread)); SER.push(ser); DEL.push(delay); SZ.push(size); AL.push(alpha);
    const j = 0.82 + rand() * 0.36; C.push(col[0] * j, col[1] * j, col[2] * j);
  };
  // trace a closed polygon; `keep(s)` decides which arc positions get points (dashes, dots)
  function outline(verts, ser, { step, size, alpha, col, keep = () => true, jitter = 0.004, spread = 1.0, z = 0, span = 1.2 }) {
    const n = verts.length, segs = [];
    let total = 0;
    for (let i = 0; i < n; i++) { const a = verts[i], b = verts[(i + 1) % n], l = a.distanceTo(b); segs.push([a, b, l, total]); total += l; }
    for (let s = 0; s < total; s += step) {
      if (!keep(s)) continue;
      const g = segs.find((q) => s < q[3] + q[2]) || segs[n - 1], u = (s - g[3]) / g[2];
      const x = g[0].x + (g[1].x - g[0].x) * u + (rand() - 0.5) * jitter, y = g[0].y + (g[1].y - g[0].y) * u + (rand() - 0.5) * jitter;
      add(x, y, z + (rand() - 0.5) * jitter, ser, (s / total) * span + rand() * 0.03, size * (0.8 + rand() * 0.4), alpha, col, spread);
    }
  }
  // grid: four rings and three spokes, dim; they gather first
  const GRID = [0.62, 0.7, 0.8];
  [0.25, 0.5, 0.75, 1].forEach((r) => outline([0, 1, 2].map((i) => pt(i, r)), 4, { step: 0.008, size: 0.75, alpha: r === 1 ? 0.55 : 0.26, col: GRID, spread: 0.6, span: 0.6 }));
  [0, 1, 2].forEach((i) => { const e = pt(i, 1); for (let s = 0.01; s < 1; s += 0.01) add(e.x * s, e.y * s, 0, 4, s * 0.5, 0.75, 0.26, GRID, 0.6); });
  // the methods
  SERIES.forEach((o, k) => {
    const verts = o.v.map((r, i) => pt(i, r));
    const draw = { spread: 0.03 };                      // lines are traced in place (the pen tip glows), not flown in
    if (o.style === 'dot') outline(verts, k, { ...draw, step: 0.03, size: 2.6, alpha: 1, col: o.color });
    if (o.style === 'dash') outline(verts, k, { ...draw, step: 0.0028, size: 1.3, alpha: 0.9, col: o.color, keep: (s) => s % 0.12 < 0.06 });
    if (o.style === 'line') outline(verts, k, { ...draw, step: 0.0009, size: 1.3, alpha: 1, col: o.color, jitter: 0.0008 });   // solid: dense, one notch brighter
    if (o.style === 'ours') {
      // the subject: a thick, bright outline (three passes) and a dense glowing fill
      outline(verts, k, { ...draw, step: 0.0009, size: 2.4, alpha: 0.9, col: [0.28, 0.6, 1.0], jitter: 0.0012 });   // the subject: one crisp brand-blue line, no halo
      // the fill: uniform inside the triangle, light at the top fading to deep blue, rising in after the outline
      const [A, B, Cc] = verts;
      for (let m = 0; m < 20000; m++) {
        let u = rand(), w = rand(); if (u + w > 1) { u = 1 - u; w = 1 - w; }
        const x = A.x + u * (B.x - A.x) + w * (Cc.x - A.x), y = A.y + u * (B.y - A.y) + w * (Cc.y - A.y);
        const g = (y + 0.5) / 1.4, col = [0.06 + 0.3 * g, 0.3 + 0.38 * g, 0.85 + 0.15 * g];
        add(x, y, (rand() - 0.5) * 0.01, 5, 0.6 + Math.hypot(x, y) * 0.5 + rand() * 0.08, 0.7, 0.17, col, 0.7);
      }
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  geo.setAttribute('aStart', new THREE.Float32BufferAttribute(S, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  geo.setAttribute('aSeries', new THREE.Float32BufferAttribute(SER, 1));
  geo.setAttribute('aDelay', new THREE.Float32BufferAttribute(DEL, 1));
  geo.setAttribute('aSize', new THREE.Float32BufferAttribute(SZ, 1));
  geo.setAttribute('aAlpha', new THREE.Float32BufferAttribute(AL, 1));
  const uniforms = { uProg: { value: new THREE.Vector4() }, uGrid: { value: 0 }, uTime: { value: 0 }, uScale: { value: 1 }, uPulse: { value: 0 } };
  const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const cloud = new THREE.Points(geo, mat);
  cloud.frustumCulled = false;

  const plane = new THREE.Group();
  plane.add(cloud);
  // a soft blue glow behind the triangle that comes up with RevoHuman (the hero's backlight, carried over)
  const glowTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const x = c.getContext('2d'), gr = x.createRadialGradient(128, 128, 0, 128, 128, 128);
    for (let i = 0; i <= 12; i++) { const r = i / 12; gr.addColorStop(r, `rgba(40,130,240,${(0.16 * Math.pow(1 - r, 2.2)).toFixed(4)})`); }
    x.fillStyle = gr; x.fillRect(0, 0, 256, 256);
    return new THREE.CanvasTexture(c);
  })();
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 3.6), new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }));
  glow.position.set(0, -0.05, -0.05);
  plane.add(glow);
  const motes = dust(new THREE.Vector3(0, 0, 0), new THREE.Vector3(2.6, 1.6, 1.2), 320);

  // ---------- staging ----------
  const params = new URLSearchParams(location.search);
  let want = 0, pulse = 0, pulsed = false;
  const prog = [0, 0, 0, 0];
  let grid = 0;
  const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
  section.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    const r = host.getBoundingClientRect();
    mouse.tx = ((e.clientX - r.left) / r.width) * 2 - 1; mouse.ty = ((e.clientY - r.top) / r.height) * 2 - 1;
  }, { passive: true });

  // labels on the lines themselves (instead of a legend): a hairline from a point on each outline to its name
  // each other method names only the axis it falls short on
  const TAGS = [
    { s: 0, en: 'Ego video', zh: '第一视角视频', sub: ['19.82 mm contact error', '接触误差 19.82 mm'], at: [1, 2, 0.35], off: [30, 120] },
    { s: 1, en: 'Teleoperation', zh: '遥操作', sub: ['47.1% success · 59 / h', '成功率 47.1% · 59 / h'], at: [0, 2, 0.45], off: [-170, -30] },
    { s: 3, en: 'RevoHuman', zh: 'RevoHuman', at: [0, 1, 0.35], off: [150, -30] },
  ];
  const NS = 'http://www.w3.org/2000/svg';
  const lines = document.createElementNS(NS, 'svg');
  lines.setAttribute('class', 'edge-lines'); lines.setAttribute('aria-hidden', 'true');
  host.append(lines);
  const tagEls = TAGS.map((g) => {
    const ln = document.createElementNS(NS, 'line'), dot = document.createElementNS(NS, 'circle'), box = document.createElementNS(NS, 'rect');
    dot.setAttribute('r', g.s === 3 ? 3 : 2.2); box.setAttribute('width', 6); box.setAttribute('height', 6);
    const grp = document.createElementNS(NS, 'g'); grp.setAttribute('class', 'tag-l' + (g.s === 3 ? ' ours' : ''));
    grp.append(ln, dot, box); lines.append(grp);
    const el = document.createElement('span');
    el.className = 'edge-tag s' + g.s + (g.s === 3 ? ' ours' : '');   // a swatch of the series' line style sits before the name
    el.innerHTML = `<span data-en="${g.en}" data-zt="${g.zh}">${zh ? g.zh : g.en}</span>` + (g.sub ? `<small data-en="${g.sub[0]}" data-zt="${g.sub[1]}">${zh ? g.sub[1] : g.sub[0]}</small>` : '');
    axes.append(el);
    return { g, ln, dot, box, grp, el };
  });
  const anchor = (g) => {                                   // a point on the series' outline, in the triangle plane
    const vv = SERIES[g.s].v, a = pt(g.at[0], vv[g.at[0]]);
    if (g.at.length === 1) return a;
    const b = pt(g.at[1], vv[g.at[1]]);
    return a.lerp(b, g.at[2] ?? 0.5);
  };

  const v = new THREE.Vector3();
  const stage = createStage(canvas, {
    fov: 30, near: 0.1, far: 40,
    bloom: { EffectComposer, RenderPass, UnrealBloomPass, OutputPass, strength: 0.15, radius: 0.25, threshold: 0.95 },
    onFrame(dt, t) {
      const still = params.get('stage') !== null;
      grid += (1 - grid) * (still ? 1 : Math.min(dt * 1.2, 1));
      // scrub: each outline's progress follows the scroll (want 0..4, series i draws over want i..i+1), eased a little
      // so wheel steps don't jump
      for (let i = 0; i < 4; i++) { const tgt = Math.min(1, Math.max(0, want - ORDER[i])); prog[i] += (tgt - prog[i]) * (still ? 1 : Math.min(dt * 7, 1)); if (Math.abs(tgt - prog[i]) < 0.003) prog[i] = tgt; }
      if (prog[3] > 0.95 && !pulsed) { pulsed = true; pulse = 0.001; }
      if (prog[3] < 0.2) pulsed = false;
      if (pulse > 0) pulse = pulse >= 1 ? 0 : pulse + dt * 0.55;
      uniforms.uProg.value.set(...prog);
      uniforms.uGrid.value = grid;
      uniforms.uTime.value = t;
      uniforms.uPulse.value = pulse;
      glow.material.opacity = 0.05 + prog[3] * 0.22;

      // the triangle lands on the .radar box: its radius is about 0.42 of the box width
      const sr = host.getBoundingClientRect(), br = radarBox.getBoundingClientRect();
      const cx = br.left - sr.left + br.width / 2, cy = br.top - sr.top + br.height * 0.55;
      const rpx = br.width * 0.40, H = stage.height, W = stage.width;
      const dist = H / (2 * Math.tan(THREE.MathUtils.degToRad(15)) * rpx);
      mouse.x += (mouse.tx - mouse.x) * Math.min(dt * 2.5, 1); mouse.y += (mouse.ty - mouse.y) * Math.min(dt * 2.5, 1);
      plane.rotation.set(-0.42 + mouse.y * 0.05, mouse.x * 0.08, 0);   // level at rest: the two lower corners at one height
      stage.camera.position.set(0, 0, dist);
      stage.camera.lookAt(0, 0, 0);
      stage.camera.setViewOffset(W, H, W / 2 - cx, H / 2 - cy, W, H);
      const px = H * stage.renderer.getPixelRatio();
      uniforms.uScale.value = px * dist * 0.00095;         // point size independent of how far the camera sits
      motes.update(t);
      motes.material.uniforms.uScale.value = px * dist * 0.0016;
      motes.material.uniforms.uAlpha.value = 0.7;

      plane.updateMatrixWorld(true);
      tags.forEach((el, i) => {
        const e = pt(i, i === 0 ? 1.24 : 1.1);                 // the number sits on the axis name: lift the top one clear of the tip
        v.set(e.x, e.y - (i === 0 ? 0 : 0.06), 0).applyMatrix4(plane.matrixWorld).project(stage.camera);
        el.style.transform = `translate(${((v.x * 0.5 + 0.5) * W).toFixed(1)}px, ${((-v.y * 0.5 + 0.5) * H).toFixed(1)}px) translate(-50%, -50%)`;
        el.classList.toggle('on', grid > 0.6);
        el.classList.toggle('hi', prog[3] > 0.9);
      });
      lines.setAttribute('viewBox', `0 0 ${W} ${H}`);
      const os = Math.min(1, W / 1000);                    // narrow screens: shorter leader lines
      tagEls.forEach((T) => {
        const { g, ln, dot, box, grp, el } = T;
        const e = anchor(g);
        v.set(e.x, e.y, 0).applyMatrix4(plane.matrixWorld).project(stage.camera);
        const ox = g.off[0] * os, oy = g.off[1] * os;
        const x0 = (v.x * 0.5 + 0.5) * W, y0 = (-v.y * 0.5 + 0.5) * H, x1 = x0 + ox, y1 = y0 + oy;
        const k = Math.min(Math.max((prog[g.s] - 0.75) / 0.25, 0), 1);           // the line grows once the outline is drawn
        ln.setAttribute('x1', x0.toFixed(1)); ln.setAttribute('y1', y0.toFixed(1));
        ln.setAttribute('x2', (x0 + ox * k).toFixed(1)); ln.setAttribute('y2', (y0 + oy * k).toFixed(1));
        dot.setAttribute('cx', x0.toFixed(1)); dot.setAttribute('cy', y0.toFixed(1));
        box.setAttribute('x', (x1 - 3).toFixed(1)); box.setAttribute('y', (y1 - 3).toFixed(1));
        grp.style.opacity = k > 0 ? 1 : 0;
        box.style.opacity = k >= 1 ? 1 : 0;
        const right = g.off[0] >= 0;
        if (T.w === undefined || T.W !== W) { T.w = el.offsetWidth; T.W = W; }   // keep the name on screen
        const tx = right ? Math.min(x1 + 10, W - 8 - T.w) : Math.max(x1 - 10, 8 + T.w);
        el.style.transform = `translate(${tx.toFixed(1)}px, ${y1.toFixed(1)}px) translate(${right ? '0' : '-100%'}, -50%)`;
        el.classList.toggle('on', k >= 1);
      });
    },
  });
  stage.scene.add(motes, plane);
  section.classList.add('edge3d');
  return {
    stage,
    setStage(n) { want = n; },
  };
}

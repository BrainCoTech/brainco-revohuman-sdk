// MG element kit for the web page: plaster glove, ultramarine sketch lines and annotations.

// Orange is reserved for contact and force. Everything else is ink, plaster or ultramarine.
import * as THREE from 'three';

export const MG = {
  ultra: '#e5e5e7', ultraInk: '#c7c7cc', ultraSoft: '#8e8e93',
  ink: '#f5f5f7', graphite: '#c7c7cc', paper: '#EEF1F2', contact: '#ff6a2b',
  mono: 'ui-monospace, Consolas, "Cascadia Mono", monospace',
};

export const clamp = (x, a = 0, b = 1) => Math.min(Math.max(x, a), b);
export const seg = (t, a, b) => clamp((t - a) / (b - a));
export const eOut = x => 1 - Math.pow(1 - clamp(x), 4);
export const eIO = x => 0.5 - 0.5 * Math.cos(Math.PI * clamp(x));
export function hash(n) { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); }

// ── 3D: plaster look ────────────────────────────────────
export const PLASTER = () => new THREE.MeshStandardMaterial({ color: 0xe6e2da, roughness: 0.72, metalness: 0, side: THREE.DoubleSide });

/** Turn a glove.js Hand into the plaster sculpture: plaster exo and tracker, cream cuffs, taxel points hidden.
 *  Adds h.chains (joint links per finger, root to tip), h.fly (assembly directions) and h.ringCentre(cuffIndex). */
export function plasterize(h) {
  const mat = PLASTER();
  for (const k of ['exo', 'tracker']) for (const m of h.layers[k]) {
    if (!m.geometry.attributes.normal) m.geometry.computeVertexNormals();
    m.material = mat;
  }
  for (const c of h.cuffs) {
    const col = c.mesh.geometry.attributes.color;
    for (let i = 0; i < col.count; i++) col.setXYZ(i, 0.98, 0.955, 0.92);
    col.needsUpdate = true;
  }
  h.mats.cuff.opacity = 1; h.mats.cuff.depthWrite = true; h.mats.cuff.transparent = false;
  h.setLayer('taxel', { visible: false });
  const names = h.def.links.map(l => l.name), order = ['CMR', 'CMP', 'MCP', 'PIP', 'DIP'];
  h.chains = ['thumb', 'index', 'middle', 'ring', 'little'].map(f =>
    names.map((n, i) => (n.includes(`_${f}_`) && !/MPR/.test(n) ? i : -1)).filter(i => i >= 0)
      .sort((a, b) => order.findIndex(o => names[a].includes(o)) - order.findIndex(o => names[b].includes(o))));
  h.fly = h.nodes.map((_, i) => new THREE.Vector3(hash(i * 3.1) - 0.5, hash(i * 5.7) - 0.3, hash(i * 7.3) - 0.5).normalize().multiplyScalar(0.06 + hash(i) * 0.06));
  return h;
}

/** Assembly: u in seconds from the start; each link flies in from h.fly[i], staggered. Call right after setPose. */
export function assemble(h, u, dur = 0.9, stagger = 0.03) {
  for (let i = 0; i < h.nodes.length; i++) {
    const k = eOut(seg(u, i * stagger, i * stagger + dur));
    if (k >= 1) continue;
    const e = h.nodes[i].matrix.elements, d = h.fly[i], s = 1 - k;
    e[12] += d.x * s; e[13] += d.y * s; e[14] += d.z * s;
    h.nodes[i].matrixWorldNeedsUpdate = true;
  }
  h.group.updateMatrixWorld(true);
}

const _v = new THREE.Vector3();
/** World point -> CSS pixels inside a w x h box. */
export function proj(v, camera, w, h) { _v.copy(v).project(camera); return [(_v.x * 0.5 + 0.5) * w, (-_v.y * 0.5 + 0.5) * h, _v.z]; }
export function linkWorld(h, i, local) { const v = local ? local.clone() : new THREE.Vector3(); return v.applyMatrix4(h.nodes[i].matrixWorld); }
/** Centre of a cuff's taxels, in world space. */
export function cuffCentre(h, ci) {
  const c = h.cuffs[ci], t = c.tax, n = t.length / 3, v = new THREE.Vector3();
  for (let i = 0; i < n; i++) { v.x += t[i * 3]; v.y += t[i * 3 + 1]; v.z += t[i * 3 + 2]; }
  return v.multiplyScalar(1 / n).applyMatrix4(h.nodes[c.def.link].matrixWorld);
}

// ── 2D: lines and annotations (canvas 2D, CSS pixels) ────
export function line(c, x0, y0, x1, y1, col, w = 1, k = 1) {
  if (k <= 0) return; c.strokeStyle = col; c.lineWidth = w; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x0 + (x1 - x0) * k, y0 + (y1 - y0) * k); c.stroke();
}
export function ring(c, x, y, r, col, w = 1, k = 1) {
  if (k <= 0) return; c.strokeStyle = col; c.lineWidth = w; c.beginPath(); c.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * k); c.stroke();
}
export function dot(c, x, y, r, col) { c.fillStyle = col; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); }
export function square(c, x, y, s, col, w = 1) { c.strokeStyle = col; c.lineWidth = w; c.strokeRect(x - s / 2, y - s / 2, s, s); }
/** Tracking box: a square inside a square. */
export function trackBox(c, x, y, col, s = 26, k = 1) {
  if (k <= 0) return; c.save(); c.globalAlpha *= k; square(c, x, y, s, col, 1); square(c, x, y, s * 0.4, col, 1); c.restore();
}
export function dotGrid(c, w, h, col, step = 28, r = 1) {
  c.fillStyle = col;
  for (let y = step / 2; y < h; y += step) for (let x = step / 2; x < w; x += step) { c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); }
}
/** Joint circles + bone lines, grown finger by finger from the base. pts[f] = projected joints of finger f. */
export function skeleton(c, pts, u, col, rScale = 1) {
  pts.forEach((p, fi) => {
    for (let k = 0; k < p.length; k++) {
      const s = seg(u, fi * 0.1 + k * 0.07, 0.25 + fi * 0.1 + k * 0.07);
      if (k) line(c, p[k - 1][0], p[k - 1][1], p[k][0], p[k][1], col, 1, s);
      ring(c, p[k][0], p[k][1], (4 + ((k + fi) % 3) * 4) * rScale, col, 1, s);
    }
  });
}
/** Numbered leader: a ring on the anchor, a diagonal to a horizontal shelf, "01 Label" above the shelf, a note below.
 *  side = 1: the label block starts at lx and runs right (left margin); side = -1: it ends at lx and runs left.
 *  k = 0..1 grows it. th = {ls, ss, ns, text, sub}: label / note / number sizes and colours. Returns the shelf width. */
export function leader(c, ax, ay, lx, ly, num, label, sub, col, k = 1, side = 1, font = 'Inter, "Segoe UI", sans-serif', th = {}) {
  const LS = th.ls || 13, SS = th.ss || 11, NS = th.ns || 11, tText = th.text || MG.ink, tSub = th.sub || '#a1a1a6';
  if (k <= 0) return 0;
  c.save();
  c.font = `600 ${LS}px ${font}`; const lw = c.measureText(label).width;
  c.font = `500 ${NS}px ${MG.mono}`; const nw = c.measureText(num).width;
  c.font = `400 ${SS}px ${font}`; const sw = sub ? c.measureText(sub).width : 0;
  const L = Math.max(nw + 8 + lw, sw) + 6, inner = lx + side * L;
  const a = seg(k, 0, 0.3), b = seg(k, 0.2, 0.6), sh = seg(k, 0.5, 0.8), tx = seg(k, 0.65, 1);
  ring(c, ax, ay, 4.5, col, 1, a);
  const dx = inner - ax, dy = ly - ay, d = Math.hypot(dx, dy) || 1;
  line(c, ax + dx / d * 4.5, ay + dy / d * 4.5, inner, ly, col, 1, b);
  line(c, inner, ly, lx, ly, col, 1, sh);
  if (tx > 0) {
    c.globalAlpha *= tx; c.textBaseline = 'alphabetic'; c.textAlign = 'left';
    c.shadowColor = th.shadow || MG.paper; c.shadowBlur = 6;   // paper halo: the label stays legible over the plaster
    const x0 = side > 0 ? lx : lx - L + 6;
    c.fillStyle = col; c.font = `500 ${NS}px ${MG.mono}`; c.fillText(num, x0, ly - 7);
    c.fillStyle = tText; c.font = `600 ${LS}px ${font}`; c.fillText(label, x0 + nw + 8, ly - 7);
    if (sub) { c.fillStyle = tSub; c.font = `400 ${SS}px ${font}`; c.fillText(sub, x0, ly + SS + 6); }
  }
  c.restore();
  return L;
}

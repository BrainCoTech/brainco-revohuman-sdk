// Hero: the glove itself, drawn as particles. The right glove (WebXR hand inside, exoskeleton, touch cuffs, wrist
// tracker) raised with its back to the viewer, held still (12-07: nothing moves by itself). Every point is tied to its
// part: points on the hand follow the skinning, points on the rigid parts follow their mesh.
//   entrance  the points fade in where they are, wrist to fingertips
//   depth     near points bright, far points dim
// Drag turns it all the way round, double-click puts it back. ?hclip=NAME&hfrom=SECONDS shows a recording's frame instead.
import * as THREE from 'three';
import { Hand, ClipPlayer, loadClip } from './glove.js';
import { createStage } from './stage.js';
import { productLook } from './fx.js';

const SHIFT = 0.22;                // the glove sits this far right of centre (fraction of the canvas width)
const SPEED = 0.5;
// the recording the hero plays: HERO_FROM null starts a little before its hardest press and runs through the clip;
// with HERO_SPAN it swings back and forth over [HERO_FROM, HERO_FROM + HERO_SPAN] s, easing at both ends
// 'wave' (11-26): no recording, an open hand whose fingers curl one after another (little finger to index, then the
// thumb) and open again, so the exoskeleton's joints are seen moving; no contact, so the cuffs stay cool
const HERO_CLIP = 'wave', HERO_FROM = null, HERO_SPAN = 0, HERO_RATE = 0.45;
const WAVE_T = 8.0, WAVE_GAP = 0.55, WAVE_LEN = 2.9;      // cycle, delay between fingers, one finger's curl (s)
// right hand, glove.json order: per finger DIP, PIP, MCP, MPR (spread); thumb DIP, PIP, MCP, CMR, CMP
const OPEN = { index: [0.10, 0.12, 0.10, 0.04], middle: [0.10, 0.14, 0.08, -0.08], ring: [0.10, 0.14, 0.08, -0.20], little: [0.12, 0.16, 0.10, -0.42],
  thumb: [0.05, 0.12, -0.65, 0.18, 1.65] };
const CURL = [0.85, 1.25, 0.95, 0];                       // added at full curl
const TCURL = [-0.55, 0.30, -0.25, 0.05, 0.15];
function wavePose(t, q) {
  const bump = (i) => { const u = (((t - i * WAVE_GAP) % WAVE_T) + WAVE_T) % WAVE_T / WAVE_LEN; return u < 1 ? Math.pow(Math.sin(Math.PI * u), 2) * 0.85 : 0; };
  ['little', 'ring', 'middle', 'index'].forEach((f, i) => {
    const o = 21 + 4 * ['index', 'middle', 'ring', 'little'].indexOf(f), c = bump(i);
    for (let k = 0; k < 4; k++) q[o + k] = OPEN[f][k] + CURL[k] * c;
  });
  const c = bump(4);
  for (let k = 0; k < 5; k++) q[37 + k] = OPEN.thumb[k] + TCURL[k] * c;
  return q;
}                 // animation speed (1 = the earlier pace)
// entrance (11-27: faster and cleaner): each point flies in from a little outside its place on the glove, straight
// towards the glove's centre line, fading in as it lands; the landing runs wrist to fingertips
const GATHER = 0.85;               // each point's flight (s)
const WAVE = 0.55;                 // wrist-to-tip delay of the gathering (s)
const SPREAD = [0.25, 0.55];       // how far out a point starts, as a fraction of its distance from the glove's centre
// per part: crisp monochrome white/silver specimen look (Direction B Scanline Tear)
const LOOK = {
  skin: { col: [0.3, 0.52, 1.0], dens: 0.9 },
  exo: { col: [0.96, 0.98, 1.0], dens: 2.0 },
  cuff: { col: [1.0, 1.0, 1.0], dens: 1.7 },
  tracker: { col: [0.74, 0.80, 0.90], dens: 1.0 },
};

const VERT = `
attribute vec3 color; attribute float aSize; attribute float aHeat; attribute float aPhase; attribute float aIn;
uniform float uScale, uTime, uScan, uFocus, uTear;
varying vec3 vColor; varying float vA;
float hash11(float p) {
  return fract(sin(p * 127.1) * 43758.5453123);
}
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  // Direction B: vertical scanline frontier in view-lateral Y (camera looks from -X toward +X, so +Y is screen-left!)
  float band = exp(-pow((wp.y - uScan) / 0.011, 2.0));
  // Left of scan frontier (wp.y > uScan): tear horizontal Z-bands leftward along +Y
  float past = smoothstep(uScan - 0.006, uScan + 0.012, wp.y);
  float rowId = floor(wp.z * 210.0);
  float r1 = hash11(rowId + 11.7);
  float r2 = hash11(rowId * 1.7 + 3.1);
  float bandShift = (0.012 + pow(r1, 2.1) * 0.145) * past * uTear;
  // Keep ~45% points near original anatomy so DV3 finger silhouette stays sharp while ~55% tear leftward
  float tearMask = step(0.42, fract(aPhase * 1.91 + r2));
  wp.y += bandShift * tearMask;

  vec4 mv = viewMatrix * wp;
  mv.xyz -= normalize(mv.xyz) * 0.002;
  gl_Position = projectionMatrix * mv;
  float depth = clamp(1.18 - (-mv.z - uFocus) * 6.5, 0.36, 1.0);
  // Crisp even-row scanline modulation on torn side
  float scanMod = mix(1.0, 0.42 + 0.58 * mod(rowId, 2.0), past * uTear * 0.7);
  vec3 warm = vec3(0.94, 0.53, 0.33);
  vec3 scanBlue = vec3(0.36, 0.63, 0.90);
  vColor = mix(color, warm, aHeat) * (1.0 + band * 0.65) + scanBlue * band * 0.95;
  vA = depth * scanMod * mix(1.0, 0.68, tearMask * past * uTear) * (1.0 + aHeat * 0.55) * aIn;
  gl_PointSize = uScale * aSize * (1.0 + band * 0.55 + aHeat * 1.1) * mix(0.55, 1.0, aIn) / -mv.z;
}`;
const FRAG = `
precision mediump float;
varying vec3 vColor; varying float vA; uniform float uAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  float a = smoothstep(0.5, 0.05, d) * vA * uAlpha;
  gl_FragColor = vec4(vColor * a, a);
}`;

const HQ = new URLSearchParams(location.search);
const HCLIP = HQ.get('hclip') || HERO_CLIP, HFROM = HQ.get('hfrom') !== null ? +HQ.get('hfrom') : HERO_FROM;
const HSPAN = HQ.get('hspan') !== null ? +HQ.get('hspan') : HERO_SPAN, HRATE = HQ.get('hrate') !== null ? +HQ.get('hrate') : HERO_RATE;

export async function initHero(canvas, glove) {
  const SYN = HCLIP === 'wave', waveQ = new Float32Array(42), noTouch = new Float32Array(241);
  const clip = SYN ? null : await loadClip(undefined, 'clip_' + (HCLIP || 'cap'));
  const hand = new Hand(glove, 'right');
  productLook(hand);
  const player = SYN ? null : new ClipPlayer(clip);
  // start a little before the 3 s where the right hand presses hardest, so the cuffs warm up soon after the entrance
  const START = SYN ? 0 : HFROM !== null ? HFROM : (() => {
    const n = clip.frames, win = Math.round(3 * clip.fps), sum = new Float32Array(n);
    for (let i = 0; i < n; i++) { const f = clip.f('right', i); let s = 0; for (let k = 0; k < f.length; k++) s += f[k]; sum[i] = s; }
    let best = 0, bi = 0, acc = 0;
    for (let i = 0; i < n; i++) { acc += sum[i]; if (i >= win) acc -= sum[i - win]; if (i >= win - 1 && acc > best) { best = acc; bi = i - win + 1; } }
    return Math.max(0, bi / clip.fps - 1.5);
  })();
  player?.at(START);
  if (SYN) { hand.setPose(wavePose(0, waveQ)); hand.setTactile(noTouch, -1); }
  else { hand.setPose(player.q); hand.setTactile(clip.f('right', player.frame), player.frame); }
  const pivot = new THREE.Group();
  pivot.add(hand.group);
  pivot.updateMatrixWorld(true);
  // the meshes stay as an invisible depth mask + subtle crisp white wireframe edges on rigid DV3 parts
  const mask = new THREE.MeshBasicMaterial({ colorWrite: false });
  const wireMat = new THREE.LineBasicMaterial({ color: 0xdbe6f4, transparent: true, opacity: 0, depthWrite: false });
  for (const l of ['exo', 'tracker', 'cuff', 'skin']) {
    for (const m of hand.layers[l] || []) if (m.isMesh) {
      m.material = mask; m.renderOrder = -1;
      if (l === 'exo' || l === 'tracker' || l === 'cuff') {
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry, 26), wireMat);
        edges.renderOrder = 1;
        m.add(edges);
      }
    }
  }
  hand.setLayer('taxel', { visible: false });
  const cuffOf = new Map(hand.cuffs.map((c) => [c.mesh, c]));

  // ---------- sample the parts: triangles (local vertex indices) weighted by their area at the start pose ----------
  let seed = 7;
  const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const parts = [];                                          // { mesh, skinned, pos, tris: [i0,i1,i2,cum], total, look, cuff }
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (const name of Object.keys(LOOK)) {
    for (const mesh of hand.layers[name] || []) {
      if (!mesh.isMesh) continue;
      const g = mesh.geometry, pos = g.attributes.position, idx = g.index, nt = idx ? idx.count / 3 : pos.count / 3;
      const skinned = !!mesh.isSkinnedMesh, tris = [];
      let total = 0;
      for (let t = 0; t < nt; t++) {
        const i0 = idx ? idx.getX(3 * t) : 3 * t, i1 = idx ? idx.getX(3 * t + 1) : 3 * t + 1, i2 = idx ? idx.getX(3 * t + 2) : 3 * t + 2;
        vtx(mesh, i0, a); vtx(mesh, i1, b); vtx(mesh, i2, c);
        const area = b.clone().sub(a).cross(c.clone().sub(a)).length() / 2;
        if (!(area > 0)) continue;
        total += area; tris.push(i0, i1, i2, total);
      }
      if (total > 0) parts.push({ mesh, skinned, pos, tris, total, look: LOOK[name], cuff: cuffOf.get(mesh) || null });
    }
  }
  function vtx(mesh, i, out) {                               // vertex i in pivot space at the current pose
    out.fromBufferAttribute(mesh.geometry.attributes.position, i);
    if (mesh.isSkinnedMesh) mesh.applyBoneTransform(i, out);
    return out.applyMatrix4(mesh.matrixWorld);
  }
  const weight = parts.map((p) => p.total * p.look.dens), wsum = weight.reduce((s, w) => s + w, 0);
  const N = window.innerWidth < 768 ? 20000 : 60000;
  const counts = weight.map((w) => Math.round(N * w / wsum));
  const n = counts.reduce((s, k) => s + k, 0);
  const owner = new Uint16Array(n), tri = new Uint32Array(n * 3), bary = new Float32Array(n * 2);
  const C = new Float32Array(n * 3), S = new Float32Array(n), H = new Float32Array(n), PH = new Float32Array(n);
  const off = new Float32Array(n * 3), delay = new Float32Array(n);
  let k = 0, zlo = Infinity, zhi = -Infinity;
  parts.forEach((p, pi) => {
    for (let m = 0; m < counts[pi]; m++, k++) {
      const r = rand() * p.total, T = p.tris, nt = T.length / 4;
      let lo = 0, hi = nt - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (T[4 * mid + 3] < r) lo = mid + 1; else hi = mid; }
      let u = rand(), v = rand(); if (u + v > 1) { u = 1 - u; v = 1 - v; }
      owner[k] = pi; tri[3 * k] = T[4 * lo]; tri[3 * k + 1] = T[4 * lo + 1]; tri[3 * k + 2] = T[4 * lo + 2]; bary[2 * k] = u; bary[2 * k + 1] = v;
      const j = 0.8 + rand() * 0.4;
      C[3 * k] = p.look.col[0] * j; C[3 * k + 1] = p.look.col[1] * j; C[3 * k + 2] = p.look.col[2] * j;
      S[k] = 0.9 + rand() * 0.9;
      PH[k] = rand() * 6.283;
      vtx(p.mesh, tri[3 * k], a); delay[k] = a.z; zlo = Math.min(zlo, a.z); zhi = Math.max(zhi, a.z);
      off[3 * k] = a.x; off[3 * k + 1] = a.y; off[3 * k + 2] = a.z;                 // its place, for now
    }
  });
  for (let q = 0; q < n; q++) delay[q] = (delay[q] - zlo) / Math.max(zhi - zlo, 1e-3) * WAVE + rand() * 0.12;
  // where each point starts: pushed out from the glove's centre line (the vertical axis through its middle)
  { let cx = 0, cy = 0; for (let q = 0; q < n; q++) { cx += off[3 * q]; cy += off[3 * q + 1]; } cx /= n; cy /= n;
    for (let q = 0; q < n; q++) {
      const f = SPREAD[0] + rand() * (SPREAD[1] - SPREAD[0]);
      off[3 * q] = (off[3 * q] - cx) * f + (rand() - 0.5) * 0.01; off[3 * q + 1] = (off[3 * q + 1] - cy) * f + (rand() - 0.5) * 0.01;
      off[3 * q + 2] = -0.03 * f + (rand() - 0.5) * 0.01;
    } }
  const IN = new Float32Array(n);
  // rigid parts: each point once in its mesh's own frame, so a frame costs one matrix multiply per point
  const L = new Float32Array(n * 3), la = new THREE.Vector3(), lb = new THREE.Vector3(), lc = new THREE.Vector3();
  for (let q = 0; q < n; q++) {
    const p = parts[owner[q]];
    if (p.skinned) continue;
    la.fromBufferAttribute(p.pos, tri[3 * q]); lb.fromBufferAttribute(p.pos, tri[3 * q + 1]); lc.fromBufferAttribute(p.pos, tri[3 * q + 2]);
    const u = bary[2 * q], v = bary[2 * q + 1];
    L[3 * q] = la.x + u * (lb.x - la.x) + v * (lc.x - la.x); L[3 * q + 1] = la.y + u * (lb.y - la.y) + v * (lc.y - la.y); L[3 * q + 2] = la.z + u * (lb.z - la.z) + v * (lc.z - la.z);
  }
  const cuffPts = [];                                        // the points whose warmth follows the cuffs' contact heat
  for (let q = 0; q < n; q++) if (parts[owner[q]].cuff) cuffPts.push(q);

  const P = new Float32Array(n * 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(C, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(S, 1));
  geo.setAttribute('aHeat', new THREE.BufferAttribute(H, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(PH, 1));
  geo.setAttribute('aIn', new THREE.BufferAttribute(IN, 1));
  const pmat = new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uScale: { value: 300 }, uAlpha: { value: 0 }, uTime: { value: 0 }, uScan: { value: 0.008 }, uFocus: { value: 0.8 }, uTear: { value: 1.0 } },
  });
  const cloud = new THREE.Points(geo, pmat);
  cloud.frustumCulled = false;

  // Direction B: luminous horizontal scanline streaks trailing leftward from the glove + vertical #1a74bf scan frontier
  const STREAK_N = 180;
  const streakIdx = new Uint32Array(STREAK_N), streakLen = new Float32Array(STREAK_N);
  const streakPos = new Float32Array(STREAK_N * 6), streakCol = new Float32Array(STREAK_N * 6);
  for (let i = 0; i < STREAK_N; i++) {
    streakIdx[i] = Math.floor(rand() * n);
    streakLen[i] = 0.035 + Math.pow(rand(), 1.8) * 0.22;
    const br = 0.35 + rand() * 0.55;
    streakCol[6 * i] = br; streakCol[6 * i + 1] = br * 1.02; streakCol[6 * i + 2] = br * 1.06;
    streakCol[6 * i + 3] = 0.0; streakCol[6 * i + 4] = 0.0; streakCol[6 * i + 5] = 0.0;
  }
  const streakGeo = new THREE.BufferGeometry();
  streakGeo.setAttribute('position', new THREE.BufferAttribute(streakPos, 3));
  streakGeo.setAttribute('color', new THREE.BufferAttribute(streakCol, 3));
  const streakMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.52, depthWrite: false, blending: THREE.AdditiveBlending });
  const streaks = new THREE.LineSegments(streakGeo, streakMat);
  streaks.frustumCulled = false;

  // Vertical #1a74bf scan-frontier hairline right through the glove's scan plane (y = uScan)
  const scanLineGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0.008, -0.025), new THREE.Vector3(0, 0.008, 0.275),
    new THREE.Vector3(0, 0.002, -0.025), new THREE.Vector3(0, 0.014, -0.025),
    new THREE.Vector3(0, 0.002, 0.275), new THREE.Vector3(0, 0.014, 0.275),
  ]);
  const scanLine = new THREE.LineSegments(scanLineGeo, new THREE.LineBasicMaterial({ color: 0x5da1e6, transparent: true, opacity: 0.88, depthWrite: false }));
  let tearVal = 1.0;
  // the touch, seen through the glove: the warm cuff points again, large and soft, not hidden by the depth mask
  const hmat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, uniforms: pmat.uniforms,
    vertexShader: `
      attribute float aSize; attribute float aHeat; uniform float uScale; varying float vH;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        vH = aHeat;
        gl_PointSize = aHeat > 0.03 ? uScale * aSize * 5.0 / -mv.z : 0.0;
      }`,
    fragmentShader: `
      precision mediump float; varying float vH; uniform float uAlpha;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        if (d > 0.5) discard;
        float a = pow(1.0 - d * 2.0, 2.0) * vH * 0.3 * uAlpha;
        gl_FragColor = vec4(vec3(1.0, 0.5, 0.18) * a, a);
      }`,
  });
  const halo = new THREE.Points(geo, hmat);
  halo.frustumCulled = false;

  // skinned vertices are evaluated once per frame (only the ones in use)
  const skinUse = parts.map((p) => (p.skinned ? new Set() : null));
  for (let q = 0; q < n; q++) { const s = skinUse[owner[q]]; if (s) { s.add(tri[3 * q]); s.add(tri[3 * q + 1]); s.add(tri[3 * q + 2]); } }
  const skinV = parts.map((p, pi) => (p.skinned ? { list: Uint32Array.from(skinUse[pi]), V: new Float32Array(p.pos.count * 3) } : null));
  const tmp = new THREE.Vector3();
  function place(age) {
    pivot.updateMatrixWorld(true);
    skinV.forEach((sv, pi) => {
      if (!sv) return;
      const mesh = parts[pi].mesh;
      for (const i of sv.list) { vtx(mesh, i, tmp); sv.V[3 * i] = tmp.x; sv.V[3 * i + 1] = tmp.y; sv.V[3 * i + 2] = tmp.z; }
    });
    const gathering = age < GATHER + WAVE + 0.2;
    if (gathering || !IN.done) { IN.done = !gathering; geo.attributes.aIn.needsUpdate = true; }
    for (let q = 0; q < n; q++) {
      const pi = owner[q], sv = skinV[pi];
      let x, y, z;
      if (sv) {
        const V = sv.V, i0 = 3 * tri[3 * q], i1 = 3 * tri[3 * q + 1], i2 = 3 * tri[3 * q + 2], u = bary[2 * q], v = bary[2 * q + 1];
        x = V[i0] + u * (V[i1] - V[i0]) + v * (V[i2] - V[i0]);
        y = V[i0 + 1] + u * (V[i1 + 1] - V[i0 + 1]) + v * (V[i2 + 1] - V[i0 + 1]);
        z = V[i0 + 2] + u * (V[i1 + 2] - V[i0 + 2]) + v * (V[i2 + 2] - V[i0 + 2]);
      } else {
        const e = parts[pi].mesh.matrixWorld.elements, lx = L[3 * q], ly = L[3 * q + 1], lz = L[3 * q + 2];
        x = e[0] * lx + e[4] * ly + e[8] * lz + e[12]; y = e[1] * lx + e[5] * ly + e[9] * lz + e[13]; z = e[2] * lx + e[6] * ly + e[10] * lz + e[14];
      }
      let s = 0;
      if (gathering) { const g = Math.min(Math.max((age - delay[q]) / GATHER, 0), 1); IN[q] = Math.min(1, g * 1.6); }   // 12-07: fades in where it is, no flight
      else IN[q] = 1;
      P[3 * q] = x + off[3 * q] * s; P[3 * q + 1] = y + off[3 * q + 1] * s; P[3 * q + 2] = z + off[3 * q + 2] * s;
    }
    geo.attributes.position.needsUpdate = true;
    // contact warmth from the cuffs' heat (per vertex: [force, coverage])
    for (const q of cuffPts) {
      const ht = parts[owner[q]].cuff.heat, u = bary[2 * q], v = bary[2 * q + 1];
      const h0 = ht[2 * tri[3 * q] + 1], h1 = ht[2 * tri[3 * q + 1] + 1], h2 = ht[2 * tri[3 * q + 2] + 1];
      const target = h0 + u * (h1 - h0) + v * (h2 - h0);
      H[q] += (target - H[q]) * 0.25;
    }
    geo.attributes.aHeat.needsUpdate = true;
  }

  const Qs = new URLSearchParams(location.search);
  const freeze = Qs.get('frame') !== null ? +Qs.get('frame') : null;
  // drag to turn: horizontal spins the glove all the way round, vertical tilts the view; a flick keeps turning a little
  const spin = { yaw: 0, pitch: 0, vy: 0, vp: 0, drag: null };
  const sec = canvas.closest('.hero') || canvas;
  sec.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('a, button, input, select, textarea')) return;
    spin.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() };
    sec.classList.add('grabbing');
  });
  addEventListener('pointermove', (e) => {
    const d = spin.drag;
    if (!d || e.pointerId !== d.id) return;
    const now = performance.now(), dx = e.clientX - d.x, dy = e.clientY - d.y, k = 6.0 / Math.max(innerWidth, 800);
    spin.yaw += dx * k; spin.pitch = Math.min(1.25, Math.max(-1.25, spin.pitch + dy * k * 0.8));
    const dt = Math.max(1, now - d.t) / 1000;
    spin.vy = dx * k / dt; spin.vp = dy * k * 0.8 / dt;
    d.x = e.clientX; d.y = e.clientY; d.t = now;
  }, { passive: true });
  const release = (e) => { if (spin.drag && e.pointerId === spin.drag.id) { spin.drag = null; sec.classList.remove('grabbing'); } };
  addEventListener('pointerup', release); addEventListener('pointercancel', release);
  sec.addEventListener('dblclick', (e) => { if (!e.target.closest('a, button')) { spin.yaw = 0; spin.pitch = 0; spin.vy = 0; spin.vp = 0; } });
  let age = freeze !== null ? 99 : 0;

  const stage = createStage(canvas, {
    fov: 24,                         // no bloom pass: the canvas stays transparent over the page's starfield
    onFrame(dt) {
      age += dt;
      const t = freeze !== null ? freeze : age;
      if (SYN) { /* 12-07: the hand holds its open pose; nothing moves unless the visitor drags it */ }
      else if (freeze === null && t > 0) { /* likewise for a recording: it holds its first frame */ }
      else {
        player.at(HSPAN > 0 ? START + HSPAN * (0.5 - 0.5 * Math.cos(Math.PI * t * HRATE / HSPAN)) : START + t * 0.55 * SPEED);
        hand.setPose(player.q);
        hand.setTactile(clip.f('right', player.frame), player.frame);
      }
      // camera: the back of the hand, a little from the thumb side; the glove upright, filling ~78% of the height
      const wide = stage.width > stage.height * 1.1;
      if (!spin.drag) {                                 // the flick dies out
        const f = Math.exp(-dt * 3.5);
        spin.yaw += spin.vy * dt; spin.pitch = Math.min(1.25, Math.max(-1.25, spin.pitch + spin.vp * dt));
        spin.vy *= f; spin.vp *= f;
      }
      pivot.rotation.set(0, 0, -0.55 + spin.yaw);         // 12-07: no idle sway
      place(age);
      // Soften scanline tear while visitor drags so full 360-degree geometry reads cleanly
      const targetTear = spin.drag ? 0.12 : 1.0;
      tearVal += (targetTear - tearVal) * Math.min(dt * 5.0, 1.0);
      const scanY = 0.008;
      pmat.uniforms.uScan.value = scanY;
      pmat.uniforms.uTear.value = tearVal;
      pmat.uniforms.uAlpha.value = Math.min(age / 0.3, 1);
      // Bring in the outline with the particles instead of drawing a bare wireframe on frame one.
      wireMat.opacity = 0.22 * Math.min(age / (GATHER + WAVE), 1);
      pmat.uniforms.uTime.value = age;
      pmat.uniforms.uScale.value = stage.height * stage.renderer.getPixelRatio() * 0.00145;
      // Update horizontal scanline streaks trailing leftward (+Y) from points on the torn side
      for (let i = 0; i < STREAK_N; i++) {
        const q = streakIdx[i];
        const px = P[3 * q], py = P[3 * q + 1], pz = P[3 * q + 2];
        const show = py > scanY - 0.015 ? 1 : 0;
        const len = streakLen[i] * tearVal * show;
        streakPos[6 * i] = px; streakPos[6 * i + 1] = py; streakPos[6 * i + 2] = pz;
        streakPos[6 * i + 3] = px; streakPos[6 * i + 4] = py + len; streakPos[6 * i + 5] = pz;
      }
      streakGeo.attributes.position.needsUpdate = true;
      streakMat.opacity = 0.56 * tearVal * pmat.uniforms.uAlpha.value;
      scanLine.material.opacity = 0.88 * tearVal * pmat.uniforms.uAlpha.value;
      const dist = wide ? 0.72 : 0.9;
      pmat.uniforms.uFocus.value = dist;
      const el = 0.12 + spin.pitch;
      stage.camera.position.set(-dist * Math.cos(el), 0, 0.115 + dist * Math.sin(el));
      stage.camera.lookAt(0, 0, 0.115);
      const shift = wide && window.innerWidth > 960 ? SHIFT : 0;
      stage.camera.setViewOffset(stage.width, stage.height, -shift * stage.width, 0, stage.width, stage.height);
    },
  });
  stage.scene.add(pivot, cloud, halo, streaks, scanLine);
  stage.camera.up.set(0, 0, 1);
  return { stage, hand };
}

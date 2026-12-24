// The shared glove: loads the built assets, builds one hand as a three.js group, poses it from joint angles
// and paints contact heat on the finger cuffs. Units are metres. Every 3D section of the page uses this module.
import * as THREE from 'three';
import { fk } from './fk.js';

// Heat on a cuff vertex = gaussian-weighted mean force of that cuff's loaded taxels (same rule as the report film).
export const HEAT = { thr: 8, max: 255, sigma: 0.0034 };
const RAMP = [[0xfd, 0xe3, 0xd3], [0xf7, 0xb3, 0x8e], [0xf0, 0x86, 0x55], [0xeb, 0x68, 0x34], [0xc4, 0x4b, 0x1c], [0x96, 0x33, 0x12]]
  .map(c => c.map(v => v / 255));
const SHELL = [0.74, 0.78, 0.84];

/** Force 0..1 -> rgb (light to dark orange), written into out[o..o+2]. */
export function ramp(x, out, o = 0) {
  x = Math.min(Math.max(x, 0), 1) * (RAMP.length - 1);
  const i = Math.min(Math.floor(x), RAMP.length - 2), w = x - i;
  for (let k = 0; k < 3; k++) out[o + k] = (1 - w) * RAMP[i][k] + w * RAMP[i + 1][k];
  return out;
}

/** The WebXR generic hand (MIT, tools/hand_model/来源与许可.md), both sides. @returns {left, right} each {mesh, bones, inverses} */
async function loadHandSkins(base = 'assets/data/') {
  const { GLTFLoader } = await import('../vendor/loaders/GLTFLoader.js');
  const loader = new GLTFLoader();
  const one = async (f) => {
    const ab = await fetch(base + f).then((r) => { if (!r.ok) throw new Error(f); return r.arrayBuffer(); });
    const g = await new Promise((res, rej) => loader.parse(ab, '', res, rej));
    let mesh = null;
    g.scene.traverse((o) => { if (o.isSkinnedMesh) mesh = o; });
    return { mesh, bones: mesh.skeleton.bones, inverses: mesh.skeleton.boneInverses };
  };
  const [left, right] = await Promise.all([one('hand_l.glb'), one('hand_r.glb')]);
  return { left, right };
}

export async function loadGlove(base = 'assets/data/') {
  const [json, buf, hands] = await Promise.all([
    fetch(base + 'glove.json').then(r => r.json()),
    fetch(base + 'glove.bin').then(r => r.arrayBuffer()),
    // 12-09: no human hand anywhere on the page, only the SDK's DV3 glove (?hand=1 brings the WebXR hand back for comparison)
    new URLSearchParams(location.search).has('hand') ? loadHandSkins(base).catch((e) => { console.warn('hand model not loaded', e); return null; }) : null,
  ]);
  return { json, f32: new Float32Array(buf, 0, json.f32_count), u32: new Uint32Array(buf, json.f32_count * 4, json.u32_count), hands };
}

/** Knitted-fabric look for the glove: deep navy with a soft sheen and a fine knit normal map. */
let knitTex = null;
function knitNormal() {
  if (knitTex) return knitTex;
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d'), img = x.createImageData(128, 128);
  for (let j = 0; j < 128; j++) for (let i = 0; i < 128; i++) {
    const u = Math.sin((i / 128) * Math.PI * 2 * 16 + Math.sin(j / 128 * Math.PI * 2 * 32) * 0.9);   // rows of small loops
    const v = Math.cos((j / 128) * Math.PI * 2 * 32);
    const q = (j * 128 + i) * 4;
    img.data[q] = 128 + u * 38; img.data[q + 1] = 128 + v * 30; img.data[q + 2] = 255; img.data[q + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  knitTex = new THREE.CanvasTexture(c);
  knitTex.wrapS = knitTex.wrapT = THREE.RepeatWrapping;
  return knitTex;
}
export function fabricMaterial() {
  return new THREE.MeshPhysicalMaterial({ color: 0x131c2f, roughness: 0.95, metalness: 0, sheen: 0.7, sheenColor: new THREE.Color(0x3f5b8c),
    sheenRoughness: 0.6, normalMap: knitNormal(), normalScale: new THREE.Vector2(0.3, 0.3), envMapIntensity: 0.5 });
}

// Replay and the vision view read the same recording. Drop failures so a retry can recover.
const recordings = new Map();
export function loadRecording(name) {
  if (!recordings.has(name)) {
    const scene = fetch(`assets/data/scene_${name}.json`).then(r => r.json());
    recordings.set(name, Promise.all([scene, loadClip('assets/data/', name)])
      .catch(error => { recordings.delete(name); throw error; }));
  }
  return recordings.get(name);
}

export async function loadClip(base = 'assets/data/', name = 'clip_cap') {
  const [m, buf] = await Promise.all([
    fetch(base + name + '.json').then(r => r.json()),
    fetch(base + name + '.bin').then(r => r.arrayBuffer()),
  ]);
  return {
    fps: m.fps, frames: m.frames,
    joints: new Float32Array(buf, 0, m.frames * 42),
    palm: new Float32Array(buf, m.palm[0] * 4, m.palm[1]),
    tactile: {
      left: new Uint8Array(buf, m.tactile_left[0], m.tactile_left[1]),
      right: new Uint8Array(buf, m.tactile_right[0], m.tactile_right[1]),
    },
    /** Joint angles of frame i (a view, length 42). */
    q(i) { return this.joints.subarray(i * 42, i * 42 + 42); },
    /** Palm pose of one hand in the head (ego) frame at frame i: [x, y, z, qx, qy, qz, qw] (a view). */
    p(side, i) { const o = i * 14 + (side === 'right' ? 7 : 0); return this.palm.subarray(o, o + 7); },
    /** Tactile of frame i for one side (a view, length 241, mN). */
    f(side, i) { return this.tactile[side].subarray(i * 241, i * 241 + 241); },
  };
}

/** Draw a material's surfaces `d` metres nearer the camera in depth only (shading and silhouette unchanged). */
export function depthBias(material, d) {
  material.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <project_vertex>',
      `#include <project_vertex>
{ vec4 biasP = projectionMatrix * vec4(mvPosition.xyz - normalize(mvPosition.xyz) * ${d.toFixed(4)}, 1.0); gl_Position.z = biasP.z / biasP.w * gl_Position.w; }`);
  };
  material.customProgramCacheKey = () => 'bias' + d;
  material.needsUpdate = true;
}

export function exoMaterial() {
  return new THREE.MeshStandardMaterial({ color: 0xd3dae2, metalness: 0.35, roughness: 0.42, flatShading: true });
}

/** The hand inside the glove: the WebXR hand's own mesh and weights at one uniform scale, each bone =
 *  linkMatrix(link) @ C (its offset at the glove's reference pose), so the skin moves only with the glove's links. */
class GloveSkin {
  constructor(hand, src, material) {
    this.hand = hand;
    const by = new Map(hand.def.skin.bones.map((b) => [b.name, b]));
    const armature = new THREE.Group();
    this.bones = src.bones.map((b) => { const n = new THREE.Bone(); n.name = b.name; n.matrixAutoUpdate = false; return n; });
    this.bones.forEach((b) => armature.add(b));
    this.fit = src.bones.map((b) => {
      const d = by.get(b.name);
      if (!d) throw new Error('glove.json has no fit for bone ' + b.name);
      const C = new THREE.Matrix4();
      C.set(...d.C);                                      // row-major, as written by build_glove_sdk.py
      return { link: d.link, C };
    });
    const geo = src.mesh.geometry;                       // the model's own surface, never reshaped
    const mesh = new THREE.SkinnedMesh(geo, material);
    mesh.frustumCulled = false;
    armature.add(mesh);
    mesh.bind(new THREE.Skeleton(this.bones, src.inverses), src.mesh.bindMatrix);
    mesh.userData.layer = 'skin';
    mesh.renderOrder = -1;                                // the skin first; the see-through worn parts test against its depth
    hand.group.add(armature);
    this.mesh = mesh;
    this.armature = armature;
    this.L = new THREE.Matrix4();
  }

  update() {
    const M = this.hand.M, L = this.L;
    this.fit.forEach(({ link, C }, i) => {
      const o = link * 16;
      L.set(M[o], M[o + 1], M[o + 2], M[o + 3], M[o + 4], M[o + 5], M[o + 6], M[o + 7], M[o + 8], M[o + 9], M[o + 10], M[o + 11], 0, 0, 0, 1);
      this.bones[i].matrix.multiplyMatrices(L, C);
      this.bones[i].matrixWorldNeedsUpdate = true;
    });
  }
}

export class Hand {
  /**
   * @param glove  result of loadGlove()
   * @param side   'left' | 'right'
   * The glove is the SDK's latest model with its display geometry fitted to a natural hand (tools/sdk/build_glove_sdk.py):
   * the WebXR generic hand keeps its proportions, every bone rides rigidly on one glove link (GloveSkin).
   */
  constructor(glove, side) {
    this.side = side;
    this.def = glove.json.hands[side];
    this.group = new THREE.Group();
    this.M = new Float64Array(this.def.links.length * 16);
    this.nodes = [];
    this.layers = { exo: [], tracker: [], cuff: [], taxel: [], skin: [] };
    this.mats = {
      exo: exoMaterial(),
      tracker: new THREE.MeshStandardMaterial({ color: 0x566578, metalness: 0.25, roughness: 0.55, flatShading: true }),
      cuff: new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0, roughness: 0.62 }),
      taxel: new THREE.PointsMaterial({ size: 2.2, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false }),
      skin: fabricMaterial(),
    };
    // the hand no longer pokes through anything (fitted, measured by tools/sdk/penetration.py): no depth tricks by
    // default; ?cbias= / ?ebias= (metres) bring a nudge back for a look
    const Q = new URLSearchParams(location.search);
    if (+Q.get('cbias')) depthBias(this.mats.cuff, +Q.get('cbias'));
    if (+Q.get('ebias')) { depthBias(this.mats.exo, +Q.get('ebias')); depthBias(this.mats.tracker, +Q.get('ebias')); }
    const { f32, u32 } = glove;
    this.f32 = f32;
    const geom = (v, i) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(f32.slice(v[0], v[0] + v[1]), 3));
      g.setIndex(new THREE.BufferAttribute(u32.slice(i[0], i[0] + i[1]), 1));
      return g;
    };
    for (const l of this.def.links) {
      const node = new THREE.Group();
      node.matrixAutoUpdate = false;
      node.name = l.name;
      const isTrk = /tracker/i.test(l.name);
      const mesh = new THREE.Mesh(geom(l.mesh.v, l.mesh.i), isTrk ? this.mats.tracker : this.mats.exo);
      mesh.userData.layer = isTrk ? 'tracker' : 'exo';
      node.add(mesh);
      this.layers[isTrk ? 'tracker' : 'exo'].push(mesh);
      this.group.add(node);
      this.nodes.push(node);
    }
    // the TPU touch cuffs, the SDK's own meshes, vertex-coloured by contact heat
    const tl = f32.subarray(this.def.taxels.local[0], this.def.taxels.local[0] + this.def.taxels.local[1]);
    const tn = f32.subarray(this.def.taxels.normal[0], this.def.taxels.normal[0] + this.def.taxels.normal[1]);
    this.cuffs = this.def.cuffs.map((c) => {
      const g = geom(c.v, c.i);
      g.computeVertexNormals();
      const pos = g.attributes.position.array, nrm = g.attributes.normal.array, nv = pos.length / 3;
      const col = new Float32Array(nv * 3);
      for (let i = 0; i < nv; i++) col.set(SHELL, i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const mesh = new THREE.Mesh(g, this.mats.cuff);
      mesh.userData.layer = 'cuff';
      this.nodes[c.link].add(mesh);
      this.layers.cuff.push(mesh);
      // the taxels of this cuff, lifted 0.3 mm off the surface so they stay visible
      const [t0, tk] = c.taxels;
      const tp = new Float32Array(tk * 3), tc = new Float32Array(tk * 3);
      for (let i = 0; i < tk; i++) for (let k = 0; k < 3; k++) {
        tp[i * 3 + k] = tl[(t0 + i) * 3 + k] + 0.0003 * tn[(t0 + i) * 3 + k];
        tc[i * 3 + k] = 0.55;
      }
      const pg = new THREE.BufferGeometry();
      pg.setAttribute('position', new THREE.BufferAttribute(tp, 3));
      pg.setAttribute('color', new THREE.BufferAttribute(tc, 3));
      const pts = new THREE.Points(pg, this.mats.taxel);
      pts.userData.layer = 'cuff';
      this.nodes[c.link].add(pts);
      this.layers.taxel.push(pts);
      return { def: c, mesh, pts, pos, nrm, nv, heat: new Float32Array(nv * 2), hot: false, tax: tl.subarray(t0 * 3, (t0 + tk) * 3) };
    });
    // every layer can fade, so all are transparent from the first compile; only depthWrite follows the opacity
    for (const m of Object.values(this.mats)) m.transparent = true;
    this.skin = null;
    const src = glove.hands && glove.hands[side];
    if (src && this.def.skin) {
      this.skin = new GloveSkin(this, src, this.mats.skin);
      this.layers.skin.push(this.skin.mesh);
    }
    this.setPose(new Float32Array(42));
  }

  /** q: joint angles (radians), glove.json joint_names order, length 42. */
  setPose(q) {
    fk(this.def, q, this.M);
    for (let i = 0; i < this.nodes.length; i++) {
      const m = this.M, o = i * 16;
      this.nodes[i].matrix.set(m[o], m[o + 1], m[o + 2], m[o + 3], m[o + 4], m[o + 5], m[o + 6], m[o + 7],
        m[o + 8], m[o + 9], m[o + 10], m[o + 11], 0, 0, 0, 1);
      this.nodes[i].matrixWorldNeedsUpdate = true;
    }
    if (this.skin) this.skin.update();
  }

  /** f: 241 taxel forces in mN for this hand. Recolours the cuffs and the taxel dots.
   *  key (optional, e.g. the clip frame number): the same key twice in a row is skipped. */
  setTactile(f, key) {
    if (key !== undefined) { if (key === this._tactileKey) return; this._tactileKey = key; }
    const { thr, max, sigma } = HEAT, k2 = 1 / (2 * sigma * sigma), rgb = [0, 0, 0];
    for (const c of this.cuffs) {
      const [t0, tk] = c.def.taxels;
      const act = [];
      for (let i = 0; i < tk; i++) if (f[t0 + i] >= thr) act.push(i);
      if (c.glow) {
        const a = c.glow.geometry.attributes.aForce;
        for (let i = 0; i < tk; i++) a.array[i] = f[t0 + i] >= thr ? f[t0 + i] / max : 0;
        a.needsUpdate = true;
      }
      const tcol = c.pts.geometry.attributes.color;
      for (let i = 0; i < tk; i++) {
        const v = f[t0 + i];
        if (v >= thr) ramp(Math.pow(v / max, 0.6), tcol.array, i * 3); else tcol.array.fill(0.55, i * 3, i * 3 + 3);
      }
      tcol.needsUpdate = true;
      if (!act.length && !c.hot) continue;
      const col = c.mesh.geometry.attributes.color;
      for (let v = 0; v < c.nv; v++) {
        let sw = 0, swf = 0, prod = 1;
        const x = c.pos[v * 3], y = c.pos[v * 3 + 1], z = c.pos[v * 3 + 2];
        for (const i of act) {
          const dx = x - c.tax[i * 3], dy = y - c.tax[i * 3 + 1], dz = z - c.tax[i * 3 + 2];
          const w = Math.exp(-(dx * dx + dy * dy + dz * dz) * k2), fv = f[t0 + i];
          sw += w; swf += w * fv;
          prod *= 1 - w * Math.min(Math.max(fv / 60, 0.35), 1);
        }
        const F = sw > 1e-9 ? swf / sw / max : 0, C = Math.min((1 - prod) * 1.6, 1);
        c.heat[v * 2] = F; c.heat[v * 2 + 1] = C;
        ramp(Math.pow(F, 0.6), rgb);
        for (let k = 0; k < 3; k++) col.array[v * 3 + k] = (1 - C) * SHELL[k] + C * rgb[k];
      }
      col.needsUpdate = true;
      c.hot = act.length > 0;
    }
  }

  /** name: 'exo' | 'tracker' | 'cuff' | 'taxel'. */
  setLayer(name, { visible, opacity } = {}) {
    if (visible !== undefined) for (const o of this.layers[name]) o.visible = visible;
    if (opacity !== undefined) {
      const m = this.mats[name];
      if (opacity > 0.995) opacity = 1;              // eased fades only creep towards 1: snap, so a solid layer writes depth again
      m.opacity = opacity;
      m.depthWrite = opacity >= 1 && name !== 'taxel';
    }
  }

  /**
   * n points spread over the glove for the hero point cloud: cuff grid vertices first (they carry heat),
   * the rest area-weighted over the exoskeleton meshes.
   * @returns {link: Uint16Array, local: Float32Array, normal: Float32Array, cuff: Int16Array, vert: Uint32Array}
   *          cuff[i] = index into this.cuffs or -1; vert[i] = vertex in that cuff's grid
   */
  samplePoints(n, { cuffShare = 0.45, rand = Math.random, linkWeight = () => 1 } = {}) {
    const link = new Uint16Array(n), local = new Float32Array(n * 3), normal = new Float32Array(n * 3);
    const cuff = new Int16Array(n).fill(-1), vert = new Uint32Array(n);
    const nc = Math.floor(n * cuffShare), totalCuff = this.cuffs.reduce((s, c) => s + c.nv, 0);
    let p = 0;
    this.cuffs.forEach((c, ci) => {
      const take = Math.round(nc * c.nv / totalCuff);
      for (let k = 0; k < take && p < n; k++, p++) {
        const v = Math.floor(rand() * c.nv);
        link[p] = c.def.link; cuff[p] = ci; vert[p] = v;
        for (let a = 0; a < 3; a++) { local[p * 3 + a] = c.pos[v * 3 + a]; normal[p * 3 + a] = c.nrm[v * 3 + a]; }
      }
    });
    // triangle areas over the exoskeleton
    const tris = [];
    let total = 0;
    this.def.links.forEach((l, li) => {
      const mesh = this.nodes[li].children[0], pos = mesh.geometry.attributes.position.array, idx = mesh.geometry.index.array;
      for (let t = 0; t < idx.length; t += 3) {
        const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
        const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
        const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const ar = 0.5 * Math.hypot(nx, ny, nz);
        const wt = ar * linkWeight(l);
        if (wt > 0) { total += wt; tris.push([li, pos, a, b, c, total, nx, ny, nz, ar * 2]); }
      }
    });
    for (; p < n; p++) {
      const r = rand() * total;
      let lo = 0, hi = tris.length - 1;
      while (lo < hi) { const m = (lo + hi) >> 1; if (tris[m][5] < r) lo = m + 1; else hi = m; }
      const [li, pos, a, b, c, , nx, ny, nz, nn] = tris[lo];
      let u = rand(), v = rand();
      if (u + v > 1) { u = 1 - u; v = 1 - v; }
      link[p] = li;
      for (let k = 0; k < 3; k++) local[p * 3 + k] = pos[a + k] + u * (pos[b + k] - pos[a + k]) + v * (pos[c + k] - pos[a + k]);
      normal[p * 3] = nx / nn; normal[p * 3 + 1] = ny / nn; normal[p * 3 + 2] = nz / nn;
    }
    return { link, local, normal, cuff, vert };
  }

  /** Soft additive glow on loaded taxels, drawn through the hand (the look of the report film).
   *  Call once; setTactile then drives it. Set glowMat.uniforms.uScale each frame (about stage height in device px * 0.02). */
  addGlow() {
    this.glowMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
      uniforms: { uScale: { value: 16 }, uGain: { value: 1 } },
      vertexShader: `attribute float aForce; uniform float uScale; varying float vF;
        void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
          gl_PointSize = aForce > 0.0 ? uScale * (0.55 + 0.9 * aForce) / -mv.z : 0.0; vF = aForce; }`,
      fragmentShader: `precision mediump float; varying float vF; uniform float uGain;
        void main() { float d = length(gl_PointCoord - 0.5) * 2.0; if (d > 1.0 || vF <= 0.0) discard;
          float a = (1.0 - d) * (1.0 - d) * (0.30 + 0.70 * vF) * uGain;
          gl_FragColor = vec4(mix(vec3(1.0, 0.66, 0.36), vec3(1.0, 0.36, 0.10), vF) * a, a); }`,
    });
    this.layers.glow = [];
    for (const c of this.cuffs) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', c.pts.geometry.attributes.position);
      g.setAttribute('aForce', new THREE.BufferAttribute(new Float32Array(c.def.taxels[1]), 1));
      c.glow = new THREE.Points(g, this.glowMat);
      c.glow.userData.layer = 'cuff';
      c.glow.renderOrder = 10;
      this.nodes[c.def.link].add(c.glow);
      this.layers.glow.push(c.glow);
    }
    this._tactileKey = undefined;
  }

  /** Pull the layers apart along the back-of-hand axis (palm -x). d = {tracker, exo, cuff} in metres.
   *  Call after setPose: the offset is expressed in each link's own frame. */
  explode(d) {
    const m = this.M;
    for (let i = 0; i < this.nodes.length; i++) {
      const o = i * 16;
      for (const child of this.nodes[i].children) {
        const k = child.userData.layer;
        if (!k) continue;
        const s = -(d[k] || 0);
        child.position.set(m[o] * s, m[o + 1] * s, m[o + 2] * s);
      }
    }
  }

  /** Row-major palm-relative matrix of link i for the current pose (a view into internal storage). */
  linkMatrix(i) { return this.M.subarray(i * 16, i * 16 + 16); }

  /** Index of the link whose name ends with the given suffix, e.g. 'index_DIP_Link'. */
  linkIndex(suffix) { return this.def.links.findIndex(l => l.name.toLowerCase().endsWith(suffix.toLowerCase())); }
}

/** Soft studio lighting used by every scene. */
export function addLights(scene) {
  scene.add(new THREE.HemisphereLight(0xe8eef7, 0x2a3038, 1.9));
  const key = new THREE.DirectionalLight(0xffffff, 2.6);
  key.position.set(0.3, 0.5, 0.6);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x5da1e6, 1.6);
  rim.position.set(-0.5, 0.2, -0.6);
  scene.add(rim);
}

/** Parent group for things recorded in the ego camera frame; the group itself sits in the head frame
 *  (x forward, y left, z up). The ego camera is pitched 40 degrees down from the head (dataset tf_static). */
export function egoFrame() {
  const g = new THREE.Group();
  g.position.set(0.041849, 0, -0.059547);
  g.quaternion.set(0, 0.3420139, 0, 0.9396949);
  return g;
}

/** Put a hand at a recorded palm pose p = [x, y, z, qx, qy, qz, qw] (ego frame). */
export function setPalm(hand, p) {
  hand.group.position.set(p[0], p[1], p[2]);
  hand.group.quaternion.set(p[3], p[4], p[5], p[6]).normalize();
}

/** Plays a clip back and forth (no jump at the loop point) with interpolation between the 30 Hz frames. */
export class ClipPlayer {
  constructor(clip) {
    this.clip = clip;
    this.q = new Float32Array(42);
    this.palm = { left: new Float32Array(7), right: new Float32Array(7) };
    this.frame = 0;
  }

  /** t seconds since start -> fills this.q / this.palm, sets this.frame (nearest, for tactile). */
  at(t) {
    const c = this.clip, n = c.frames, span = (n - 1) / c.fps;
    let u = (t % (2 * span)) / span;
    if (u > 1) u = 2 - u;
    const x = u * (n - 1), i = Math.min(Math.floor(x), n - 2), w = x - i;
    const a = c.q(i), b = c.q(i + 1);
    for (let k = 0; k < 42; k++) this.q[k] = a[k] + (b[k] - a[k]) * w;
    for (const side of ['left', 'right']) {
      const pa = c.p(side, i), pb = c.p(side, i + 1), o = this.palm[side];
      for (let k = 0; k < 3; k++) o[k] = pa[k] + (pb[k] - pa[k]) * w;
      const dot = pa[3] * pb[3] + pa[4] * pb[4] + pa[5] * pb[5] + pa[6] * pb[6], sg = dot < 0 ? -1 : 1;
      for (let k = 3; k < 7; k++) o[k] = pa[k] + (sg * pb[k] - pa[k]) * w;
    }
    this.frame = Math.round(x);
    return this;
  }
}

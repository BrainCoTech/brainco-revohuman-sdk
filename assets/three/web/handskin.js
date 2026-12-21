
// 25 free bones (wrist, 4 thumb joints, 5 per finger), driven every frame from our glove: the finger centre lines come
// from the touch cuffs on each phalanx (posed by the exoskeleton's joint angles), the joints sit between them, each bone
// points along its phalanx (-Z) with +Y to the back of the hand, and is stretched to our phalanx length.
import * as THREE from 'three';
import { GLTFLoader } from '../../vendor/loaders/GLTFLoader.js';

const FINGERS = [
  ['index-finger', ['index_MCP_Link', 'index_PIP_Link', 'index_DIP_Link']],
  ['middle-finger', ['middle_MCP_Link', 'middle_PIP_Link', 'middle_DIP_Link']],
  ['ring-finger', ['ring_MCP_Link', 'ring_PIP_Link', 'ring_DIP_Link']],
  ['pinky-finger', ['little_MCP_Link', 'little_PIP_Link', 'little_DIP_Link']],
];
const FINGER_BONES = ['metacarpal', 'phalanx-proximal', 'phalanx-intermediate', 'phalanx-distal', 'tip'];
const THUMB_BONES = ['thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip'];
const THICK = +(new URLSearchParams(location.search).get('thick') || 1.0);
const FTIP = +(new URLSearchParams(location.search).get('ftip') || -0.009);   // finger tips relative to the distal cuff's end (m): the WebXR tip mesh runs past its joint; at +1 mm the skin stuck out and the three cuffs sat a phalanx low
const TTIP = +(new URLSearchParams(location.search).get('ttip') || -0.011);   // thumb tip relative to the distal cuff's end (m): the WebXR thumb-tip mesh runs past its joint, so stop short (11-21: at +1 mm it stuck out of the cuff)
const TTHICK = +(new URLSearchParams(location.search).get('tthick') || 0.95);
const MTHICK = +(new URLSearchParams(location.search).get('mthick') || 0.96);   // finger girth: 1.0 keeps the skin inside the touch cuffs (1.12 showed through them)
// the distal cuffs are closed thimbles (last ring = a point): the WebXR tip mesh poked 2-8.5 mm out of their ends (11-25),
// so each finger's tip is pulled back until its skin ends TIPGAP inside the thimble (measured once at load; ?tipcal=0 off)
const TIPGAP = +(new URLSearchParams(location.search).get('tipgap') || 0.002);
const TIPCAL = new URLSearchParams(location.search).get('tipcal') !== '0';
const THUMBD = new URLSearchParams(location.search).get('thumbd') || 'D';   // D: back of the thumb from the palm frame (A, from its own link, twisted it flat)              // the glove's fingers are a little fuller than the WebXR hand's

/** Parse both hands once. @returns {left, right} each {mesh, bones, inverses, bindPos: Map(name -> Vector3)} */
export async function loadHandSkins(base = 'assets/data/') {
  const loader = new GLTFLoader();
  const one = async (f) => {
    const ab = await fetch(base + f).then((r) => { if (!r.ok) throw new Error(f); return r.arrayBuffer(); });
    const g = await new Promise((res, rej) => loader.parse(ab, '', res, rej));
    let mesh = null;
    g.scene.traverse((o) => { if (o.isSkinnedMesh) mesh = o; });
    const bones = mesh.skeleton.bones, bindPos = new Map();
    bones.forEach((b) => bindPos.set(b.name, b.position.clone()));
    return { mesh, bones, inverses: mesh.skeleton.boneInverses, bindPos };
  };
  const [left, right] = await Promise.all([one('hand_l.glb'), one('hand_r.glb')]);
  return { left, right };
}

export class HandSkin {
  /** hand: glove.js Hand (already built); src: loadHandSkins()[side]; material: the fabric */
  constructor(hand, src, material) {
    this.hand = hand;
    const armature = new THREE.Group();
    this.bones = src.bones.map((b) => { const n = new THREE.Bone(); n.name = b.name; n.position.copy(b.position); n.quaternion.copy(b.quaternion); return n; });
    this.bones.forEach((b) => armature.add(b));
    this.by = new Map(this.bones.map((b) => [b.name, b]));
    const mesh = new THREE.SkinnedMesh(src.mesh.geometry, material);
    mesh.frustumCulled = false;
    armature.add(mesh);
    mesh.bind(new THREE.Skeleton(this.bones, src.inverses), src.mesh.bindMatrix);
    mesh.userData.layer = 'skin';
    // every glove material is flagged transparent (layers fade), so three.js sorts them by distance each frame: from some
    // angles the skin's origin (the palm) is nearer than a finger and the skin was drawn after a see-through cuff, wiping
    // it out. The skin always goes first; the worn parts then test against its depth (?skinsort=0 brings back the old way).
    if (new URLSearchParams(location.search).get('skinsort') !== '0') mesh.renderOrder = -1;
    hand.group.add(armature);
    this.mesh = mesh;
    this.bindPos = src.bindPos;
    // cuff centre lines (first and last ring means) in their link frames
    this.cuff = new Map();
    for (const c of hand.cuffs) {
      const { rows, nth } = c.def, p = c.pos, ring = (r) => {
        const m = new THREE.Vector3();
        for (let k = 0; k < nth; k++) m.add(new THREE.Vector3(p[(r * nth + k) * 3], p[(r * nth + k) * 3 + 1], p[(r * nth + k) * 3 + 2]));
        return m.multiplyScalar(1 / nth);
      };
      this.cuff.set(c.def.link, [ring(0), ring(rows - 1)]);
    }
    this.L = (name) => hand.linkIndex(name);
    this.tmp = { v: new THREE.Vector3(), m: new THREE.Matrix4() };
    this.scale = null;
    this.tipAdj = new Map();                            // extra pull-back per finger tip (m, negative), from calibrateTips
    this.armature = armature;
    this.update();
    if (TIPCAL) this.calibrateTips();
  }

  // pull each fingertip back so its skin ends TIPGAP inside the thimble's apex (the distal cuff's last ring)
  calibrateTips() {
    const g = this.mesh.geometry, SI = g.attributes.skinIndex, SW = g.attributes.skinWeight, nv = g.attributes.position.count;
    const bones = this.mesh.skeleton.bones;
    const fingers = [...FINGERS.map(([xr, links]) => [xr, links[2]]), ['thumb', 'thumb_DIP_Link']];
    const sets = new Map(fingers.map(([xr]) => [xr, []]));
    for (let i = 0; i < nv; i++) {
      let bw = -1, bn = '';
      for (let k = 0; k < 4; k++) { const w = SW.getComponent(i, k); if (w > bw) { bw = w; bn = bones[SI.getComponent(i, k)].name; } }
      for (const [xr] of fingers) if (bn === xr + '-tip' || bn === xr + '-phalanx-distal') sets.get(xr).push(i);
    }
    const v = new THREE.Vector3();
    const over = () => {                                // per finger: how far the skin reaches past the thimble's apex (m)
      this.hand.group.updateMatrixWorld(true);
      const r = new Map();
      for (const [xr, link] of fingers) {
        const li = this.L(link), [c0, c1] = this.cuff.get(li).map((p) => this.P(li, p)), u = c1.clone().sub(c0).normalize();
        let m = -1;
        for (const i of sets.get(xr)) { this.mesh.getVertexPosition(i, v); m = Math.max(m, v.sub(c1).dot(u)); }
        r.set(xr, m);
      }
      return r;
    };
    // the skin moves about twice as far as the tip joint (the distal bone shortens with it), so a 1:1 step overshoots:
    // 11-25 it flipped between +8.5 and -12.7 mm on the middle finger. Measure each finger's slope once, then solve.
    const D = 0.002, m0 = over();
    for (const [xr] of fingers) this.tipAdj.set(xr, -D);
    this.update();
    const m1 = over(), k = new Map(fingers.map(([xr]) => [xr, Math.max(0.25, (m0.get(xr) - m1.get(xr)) / D)]));
    for (const [xr] of fingers) this.tipAdj.set(xr, Math.min(0, -(m0.get(xr) + TIPGAP) / k.get(xr)));
    this.update();
    const m2 = over();                                  // one refinement step on the same slope
    for (const [xr] of fingers) this.tipAdj.set(xr, Math.min(0, this.tipAdj.get(xr) - (m2.get(xr) + TIPGAP) / k.get(xr)));
    this.update();
  }

  // link-local point -> palm frame (the hand group's frame), from the row-major 3x4 link matrices
  P(li, p) {
    const M = this.hand.M, o = li * 16;
    return new THREE.Vector3(M[o] * p.x + M[o + 1] * p.y + M[o + 2] * p.z + M[o + 3], M[o + 4] * p.x + M[o + 5] * p.y + M[o + 6] * p.z + M[o + 7],
      M[o + 8] * p.x + M[o + 9] * p.y + M[o + 10] * p.z + M[o + 11]);
  }
  back(li) { const M = this.hand.M, o = li * 16; return new THREE.Vector3(-M[o], -M[o + 4], -M[o + 8]); }   // link -x: back of the finger

  update() {
    const J = new Map(), D = new Map();                 // joint positions and the back-of-hand direction per bone
    let midLen = 0;
    const mcps = [];
    for (const [xr, links] of FINGERS) {
      const [A, B, C] = links.map(this.L);
      const [a0, a1] = this.cuff.get(A).map((p) => this.P(A, p));
      const [b0, b1] = this.cuff.get(B).map((p) => this.P(B, p));
      const [c0, c1] = this.cuff.get(C).map((p) => this.P(C, p));
      // the cuff centre lines are a little palm-side of the finger's middle: move the finger 2.5 mm towards its back,
      // so the exoskeleton rests on it
      [a0, a1].forEach((p) => p.addScaledVector(this.back(A), 0.0025)); [b0, b1].forEach((p) => p.addScaledVector(this.back(B), 0.0025));
      [c0, c1].forEach((p) => p.addScaledVector(this.back(C), 0.0025));
      const pip = a1.clone().add(b0).multiplyScalar(0.5), dip = b1.clone().add(c0).multiplyScalar(0.5);
      const uA = a1.clone().sub(a0).normalize(), uC = c1.clone().sub(c0).normalize();
      const mid = pip.distanceTo(dip), mcp = pip.clone().addScaledVector(uA, -1.55 * mid), tip = c1.clone().addScaledVector(uC, FTIP + (this.tipAdj.get(xr) || 0));
      J.set(xr + '-phalanx-proximal', mcp); J.set(xr + '-phalanx-intermediate', pip); J.set(xr + '-phalanx-distal', dip); J.set(xr + '-tip', tip);
      D.set(xr + '-phalanx-proximal', this.back(A)); D.set(xr + '-phalanx-intermediate', this.back(B)); D.set(xr + '-phalanx-distal', this.back(C)); D.set(xr + '-tip', this.back(C));
      if (xr === 'middle-finger') midLen = mcp.distanceTo(c1.clone().addScaledVector(uC, FTIP));   // the hand's size ignores the tip pull-back
      mcps.push(mcp);
    }
    if (!this.scale) this.scale = midLen / 0.086;      // WebXR middle finger, proximal joint to tip
    const s = this.scale;
    const mcpMean = mcps.reduce((a, b) => a.add(b), new THREE.Vector3()).multiplyScalar(1 / mcps.length);
    const wrist = new THREE.Vector3(0.012, mcpMean.y * 0.25, mcpMean.z - 0.093 * s);
    J.set('wrist', wrist); D.set('wrist', new THREE.Vector3(-1, 0, 0));
    for (const [xr] of FINGERS) {
      J.set(xr + '-metacarpal', wrist.clone().lerp(J.get(xr + '-phalanx-proximal'), 0.3));
      D.set(xr + '-metacarpal', new THREE.Vector3(-1, 0, 0));
    }
    // thumb: cuffs on the proximal (thumb_PIP_Link) and distal (thumb_DIP_Link) phalanges
    const tP = this.L('thumb_PIP_Link'), tD = this.L('thumb_DIP_Link');
    const [p0, p1] = this.cuff.get(tP).map((p) => this.P(tP, p)), [d0, d1] = this.cuff.get(tD).map((p) => this.P(tD, p));
    const ip = p1.clone().add(d0).multiplyScalar(0.5), uP = p1.clone().sub(p0).normalize();
    const tmcp = ip.clone().addScaledVector(uP, -ip.distanceTo(d1) * 1.15);
    const cmc = this.P(this.L('thumb_CMR_Link'), new THREE.Vector3(0.012, 0, 0)).lerp(wrist, 0.25);
    J.set('thumb-metacarpal', cmc); J.set('thumb-phalanx-proximal', tmcp); J.set('thumb-phalanx-distal', ip); J.set('thumb-tip', d1.clone().addScaledVector(d1.clone().sub(d0).normalize(), TTIP + (this.tipAdj.get('thumb') || 0)));
    const tdir = (li) => {                                          // ?thumbd=A|B|C|D while testing the thumb's back direction
      const M = this.hand.M, o = li * 16, m = THUMBD;
      if (m === 'B') return new THREE.Vector3(M[o + 1], M[o + 5], M[o + 9]);
      if (m === 'C') return new THREE.Vector3(-M[o + 1], -M[o + 5], -M[o + 9]);
      if (m === 'D') return new THREE.Vector3(-1, this.hand.side === 'right' ? 0.8 : -0.8, 0).normalize();
      return this.back(li);
    };
    D.set('thumb-metacarpal', tdir(this.L('thumb_MCP_Link'))); D.set('thumb-phalanx-proximal', tdir(tP)); D.set('thumb-phalanx-distal', tdir(tD)); D.set('thumb-tip', tdir(tD));

    // bones: position, -Z along the bone, +Y to the back, stretched to our length
    const chain = [['wrist', 'middle-finger-metacarpal'], ...FINGERS.flatMap(([xr]) => FINGER_BONES.map((b, k) => [xr + '-' + b, k < 4 ? xr + '-' + FINGER_BONES[k + 1] : null])),
      ...THUMB_BONES.map((b, k) => [b, k < 3 ? THUMB_BONES[k + 1] : null])];
    const x = new THREE.Vector3(), y = new THREE.Vector3(), z = new THREE.Vector3(), basis = this.tmp.m;
    let prevZ = null;
    for (const [name, next] of chain) {
      const b = this.by.get(name), p = J.get(name);
      if (!b || !p) continue;
      let len = 1;
      if (next) {
        z.copy(p).sub(J.get(next));
        const l = z.length(); z.normalize();
        const bl = this.bindPos.get(name).distanceTo(this.bindPos.get(next));
        len = bl > 1e-6 ? l / bl : 1;
        prevZ = z.clone();
      } else z.copy(prevZ);
      y.copy(D.get(name)); y.addScaledVector(z, -y.dot(z)).normalize();
      x.crossVectors(y, z);
      basis.makeBasis(x, y, z);
      b.position.copy(p);
      b.quaternion.setFromRotationMatrix(basis);
      // the thumb's cuffs sit off its skin axis: a thinner thumb stays inside them (?tthick= to test)
      const t = name === 'wrist' || name.endsWith('metacarpal') ? s * MTHICK : (name.startsWith('thumb') ? TTHICK : THICK) * Math.min(s, 1.15);
      b.scale.set(t, t, next ? len : 1);
    }
  }
}

// The wearer and the kit around them, in the head frame: x forward, y left, z up, origin at the Ego head unit,
// floor at z = -1.68. Units are metres.
//  - The wearer is a ready-made rigged figure (assets/data/human.glb: the male base character from Quaternius's
//    Universal Base Characters, CC0; textures, hair and eyes removed, the Superhero build slimmed to an ordinary
//    one by tools/human_glb.py). Its arms are solved to the glove wrists (two-bone IK), its own hands are collapsed
//    (the gloves take their place), and the skinned surface is drawn as particles.
//  - The gear (head unit, waist pack with capture PC and power bank, base station on a tripod) comes from
//    assets/data/kit.glb (tools/blender/build_kit.py). The pack sits on the left of the waist.
// Until the models load, or if they fail, simple shapes stand in.
import * as THREE from 'three';
import { GLTFLoader } from '../vendor/loaders/GLTFLoader.js';
import { particleMaterial } from './fx.js';

const FLOOR = -1.68;                                 // a 1.76 m wearer with the head unit at eye level
const EYES = new THREE.Vector3(-0.01, 0, -0.035);   // where the figure's eyes go: just behind the head unit's camera
const EYE_IN_MODEL = [0, 1.695, 0.075];             // between the eyes, in the model's own glTF frame (Y up, faces +Z)
const ARM = { left: ['upperarm_l', 'lowerarm_l', 'hand_l'], right: ['upperarm_r', 'lowerarm_r', 'hand_r'] };   // Unreal-style rig
const N_PTS = window.innerWidth < 768 ? 20000 : 40000;   // fewer on phones
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Hand placements in the head frame. p = wrist (glove origin), f = finger direction, n = palm-side direction.
 * front: both hands low in front, palms turned down and in, as when working on a table.
 * rest:  standing at ease, arms down, palms towards the thighs.
 */
export const POSES = {
  front: {
    left: { p: [0.20, 0.17, -0.61], f: [1, -0.18, -0.38], n: [0.05, -0.55, -0.83] },
    right: { p: [0.20, -0.17, -0.61], f: [1, 0.18, -0.38], n: [0.05, 0.55, -0.83] },
  },
  rest: {
    left: { p: [0.06, 0.24, -0.75], f: [0.22, 0.03, -1], n: [-0.15, -1, 0] },
    right: { p: [0.06, -0.24, -0.75], f: [0.22, -0.03, -1], n: [-0.15, 1, 0] },
  },
};

/** Put a hand (child of `root`, whose parent is the head frame) at a POSES entry. Palm frame: fingers +z, palm +x. */
export function placeHand(hand, root, spec) {
  const z = new THREE.Vector3(...spec.f).normalize();
  const x = new THREE.Vector3(...spec.n); x.addScaledVector(z, -x.dot(z)).normalize();
  const y = new THREE.Vector3().crossVectors(z, x);
  const m = new THREE.Matrix4().makeBasis(x, y, z).setPosition(...spec.p);
  root.updateMatrix();
  m.premultiply(new THREE.Matrix4().copy(root.matrix).invert());
  m.decompose(hand.group.position, hand.group.quaternion, new THREE.Vector3());
}

function box(w, h, d, mat) { return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); }
function bone(root, name) { return root.getObjectByName(name) || root.getObjectByName(name.replace(':', '')); }

/**
 * @param station  false leaves out the base station and its tripod
 * @returns {{group, fine, anchors: {pack, station}, update(wrists), setOpacity(k)}}
 *   update({left: Vector3, right: Vector3}) takes wrist positions in the group's own frame and poses the arms.
 */
// Both sections use these binaries, but each needs an independent skeleton and materials.
const models = new Map();
async function loadModel(path) {
  if (!models.has(path)) {
    const data = fetch(path).then(response => {
      if (!response.ok) throw new Error(path);
      return response.arrayBuffer();
    }).catch(error => { models.delete(path); throw error; });
    models.set(path, data);
  }
  return new GLTFLoader().parseAsync(await models.get(path), 'assets/data/');
}

export function createBody({ station: showStation = true } = {}) {
  const group = new THREE.Group();
  const gear = new THREE.MeshStandardMaterial({ color: 0x566578, roughness: 0.55, metalness: 0.25, transparent: true });
  const shell = new THREE.MeshStandardMaterial({ color: 0x5da1e6, roughness: 0.5, transparent: true, opacity: 0.28, depthWrite: false });
  const mats = [[gear, 1], [shell, 0.28]];
  const stand = new THREE.Group(); group.add(stand);

  // stand-ins: pack on the left of the waist, station in front and to the right
  const pack = new THREE.Group();
  pack.position.set(-0.09, 0.2, -0.72);
  pack.add(box(0.15, 0.085, 0.15, shell));
  group.add(pack);
  const station = new THREE.Group();
  station.position.set(1.0, -0.75, 0.12);
  station.add(box(0.075, 0.075, 0.085, gear));
  station.visible = showStation;
  group.add(station);

  // a faint floor disc so the figure stands on something
  const ringPts = [];
  for (let i = 0; i < 128; i++) { const a = i / 128 * Math.PI * 2; ringPts.push(new THREE.Vector3(Math.cos(a) * 0.9, Math.sin(a) * 0.9, 0)); }
  const floor = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(ringPts), new THREE.LineBasicMaterial({ color: 0x5da1e6, transparent: true, opacity: 0.35, depthWrite: false }));
  floor.position.set(0.15, -0.1, FLOOR); group.add(floor); mats.push([floor.material, 0.35]);

  // ---------------- the figure ----------------
  let fig = null;                                   // { arms, skins, sample, pts, geo }
  let pending = null;                               // wrists asked for before the figure loaded
  const last = { left: new THREE.Vector3(1e9, 0, 0), right: new THREE.Vector3(1e9, 0, 0) };
  const pm = particleMaterial({ alpha: 1 });

  const api = {
    group,
    fine: false,                                    // true once the modelled gear (with its head unit) has loaded
    anchors: { pack, station },
    update(wrists) {
      if (!fig) { pending = { left: wrists.left.clone(), right: wrists.right.clone() }; return; }
      if (wrists.left.distanceToSquared(last.left) < 1e-8 && wrists.right.distanceToSquared(last.right) < 1e-8) return;
      last.left.copy(wrists.left); last.right.copy(wrists.right);
      solveArms(wrists);
      skinToParticles();
    },
    setOpacity(k) {
      api.k = k;
      group.visible = k > 0.01;
      for (const [m, base] of mats) { m.opacity = base * k; m.depthWrite = base === 1 && k > 0.6; }
      pm.uniforms.uAlpha.value = k;
    },
  };

  // two-bone IK: rotate each bone by the smallest turn that points it at its target (keeps the twist of the T-pose)
  const S = new THREE.Vector3(), E = new THREE.Vector3(), W = new THREE.Vector3(), d = new THREE.Vector3();
  const pole = new THREE.Vector3(), u = new THREE.Vector3(), v = new THREE.Vector3();
  const qw = new THREE.Quaternion(), qp = new THREE.Quaternion(), qd = new THREE.Quaternion();
  function aim(b, child, target) {
    b.updateWorldMatrix(true, true);
    u.setFromMatrixPosition(child.matrixWorld).sub(v.setFromMatrixPosition(b.matrixWorld)).normalize();
    d.copy(target).sub(v).normalize();
    qd.setFromUnitVectors(u, d);
    b.getWorldQuaternion(qw).premultiply(qd);
    b.parent.getWorldQuaternion(qp).invert();
    b.quaternion.copy(qp.multiply(qw));
    b.updateWorldMatrix(false, true);
  }
  function solveArms(wrists) {
    group.updateWorldMatrix(true, false);
    for (const s of ['left', 'right']) {
      const a = fig.arms[s];
      a.upper.quaternion.copy(a.q0[0]); a.fore.quaternion.copy(a.q0[1]);
      a.upper.updateWorldMatrix(true, true);
      S.setFromMatrixPosition(a.upper.matrixWorld);
      W.copy(wrists[s]); group.localToWorld(W);
      d.copy(W).sub(S);
      const L1 = a.len[0], L2 = a.len[1], dist = Math.min(d.length(), L1 + L2 - 1e-3);
      d.normalize(); W.copy(S).addScaledVector(d, dist);
      const along = (L1 * L1 - L2 * L2 + dist * dist) / (2 * dist), h = Math.sqrt(Math.max(L1 * L1 - along * along, 0));
      pole.set(-0.55, s === 'left' ? 0.4 : -0.4, -0.75).transformDirection(group.matrixWorld);   // elbows back, out and down
      pole.addScaledVector(d, -pole.dot(d)).normalize();
      E.copy(S).addScaledVector(d, along).addScaledVector(pole, h);
      aim(a.upper, a.fore, E);
      aim(a.fore, a.hand, W);
    }
  }

  // sample the skinned surface once (triangles + barycentrics), re-evaluate after each pose
  function skinToParticles() {
    group.updateWorldMatrix(true, false); group.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(group.matrixWorld).invert();
    const P = fig.geo.attributes.position.array, tmp = new THREE.Vector3();
    for (const sk of fig.skins) {
      const M = new THREE.Matrix4().multiplyMatrices(inv, sk.mesh.matrixWorld);
      const n = sk.mesh.geometry.attributes.position.count;
      for (let i = 0; i < n; i++) { sk.mesh.getVertexPosition(i, tmp); tmp.applyMatrix4(M); sk.cur[i * 3] = tmp.x; sk.cur[i * 3 + 1] = tmp.y; sk.cur[i * 3 + 2] = tmp.z; }
    }
    const sm = fig.sample;
    for (let k = 0; k < sm.n; k++) {
      const c = fig.skins[sm.skin[k]].cur, a = sm.idx[k * 3] * 3, b = sm.idx[k * 3 + 1] * 3, e = sm.idx[k * 3 + 2] * 3;
      const wa = sm.bary[k * 2], wb = sm.bary[k * 2 + 1], we = 1 - wa - wb;
      for (let j = 0; j < 3; j++) P[k * 3 + j] = c[a + j] * wa + c[b + j] * wb + c[e + j] * we;
    }
    fig.geo.attributes.position.needsUpdate = true;
  }

  function buildSample(skins) {
    let seed = 19;
    const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const tris = [];                     // [skin, i0, i1, i2, cumulative area]
    let total = 0;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    skins.forEach((sk, si) => {
      const g = sk.mesh.geometry, pos = g.attributes.position, idx = g.index, nt = idx ? idx.count / 3 : pos.count / 3;
      // skip the figure's own hands (they are collapsed under the gloves and would pile up into a bright dot)
      const hand = new Set(), si_ = g.attributes.skinIndex, sw = g.attributes.skinWeight;
      sk.mesh.skeleton.bones.forEach((b, k) => { let o = b; while (o) { if (/^hand_[lr]$/.test(o.name)) { hand.add(k); break; } o = o.parent; } });
      const inHand = (v) => { let w = 0; for (let c = 0; c < 4; c++) if (hand.has(si_.getComponent(v, c))) w += sw.getComponent(v, c); return w > 0.3; };
      for (let t = 0; t < nt; t++) {
        const i0 = idx ? idx.getX(t * 3) : t * 3, i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1, i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
        if (hand.size && (inHand(i0) || inHand(i1) || inHand(i2))) continue;
        a.fromBufferAttribute(pos, i0); b.fromBufferAttribute(pos, i1); c.fromBufferAttribute(pos, i2);
        const area = b.sub(a).cross(c.sub(a)).length() / 2 * sk.weight;
        if (area <= 0) continue;
        total += area; tris.push([si, i0, i1, i2, total]);
      }
    });
    const n = N_PTS, idx = new Uint32Array(n * 3), bary = new Float32Array(n * 2), skin = new Uint8Array(n);
    const C = new Float32Array(n * 3), Sz = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const r = rand() * total;
      let lo = 0, hi = tris.length - 1;
      while (lo < hi) { const m = (lo + hi) >> 1; if (tris[m][4] < r) lo = m + 1; else hi = m; }
      const t = tris[lo];
      skin[k] = t[0]; idx[k * 3] = t[1]; idx[k * 3 + 1] = t[2]; idx[k * 3 + 2] = t[3];
      let p = rand(), q = rand(); if (p + q > 1) { p = 1 - p; q = 1 - q; }
      bary[k * 2] = 1 - p - q; bary[k * 2 + 1] = p;
      const col = skins[t[0]].color, j = 0.8 + rand() * 0.4;
      C[k * 3] = col[0] * j; C[k * 3 + 1] = col[1] * j; C[k * 3 + 2] = col[2] * j;
      Sz[k] = 1.1 + rand() * 1.1;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(C, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(Sz, 1));
    return { geo, sample: { n, idx, bary, skin } };
  }

  loadModel('assets/data/human.glb').then((gltf) => {
    const model = gltf.scene;
    const turn = new THREE.Group();
    turn.rotation.z = Math.PI / 2;                  // the figure faces +z in glTF; after Y-up -> Z-up it faces -y; turn to +x
    model.rotation.x = Math.PI / 2;
    turn.add(model); group.add(turn);
    group.updateWorldMatrix(true, false); group.updateMatrixWorld(true);
    // scale and place: eyes at EYES, feet on the floor
    const inv = new THREE.Matrix4().copy(group.matrixWorld).invert();
    const eyes = model.localToWorld(new THREE.Vector3(...EYE_IN_MODEL)).applyMatrix4(inv);   // the rig has no eye bones
    const feet = new THREE.Box3().setFromObject(model).applyMatrix4(inv).min.z;
    const k = (EYES.z - FLOOR) / (eyes.z - feet);
    turn.scale.setScalar(k);
    turn.position.set(EYES.x - eyes.x * k, EYES.y - eyes.y * k, FLOOR - feet * k);
    group.updateWorldMatrix(true, false); group.updateMatrixWorld(true);

    const arms = {};
    for (const s of ['left', 'right']) {
      const [upper, fore, hand] = ARM[s].map((n) => bone(model, n));
      hand.scale.setScalar(0.02);                   // the glove takes the hand's place
      const p = (o) => new THREE.Vector3().setFromMatrixPosition(o.matrixWorld);
      arms[s] = { upper, fore, hand, q0: [upper.quaternion.clone(), fore.quaternion.clone()], len: [p(upper).distanceTo(p(fore)), p(fore).distanceTo(p(hand))] };
    }
    const skins = [];
    model.traverse((o) => {
      if (!o.isSkinnedMesh) return;
      o.visible = false;
      skins.push({ mesh: o, color: [0.5, 0.78, 1.0], weight: 1, cur: new Float32Array(o.geometry.attributes.position.count * 3) });
    });
    const { geo, sample } = buildSample(skins);
    const pts = new THREE.Points(geo, pm);
    pts.frustumCulled = false;
    pts.onBeforeRender = (renderer) => { pm.uniforms.uScale.value = renderer.domElement.height * 0.0034; pm.uniforms.uTime.value = performance.now() / 1000; };
    group.add(pts);
    fig = { arms, skins, geo, sample, model };
    if (pending) { const w = pending; pending = null; api.update(w); }
    else skinToParticles();
    fitGear();
  }).catch(error => console.warn('Using body preview', error));

  // ---------------- the gear ----------------
  let kit = null;
  loadModel('assets/data/kit.glb').then((gltf) => {
    const model = gltf.scene;
    model.rotation.x = Math.PI / 2;                 // glTF is Y-up, the page works Z-up
    model.getObjectByName('body')?.removeFromParent();
    const parts = {};
    model.traverse((o) => {
      if (o.name) parts[o.name] = parts[o.name] || o;
      if (!o.isMesh) return;
      let isPack = false;
      for (const m of (Array.isArray(o.material) ? o.material : [o.material])) {
        const sh = m.name === 'kit_pack';
        isPack = isPack || sh;
        m.transparent = true;
        mats.push([m, sh ? 0.16 : 1]);
      }
      if (isPack) o.renderOrder = 2;                 // drawn after the PC and power bank inside it
    });
    group.add(model);
    stand.clear();
    for (const g of [pack, station]) g.children.filter((c) => c.isMesh).forEach((c) => g.remove(c));   // drop the stand-in boxes only: other modules hang anchors on these
    mats.splice(0, 2);
    kit = { model, parts };
    api.fine = true;
    fitGear();
    api.setOpacity(api.k === undefined ? 1 : api.k);
  }).catch(error => console.warn('Using kit preview', error));

  // The pack was modelled at the front-right of the waist. Move the bag, PC and power bank to the left hip and fit
  // the belt to the figure's waist. Needs both models.
  function fitGear() {
    if (!kit || !fig || kit.fitted) return;
    kit.fitted = true;
    group.updateWorldMatrix(true, false); group.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(group.matrixWorld).invert();
    const { parts } = kit;
    let belt = null;
    const packNode = parts.pack;
    packNode.traverse((o) => { if (o.isMesh && (o.material.name === 'kit_belt')) belt = o; });
    const bb = (o) => new THREE.Box3().setFromObject(o).applyMatrix4(inv);
    const beltBox = belt ? bb(belt) : null;
    // belt height: just above the hip joint of the figure (the kit was modelled for a shorter wearer)
    const pelvis = fig.model.getObjectByName('pelvis');
    const zBelt = pelvis ? new THREE.Vector3().setFromMatrixPosition(pelvis.matrixWorld).applyMatrix4(inv).z + 0.04
      : beltBox ? (beltBox.min.z + beltBox.max.z) / 2 : -0.72;
    // the figure's waist at belt height, from the posed particles (skip the arms: |y| small or below the elbows)
    const P = fig.geo.attributes.position.array, w = new THREE.Box3();
    for (let i = 0; i < P.length; i += 3) if (Math.abs(P[i + 2] - zBelt) < 0.02 && Math.abs(P[i + 1]) < 0.2) w.expandByPoint(new THREE.Vector3(P[i], P[i + 1], P[i + 2]));
    if (w.isEmpty()) w.set(new THREE.Vector3(-0.22, -0.16, zBelt), new THREE.Vector3(0.02, 0.16, zBelt));
    const wc = w.getCenter(new THREE.Vector3()), ws = w.getSize(new THREE.Vector3());
    // gear pieces to move, wrapped so they turn about the waist centre
    const hold = new THREE.Group(); group.add(hold);
    const bagMeshes = [];
    packNode.traverse((o) => { if (o.isMesh && o !== belt) bagMeshes.push(o); });
    const moved = [...bagMeshes, parts.pc, parts.powerbank].filter(Boolean);
    const bagBox = new THREE.Box3(); bagMeshes.forEach((m) => bagBox.union(bb(m)));
    const bagC = bagBox.getCenter(new THREE.Vector3()), bagS = bagBox.getSize(new THREE.Vector3());
    for (const o of moved) hold.attach(o);
    // turn so the bag's thin side (x, it faced forward) faces the hip, then put it against the left hip
    const pivot = new THREE.Group(); group.add(pivot); pivot.position.copy(bagC); pivot.attach(hold);
    pivot.rotation.z = Math.PI / 2;
    pivot.scale.setScalar(0.85);
    pivot.position.set(wc.x - 0.05, w.max.y + bagS.x * 0.85 / 2 + 0.012, zBelt - 0.02);
    if (belt) {
      const g = new THREE.Group(); group.add(g);
      g.position.set((beltBox.min.x + beltBox.max.x) / 2, (beltBox.min.y + beltBox.max.y) / 2, zBelt);
      g.attach(belt);
      const bs = beltBox.getSize(new THREE.Vector3());
      g.scale.set((ws.x + 0.03) / bs.x, (ws.y + 0.03) / bs.y, 1);
      g.position.set(wc.x, wc.y, zBelt);
    }
    pivot.updateWorldMatrix(true, true);
    pack.position.copy(new THREE.Box3().setFromObject(pivot).applyMatrix4(inv).getCenter(new THREE.Vector3()));
    // the station and tripod were modelled for a floor at -1.60: stand them on this floor
    for (const name of ['station', 'tripod']) if (parts[name]) { group.attach(parts[name]); parts[name].position.z += FLOOR + 1.60; parts[name].visible = showStation; }
    group.updateMatrixWorld(true);
    if (parts.station) station.position.copy(bb(parts.station).getCenter(new THREE.Vector3()));
  }

  return api;
}

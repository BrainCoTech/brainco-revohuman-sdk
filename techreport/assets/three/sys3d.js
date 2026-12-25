

//   人：Quaternius Universal Base Characters 男性（CC0），官网原型 tools/human_glb.py 处理过的 assets/data/human.glb；









import * as THREE from 'three';
import { RoomEnvironment } from '../vendor/RoomEnvironment.js';
import { OrbitControls } from '../vendor/OrbitControls.js';
import { GLTFLoader } from '../vendor/loaders/GLTFLoader.js';
import * as G from './web/glove.js';
import { wristCamera } from './web/props.js';
import * as M from './mg.js';

const HEADK = +(new URLSearchParams(location.search).get('hk') || 0.9), HEADDY = +(new URLSearchParams(location.search).get('hy') || 0), HEADDZ = +(new URLSearchParams(location.search).get('hz') || -0.012);
const PLASTER = 0xe6e2da, OR = 0xff6a2b, CLIP = 'clip_pour', FI = 120;
const FLOOR = -1.68;
const EYES = new THREE.Vector3(-0.01, 0, -0.035), EYE_IN_MODEL = [0, 1.695, 0.075];
const ARM = { left: ['upperarm_l', 'lowerarm_l', 'hand_l'], right: ['upperarm_r', 'lowerarm_r', 'hand_r'] };
const POSE = {
  left: { p: [0.14, 0.17, -0.47], f: [1, -0.05, 0.02], n: [0.0, -0.22, -0.97] },
  right: { p: [0.14, -0.17, -0.47], f: [1, 0.05, 0.02], n: [0.0, 0.22, -0.97] },
};

const load = (loader, url) => new Promise((ok, no) => loader.load(url, ok, undefined, no));

export async function mountSystem(fig) {
  const BASE = 'assets/data/';
  const loader = new GLTFLoader();
  const [glove, C, human, kitG, mHead] = await Promise.all([
    G.loadGlove(BASE), G.loadClip(BASE, CLIP), load(loader, BASE + 'human.glb'), load(loader, BASE + 'kit.glb'),
    load(loader, BASE + 'mannequin_head.glb'),   // mint.gg Male Display Mannequin（CC0）裁下来的头，只有位置和法线
  ]);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const Q = new URLSearchParams(location.search);

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.62;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x6e7278, 0.55));
  const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(1.2, 0.8, 1.6); scene.add(key);
  const world = new THREE.Group(); scene.add(world);
  const fades = [];
  const mat = (o, base = 1) => { o.transparent = true; fades.push([o, base]); return o; };
  const plaster = () => mat(new THREE.MeshStandardMaterial({ color: PLASTER, roughness: 0.72, metalness: 0 }));


  const kroot = G.egoFrame(); world.add(kroot);
  const relaxed = C.q(FI).map(x => x * 0.55);
  const hands = {};
  for (const s of ['left', 'right']) {
    const h = new G.Hand(glove, s);
    h.setPose(relaxed);
    const z = new THREE.Vector3(...POSE[s].f).normalize(), x = new THREE.Vector3(...POSE[s].n); x.addScaledVector(z, -x.dot(z)).normalize();
    const m = new THREE.Matrix4().makeBasis(x, new THREE.Vector3().crossVectors(z, x), z).setPosition(...POSE[s].p);
    kroot.updateMatrix(); m.premultiply(kroot.matrix.clone().invert()); m.decompose(h.group.position, h.group.quaternion, new THREE.Vector3());
    h.mats.tracker.color.setHex(0x3a3a3e);
    h.setTactile(C.f(s, FI));
    const cam = wristCamera(); cam.position.set(0.016, -0.062, 0.036);
    cam.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0.22, 0, 1).normalize());
    h.nodes[0].add(cam);
    kroot.add(h.group); hands[s] = h;
  }
  world.updateMatrixWorld(true);


  const body = human.scene, turn = new THREE.Group();
  turn.rotation.z = Math.PI / 2; body.rotation.x = Math.PI / 2;
  turn.add(body); world.add(turn); world.updateMatrixWorld(true);
  {
    const inv = world.matrixWorld.clone().invert();
    const eyes = body.localToWorld(new THREE.Vector3(...EYE_IN_MODEL)).applyMatrix4(inv);
    const feet = new THREE.Box3().setFromObject(body).applyMatrix4(inv).min.z;
    const k = (EYES.z - FLOOR) / (eyes.z - feet);
    turn.scale.setScalar(k); turn.position.set(EYES.x - eyes.x * k, EYES.y - eyes.y * k, FLOOR - feet * k);
    world.updateMatrixWorld(true);
  }


  const skinMat = Q.get('body') === 'plaster' ? plaster() : (() => {
    const m = mat(new THREE.MeshStandardMaterial({ color: 0x17181b, roughness: 0.55, metalness: 0.0 }));
    m.onBeforeCompile = sh => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float fr = pow(1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0), 2.6);
        totalEmissiveRadiance += vec3(0.80, 0.82, 0.86) * fr * 0.9;`);
    };
    return m;
  })();
  body.traverse(o => { if (o.isSkinnedMesh || o.isMesh) { o.material = skinMat; o.frustumCulled = false; } });


  body.traverse(o => {
    if (!o.isSkinnedMesh) return;
    const hi = o.skeleton.bones.findIndex(b => /^head$/i.test(b.name));
    if (hi < 0) return;
    const g = o.geometry, P = g.attributes.position, SI = g.attributes.skinIndex, SW = g.attributes.skinWeight, n = P.count;
    const wHead = new Float32Array(n);
    for (let i = 0; i < n; i++) for (let j = 0; j < 4; j++) if (SI.getComponent(i, j) === hi) wHead[i] += SW.getComponent(i, j);
    const toBody = new THREE.Matrix4().copy(body.matrixWorld).invert().multiply(o.matrixWorld), fromBody = toBody.clone().invert();
    const box = new THREE.Box3(), core = new THREE.Box3(), v = new THREE.Vector3();
    for (let i = 0; i < n; i++) { if (wHead[i] > 0.55) box.expandByPoint(v.fromBufferAttribute(P, i).applyMatrix4(toBody)); if (wHead[i] > 0.95) core.expandByPoint(v.fromBufferAttribute(P, i).applyMatrix4(toBody)); }
    if (box.isEmpty()) return;

    const head = mHead.scene; let mesh = null; head.traverse(m => { if (m.isMesh) mesh = m; });
    const hb = new THREE.Box3(), hv = new THREE.Vector3(), A = mesh.geometry.attributes.position; let top = -1e9;
    for (let i = 0; i < A.count; i++) top = Math.max(top, A.getY(i));
    for (let i = 0; i < A.count; i++) if (A.getY(i) > top - 0.2206) hb.expandByPoint(hv.fromBufferAttribute(A, i));
    const hs = hb.getSize(new THREE.Vector3()), os = box.getSize(new THREE.Vector3());
    const k = HEADK * (os.y / hs.y + os.z / hs.z) / 2, oc = box.getCenter(new THREE.Vector3()), hc = hb.getCenter(new THREE.Vector3());
    head.scale.setScalar(k);
    head.position.set(oc.x - hc.x * k, box.max.y - hb.max.y * k + HEADDY, oc.z - hc.z * k + HEADDZ);
    body.add(head); head.visible = false; body.updateMatrixWorld(true);
    mesh.material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

    const c = core.getCenter(new THREE.Vector3());
    const ray = new THREE.Raycaster(), d = new THREE.Vector3(), q = new THREE.Vector3();
    const bodyW = body.matrixWorld, cW = c.clone().applyMatrix4(bodyW);
    const nrm = [], nmW = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld), nmG = new THREE.Matrix3().getNormalMatrix(o.matrixWorld.clone().invert());
    for (let i = 0; i < n; i++) {
      const w = wHead[i]; if (w < 0.3) continue;
      const kk = THREE.MathUtils.smoothstep(w, 0.3, 0.85);
      v.fromBufferAttribute(P, i).applyMatrix4(toBody);
      q.copy(v).applyMatrix4(bodyW);
      d.copy(q).sub(cW); if (d.lengthSq() < 1e-10) continue; d.normalize();
      ray.set(cW, d); const hit = ray.intersectObject(mesh, false)[0];
      if (!hit) continue;

      const r0 = q.distanceTo(cW), deep = r0 < hit.distance * 0.85;
      const tgt = (deep ? cW.clone().addScaledVector(d, hit.distance * 0.985) : hit.point.clone()).applyMatrix4(new THREE.Matrix4().copy(bodyW).invert());
      v.lerp(tgt, kk).applyMatrix4(fromBody); P.setXYZ(i, v.x, v.y, v.z);
      nrm.push([i, kk, hit.face.normal.clone().applyNormalMatrix(nmW).applyNormalMatrix(nmG).normalize()]);
    }
    P.needsUpdate = true; g.computeVertexNormals();

    const Nn = g.attributes.normal, t = new THREE.Vector3();
    for (const [i, kk, n] of nrm) { t.fromBufferAttribute(Nn, i).lerp(n, kk).normalize(); Nn.setXYZ(i, t.x, t.y, t.z); }
    Nn.needsUpdate = true;
  });
  const bone = n => body.getObjectByName(n) || body.getObjectByName(n.replace(':', ''));
  const p = o => new THREE.Vector3().setFromMatrixPosition(o.matrixWorld);
  const arms = {};
  for (const s of ['left', 'right']) {
    const [upper, fore, hand] = ARM[s].map(bone);
    hand.scale.setScalar(0.02);
    arms[s] = { upper, fore, hand, len: [p(upper).distanceTo(p(fore)), p(fore).distanceTo(p(hand))] };
  }
  {
    const S = new THREE.Vector3(), E = new THREE.Vector3(), W = new THREE.Vector3(), d = new THREE.Vector3(), pole = new THREE.Vector3(), u = new THREE.Vector3(), v = new THREE.Vector3();
    const qw = new THREE.Quaternion(), qp = new THREE.Quaternion(), qd = new THREE.Quaternion();
    const aim = (b, child, target) => {
      b.updateWorldMatrix(true, true);
      u.setFromMatrixPosition(child.matrixWorld).sub(v.setFromMatrixPosition(b.matrixWorld)).normalize();
      d.copy(target).sub(v).normalize(); qd.setFromUnitVectors(u, d);
      b.getWorldQuaternion(qw).premultiply(qd); b.parent.getWorldQuaternion(qp).invert();
      b.quaternion.copy(qp.multiply(qw)); b.updateWorldMatrix(false, true);
    };
    for (const s of ['left', 'right']) {
      const a = arms[s];
      a.upper.updateWorldMatrix(true, true);
      S.setFromMatrixPosition(a.upper.matrixWorld);
      W.setFromMatrixPosition(hands[s].group.matrixWorld);
      W.addScaledVector(new THREE.Vector3(...POSE[s].f).normalize(), 0.045);
      d.copy(W).sub(S);
      const L1 = a.len[0], L2 = a.len[1], dist = Math.min(d.length(), L1 + L2 - 1e-3);
      d.normalize(); W.copy(S).addScaledVector(d, dist);
      const along = (L1 * L1 - L2 * L2 + dist * dist) / (2 * dist), h = Math.sqrt(Math.max(L1 * L1 - along * along, 0));
      pole.set(-0.35, s === 'left' ? 0.1 : -0.1, -1).transformDirection(world.matrixWorld);
      pole.addScaledVector(d, -pole.dot(d)).normalize();
      E.copy(S).addScaledVector(d, along).addScaledVector(pole, h);
      aim(a.upper, a.fore, E); aim(a.fore, a.hand, W);
    }
  }
  world.updateMatrixWorld(true);


  const kit = kitG.scene; kit.rotation.x = Math.PI / 2;
  kit.getObjectByName('body')?.removeFromParent();
  const GEAR = { kit_pack: [0x55575c, 0.55], kit_station: [0x8e8e93, 1], kit_tripod: [0x5a5a60, 1] };
  kit.traverse(o => {
    if (!o.isMesh) return;
    const name = (o.material && o.material.name) || '';
    const [col, op] = GEAR[name] || [name === 'kit_powerbank' ? 0x6e6e73 : 0x2c2c30, 1];
    o.material = mat(new THREE.MeshStandardMaterial({ color: col, roughness: 0.5, metalness: 0.15, side: THREE.DoubleSide }), op);
    o.material.name = name;
    if (name === 'kit_pack') { o.material.depthWrite = false; o.renderOrder = 2; }
  });
  world.add(kit); world.updateMatrixWorld(true);
  const parts = {}; kit.traverse(o => { if (o.name && !parts[o.name]) parts[o.name] = o; });
  const inv = world.matrixWorld.clone().invert();
  const bb = o => new THREE.Box3().setFromObject(o).applyMatrix4(inv);
  {

    const pelvis = bone('pelvis');
    const zBelt = pelvis ? p(pelvis).applyMatrix4(inv).z + 0.04 : -0.72;
    const w = new THREE.Box3(), tmp = new THREE.Vector3();
    body.traverse(o => {
      if (!o.isSkinnedMesh) return;
      const n = o.geometry.attributes.position.count, Mx = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);
      for (let i = 0; i < n; i += 2) { o.getVertexPosition(i, tmp); tmp.applyMatrix4(Mx); if (Math.abs(tmp.z - zBelt) < 0.02 && Math.abs(tmp.y) < 0.2) w.expandByPoint(tmp); }
    });
    if (w.isEmpty()) w.set(new THREE.Vector3(-0.22, -0.16, zBelt), new THREE.Vector3(0.02, 0.16, zBelt));
    const wc = w.getCenter(new THREE.Vector3()), ws = w.getSize(new THREE.Vector3());
    let belt = null; const bag = [];
    parts.pack?.traverse(o => { if (o.isMesh) (o.material.name === 'kit_belt' ? (belt = o) : bag.push(o)); });
    const beltBox = belt ? bb(belt) : null;
    const moved = [...bag, parts.pc, parts.powerbank].filter(Boolean);
    const bagBox = new THREE.Box3(); bag.forEach(m => bagBox.union(bb(m)));
    const bagC = bagBox.getCenter(new THREE.Vector3()), bagS = bagBox.getSize(new THREE.Vector3());
    const hold = new THREE.Group(); world.add(hold); moved.forEach(o => hold.attach(o));
    const pivot = new THREE.Group(); world.add(pivot); pivot.position.copy(bagC); pivot.attach(hold);
    pivot.rotation.z = Math.PI / 2; pivot.scale.setScalar(0.85);
    pivot.position.set(wc.x - 0.05, w.max.y + bagS.x * 0.85 / 2 + 0.012, zBelt - 0.02);
    if (belt) {
      const g = new THREE.Group(); world.add(g);
      g.position.set((beltBox.min.x + beltBox.max.x) / 2, (beltBox.min.y + beltBox.max.y) / 2, zBelt); g.attach(belt);
      const bs = beltBox.getSize(new THREE.Vector3()); g.scale.set((ws.x + 0.03) / bs.x, (ws.y + 0.03) / bs.y, 1); g.position.set(wc.x, wc.y, zBelt);
    }
    for (const n of ['station', 'tripod']) if (parts[n]) { world.attach(parts[n]); parts[n].position.z += FLOOR + 1.60; }
    world.updateMatrixWorld(true);
    parts.__pack = pivot;
  }


  const centre = o => new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());
  const packC = bb(parts.__pack).getCenter(new THREE.Vector3());
  const cableMat = mat(new THREE.MeshStandardMaterial({ color: OR, roughness: 0.55, metalness: 0, emissive: OR, emissiveIntensity: 0.25 }));
  const cable = pts => { const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 96, 0.0042, 8, false); world.add(new THREE.Mesh(g, cableMat)); };

  const skinPts = [];
  { const t = new THREE.Vector3();
    body.updateMatrixWorld(true);
    body.traverseVisible(o => { if (!o.isMesh) return; const Mx = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);
      for (let i = 0, n = o.geometry.attributes.position.count; i < n; i++) { o.getVertexPosition(i, t); t.applyMatrix4(Mx); skinPts.push(t.x, t.y, t.z); } }); }

  const backX = (z, y) => { let m = 1; for (let i = 0; i < skinPts.length; i += 3) if (Math.abs(skinPts[i + 2] - z) < 0.02 && Math.abs(skinPts[i + 1] - y) < 0.015) m = Math.min(m, skinPts[i]); return m < 1 ? m : -0.12; };
  const onBack = (z, y, gap = 0.008) => new THREE.Vector3(backX(z, y) - gap, y, z);
  const zp = packC.z;
  for (const s of ['left', 'right']) {
    const sg = s === 'left' ? 1 : -1, a = arms[s];
    const wr = p(hands[s].group).applyMatrix4(inv), el = p(a.fore).applyMatrix4(inv), sh = p(a.upper).applyMatrix4(inv);
    const dn = new THREE.Vector3(0, 0, -0.03);

    const pts = [wr.clone().add(new THREE.Vector3(-0.025, 0, -0.012)), wr.clone().lerp(el, 0.5).add(dn), el.clone().add(new THREE.Vector3(-0.01, 0, -0.035)),
      el.clone().add(new THREE.Vector3(-0.06, -0.01 * sg, -0.02)),
      onBack(el.z - 0.03, 0.155 * sg, 0.015), onBack(el.z - 0.08, 0.11 * sg, 0.01), onBack((el.z - 0.08 + zp + 0.10) / 2, 0.105 * sg, 0.008), onBack(zp + 0.10, 0.10 * sg, 0.008)];
    if (s === 'right') pts.push(onBack(zp + 0.05, 0.0), onBack(zp + 0.04, 0.10));
    pts.push(packC.clone().add(new THREE.Vector3(-0.04, -0.02, 0.04)));
    cable(pts);
  }
  { const hu = parts.head_unit ? bb(parts.head_unit) : new THREE.Box3(new THREE.Vector3(-0.05, -0.05, -0.05), new THREE.Vector3(0.05, 0.05, 0.05));
    const z0 = hu.min.z + 0.025;

    const spine = []; for (let z = z0 - 0.07; z > zp + 0.12; z -= 0.05) { const f = (z0 - 0.07 - z) / (z0 - 0.07 - zp - 0.12); spine.push(onBack(z, 0.01 + 0.06 * f * f, 0.007)); }
    cable([new THREE.Vector3(hu.min.x - 0.005, 0.02, z0), ...spine, onBack(zp + 0.12, 0.07, 0.006),
      packC.clone().add(new THREE.Vector3(-0.04, -0.01, 0.06))]); }


  const trkMesh = hands.right.layers.tracker[0];
  const ANCH = {
    head: () => centre(parts.head_unit || kroot),
    glove: () => centre(hands.left.group),
    trk: () => trkMesh ? centre(trkMesh) : centre(hands.right.group),
    pack: () => centre(parts.__pack),
    station: () => centre(parts.station || parts.tripod),
  };
  const LABS = [
    { id: 'station', side: 'l', y: 0.14, label: 'Base station', sub: '' },
    { id: 'glove', side: 'l', y: 0.84, label: 'Gloves × 2', sub: 'Joints 200 Hz · touch ≈215 Hz' },
    { id: 'head', side: 'r', y: 0.10, label: 'Head unit', sub: 'Stereo camera · 30 fps' },
    { id: 'trk', side: 'r', y: 0.46, label: 'Trackers × 3', sub: 'Head and wrists · 125 Hz' },
    { id: 'pack', side: 'r', y: 0.93, label: 'Waist pack', sub: '500 g · one clock for every stream' },
  ];


  const stage = document.createElement('div'); stage.className = 'rf-3d-sys';
  const ov = document.createElement('canvas'); ov.className = 'ov2';
  const hint = document.createElement('span'); hint.className = 'rf-hint'; hint.textContent = 'Drag to turn';
  stage.append(renderer.domElement, ov, hint);
  fig.insertBefore(stage, fig.querySelector('.rf-sys-g'));
  fig.classList.add('t3d');


  const cam = new THREE.PerspectiveCamera(24, 16 / 10, 0.05, 30);
  cam.up.set(0, 0, 1);
  const target = new THREE.Vector3(0.12, -0.20, -0.26);
  const sv = Q.get('sv') ? Q.get('sv').split(',').map(Number) : null;
  const dir0 = new THREE.Vector3(...(sv ? sv.slice(0, 3) : [0.86, -0.30, 0.22])).normalize();
  const DIST = sv && sv[3] ? sv[3] : 2.35;
  cam.position.copy(target).addScaledVector(dir0, DIST);
  const controls = new OrbitControls(cam, renderer.domElement);
  controls.target.copy(target); controls.enableZoom = false; controls.enablePan = false; controls.enableDamping = true; controls.dampingFactor = 0.08;
  controls.minPolarAngle = Math.PI * 0.30; controls.maxPolarAngle = Math.PI * 0.62; controls.rotateSpeed = 0.6;
  controls.update();
  controls.addEventListener('start', () => hint.classList.add('off'));
  if (matchMedia('(pointer: coarse)').matches) { controls.enabled = false; renderer.domElement.style.touchAction = 'pan-y'; hint.remove(); }

  let Wp = 0, Hp = 0, dpr = 1;
  let upright = false, drag, held = 0, angle = 0, wake = () => {};
  const handView = matchMedia('(pointer:coarse)');
  const axis = new THREE.Vector3(0, 0, 1);
  const rest = new THREE.Vector3();
  function viewFrom(angle) {
    const distance = upright ? 6.6 : DIST;
    rest.copy(dir0).applyAxisAngle(axis, angle);
    cam.position.copy(controls.target).addScaledVector(rest, distance);
    controls.update();
  }
  if (handView.matches) {
    const canvas = renderer.domElement;
    canvas.style.touchAction = 'pan-y pinch-zoom';
    canvas.addEventListener('pointerdown', e => {
      if (!e.isPrimary || e.button !== 0) return;
      drag = {x:e.clientX, y:e.clientY, id:e.pointerId, from:angle};
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', e => {
      if (drag?.id !== e.pointerId) return;
      const dx = e.clientX - drag.x;
      if (Math.abs(dx) < 5 || Math.abs(dx) < Math.abs(e.clientY - drag.y)) return;
      angle = THREE.MathUtils.clamp(drag.from - dx / Wp, -.24, .24);
      held = 0;
      wake();
    });
    canvas.addEventListener('lostpointercapture', () => {
      drag = null;
      held = performance.now() + 800;
      wake();
    });
  }
  const octx = ov.getContext('2d');
  const size = () => {
    const r = stage.getBoundingClientRect(); dpr = Math.min(devicePixelRatio || 1, 2);
    Wp = Math.max(1, r.width); Hp = Math.max(1, r.height);
    renderer.setPixelRatio(dpr); renderer.setSize(Wp, Hp, false);
    ov.width = Math.round(Wp * dpr); ov.height = Math.round(Hp * dpr);
    const compact = handView.matches && innerWidth <= 1024 && innerHeight <= 560;
    const portrait = !sv && (Wp < Hp || compact);
    if (upright !== portrait) {
      upright = portrait;
      angle = 0;
      if (upright) controls.target.set(0.12, -0.2, -0.934);
      else controls.target.copy(target);
      viewFrom(0);
    }
    cam.aspect = Wp / Hp; cam.updateProjectionMatrix();
    wake();
  };
  size(); new ResizeObserver(size).observe(stage);

  const font = 'Inter, "Segoe UI", system-ui, sans-serif';
  const draw = t => {
    if (handView.matches) viewFrom(angle);
    else controls.update();
    if (upright) t = Math.max(t, 4);
    const kb = M.eOut(M.seg(t, 0, 0.8));
    for (const [m, base] of fades) { m.opacity = base * kb; if (base === 1) m.depthWrite = kb > 0.6; }
    for (const s of ['left', 'right']) for (const k of ['exo', 'tracker', 'cuff']) hands[s].setLayer(k, { opacity: kb });
    renderer.render(scene, cam);
    octx.setTransform(dpr, 0, 0, dpr, 0, 0); octx.clearRect(0, 0, Wp, Hp);
    const narrow = Wp < 560;
    // Portrait keeps the two camera rigs and both hands inside the frame.
    const sides = {station: ['l',.108], head: ['r', Wp < Hp ? .102 : .144], glove: ['r',.51], trk: ['l',.48], pack: ['r', Wp < Hp ? .65 : .79]};
    LABS.forEach((L, i) => {
      const k = M.seg(t, 0.7 + i * 0.28, 1.6 + i * 0.28);
      if (k <= 0) return;
      const [ax, ay] = M.proj(ANCH[L.id](), cam, Wp, Hp);
      if (upright) {
        const [side, fraction] = sides[L.id];
        const start = side === 'l';
        const fontSize = Math.max(12.5, Math.min(15, Wp * .037));
        M.leader(octx, ax, ay, start ? 4 : Wp - 4, Hp * fraction, '', L.label, narrow ? '' : L.sub,
          '#ff884c', 1, start ? 1 : -1, font, {ls:fontSize, ss:12.5, text:'#f6f6f7', sub:'#c5c5ca', shadow:'#0008'});
        return;
      }
      const sd = narrow ? 'l' : L.side;
      const lx = sd === 'l' ? 8 : Wp - 8, ly = narrow ? Hp * (0.08 + i * 0.19) : Hp * L.y;
      M.leader(octx, ax, ay, lx, ly, '', L.label, narrow ? '' : L.sub, M.MG.ultra, k, sd === 'l' ? 1 : -1, font, { ls: narrow ? 12 : 15, ss: 12.5, sub: '#a1a1a6' });
    });
  };

  let t0 = null, vis = false, raf = 0;
  // A steady portrait only needs a new frame for a gesture, rescale or return to view.
  let prev = 0;
  const loop = now => {
    raf = 0;
    if (!vis) return;
    if (angle && !drag && now >= held) {
      angle *= Math.exp(-Math.min(50, now - prev) / 180);
      if (Math.abs(angle) < .0002) angle = 0;
    }
    prev = now;
    const elapsed = t0 == null ? 0 : (now - t0) / 1000;
    draw(elapsed);
    if (!upright || (!drag && angle)) wake();
  };
  wake = () => { if (vis && !raf) raf = requestAnimationFrame(loop); };
  renderer.domElement.addEventListener('webglcontextlost', () => fig.classList.remove('t3d'));
  renderer.domElement.addEventListener('webglcontextrestored', () => { fig.classList.add('t3d'); wake(); });
  new IntersectionObserver(es => {
    vis = es.some(e => e.isIntersecting && e.intersectionRatio >= 0.3);
    if (vis && t0 == null) t0 = performance.now() - (reduce || sv ? 1e6 : 0);
    if (vis && !raf) raf = requestAnimationFrame(loop);
  }, { threshold: [0, 0.3] }).observe(stage);
  draw(reduce || sv ? 1e6 : 0);
  window.__sys3d = { draw, cam, scene, controls, world, parts };
}









import * as THREE from 'three';
import { bareHand } from './skin.js';
import { RoomEnvironment } from '../vendor/RoomEnvironment.js';
import { GLTFLoader } from '../vendor/loaders/GLTFLoader.js';
import * as G from './web/glove.js';

const OR = 0xff6a2b, PLASTER = 0xe6e2da, CLIP = 'clip_pour', FI = 4;

export async function mountFour(fig) {
  const BASE = 'assets/data/';
  const [D, rbuf, glove, C, S, hands] = await Promise.all([
    fetch(BASE + 'transfer3d.json').then(r => r.json()),
    fetch(BASE + 'revo3_pose.bin').then(r => r.arrayBuffer()),
    G.loadGlove(BASE),
    G.loadClip(BASE, CLIP),
    fetch(BASE + `scene_${CLIP}.json`).then(r => r.json()),
    fetch(BASE+'mano-pour.bin').then(r=>{ if(!r.ok)throw Error('MANO pose unavailable'); return r.arrayBuffer(); }),
  ]);
  // The display poses are fitted MANO surfaces for the same fixed pour frame.
  // Joint angles and contact positions continue to come from the recording.
  const poses = {};
  let offset = 0;
  for (const side of ['left','right']) {
    const [n, count] = new Uint32Array(hands,offset,2);
    offset += 8;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.BufferAttribute(new Float32Array(hands,offset,n),3));
    offset += n*4;
    geo.setIndex(new THREE.BufferAttribute(new Uint16Array(hands,offset,count),1));
    offset += count*2;
    geo.computeVertexNormals();
    poses[side] = geo;
  }
  const cards = [...fig.querySelectorAll('.rf-four-g > li')];
  if (cards.length !== 4) return;

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const env = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  const lights = (s) => {
    s.environment = env; s.environmentIntensity = 0.55;
    s.add(new THREE.HemisphereLight(0xffffff, 0x8a8f96, 0.7));
    const k = new THREE.DirectionalLight(0xffffff, 1.5); k.position.set(-0.4, -0.6, 1.0); s.add(k);
  };
  const plaster = () => new THREE.MeshStandardMaterial({ color: PLASTER, roughness: 0.72, metalness: 0, side: THREE.DoubleSide });
  const skin = bareHand;
  const objMat = () => new THREE.MeshStandardMaterial({ color: 0x9a9ea6, roughness: 0.45, metalness: 0.05, side: THREE.DoubleSide });


  const loader = new GLTFLoader();
  const protos = await Promise.all(S.objects.map(o => String(o.asset).startsWith('prim:') ? null
    : new Promise(done => loader.load(`${BASE}objects/${o.asset}.glb`, g => done(g.scene), undefined, () => done(null)))));
  const setPQ = (o, p) => { o.position.set(p[0], p[1], p[2]); o.quaternion.set(p[3], p[4], p[5], p[6]).normalize(); };
  function objects(matFn) {
    const g = new THREE.Group(), list = [];
    S.objects.forEach((o, k) => {
      const node = new THREE.Group();
      if (String(o.asset).startsWith('prim:')) {
        const sz = o.size || [0.1, 0.1, 0.01];
        const m = new THREE.Mesh(new THREE.CylinderGeometry(sz[0] / 2, sz[0] / 2, sz[2], 48), matFn()); m.rotation.x = Math.PI / 2; node.add(m);
      } else if (protos[k]) {
        const inner = protos[k].clone(true); inner.rotation.x = Math.PI / 2;
        const wrap = new THREE.Group(); wrap.add(inner); wrap.updateMatrixWorld(true);
        inner.position.sub(new THREE.Box3().setFromObject(inner).getCenter(new THREE.Vector3()));
        inner.traverse(m => { if (m.isMesh) m.material = matFn(); });
        const R = new THREE.Matrix4().set(...o.fix[0], 0, ...o.fix[1], 0, ...o.fix[2], 0, 0, 0, 0, 1);
        const fixG = new THREE.Group(); fixG.quaternion.setFromRotationMatrix(R); fixG.add(wrap);
        if (o.scale) wrap.scale.setScalar(o.scale);
        node.add(fixG);
      }
      setPQ(node, o.T[FI]); node.userData.asset = o.asset; g.add(node); list.push(node);
    });
    g.userData.list = list;
    return g;
  }
  const TZ = S.table.z, TC = S.table.center;
  function table(grid) {
    const g = new THREE.Group();
    if (grid) {
      const gh = new THREE.GridHelper(1.2, 24, 0x4a4a50, 0x2e2e33); gh.rotation.x = Math.PI / 2; gh.position.set(TC[0], TC[1], TZ); g.add(gh);
    } else {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.8), new THREE.MeshStandardMaterial({ color: 0x1d1d20, roughness: 0.9 }));
      m.position.set(TC[0], TC[1], TZ - 0.0005); g.add(m);
    }
    g.userData.noFit = true; return g;
  }


  const q = C.q(FI);
  function hand(side, mat) {
    const h = new G.Hand(glove, side);
    for (const k of ['exo', 'tracker', 'cuff', 'taxel']) h.setLayer(k, { visible: false });
    h.surface = new THREE.Mesh(poses[side],mat);
    h.group.add(h.surface);
    h.setPose(q); setPQ(h.group, S.palm[side][FI]);
    return h;
  }

  function contacts(h, side, max = 3, sep = 0.014) {
    h.group.updateMatrixWorld(true);
    const def = h.def, f32 = glove.f32, loc = f32.subarray(def.taxels.local[0], def.taxels.local[0] + def.taxels.local[1]);
    const link = new Int16Array(241); def.cuffs.forEach(c => { for (let i = 0; i < c.taxels[1]; i++) link[c.taxels[0] + i] = c.link; });
    const f = C.f(side, FI), idx = [...Array(241).keys()].filter(i => f[i] >= G.HEAT.thr).sort((a, b) => f[b] - f[a]);
    const out = [];
    for (const i of idx) {
      const p = new THREE.Vector3(loc[i * 3], loc[i * 3 + 1], loc[i * 3 + 2]).applyMatrix4(h.nodes[link[i]].matrixWorld);
      if (out.every(o => o.distanceTo(p) > sep)) out.push(p);
      if (out.length >= max) break;
    }
    return out;
  }
  const dots = (pts, r = 0.0045) => {
    const g = new THREE.Group(), m = new THREE.MeshBasicMaterial({ color: OR, depthTest: false, transparent: true });
    pts.forEach(p => { const s = new THREE.Mesh(new THREE.SphereGeometry(r, 20, 14), m); s.position.copy(p); s.renderOrder = 20; g.add(s); });
    g.userData.noFit = true; return g;
  };
  const rings = [];
  const ring = (p, r, { opacity = 1 } = {}) => {
    const pts = []; for (let i = 0; i <= 64; i++) { const a = i / 64 * Math.PI * 2; pts.push(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, 0)); }
    const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color: OR, dashSize: r * 0.42, gapSize: r * 0.3, transparent: true, opacity, depthTest: false }));
    l.computeLineDistances(); l.position.copy(p); l.renderOrder = 21; l.userData.noFit = true; rings.push(l); return l;
  };
  const dashLine = (a, b, color = 0xf5f5f7, opacity = 0.55) => {
    const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), new THREE.LineDashedMaterial({ color, dashSize: 0.012, gapSize: 0.008, transparent: true, opacity }));
    l.computeLineDistances(); l.userData.noFit = true; return l;
  };


  const s1 = new THREE.Scene(); lights(s1);
  {
    const RV = D.revo3, f32 = new Float32Array(rbuf, 0, RV.f32), u32 = new Uint32Array(rbuf, RV.f32 * 4, RV.u32);
    const part = (p) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(f32.slice(p.v[0], p.v[0] + p.v[1]), 3)); g.setIndex(new THREE.BufferAttribute(u32.slice(p.i[0], p.i[0] + p.i[1]), 1)); g.computeVertexNormals(); return g; };
    const RMAT = {
      body: new THREE.MeshStandardMaterial({ color: 0x3a3a3e, roughness: 0.5, metalness: 0.2 }),
      pc: new THREE.MeshStandardMaterial({ color: 0xd8d8dc, roughness: 0.45, metalness: 0 }),
      metal: new THREE.MeshStandardMaterial({ color: 0xa8a8ae, roughness: 0.3, metalness: 0.85 }),
      tip: new THREE.MeshStandardMaterial({ color: 0x55555a, roughness: 0.8, metalness: 0 }),
    };

    const cb = D.cube, H = cb.half, Rm = new THREE.Matrix4().set(cb.R[0][0], cb.R[0][1], cb.R[0][2], 0, cb.R[1][0], cb.R[1][1], cb.R[1][2], 0, cb.R[2][0], cb.R[2][1], cb.R[2][2], 0, 0, 0, 0, 1);
    const axes = [0, 1, 2].map(i => new THREE.Vector3().setFromMatrixColumn(Rm, i));
    const handC = new THREE.Box3().setFromBufferAttribute(part(RV.parts.find(p => p.kind === 'mano')).attributes.position).getCenter(new THREE.Vector3());
    const ctr = new THREE.Vector3(...cb.t), toHand = handC.clone().sub(ctr).normalize();
    let upAx = axes[0]; let best = -2;
    for (const a of axes) for (const sg of [1, -1]) { const v = a.clone().multiplyScalar(sg), d = v.dot(toHand); if (d > best) { best = d; upAx = v; } }
    const rob = new THREE.Group();
    RV.parts.filter(p => p.kind !== 'mano').forEach(p => rob.add(new THREE.Mesh(part(p), RMAT[p.kind] || RMAT.body)));
    const cube = new THREE.Group(), bg = new THREE.BoxGeometry(2 * H, 2 * H, 2 * H);
    cube.add(new THREE.Mesh(bg, new THREE.MeshStandardMaterial({ color: 0x2c2c30, roughness: 0.55 })), new THREE.LineSegments(new THREE.EdgesGeometry(bg), new THREE.LineBasicMaterial({ color: 0x6e6e73 })));
    cube.matrixAutoUpdate = false; cube.matrix.copy(Rm).setPosition(ctr);
    const pal = new THREE.Group(); pal.add(rob, cube, dots(D.contacts.map(c => new THREE.Vector3(...c.p)), 0.0035));
    pal.quaternion.setFromUnitVectors(upAx, new THREE.Vector3(0, 0, 1));
    pal.position.copy(ctr.clone().applyQuaternion(pal.quaternion).negate()).add(new THREE.Vector3(0, 0, H));
    s1.add(pal);

    pal.updateMatrixWorld(true);
    const rb = new THREE.Box3().setFromObject(rob), far = new THREE.Vector3(); let fd = -1;
    rob.traverse(m => { if (!m.isMesh) return; const a = m.geometry.attributes.position; for (let i = 0; i < a.count; i += 7) { const v = new THREE.Vector3().fromBufferAttribute(a, i).applyMatrix4(m.matrixWorld); const d = v.distanceTo(new THREE.Vector3(0, 0, H)); if (d > fd) { fd = d; far.copy(v); } } });
    const armM = new THREE.MeshStandardMaterial({ color: 0x4a4a50, roughness: 0.45, metalness: 0.35 });
    const out = far.clone().sub(new THREE.Vector3(0, 0, H)).setZ(0).normalize();
    const elbow = far.clone().addScaledVector(out, 0.17).setZ(far.z + 0.05), base = elbow.clone().addScaledVector(out, 0.12).setZ(0);
    const seg = (a, b, r) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, a.distanceTo(b), 24), armM); m.position.copy(a).add(b).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()); return m; };
    const joint = (p, r) => { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 16), armM); m.position.copy(p); return m; };
    s1.add(seg(far, elbow, 0.018), seg(elbow, base, 0.022), joint(elbow, 0.026), joint(far, 0.021));
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.03, 32), armM); foot.rotation.x = Math.PI / 2; foot.position.copy(base).setZ(0.015); s1.add(foot);
    const tb = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.5), new THREE.MeshStandardMaterial({ color: 0x1d1d20, roughness: 0.9 })); tb.position.set(0.05, 0, -0.0005); tb.userData.noFit = true; s1.add(tb);

    const op = new THREE.Group();
    op.add(new THREE.Mesh(part(RV.parts.find(p => p.kind === 'mano')), skin()));
    op.quaternion.copy(pal.quaternion); op.position.copy(pal.position);
    const side = new THREE.Vector3().crossVectors(out, new THREE.Vector3(0, 0, 1)).normalize();
    op.position.addScaledVector(side, -0.24).add(new THREE.Vector3(0, 0, 0.1));
    s1.add(op);
    op.updateMatrixWorld(true);
    const opC = new THREE.Box3().setFromObject(op).getCenter(new THREE.Vector3()), rC = rb.getCenter(new THREE.Vector3());
    s1.add(dashLine(opC.clone().lerp(rC, 0.2), opC.clone().lerp(rC, 0.72)));
    s1.userData.view = { dir: out.clone().multiplyScalar(-0.8).add(side.clone().multiplyScalar(-0.25)).add(new THREE.Vector3(0, 0, 0.6)), k: 0.5 };
  }


  const head = new THREE.Vector3(...S.head[FI].slice(0, 3));
  const mid = new THREE.Vector3(...S.palm.left[FI].slice(0, 3)).add(new THREE.Vector3(...S.palm.right[FI].slice(0, 3))).multiplyScalar(0.5);
  const fwd = mid.clone().sub(head).setZ(0).normalize(), lat = new THREE.Vector3(-fwd.y, fwd.x, 0);
  const side3 = (a, b, c) => fwd.clone().multiplyScalar(a).add(lat.clone().multiplyScalar(b)).add(new THREE.Vector3(0, 0, c));


  const s2 = new THREE.Scene(); lights(s2); s2.environmentIntensity = 0.35;
  const simHand = bareHand;
  const hL2 = hand('left', simHand()), hR2 = hand('right', simHand());
  s2.add(hL2.group, hR2.group, objects(() => new THREE.MeshStandardMaterial({ color: 0x7d838c, roughness: 0.5, flatShading: true })), table(true));
  [...contacts(hL2, 'left'), ...contacts(hR2, 'right')].forEach(p => s2.add(ring(p, 0.011)));
  s2.userData.view = { dir: side3(0.85, 0.05, 0.9), k: 0.8 };
  s2.userData.thumb = { target: () => new THREE.Box3().setFromObject(hR2.surface).getCenter(new THREE.Vector3()), dir: side3(0.2, 0.9, 0.5), dist: 0.32 };


  const s3 = new THREE.Scene(); lights(s3); s3.background = new THREE.Color(0x111114);
  const hL3 = hand('left', skin()), hR3 = hand('right', skin());
  {
    const tm = new THREE.Mesh(new THREE.PlaneGeometry(0.75, 1.3), new THREE.MeshStandardMaterial({ color: 0x232327, roughness: 0.85 }));
    tm.rotation.z = Math.atan2(fwd.y, fwd.x);
    tm.position.copy(head).addScaledVector(fwd, 0.02 + 0.375).setZ(TZ - 0.0005); tm.userData.noFit = true;
    s3.add(tm);
  }
  s3.add(hL3.group, hR3.group, objects(objMat));
  [...contacts(hL3, 'left'), ...contacts(hR3, 'right')].forEach(p => s3.add(ring(p, 0.011, { opacity: 0.95 })));
  {
    const hm = mid.clone().sub(head), dh = Math.hypot(hm.x, hm.y);
    s3.userData.view = { eye: head, look: head.clone().addScaledVector(fwd, dh * 1.1).setZ(head.z + hm.z * 0.9), fov: 104, fisheye: true };
  }


  const s4 = new THREE.Scene(); lights(s4);
  const hL4 = hand('left', skin());

  const cp = contacts(hL4, 'left', 999, 0), gc = cp.reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(1 / cp.length);
  const cov = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  cp.forEach(p => { const d = p.clone().sub(gc).toArray(); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) cov[i * 3 + j] += d[i] * d[j]; });
  let ax = new THREE.Vector3(0, 0, 1);
  for (let it = 0; it < 40; it++) { const v = ax.toArray(); ax.set(cov[0] * v[0] + cov[1] * v[1] + cov[2] * v[2], cov[3] * v[0] + cov[4] * v[1] + cov[5] * v[2], cov[6] * v[0] + cov[7] * v[1] + cov[8] * v[2]).normalize(); }
  if (ax.z < 0) ax.negate();
  const fw4 = fwd.clone(); fw4.addScaledVector(ax, -fw4.dot(ax)).normalize();
  const lt4 = new THREE.Vector3().crossVectors(fw4, ax).normalize();
  const dark = new THREE.MeshStandardMaterial({ color: 0x2f2f33, roughness: 0.5, metalness: 0.2 });
  const shell = () => new THREE.MeshStandardMaterial({ color: 0xd9d9dc, roughness: 0.6, metalness: 0 });
  const HL = 0.11, TOP = HL * 0.5;

  function umi(span) {
    const g = new THREE.Group(), pm = shell();
    const box = (sx, sy, sz, x, y, z, m = pm) => { const b = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), m); b.position.set(x, y, z); g.add(b); return b; };
    const hd = new THREE.Mesh(new THREE.CylinderGeometry(0.0115, 0.0125, HL, 28), dark); g.add(hd);
    box(0.12, 0.036, 0.046, 0.045, TOP + 0.02, 0);
    box(0.04, 0.034, 0.04, 0.02, TOP + 0.055, 0, dark);
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.01, 28), dark); lens.rotation.z = Math.PI / 2; lens.position.set(0.045, TOP + 0.055, 0); g.add(lens);
    box(0.018, 0.028, 2 * span + 0.024, 0.112, TOP + 0.02, 0);
    const L = 0.08, x0 = 0.118;
    const fin = new THREE.Shape([new THREE.Vector2(0, -0.022), new THREE.Vector2(L, -0.004), new THREE.Vector2(L, 0.004), new THREE.Vector2(0, 0.022)]);
    fin.holes.push(new THREE.Path([new THREE.Vector2(0.012, -0.011), new THREE.Vector2(L - 0.022, -0.003), new THREE.Vector2(L - 0.022, 0.003), new THREE.Vector2(0.012, 0.011)]));
    const finG = new THREE.ExtrudeGeometry(fin, { depth: 0.007, bevelEnabled: false });
    for (const sg of [1, -1]) {
      const m = new THREE.Mesh(finG, pm); m.position.set(x0, TOP + 0.02, sg > 0 ? span : -span - 0.007); g.add(m);
      box(L * 0.55, 0.026, 0.003, x0 + L * 0.62, TOP + 0.02, sg * (span - 0.0015), dark);
    }
    g.userData.jaw = new THREE.Vector3(x0 + L * 0.62, TOP + 0.02, 0);
    return g;
  }
  const basis = new THREE.Matrix4().makeBasis(fw4, ax, lt4).setPosition(gc);

  const objs4 = objects(objMat), mug = objs4.userData.list.find(n => n.userData.asset === 'mug');
  mug.updateMatrixWorld(true);
  const mb = new THREE.Box3().setFromObject(mug), ms = mb.getSize(new THREE.Vector3()), mr = Math.min(ms.x, ms.y) / 2;
  const uL = umi(mr + 0.003); uL.matrixAutoUpdate = false; uL.matrix.copy(basis);
  const jawW = uL.userData.jaw.clone().applyMatrix4(basis);
  mug.position.add(jawW.clone().sub(mb.getCenter(new THREE.Vector3())));
  s4.add(hL4.group, uL, mug);

  const n = lat.clone(), M0 = mid.clone();
  const Mr = new THREE.Matrix4().set(1 - 2 * n.x * n.x, -2 * n.x * n.y, -2 * n.x * n.z, 0, -2 * n.y * n.x, 1 - 2 * n.y * n.y, -2 * n.y * n.z, 0, -2 * n.z * n.x, -2 * n.z * n.y, 1 - 2 * n.z * n.z, 0, 0, 0, 0, 1);
  Mr.premultiply(new THREE.Matrix4().makeTranslation(M0.x, M0.y, M0.z)).multiply(new THREE.Matrix4().makeTranslation(-M0.x, -M0.y, -M0.z));
  const mg = new THREE.Group(); mg.matrixAutoUpdate = false; mg.matrix.copy(Mr);
  const hM = hand('left', skin()), uR = umi(0.034); uR.matrixAutoUpdate = false; uR.matrix.copy(basis);
  mg.add(hM.group, uR); s4.add(mg);

  for (const sg of [1, -1]) {
    const p = new THREE.Vector3(uL.userData.jaw.x + 0.006 * sg, uL.userData.jaw.y + 0.004, sg * (mr + 0.001)).applyMatrix4(basis);
    s4.add(dots([p], 0.0035), ring(p, 0.013));
  }
  s4.add(table(false));
  s4.userData.view = { dir: side3(-0.3, -0.85, 0.6), k: 0.72 };

  const scenes = [s1, s2, s3, s4];


  const fitBox = (s) => { const b = new THREE.Box3(); s.updateMatrixWorld(true); s.traverse(o => { if (!o.isMesh) return; for (let p = o; p; p = p.parent) if (p.userData.noFit) return; b.expandByObject(o); }); return b; };
  const cam = new THREE.PerspectiveCamera(26, 16 / 9, 0.01, 10);
  const qs = new URLSearchParams(location.search);
  scenes.forEach((s, k) => {
    const v = s.userData.view;
    if (v.eye) return;
    const sp = fitBox(s).getBoundingSphere(new THREE.Sphere());
    v.tgt = sp.center; v.dist = sp.radius / Math.sin(THREE.MathUtils.degToRad(13)) * (v.k || 1);
    v.dir.normalize();
  });
  for (const [k, s] of qs.getAll('fw').map(x => x.split(':'))) { const a = s.split(',').map(Number), v = scenes[+k].userData.view; if (v.dir) { v.dir.set(a[0], a[1], a[2]).normalize(); if (a[3]) v.k2 = a[3]; } }
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches, tuned = qs.has('fw');
  const Z = new THREE.Vector3(0, 0, 1);


  const outs = cards.map((card, k) => {
    const st = document.createElement('div'); st.className = 'rf-3d rf-3d-four' + (k === 2 ? ' vf' : '') + (k === 1 ? ' sim' : '');
    const cv = document.createElement('canvas'); st.append(cv);
    if (k === 2) for (const c of ['tl', 'tr', 'bl', 'br']) { const i = document.createElement('i'); i.className = c; st.append(i); }
    if (k === 1) st.insertAdjacentHTML('beforeend', '<div class="sim-bar"><i></i><i></i><i></i><span>scene · contact model</span></div><div class="sim-side"><span>friction</span><b style="--v:.62"></b><span>stiffness</span><b style="--v:.4"></b><span>damping</span><b style="--v:.3"></b></div><div class="sim-thumb"></div>');
    card.insertBefore(st, card.firstChild);
    return { st, cv, ctx: cv.getContext('2d'), thumb: st.querySelector('.sim-thumb') };
  });
  fig.classList.add('t3d');

  let W = 0, Hh = 0;
  const size = () => {
    const r = outs[0].st.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 2);
    W = Math.max(1, Math.round(r.width * dpr)); Hh = Math.max(1, Math.round(r.height * dpr));
    renderer.setSize(W, Hh, false);
    outs.forEach(o => { o.cv.width = W; o.cv.height = Hh; });
  };
  size();
  new ResizeObserver(size).observe(outs[0].st);

  const place = (v, yaw) => {
    if (v.eye) { cam.fov = v.fov; cam.position.copy(v.eye); cam.up.copy(Z); cam.lookAt(v.look.clone().add(Z.clone().multiplyScalar(yaw * 0.04))); }
    else { cam.fov = 26; const d = v.dir.clone().applyAxisAngle(Z, yaw); cam.position.copy(v.tgt).addScaledVector(d, v.dist * (v.k2 || 1)); cam.up.copy(Z); cam.lookAt(v.tgt); }
    cam.aspect = W / Hh; cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
    rings.forEach(r => r.quaternion.copy(cam.quaternion));
  };

  const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  const fq = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: { tDiffuse: { value: rt.texture }, aspect: { value: 16 / 9 }, tanH: { value: 1 }, k: { value: 0.6 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `uniform sampler2D tDiffuse; uniform float aspect, tanH, k; varying vec2 vUv;
      void main(){
        vec2 p = (vUv - 0.5) * 2.0; p.x *= aspect; float r = length(p);
        vec2 s = r > 1e-5 ? p / r * tan(r * k) / tanH : p; s.x /= aspect;
        vec2 uv = s * 0.5 + 0.5;
        vec4 c = texture2D(tDiffuse, uv);
        if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) c = vec4(0.0, 0.0, 0.0, 1.0);
        c.rgb *= mix(0.25, 1.0, smoothstep(2.05, 1.15, r));
        gl_FragColor = c;
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    depthTest: false, depthWrite: false,
  }));
  const fScene = new THREE.Scene(); fScene.add(fq); fq.frustumCulled = false;
  const fCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const renderFish = (s) => {
    if (rt.width !== W || rt.height !== Hh) rt.setSize(W, Hh);
    const asp = W / Hh, rc = Math.hypot(asp, 1), u = fq.material.uniforms;
    u.aspect.value = asp; u.tanH.value = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)); u.k.value = THREE.MathUtils.degToRad(64) / rc;
    renderer.setRenderTarget(rt); renderer.render(s, cam); renderer.setRenderTarget(null);
    renderer.render(fScene, fCam);
  };
  const draw = (t) => {
    const yaw = (reduce || tuned) ? 0 : Math.sin(t * 0.35) * 0.12;
    scenes.forEach((s, k) => {
      place(s.userData.view, yaw * (k % 2 ? -1 : 1));
      if (s.userData.view.fisheye) renderFish(s); else renderer.render(s, cam);
      const o = outs[k]; o.ctx.clearRect(0, 0, W, Hh); o.ctx.drawImage(renderer.domElement, 0, 0);
      const th = s.userData.thumb;
      if (th && o.thumb) {
        const tg = th.target(), tr = o.thumb.getBoundingClientRect(), sr = o.st.getBoundingClientRect(), sc = W / sr.width;
        cam.fov = 30; cam.position.copy(tg).addScaledVector(th.dir.clone().normalize(), th.dist); cam.up.copy(Z); cam.lookAt(tg); cam.updateMatrixWorld(true);
        rings.forEach(r => r.quaternion.copy(cam.quaternion));
        renderer.render(s, cam);
        const x = (tr.left - sr.left) * sc, y = (tr.top - sr.top) * sc, w = tr.width * sc, h = tr.height * sc;
        const sw = W, shh = W * h / w;
        o.ctx.drawImage(renderer.domElement, 0, (Hh - Math.min(Hh, shh)) / 2, sw, Math.min(Hh, shh), x, y, w, h);
      }
    });
  };
  let vis = true, raf = 0;
  new IntersectionObserver(es => { vis = es.some(e => e.isIntersecting); if (vis && !raf && !reduce) raf = requestAnimationFrame(loop); }).observe(fig);
  const t0 = performance.now();
  function loop(now) { raf = 0; draw((now - t0) / 1000); if (vis && !reduce) raf = requestAnimationFrame(loop); }
  draw(0);
  if (!reduce) raf = requestAnimationFrame(loop);
  window.__f4 = { draw, scenes, cam };
}

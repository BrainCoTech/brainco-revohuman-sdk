





import * as THREE from 'three';
import { RoomEnvironment } from '../vendor/RoomEnvironment.js';
import * as G from './web/glove.js';

const OR = 0xff6a2b;

export async function mountTransfer(fig) {
  const BASE = 'assets/data/';
  const [D, glove, rbuf] = await Promise.all([
    fetch(BASE + 'transfer3d.json').then(r => r.json()),
    G.loadGlove(BASE),
    fetch(BASE + 'revo3_pose.bin').then(r => r.arrayBuffer()),
  ]);
  const cards = [...fig.querySelectorAll('.rf-p')];
  if (cards.length !== 3) return;

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const env = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;


  const cube = D.cube, H = cube.half;
  const cubeM = new THREE.Matrix4().set(cube.R[0][0], cube.R[0][1], cube.R[0][2], cube.t[0], cube.R[1][0], cube.R[1][1], cube.R[1][2], cube.t[1], cube.R[2][0], cube.R[2][1], cube.R[2][2], cube.t[2], 0, 0, 0, 1);
  const center = new THREE.Vector3(...cube.t);
  function makeCube(ghost) {
    const g = new THREE.Group();
    const geo = new THREE.BoxGeometry(2 * H, 2 * H, 2 * H);
    if (!ghost) g.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x2c2c30, roughness: 0.55, metalness: 0.05, transparent: true, opacity: 0.92 })));
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), ghost
      ? new THREE.LineDashedMaterial({ color: 0x8e8e93, dashSize: 0.0032, gapSize: 0.0024, transparent: true, opacity: 0.9 })
      : new THREE.LineBasicMaterial({ color: 0x6e6e73 }));
    if (ghost) edges.computeLineDistances();
    g.add(edges);
    g.matrixAutoUpdate = false; g.matrix.copy(cubeM);
    return g;
  }
  const C = D.contacts;                      // [{finger, p, n, f}]
  function makeContacts() {
    const g = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color: OR, depthTest: false, transparent: true });
    const lmat = new THREE.LineBasicMaterial({ color: OR, depthTest: false, transparent: true });
    C.forEach(c => {
      const p = new THREE.Vector3(...c.p), n = new THREE.Vector3(...c.n);
      const s = new THREE.Mesh(new THREE.SphereGeometry(0.0026, 20, 14), mat); s.position.copy(p); s.renderOrder = 20; g.add(s);
      const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([p, p.clone().addScaledVector(n, 0.014)]), lmat); l.renderOrder = 20; g.add(l);
    });
    return g;
  }
  const lights = (scene) => {
    scene.environment = env; scene.environmentIntensity = 0.75;
    const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(0.4, 0.6, 0.8); scene.add(key);
  };

  const RV = D.revo3, f32 = new Float32Array(rbuf, 0, RV.f32), u32 = new Uint32Array(rbuf, RV.f32 * 4, RV.u32);
  const part = (p) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(f32.slice(p.v[0], p.v[0] + p.v[1]), 3));
    g.setIndex(new THREE.BufferAttribute(u32.slice(p.i[0], p.i[0] + p.i[1]), 1));
    g.computeVertexNormals(); return g;
  };
  const q = new Float32Array(D.q);


  const s1 = new THREE.Scene(); lights(s1);
  RV.parts.filter(p => p.kind === 'mano').forEach(p => s1.add(new THREE.Mesh(part(p), new THREE.MeshStandardMaterial({ color: 0xe6e2da, roughness: 0.72, metalness: 0, side: THREE.DoubleSide }))));
  s1.add(makeCube(false), makeContacts());


  const s2 = new THREE.Scene(); lights(s2);
  const gl2 = new G.Hand(glove, 'right');
  gl2.setPose(q);
  gl2.setLayer('tracker', { visible: false });
  gl2.setTactile(new Float32Array(D.f));
  gl2.setLayer('exo', { opacity: 1 }); gl2.setLayer('cuff', { opacity: 1 });
  s2.add(gl2.group, makeCube(true), makeContacts());

  // —— 3 Revo3 ——
  const s3 = new THREE.Scene(); lights(s3);
  const RMAT = {
    body: new THREE.MeshStandardMaterial({ color: 0x3a3a3e, roughness: 0.5, metalness: 0.2 }),
    pc: new THREE.MeshStandardMaterial({ color: 0xd8d8dc, roughness: 0.45, metalness: 0 }),
    metal: new THREE.MeshStandardMaterial({ color: 0xa8a8ae, roughness: 0.3, metalness: 0.85 }),
    tip: new THREE.MeshStandardMaterial({ color: 0x55555a, roughness: 0.8, metalness: 0 }),
  };
  const robo = new THREE.Group();
  RV.parts.filter(p => p.kind !== 'mano').forEach(p => robo.add(new THREE.Mesh(part(p), RMAT[p.kind] || RMAT.body)));
  s3.add(robo, makeCube(false), makeContacts());

  const scenes = [s1, s2, s3];


  const cam = new THREE.PerspectiveCamera(24, 1, 0.01, 5);
  const V = D.view, tv = new URLSearchParams(location.search).get('tv');
  if (tv) { const a = tv.split(',').map(Number); V.dir = a.slice(0, 3); if (a[3]) V.dist = a[3]; }                            // {dir:[x,y,z], up:[x,y,z], dist}
  const dir0 = new THREE.Vector3(...V.dir).normalize(), up = new THREE.Vector3(...V.up).normalize();
  const tgt = new THREE.Vector3(...(V.target || D.cube.t));
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;


  const outs = cards.map((card, k) => {
    const st = document.createElement('div'); st.className = 'rf-3d';
    const cv = document.createElement('canvas'); st.append(cv);
    const labs = k === 1 ? C.map((c, i) => { const s = document.createElement('span'); s.className = 'rf-lab'; s.innerHTML = `p<sub>${i + 1}</sub> n<sub>${i + 1}</sub> f<sub>${i + 1}</sub>`; st.append(s); return s; }) : [];
    card.insertBefore(st, card.firstChild);
    return { st, cv, ctx: cv.getContext('2d'), labs };
  });
  fig.classList.add('t3d');

  let W = 0, Hh = 0;
  const size = () => {
    const r = outs[0].st.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 2);
    W = Math.max(1, Math.round(r.width * dpr)); Hh = Math.max(1, Math.round(r.height * dpr));
    renderer.setSize(W, Hh, false);
    outs.forEach(o => { o.cv.width = W; o.cv.height = Hh; });
    cam.aspect = W / Hh; cam.updateProjectionMatrix();
  };
  size();
  new ResizeObserver(size).observe(outs[0].st);

  const v = new THREE.Vector3();
  const draw = (t) => {
    const yaw = (reduce || tv) ? 0 : Math.sin(t * 0.35) * 0.12;
    const d = dir0.clone().applyAxisAngle(up, yaw);
    cam.position.copy(tgt).addScaledVector(d, V.dist); cam.up.copy(up); cam.lookAt(tgt); cam.updateMatrixWorld(true);
    scenes.forEach((s, k) => {
      renderer.render(s, cam);
      const o = outs[k]; o.ctx.clearRect(0, 0, W, Hh); o.ctx.drawImage(renderer.domElement, 0, 0);
    });

    outs[1].labs.forEach((s, i) => {
      const c = C[i]; v.set(...c.p).addScaledVector(new THREE.Vector3(...c.n), 0.03).project(cam);
      s.style.left = ((v.x * 0.5 + 0.5) * 100).toFixed(2) + '%'; s.style.top = ((-v.y * 0.5 + 0.5) * 100).toFixed(2) + '%';
    });
  };
  let vis = true, raf = 0;
  new IntersectionObserver(es => { vis = es.some(e => e.isIntersecting); if (vis && !raf && !reduce) raf = requestAnimationFrame(loop); }).observe(fig);
  const t0 = performance.now();
  function loop(now) { raf = 0; draw((now - t0) / 1000); if (vis && !reduce) raf = requestAnimationFrame(loop); }
  draw(0);
  if (!reduce) raf = requestAnimationFrame(loop);
  window.__t3d = { draw, cam, scenes, D };
}

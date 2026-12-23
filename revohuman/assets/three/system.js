// "Three modalities": a full-screen pinned stage. The hand sits in the middle; the numbers of each step are
// engineering-drawing annotations (notes.js) on the left and right, drawn after the model settles.
// Scrolling moves through three steps, each a still pose of the bottle-cap recording (12-07: nothing moves by itself):
// 1 motion (back of the hand, joint circles and bones over the fingers), 2 touch (palm side, contact heat),
// 3 vision (the real bottle-cap scene: table, shaker, both hands where they were, seen from just behind the head unit). Drag rotates, Ctrl + wheel or the buttons zoom.
import * as THREE from 'three';
import { Hand, ClipPlayer, egoFrame, addLights, setPalm, loadClip } from './glove.js';
import { GLTFLoader } from '../vendor/loaders/GLTFLoader.js';
import { createStage } from './stage.js';
import { wristCamera, egoUnit, frustum, setPropOpacity } from './props.js';
import { createBody, POSES, placeHand } from './body.js';
import { studio, productLook } from './fx.js';
import { createNotes } from './notes.js';
import { createContactMap } from './contactmap.js?v=1222b';

// Per step: layer opacities. Palm frame: fingers +z, palm side +x, back of hand -x.
//           exo  cuff taxel trk  wcam wfrus ego  efrus left
const LAYERS = [
  [1.00, 0.14, 0, 1.00, 0, 0, 0, 0, 0],
  [0.35, 1.00, 1, 0.35, 0, 0, 0, 0, 0],      // 12-09: no hand inside, so a faint exoskeleton keeps the cuffs on a hand shape
  [1.00, 1.00, 0, 1.00, 1, 1, 0, 1, 1],
];
// camera per step: eye and target, relative to the right palm (in its own frame) or in the head frame
const CAMS = [
  { rel: 'palm', eye: [-0.63, 0.3, 0.145], at: [0.0, 0.0, 0.13] },     // back of the hand: the linkage
  { rel: 'palm', eye: [0.6, 0.22, 0.142], at: [0.01, 0.0, 0.127] },     // palm side: the cuffs and their heat
  { rel: 'task', eye: [-0.9, 0, 0.08] },                                // the head camera's own view: just behind and above it (root frame)
];
const EMISSIVE = 0x1a74bf;
const SPEED = 0.5;                 // replay speed: the same pace as the hero
const FINGERS = [[2, 19, 20, 21, 22], [6, 7, 8, 9], [4, 13, 14, 15], [3, 16, 17, 18], [5, 10, 11, 12]];   // link chains, right hand

export function initSystem(section, glove, clip) {
  const canvas = section.querySelector('canvas');
  const steps = Array.from(section.querySelectorAll('.sys-steps li'));
  const pin = section.querySelector('.sys-pin');
  const sub = section.querySelector('.sys-sub');
  // Both the company site and the headerless edition scroll through the same pinned panel.
  function pinRange() {
    const rect = section.getBoundingClientRect();
    return { offset: parseFloat(getComputedStyle(pin).top) - rect.top, span: rect.height - pin.offsetHeight };
  }

  // ---------- one wheel notch = one step while the stage is pinned ----------
  function moveOne(direction) {
    if (!document.documentElement.classList.contains('has3d') || document.documentElement.hasAttribute('data-still')) return false;
    const { offset, span } = pinRange();
    if (span <= 0 || offset < -1 || offset > span + 1) return false;
    const count = steps.length;
    const current = Math.max(0, Math.min(count - 1, Math.floor(offset / span * count)));
    const next = current + direction;
    if (next < 0 || next >= count) {
      window.scrollBy({ top: (direction > 0 ? span : 0) - offset, behavior: 'instant' });
      return false;
    }
    const target = next === 0 ? 0 : next === count - 1 ? span : span * (next + 0.5) / count;
    window.scrollBy({ top: target - offset, behavior: 'instant' });
    return true;
  }
  let lastWheel = -Infinity, lastDirection = 0;
  pin.addEventListener('wheel', (event) => {
    if (event.ctrlKey || event.metaKey) return;                     // Ctrl + wheel zooms (handled on the canvas)
    if (!event.cancelable || !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    const direction = Math.sign(event.deltaY), now = performance.now();
    const repeated = direction === lastDirection && now - lastWheel < 140;
    if (repeated || moveOne(direction)) { event.preventDefault(); lastWheel = now; lastDirection = direction; }
  }, { passive: false });
  let startTouch, handledTouch = false;
  pin.addEventListener('touchstart', (event) => { startTouch = event.touches.length === 1 ? event.touches[0] : null; handledTouch = false; }, { passive: true });
  pin.addEventListener('touchmove', (event) => {
    if (!startTouch || event.touches.length !== 1 || !event.cancelable) return;
    const touch = event.touches[0], dy = startTouch.clientY - touch.clientY;
    if (handledTouch) event.preventDefault();
    else if (Math.abs(dy) > 3 && Math.abs(dy) > Math.abs(startTouch.clientX - touch.clientX)) {
      handledTouch = moveOne(Math.sign(dy));
      if (handledTouch) event.preventDefault(); else startTouch = null;
    }
  }, { passive: false });
  const goTo = (li) => {
    const { offset, span } = pinRange();
    window.scrollTo({ top: window.scrollY - offset + span * ((+li.dataset.step - 0.5) / steps.length), behavior: 'smooth' });
  };
  steps.forEach((li) => {
    li.tabIndex = 0;
    li.addEventListener('click', () => goTo(li));
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter') goTo(li); });
  });

  // ---------- drag to rotate, Ctrl + wheel / buttons to zoom, double click to reset ----------
  const view = { yaw: 0, pitch: 0, zoom: 1, ty: 0, tp: 0, tz: 1 };
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, id: e.pointerId }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    view.ty += (e.clientX - drag.x) * 0.006; view.tp = Math.max(-0.7, Math.min(0.7, view.tp + (e.clientY - drag.y) * 0.004));
    drag.x = e.clientX; drag.y = e.clientY;
  });
  const end = () => { drag = null; };
  canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('dblclick', () => { view.ty = 0; view.tp = 0; view.tz = 1; });
  canvas.addEventListener('wheel', (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    view.tz = Math.max(0.45, Math.min(1.8, view.tz * Math.exp(e.deltaY * 0.0015)));
  }, { passive: false });
  section.querySelectorAll('.sys-zoom button').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.z === 'in') view.tz = Math.max(0.45, view.tz / 1.25);
    else if (b.dataset.z === 'out') view.tz = Math.min(1.8, view.tz * 1.25);
    else { view.ty = 0; view.tp = 0; view.tz = 1; }
  }));

  // ---------- scene ----------
  const root = egoFrame();
  const hands = { left: new Hand(glove, 'left'), right: new Hand(glove, 'right') };
  const sides = ['left', 'right'];
  sides.forEach((s) => { productLook(hands[s]); hands[s].addGlow(); hands[s].glowMat.uniforms.uGain.value = 3.0; });
  const wcam = {}, wfrus = {};
  sides.forEach((s) => {
    root.add(hands[s].group);
    const c = wristCamera(), f = frustum(64, 50, 0.16);
    const mount = new THREE.Group();
    mount.position.set(0.016, -0.062, 0.036);   // on the lower bracket, little-finger side (as in the device section)
    mount.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0.22, 0, 1).normalize());
    mount.add(c, f);
    hands[s].nodes[0].add(mount);
    wcam[s] = c; wfrus[s] = f;
  });
  const head = egoUnit();
  const body = createBody({ station: false });     // the base station belongs to the device section, not here
  const wrists = { left: new THREE.Vector3(), right: new THREE.Vector3() };
  const efrus = frustum(72, 54, 0.42);
  root.add(efrus);
  const player = new ClipPlayer(clip);

  // ---------- vision step: one still moment of a re-aligned 12-08/09 recording (scene_<clip>.json: table, objects,
  // head and palm poses in the levelled world) ----------
  // everything is drawn in the head-unit (ego) frame: world -> ego = inv(head * unit). ?vis=clip_x&vt=seconds picks another moment.
  const qs = new URLSearchParams(location.search);
  const VIS = { name: qs.get('vis') || 'clip_lab', t: qs.has('vt') ? +qs.get('vt') : 14 };
  const task = { S: null, C: null, i: 0, k: 0, objs: [], q: null, palm: {}, Einv: new THREE.Matrix4() };
  const deskG = new THREE.Group(); deskG.matrixAutoUpdate = false; deskG.visible = false; root.add(deskG);
  const deskMats = [];
  {
    const top = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.72, 0.018), new THREE.MeshStandardMaterial({ color: 0x1c2738, roughness: 0.8, transparent: true, opacity: 0 }));
    top.position.z = -0.009; deskG.add(top); deskMats.push([top.material, 0.32]);
    const edge = new THREE.LineSegments(new THREE.EdgesGeometry(top.geometry), new THREE.LineBasicMaterial({ color: 0x8fb4ff, transparent: true, opacity: 0 }));
    edge.position.copy(top.position); deskG.add(edge); deskMats.push([edge.material, 0.35]);
    const grid = new THREE.GridHelper(0.6, 12, 0x5da1e6, 0x5da1e6); grid.rotation.x = Math.PI / 2; grid.scale.set(0.75, 1, 1.2); grid.position.z = 0.001;
    grid.material.transparent = true; grid.material.opacity = 0; grid.material.depthWrite = false; deskG.add(grid); deskMats.push([grid.material, 0.1]);
  }
  Promise.all([fetch(`assets/data/scene_${VIS.name}.json`).then((r) => r.json()), loadClip('assets/data/', VIS.name)]).then(([S, C]) => {
    const i = Math.max(0, Math.min(S.frames - 1, Math.round(VIS.t * S.fps)));
    root.updateMatrix();
    task.Einv.multiplyMatrices(poseM(S.head[i], Hm), root.matrix).invert();       // world -> ego (root) frame, fixed: one still moment
    task.q = C.q(i).slice();
    sides.forEach((s) => { task.palm[s] = new THREE.Matrix4().multiplyMatrices(task.Einv, poseM(S.palm[s][i], new THREE.Matrix4())); });
    task.S = S; task.C = C; task.i = i;
    { const h = S.head[i], m = (S.palm.left[i][0] + S.palm.right[i][0]) / 2, n = (S.palm.left[i][1] + S.palm.right[i][1]) / 2;
      const dx = m - h[0], dy = n - h[1], L = Math.hypot(dx, dy) || 1;
      task.fw = [dx / L, dy / L]; task.sd = [-dy / L, dx / L]; }          // facing (head -> hands, flat) and the person's left
    task.deskW = new THREE.Matrix4().makeTranslation(S.table.center[0], S.table.center[1], S.table.z);
    const loader = new GLTFLoader();
    S.objects.forEach((o) => loader.load(`assets/data/objects/${o.asset}.glb`, (g) => {
      const inner = g.scene; inner.rotation.x = Math.PI / 2;
      const wrap = new THREE.Group(); wrap.add(inner); wrap.updateMatrixWorld(true);
      inner.position.sub(new THREE.Box3().setFromObject(inner).getCenter(new THREE.Vector3()));
      if (o.scale) wrap.scale.setScalar(o.scale);
      const R = new THREE.Matrix4().set(...o.fix[0], 0, ...o.fix[1], 0, ...o.fix[2], 0, 0, 0, 0, 1);
      const fixG = new THREE.Group(); fixG.quaternion.setFromRotationMatrix(R); fixG.add(wrap);
      const node = new THREE.Group(); node.add(fixG); node.matrixAutoUpdate = false; node.visible = false;
      const mats = [];
      node.traverse((n) => { if (n.isMesh) { n.material = n.material.clone(); n.material.transparent = true; mats.push([n.material, n.material.opacity]); } });
      root.add(node);
      task.objs.push({ T: o.T, node, mats });
    }));
  });
  const Hm = new THREE.Matrix4(), Tm = new THREE.Matrix4(), q4 = new THREE.Quaternion(), v3 = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
  const poseM = (p, out) => out.compose(v3.set(p[0], p[1], p[2]), q4.set(p[3], p[4], p[5], p[6]).normalize(), one);
  function placeTask(k) {
    const S = task.S, on = !!S && k > 0.01;
    deskG.visible = on;
    for (const o of task.objs) o.node.visible = on;
    if (!on) return;
    const i = task.i, Einv = task.Einv;
    deskG.matrix.multiplyMatrices(Einv, task.deskW);
    for (const [m, a] of deskMats) m.opacity = a * k;
    for (const o of task.objs) {
      o.node.matrix.multiplyMatrices(Einv, poseM(o.T[i], Tm));
      for (const [m, a] of o.mats) m.opacity = a * k;
    }
  }
  const pa = new THREE.Vector3(), qa = new THREE.Quaternion(), sc3 = new THREE.Vector3(), m4 = new THREE.Matrix4(), v3a = new THREE.Vector3(), v3b = new THREE.Vector3();
  // step 3 camera: offset in metres along the person's facing (− = toward them), to their left, up; then how far the aim moves from the hands toward the head
  const VIEW3 = (qs.get('v3') || '-0.6,1.1,0.62,0.25').split(',').map(Number);
  // the touch step holds the middle of the 3 s where the right hand presses hardest, so the map is never empty
  const PRESS = (() => {
    const n = clip.frames, sum = new Float32Array(n), win = Math.round(3 * clip.fps);
    for (let i = 0; i < n; i++) { const f = clip.f('right', i); let s = 0; for (let k = 0; k < f.length; k++) s += f[k]; sum[i] = s; }
    let best = 0, bi = 0, acc = 0;
    for (let i = 0; i < n; i++) { acc += sum[i]; if (i >= win) acc -= sum[i - win]; if (i >= win - 1 && acc > best) { best = acc; bi = i - win + 1; } }
    let pk = bi;                                  // the strongest single frame in that window (the recording drops some frames to zero)
    for (let i = bi; i < bi + win && i < n; i++) if (sum[i] > sum[pk]) pk = i;
    return [bi / clip.fps, (bi + win - 1) / clip.fps, pk / clip.fps];
  })();

  // ---------- annotations ----------
  const notes = createNotes(section.querySelector('.sys-notes'));
  const wp = (obj, ox = 0, oy = 0, oz = 0) => { const v = new THREE.Vector3(); return () => v.set(ox, oy, oz).applyMatrix4(obj.matrixWorld); };
  const R = hands.right.nodes;
  const POOL = FINGERS.flat().filter((i) => i !== 2).map((i) => wp(R[i]));     // any joint of the right hand: the notes take the outermost ones
  const NOTES = [
    [
      { side: 'left', value: '21 DoF × 2', valueZh: '21 自由度 × 2', title: 'Hand encoders', titleZh: '手部编码器', pool: POOL },
      { side: 'left', value: '±0.5°', title: 'Encoder accuracy', titleZh: '编码器精度', pool: POOL },
      { side: 'right', value: '6 DoF × 2', valueZh: '6 自由度 × 2', title: 'Wrist tracker pose', titleZh: '手腕追踪器位姿', anchor: wp(R[1]) },
      { side: 'right', value: '200 Hz', title: 'Joint sampling', titleZh: '关节采样', anchor: wp(R[16]) },
    ],
    [
      { side: 'left', value: '241 × 2', title: 'Taxels', titleZh: '触觉点', pool: POOL },
      { side: 'left', value: '0.01 N', title: 'Reading resolution', titleZh: '读数分辨率', pool: POOL },
      { side: 'left', value: '0–20 N', title: 'Range', titleZh: '量程', pool: POOL },
      { side: 'left', value: '≈215 Hz', title: 'Touch sampling', titleZh: '触觉采样', pool: POOL },
    ],
    [
      { side: 'left', value: 'VGA · D 172°', valueZh: '640 × 480 · 对角 172°', title: 'Wrist cameras, 30 FPS', titleZh: '手腕相机 · 30 帧/秒', anchor: wp(wcam.right) },
      { side: 'right', value: '1920 × 1200 × 2 · H 190°', valueZh: '1920 × 1200 × 2 · 水平 190°', title: 'Ego head unit, global shutter, 30 FPS', titleZh: '头环全局快门 · 30 帧/秒', anchor: wp(root, 0.0, 0, 0.0) },
      { side: 'right', value: '6 DoF', valueZh: '6 自由度', title: 'Head pose', titleZh: '头部位姿', anchor: wp(root, -0.04, 0, 0.05) },
    ],
  ];
  const chains = FINGERS.map((ch) => ch.map((i) => wp(R[i])));
  const cmBox = section.querySelector('.sys-cm');
  const cmap = cmBox ? createContactMap(cmBox, hands.right) : null;

  const eye = new THREE.Vector3(), at = new THREE.Vector3(), eyeT = new THREE.Vector3(), atT = new THREE.Vector3();
  const up = new THREE.Vector3(0, 0, 1), upT = new THREE.Vector3(), off = new THREE.Vector3(), right = new THREE.Vector3();
  const cur = LAYERS[0].slice();
  const lock = +new URLSearchParams(location.search).get('step') || 0;   // ?step=N holds one step (previews, stills)
  let step = 0, first = true, age = 0, swap = 0;

  function setStep(n) {
    if (n === step) return;
    if (step && !first) { canvas.classList.add('sw'); swap = age + 0.2; }   // a quick fade instead of a long camera flight
    step = n;
    section.dataset.step = n;
    steps.forEach((li) => li.classList.toggle('on', +li.dataset.step === n));
    notes.set(NOTES[n - 1]);
    notes.bones(n === 1 ? chains : null);
    showSub();
  }
  function showSub() {
    const p = steps[step - 1] && steps[step - 1].querySelector('.sys-body p');
    if (sub && p) sub.innerHTML = p.innerHTML;
  }
  document.addEventListener('rh-lang', showSub);

  function progress() {
    const { offset, span } = pinRange();
    const p = offset / Math.max(span, 1);
    return Math.min(Math.max(p, 0), 0.9999);
  }

  const stage = createStage(canvas, {
    fov: 30,
    // no bloom pass: the canvas stays transparent over the page's starfield
    onFrame(dt, t) {
      age += dt;
      sides.forEach((s) => { hands[s].glowMat.uniforms.uScale.value = stage.height * stage.renderer.getPixelRatio() * 0.017; });
      setStep(Math.min(lock, steps.length) || Math.floor(progress() * steps.length) + 1);
      // 12-07: one still pose per step (nothing moves by itself): touch holds the strongest frame of the pressing window
      player.at(step === 2 ? PRESS[2] : 2.0);
      sides.forEach((s) => {
        const vis = task.C && task.k > 0.5;                         // step 3 shows the vision clip's own hand shapes and touch
        hands[s].setPose(vis ? task.q : player.q);
        placeHand(hands[s], root, POSES.front[s]);
        if (task.C && task.k > 0.001) {                             // step 3: where the hands really were
          const g = hands[s].group;
          pa.copy(g.position); qa.copy(g.quaternion);
          task.palm[s].decompose(g.position, g.quaternion, sc3);
          g.position.copy(pa.lerp(g.position, task.k)); g.quaternion.copy(qa.slerp(g.quaternion, task.k));
        }
        if (vis) hands[s].setTactile(task.C.f(s, task.i), task.i);
        else hands[s].setTactile(clip.f(s, player.frame), player.frame);
      });
      if (cmap && step === 2) cmap.draw(clip.f('right', player.frame));
      root.updateMatrixWorld(true);

      const tgt = LAYERS[step - 1], k = first ? 1 : Math.min(dt * 3, 1);
      for (let i = 0; i < cur.length; i++) cur[i] += (tgt[i] - cur[i]) * k;
      sides.forEach((s) => {
        const h = hands[s], w = s === 'left' ? cur[8] : 1;
        h.group.visible = w > 0.02;
        h.setLayer('exo', { opacity: cur[0] * w, visible: cur[0] > 0.02 });
        h.setLayer('cuff', { opacity: cur[1] * w, visible: cur[1] > 0.02 });
        h.setLayer('taxel', { opacity: cur[2] * 0.95 * w, visible: cur[2] > 0.02 });
        h.setLayer('tracker', { opacity: cur[3] * w, visible: cur[3] > 0.02 });
        h.mats.cuff.color.setHex(step === 2 ? 0x8ea3bd : 0xffffff);
        h.mats.exo.emissive.setHex(EMISSIVE);
        h.mats.exo.emissiveIntensity = step === 1 ? 0.06 * cur[0] : 0;
        h.glowMat.uniforms.uGain.value = 1.7 * Math.min(1, cur[1] + cur[2]) * w;
        setPropOpacity(wcam[s], cur[4] * w);
        setPropOpacity(wfrus[s], cur[5] * w);
      });
      sides.forEach((s) => wrists[s].setFromMatrixPosition(hands[s].group.matrixWorld));
      body.update(wrists);
      body.setOpacity(cur[6]);
      setPropOpacity(head, task.k > 0.5 ? 0 : (body.fine ? 0 : cur[6]));   // step 3: the Ego view cone's apex marks the head camera   // step 3 looks from the head camera itself: its view cone marks it
      setPropOpacity(efrus, cur[7]);
      if (cur[7] > 0.02) {
        const mid = root.worldToLocal(wrists.left.clone().add(wrists.right).multiplyScalar(0.5)).sub(efrus.position);
        const len = mid.length();
        efrus.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), mid.normalize());
        efrus.scale.setScalar(len * 1.15 / 0.42);
      }

      // camera: the step's view (palm views follow the right hand), a very slow drift, then the user's orbit and zoom
      task.k += ((step === 3 ? 1 : 0) - task.k) * (first || (swap > 0 && age >= swap) ? 1 : Math.min(dt * 2.5, 1));
      placeTask(task.k);
      const c = CAMS[step - 1];
      if (c.rel === 'task') {
        eyeT.set(...c.eye).applyMatrix4(root.matrixWorld);
        atT.copy(wrists.left).add(wrists.right).multiplyScalar(0.5);
        upT.set(0, 0, 1);
        if (task.C) {                     // a three-quarter view in the room's own frame: beside and a little behind the person
          m4.multiplyMatrices(root.matrixWorld, task.Einv);                 // world (levelled room) -> stage
          upT.transformDirection(m4);
          atT.lerp(v3a.set(0, 0, 0), VIEW3[3]);                            // aim between the hands and the head unit (stage origin)
          const fw = task.fw, sd = task.sd, kn = stage.width < stage.height ? 1.9 : 1;   // phones: step back to fit the width
          eyeT.copy(atT).addScaledVector(v3a.set(fw[0], fw[1], 0).transformDirection(m4), VIEW3[0] * kn)
            .addScaledVector(v3b.set(sd[0], sd[1], 0).transformDirection(m4), VIEW3[1] * kn).addScaledVector(upT, VIEW3[2] * kn);
        }
      } else if (c.rel === 'palm') {
        const m = hands.right.group.matrixWorld;
        eyeT.set(...c.eye).applyMatrix4(m);
        atT.set(...c.at).applyMatrix4(m);
        upT.set(0, 0, 1).transformDirection(m);
      } else {
        eyeT.set(...c.eye); atT.set(...c.at); upT.set(0, 0, 1);
      }
      const snap = swap > 0 && age >= swap;
      if (snap) { swap = 0; canvas.classList.remove('sw'); view.zoom = view.tz * 1.07; }   // back in with a short push-in
      const kc = first || snap ? 1 : Math.min(dt * 1.8, 1);
      eye.lerp(eyeT, kc); at.lerp(atT, kc); up.lerp(upT, kc).normalize();
      const kv = Math.min(dt * 6, 1);
      view.yaw += (view.ty - view.yaw) * kv;              // 12-07: no idle drift
      view.pitch += (view.tp - view.pitch) * kv;
      view.zoom += (view.tz - view.zoom) * kv;
      off.subVectors(eye, at).applyAxisAngle(up, -view.yaw);
      right.crossVectors(off, up).normalize();
      off.applyAxisAngle(right, view.pitch).multiplyScalar(view.zoom);
      stage.camera.up.copy(up);
      stage.camera.position.copy(at).add(off);
      stage.camera.lookAt(at);
      stage.camera.updateMatrixWorld(true);
      notes.update(stage.camera, stage.width, stage.height, dt);
      first = false;
    },
  });
  stage.scene.add(root, head, body.group);
  stage.camera.up.set(0, 0, 1);
  addLights(stage.scene);
  studio(stage, { env: 0.75 });
  return { stage, hands, setStep };
}

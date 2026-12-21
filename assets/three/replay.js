// Data section: a replay laid out like the capture software's replay view, driven by real recordings.
//   left:  3D scene — both gloves (joint angles + palm poses), the head unit, the objects (CARD real2sim Blender
//          models at their tracked poses) and the table, in the levelled scene frame (z up); contact glows on the cuffs
//   right: EGO left / right (rectified) and the two wrist cameras (one 2 x 2 mosaic video per task), then the two
//          tactile gloves at rest pose with their peak force
//   below: the scrubber and the real message stamps of the pose streams
// The mosaic video is the clock: the 3D, the tactile and the lanes follow its currentTime.
import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';
import { GLTFLoader } from '../vendor/loaders/GLTFLoader.js';
import { Hand, addLights, loadClip, HEAT } from './glove.js';
import { createStage } from './stage.js';
import { frustum, setPropOpacity } from './props.js';
import { studio } from './fx.js';

const BASE = 'assets/data/';
const TASK_ZH = { clip_cap: '开瓶盖', clip_cube: '拧魔方', clip_pour: '倒水', clip_tool: '使用工具', clip_cloth: '整理衣物', clip_pick: '抓取小物体' };
const TASK_EN = { clip_pick: 'Fine pinch: picking small objects', clip_cube: "In-hand: turning a Rubik's cube", clip_tool: 'Tool use: cleaning a bottle with a brush', clip_cap: 'Twisting: opening a bottle cap', clip_cloth: 'Deformable: handling a garment', clip_pour: 'Bimanual: pouring water' };
const SIDE_TINT = { left: 0x7dd3fc, right: 0xfbbf24 };           // the capture software's hand colours
const SPREAD = { tracker: 0.115, exo: 0.06 };
const OPACITY = { tracker: 0.5, exo: 0.6, cuff: 0.62, taxel: 0.6 };
const EGO_IN_HEAD = new THREE.Vector3(0.041849, 0, -0.059547);   // head_link -> head unit (dataset /tf_static)
const ZERO_Q = new Float32Array(42);

function setPQ(obj, p) { obj.position.set(p[0], p[1], p[2]); obj.quaternion.set(p[3], p[4], p[5], p[6]).normalize(); }
function lerpPQ(a, b, w, out) {
  for (let k = 0; k < 3; k++) out[k] = a[k] + (b[k] - a[k]) * w;
  const dot = a[3] * b[3] + a[4] * b[4] + a[5] * b[5] + a[6] * b[6], s = dot < 0 ? -1 : 1;
  for (let k = 3; k < 7; k++) out[k] = a[k] + (s * b[k] - a[k]) * w;
  return out;
}

export function initReplay(box, glove) {
  const canvas = box.querySelector('#rp-canvas'), video = box.querySelector('.rp-video');
  const camCanvases = Array.from(box.querySelectorAll('.rp-cams canvas')).map((c) => ({ c, ctx: c.getContext('2d') }));
  const touch = Array.from(box.querySelectorAll('.rp-touch figure'));
  const playBtn = box.querySelector('.play'), bar = box.querySelector('.scrub i'), scrub = box.querySelector('.scrub');
  const time = box.querySelector('.time'), lanes = box.querySelector('.rp-lanes');
  const tasks = Array.from(box.querySelectorAll('.task')), split = box.querySelector('.cm-split');
  const labels = Array.from(box.querySelectorAll('.cm-label')), title = box.querySelector('.rp-task');
  const zh = () => document.documentElement.lang.startsWith('zh');

  // ---------- main 3D scene ----------
  const world = new THREE.Group();
  const hands = {}, sides = ['left', 'right'];
  sides.forEach((s) => {
    const h = new Hand(glove, s);
    h.mats.exo.color.setHex(SIDE_TINT[s]); h.mats.exo.metalness = 0.3; h.mats.exo.roughness = 0.6;
    h.mats.tracker.color.setHex(0x3f4a5a);
    for (const k in OPACITY) h.setLayer(k, { opacity: OPACITY[k] });
    h.addGlow();
    world.add(h.group);
    hands[s] = h;
  });
  // head unit: the visor and the ego view cone (140 x 119.5 deg, drawn 0.18 m deep, as in the capture software);
  // the cameras are pitched 40 deg down from the head (dataset /tf_static)
  const head = new THREE.Group(), unit = new THREE.Group();
  unit.position.copy(EGO_IN_HEAD);
  unit.rotation.y = 0.6981;
  const visorMat = new THREE.MeshStandardMaterial({ color: 0xc4b5fd, roughness: 0.5, metalness: 0.2 });
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.15, 0.045), visorMat);
  visor.position.x = -0.015;
  unit.add(visor);
  const cone = frustum(140, 119.5, 0.035, 0x67e8f9);
  setPropOpacity(cone, 0.5);
  unit.add(cone);
  head.add(unit);
  world.add(head);
  const grid = new THREE.GridHelper(3, 30, 0x1b6470, 0x15323a);
  grid.rotation.x = Math.PI / 2;
  world.add(grid);
  const objRoot = new THREE.Group();
  world.add(objRoot);

  const loader = new GLTFLoader(), models = {};
  function model(name) {                              // Blender model, Y-up glTF -> z up, centred on its bounding box
    if (!models[name]) {
      models[name] = new Promise((res, rej) => loader.load(`${BASE}objects/${name}.glb`, (g) => {
        const inner = g.scene;
        inner.rotation.x = Math.PI / 2;
        const wrap = new THREE.Group();
        wrap.add(inner);
        wrap.updateMatrixWorld(true);
        const c = new THREE.Box3().setFromObject(inner).getCenter(new THREE.Vector3());
        inner.position.sub(c);
        res(wrap);
      }, undefined, rej));
    }
    return models[name].then((w) => w.clone(true));
  }

  const state = { clip: null, scene: null, objs: [], playing: true, mode: 'map', spread: 0, zoom: false, framed: false, token: 0 };
  const pq = new Float32Array(7), q = new Float32Array(42), centre = new THREE.Vector3(), v = new THREE.Vector3();

  function poseAt(t) {
    const S = state.scene, C = state.clip;
    const x = Math.min(Math.max(t * S.fps, 0), S.frames - 1.001), i = Math.floor(x), w = x - i;
    const a = C.q(i), b = C.q(Math.min(i + 1, C.frames - 1));
    for (let k = 0; k < 42; k++) q[k] = a[k] + (b[k] - a[k]) * w;
    sides.forEach((s) => {
      hands[s].setPose(q);
      setPQ(hands[s].group, lerpPQ(S.palm[s][i], S.palm[s][i + 1], w, pq));
      hands[s].setTactile(C.f(s, Math.round(x)), Math.round(x));
    });
    setPQ(head, lerpPQ(S.head[i], S.head[i + 1], w, pq));
    for (const o of state.objs) if (o.node) setPQ(o.node, lerpPQ(o.T[i], o.T[i + 1], w, pq));
    return Math.round(x);
  }

  const stage = createStage(canvas, {
    fov: 40,
    onFrame(dt) {
      if (!state.scene) return;
      if (!state.playing && !video.paused) video.pause();
      const t = video.currentTime || 0;
      const f = poseAt(t);
      // layers view: pull the right glove apart, fade the left one
      const k = Math.min(dt * 3, 1), layered = state.mode === 'layers';
      state.spread += ((layered ? 1 : 0) - state.spread) * k;
      hands.right.explode({ tracker: SPREAD.tracker * state.spread, exo: SPREAD.exo * state.spread, cuff: 0 });
      for (const n in OPACITY) hands.left.setLayer(n, { opacity: OPACITY[n] * (1 - 0.85 * state.spread) });
      sides.forEach((s) => { hands[s].glowMat.uniforms.uScale.value = stage.height * stage.renderer.getPixelRatio() * 0.021; });
      world.updateMatrixWorld(true);

      // camera: behind and above the wearer's head, looking at the hands, so the gloves face the way the ego video
      // shows them; set once per task, then the visitor may orbit
      if (!state.framed) {
        // like the capture software: frame the gloves and the head (plus this task's objects) from behind and above
        const box3 = new THREE.Box3();
        box3.expandByPoint(v.setFromMatrixPosition(head.matrixWorld));
        sides.forEach((s) => box3.expandByPoint(v.set(0, 0, 0.09).applyMatrix4(hands[s].nodes[0].matrixWorld)));
        for (const o of state.scene.objects) for (let i = 0; i < o.T.length; i += 30) box3.expandByPoint(v.set(o.T[i][0], o.T[i][1], o.T[i][2]));
        box3.getCenter(centre);
        const radius = Math.max(box3.getSize(v).length() / 2, 0.18);
        const hp = new THREE.Vector3().setFromMatrixPosition(head.matrixWorld);
        const fwd = centre.clone().sub(hp); fwd.z = 0; fwd.normalize();
        const left = new THREE.Vector3(-fwd.y, fwd.x, 0);
        // behind the wearer, above and a little to the left: the gloves point away from the viewer as in the ego video
        const dir = fwd.clone().multiplyScalar(-1.0).addScaledVector(new THREE.Vector3(0, 0, 1), 0.85).addScaledVector(left, 0.55).normalize();
        stage.camera.position.copy(centre).addScaledVector(dir, Math.max(0.9, radius / Math.sin(THREE.MathUtils.degToRad(20)) * 1.18));
        controls.target.copy(centre);
        controls.update();
        state.framed = true;
      }
      if (layered) { v.set(-0.05, 0, 0.09).applyMatrix4(hands.right.nodes[0].matrixWorld); controls.target.lerp(v, k); }
      controls.update();
      for (const el of labels) {
        const m = anchors[el.dataset.layer];
        v.copy(m.geometry.boundingSphere.center).applyMatrix4(m.matrixWorld).project(stage.camera);
        const lx = (v.x * 0.5 + 0.5) * stage.width, flip = lx > stage.width * 0.5;   // labels on the right half open to the left
        el.style.transform = `translate(${lx.toFixed(1)}px, ${((-v.y * 0.5 + 0.5) * stage.height).toFixed(1)}px)${flip ? ' translateX(-100%)' : ''}`;
        el.classList.toggle('flip', flip);
        el.classList.toggle('is-on', state.spread > 0.6);
      }
      drawCams();
      drawTouch(f);
      const d = video.duration || 8;
      bar.style.width = `${(t / d) * 100}%`;
      time.textContent = `${t.toFixed(1)} s / ${d.toFixed(1)} s`;
      if (head_) head_.style.left = `calc(var(--lane-x) + ${(t / d).toFixed(4)} * var(--lane-w))`;
    },
  });
  stage.scene.add(world);
  studio(stage, { env: 0.5 });
  stage.scene.background = new THREE.Color(0x0a1118);
  stage.scene.add(new THREE.HemisphereLight(0xcfeeff, 0x0b1220, 2.0));
  const dl = new THREE.DirectionalLight(0xffffff, 2.6); dl.position.set(1.5, -1, 2.5); stage.scene.add(dl);
  stage.camera.up.set(0, 0, 1);
  const controls = new OrbitControls(stage.camera, canvas);
  controls.enablePan = false; controls.enableZoom = false; controls.enableDamping = true; controls.dampingFactor = 0.08;
  controls.minDistance = 0.25; controls.maxDistance = 2.5;
  canvas.style.touchAction = 'pan-y';
  const setZoom = (on) => { state.zoom = on; controls.enableZoom = on; box.classList.toggle('zooming', on); };
  canvas.addEventListener('pointerdown', () => setZoom(true));
  document.addEventListener('pointerdown', (e) => { if (!canvas.contains(e.target)) setZoom(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setZoom(false); });

  const anchors = {
    tracker: hands.right.nodes[hands.right.linkIndex('tracker_Link')].children[0],
    exo: hands.right.nodes[0].children[0],
    cuff: hands.right.cuffs.find((c) => /middle_DIP/i.test(hands.right.def.links[c.def.link].name)).mesh,
  };
  Object.values(anchors).forEach((m) => m.geometry.computeBoundingSphere());

  // ---------- camera views: crop the 2 x 2 mosaic into the four panels ----------
  function drawCams() {
    if (video.readyState < 2) return;
    const W = video.videoWidth / 2, H = video.videoHeight / 2;
    camCanvases.forEach(({ c, ctx }, k) => {
      const r = c.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cw = Math.round(r.width * dpr), ch = Math.round(r.height * dpr);
      if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
      const s = Math.min(cw / W, ch / H), w = W * s, h = H * s;
      ctx.fillStyle = '#05080c'; ctx.fillRect(0, 0, cw, ch);
      ctx.drawImage(video, (k % 2) * W, Math.floor(k / 2) * H, W, H, (cw - w) / 2, (ch - h) / 2, w, h);
    });
  }

  // ---------- tactile gloves: rest pose, palm towards the viewer ----------
  const tStages = touch.map((fig) => {
    const s = fig.dataset.side, h = new Hand(glove, s);
    h.setPose(ZERO_Q);
    h.mats.exo.color.setHex(0xe4e4e4);
    h.setLayer('exo', { opacity: 0.9 }); h.setLayer('tracker', { opacity: 0.0, visible: false });
    h.addGlow();
    const st = createStage(fig.querySelector('canvas'), { fov: 32 });
    st.scene.add(h.group);
    addLights(st.scene);
    st.camera.up.set(0, 0, 1);
    st.camera.position.set(0.50, s === 'left' ? -0.05 : 0.05, 0.12);          // palm side (+x), a little below
    st.camera.lookAt(0.0, 0.0, 0.105);
    return { h, st, peak: fig.querySelector('.rp-peak') };
  });
  function drawTouch(f) {
    for (const { h, st, peak } of tStages) {
      const vals = state.clip.f(h.side, f);
      h.setTactile(vals, f);
      h.glowMat.uniforms.uScale.value = st.height * st.renderer.getPixelRatio() * 0.03;
      let m = 0;
      for (let i = 0; i < vals.length; i++) m = Math.max(m, vals[i]);
      peak.textContent = `peak ${Math.round(m)}`;
    }
  }

  // ---------- timeline lanes: real message stamps ----------
  let head_ = null;
  function buildLanes(S, views) {
    const rows = [['left', '左手位姿', 'Left hand pose', S.stamps_ms.left, 60], ['right', '右手位姿', 'Right hand pose', S.stamps_ms.right, 60],
      ['head', '头部位姿', 'Head pose', S.stamps_ms.head, 60], ['ego', 'Ego 相机', 'Ego camera', views.stamps_ms.ego_l, 30],
      ['wrist', '腕部相机', 'Wrist cameras', views.stamps_ms.wrist_l, 30]];
    const span = 1000 * S.frames / S.fps;
    lanes.innerHTML = rows.map(([k, z, e, st, hz]) => {
      const gap = 1000 / hz * 1.5;
      const ticks = st.filter((x) => x >= 0 && x < span);
      const late = ticks.filter((x, i) => i > 0 && x - ticks[i - 1] > gap);
      return `<div class="rp-lane"><span data-en="${e}" data-zt="${z}">${zh() ? z : e}</span><i data-n="${ticks.length}">${
        late.map((x) => `<b style="left:${(x / span * 100).toFixed(2)}%"></b>`).join('')}</i><em>${hz} Hz · ${ticks.length}</em></div>`;
    }).join('') + '<s class="rp-head"></s>';
    // the ticks themselves are drawn into a gradient-free background via inline SVG, one per message
    lanes.querySelectorAll('.rp-lane i').forEach((el, r) => {
      const st = rows[r][3].filter((x) => x >= 0 && x < span);
      el.style.backgroundImage = `url("data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1000 10' preserveAspectRatio='none'>${
        st.map((x) => `<rect x='${(x / span * 1000).toFixed(1)}' y='1' width='0.9' height='8' fill='%2393c5fd'/>`).join('')}</svg>`).replace(/%255d/g, '%235d')}")`;
    });
    head_ = lanes.querySelector('.rp-head');
  }

  // ---------- task switching ----------
  async function setTask(t) {
    const token = ++state.token, name = t.dataset.clip;
    tasks.forEach((x) => x.setAttribute('aria-pressed', x === t));
    title.dataset.zh = TASK_ZH[name]; title.textContent = zh() ? TASK_ZH[name] : TASK_EN[name];
    box.classList.add('loading');
    const [S, C, views] = await Promise.all([
      fetch(`${BASE}scene_${name}.json`).then((r) => r.json()), loadClip(BASE, name),
      fetch(`assets/media/views/${name}.views.json`).then((r) => r.json()),
    ]);
    if (token !== state.token) return;
    state.scene = S; state.clip = C; state.framed = false;
    sides.forEach((s) => { hands[s]._tactileKey = undefined; });
    tStages.forEach(({ h }) => { h._tactileKey = undefined; });
    objRoot.clear();
    state.objs = S.objects.map((o) => ({ T: o.T, node: null }));
    S.objects.forEach((o, k) => model(o.asset).then((m) => {
      if (token !== state.token) return;
      const R = new THREE.Matrix4().set(...o.fix[0], 0, ...o.fix[1], 0, ...o.fix[2], 0, 0, 0, 0, 1);
      const fixG = new THREE.Group(); fixG.quaternion.setFromRotationMatrix(R); fixG.add(m);
      const node = new THREE.Group(); node.add(fixG);
      objRoot.add(node); state.objs[k].node = node;
    }).catch(() => {}));
    if (S.table) {
      grid.position.z = S.table.z;
      grid.position.x = S.table.center[0]; grid.position.y = S.table.center[1];
    } else grid.position.z = Math.min(S.palm.left[0][2], S.palm.right[0][2]) - 0.15;
    buildLanes(S, views);
    video.src = `assets/media/views/${name}.mp4`;
    video.loop = true;
    video.currentTime = 0;
    box.classList.remove('loading');
    if (state.playing) video.play().catch(() => {});
    icon();
  }

  const icon = () => {
    playBtn.innerHTML = state.playing ? '<svg viewBox="0 0 12 12"><rect x="2" y="1" width="3" height="10"/><rect x="7" y="1" width="3" height="10"/></svg>' : '<svg viewBox="0 0 12 12"><path d="M2 1l9 5-9 5z"/></svg>';
    playBtn.setAttribute('aria-label', state.playing ? 'Pause' : 'Play');
  };
  playBtn.addEventListener('click', () => { state.playing = !state.playing; if (state.playing) video.play().catch(() => {}); else video.pause(); icon(); });
  const seek = (e) => {
    const r = scrub.getBoundingClientRect(), u = Math.min(0.999, Math.max(0, (e.clientX - r.left) / r.width));
    if (video.duration) video.currentTime = u * video.duration;
  };
  scrub.addEventListener('pointerdown', (e) => {
    scrub.setPointerCapture(e.pointerId); seek(e);
    const mv = (ev) => seek(ev);
    scrub.addEventListener('pointermove', mv);
    scrub.addEventListener('pointerup', () => scrub.removeEventListener('pointermove', mv), { once: true });
  });
  tasks.forEach((t) => t.addEventListener('click', () => setTask(t)));
  if (split) split.addEventListener('click', () => {
    state.mode = state.mode === 'layers' ? 'map' : 'layers';
    split.setAttribute('aria-pressed', state.mode === 'layers');
    box.dataset.mode = state.mode;
  });
  document.addEventListener('rh-lang', () => { const t = tasks.find((x) => x.getAttribute('aria-pressed') === 'true'); if (t) title.textContent = zh() ? TASK_ZH[t.dataset.clip] : TASK_EN[t.dataset.clip]; });

  // the video only plays while the section is on screen
  setInterval(() => {
    const r = box.getBoundingClientRect(), on = r.bottom > 0 && r.top < innerHeight && !document.hidden;
    if (!on && !video.paused) video.pause();
    else if (on && state.playing && video.paused && state.scene) video.play().catch(() => {});
  }, 400);

  const qs = new URLSearchParams(location.search);
  const want = tasks.find((t) => t.dataset.clip === qs.get('task')) || tasks[0];
  setTask(want).then(() => {
    if (qs.get('t')) { state.playing = false; video.pause(); video.currentTime = +qs.get('t'); icon(); }
    if (qs.get('mode') === 'layers') split.click();
  });
  return { stage, hands, setTask, video };
}

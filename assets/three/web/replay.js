// Data section: one landscape frame driven by real recordings.
//   the whole frame: 3D scene - both gloves (joint angles + palm poses), the head unit, the objects and the table, in
//          the levelled scene frame (z up); the contact heat is drawn on the cuffs themselves (ContactCast colours)
//   corners: the Ego view top right, the left and right wrist cameras bottom left and bottom right (crops of one
//          2 x 2 mosaic video per task); the peak force of each hand top left
// The mosaic video is the clock: the 3D and the views follow its currentTime.
import * as THREE from 'three';
import { OrbitControls } from '../../vendor/OrbitControls.js';
import { GLTFLoader } from '../../vendor/loaders/GLTFLoader.js';
import { Hand, addLights, loadClip, HEAT } from './glove.js';
import { createStage } from './stage.js';
import { frustum, setPropOpacity } from './props.js';
import { studio } from './fx.js';

const BASE = 'assets/data/';
const TASK_ZH = { clip_lab: '化学实验：研磨', clip_kettle: '水壶放回底座', clip_obstacle: '移开障碍取魔方', clip_bowls: '叠碗', clip_cap: '开瓶盖', clip_cube: '拧魔方', clip_pour: '倒水', clip_tool: '使用工具', clip_cloth: '整理衣物', clip_pick: '抓取小物体' };
const TASK_EN = { clip_lab: 'Lab work: grinding in a mortar', clip_kettle: 'Placing: a kettle back on its base', clip_obstacle: 'Multi-step: moving obstacles to fetch a cube', clip_bowls: 'Stacking: nesting bowls', clip_cap: 'Twisting: opening a bottle cap', clip_cube: "In-hand: turning a Rubik's cube", clip_pour: 'Bimanual: pouring water', clip_tool: 'Tool use: cleaning a bottle with a brush', clip_cloth: 'Deformable: handling a garment', clip_pick: 'Fine pinch: picking small objects' };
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
  const TILE = { ego: 0, wl: 2, wr: 3 };                               // mosaic tiles: ego L, ego R, wrist L, wrist R
  const camCanvases = Array.from(box.querySelectorAll('.rp-view canvas')).map((c) => ({ c, ctx: c.getContext('2d'), k: TILE[c.dataset.view] }));
  // the Ego corner plays the ContactCast clip of the task (tools/render_site_cc.py), kept in step with the mosaic
  const egoVideo = document.createElement('video');
  egoVideo.muted = true; egoVideo.playsInline = true; egoVideo.preload = 'auto';
  let egoOk = false;
  egoVideo.addEventListener('loadeddata', () => { egoOk = true; });
  egoVideo.addEventListener('error', () => { egoOk = false; });
  const peaks = Object.fromEntries(Array.from(box.querySelectorAll('.rp-peaks span')).map((el) => [el.dataset.side, el.querySelector('b')]));
  const playBtn = box.querySelector('.play'), bar = box.querySelector('.scrub i'), scrub = box.querySelector('.scrub');
  const time = box.querySelector('.time');
  const tasks = Array.from(box.querySelectorAll('.task')), split = box.querySelector('.cm-split');
  const labels = Array.from(box.querySelectorAll('.cm-label')), title = box.querySelector('.rp-task');
  const zh = () => false;

  // ---------- main 3D scene ----------
  const world = new THREE.Group();
  const hands = {}, sides = ['left', 'right'];
  sides.forEach((s) => {
    const h = new Hand(glove, s);
    h.mats.exo.color.setHex(0xb8c2cc); h.mats.exo.metalness = 0.55; h.mats.exo.roughness = 0.4;   // the same aluminium as the rest of the page
    h.mats.tracker.color.setHex(0x48484a);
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
  const visorMat = new THREE.MeshStandardMaterial({ color: 0x3a3a3c, roughness: 0.5, metalness: 0.2 });
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.15, 0.045), visorMat);
  visor.position.x = -0.015;
  unit.add(visor);
  const cone = frustum(140, 119.5, 0.035, 0xa1a1a6);
  setPropOpacity(cone, 0.5);
  unit.add(cone);
  head.add(unit);
  head.visible = false;                              // the head unit and its view cone only cluttered the default view
  world.add(head);
  const grid = new THREE.GridHelper(3, 30, 0x3a3a3c, 0x222224);
  grid.material.transparent = true; grid.material.opacity = 0.55; grid.material.depthWrite = false;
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

  // hand-added objects the tracking missed (fit_objects.mjs EXTRA): a clear glass as a thin-walled open box
  function primitive(o) {
    const [w, d, h] = o.size, g = new THREE.Group();
    if (o.asset === 'prim:disc') {                  // a saucer: a flat round plate
      const m = new THREE.Mesh(new THREE.CylinderGeometry(w / 2, w / 2, h, 48), new THREE.MeshStandardMaterial({ color: o.color || 0xe6d2c8, roughness: 0.75 }));
      m.rotation.x = Math.PI / 2; g.add(m);
      return g;
    }
    const glass = new THREE.MeshPhysicalMaterial({ color: 0xeeeeee, roughness: 0.08, metalness: 0, transmission: 0.6, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false });
    const t = 0.002;
    for (const [sx, sy, sz, px, py, pz] of [[w, t, h, 0, d / 2, 0], [w, t, h, 0, -d / 2, 0], [t, d, h, w / 2, 0, 0], [t, d, h, -w / 2, 0, 0], [w, d, 0.006, 0, 0, -h / 2 + 0.003]]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), glass);
      m.position.set(px, py, pz); g.add(m);
    }
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(w, d, h)), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55 }));
    g.add(edges);
    return g;
  }
  // the recordings' real objects: the bottle being cleaned is open and clear; the brush head is slimmer than the model's
  function look(label, m) {
    m.traverse((n) => {
      if (!n.isMesh) return;
      const name = (n.material && n.material.name) || '';
      if (label.startsWith('jar_clear')) {
        if (/cap|loop/.test(name)) n.visible = false;
        else {
          n.material = new THREE.MeshPhysicalMaterial({ color: 0xeeeeee, roughness: 0.08, metalness: 0, transmission: 0.6, transparent: true, opacity: 0.4, side: THREE.DoubleSide, depthWrite: false });
          n.add(new THREE.LineSegments(new THREE.EdgesGeometry(n.geometry, 25), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6 })));
        }
      }
      if (label.startsWith('brush')) {
        n.material = n.material.clone();
        if (/handle|neck/.test(name)) n.material.color.setHex(0x2c2c2e);
        if (/head/.test(name)) { n.geometry = n.geometry.clone(); n.geometry.translate(0, -0.026, 0); n.geometry.scale(1, 0.62, 0.62); n.geometry.translate(0, 0.026, 0); }
      }
    });
  }
  // ?egocam: the canvas fills the window and looks through the left Ego camera (rectified pinhole, 119.4 deg vertical)
  const EGOCAM = new URLSearchParams(location.search).has('egocam');
  const egoM = new THREE.Matrix4(), OPT = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(-1, 0, 0)).setPosition(0, 0.0325, 0);
  if (EGOCAM) { const host = document.createElement('div'); host.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#000'; document.body.append(host); host.append(canvas); box.classList.add('nocams'); }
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

  if (new URLSearchParams(location.search).has('dump')) window.__rp = { state, hands, poseAt, world, THREE, get stage() { return stage; }, get controls() { return controls; } };   // preview hook: read the scene in the console
  const stage = createStage(canvas, {
    fov: 40,
    onFrame(dt) {
      if (!state.scene) return;
      if (!state.playing && !video.paused) video.pause();
      const t = state.hold !== undefined ? state.hold : (video.currentTime || 0);   // ?t= holds a moment even without video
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
        // frame the gloves and this task's objects from behind and above the wearer (the head unit may fall outside)
        const box3 = new THREE.Box3();
        // both hands whole (wrist to fingertips) over the clip, sampled every half second
        for (let i = 0; i < state.scene.frames; i += 15) {
          poseAt(i / state.scene.fps);
          world.updateMatrixWorld(true);
          sides.forEach((s) => { for (const z of [-0.02, 0.09, 0.2]) box3.expandByPoint(v.set(0.015, 0, z).applyMatrix4(hands[s].nodes[0].matrixWorld)); });
        }
        poseAt(video.currentTime || 0);
        world.updateMatrixWorld(true);
        box3.getCenter(centre);
        const radius = Math.max(box3.getSize(v).length() / 2, 0.15);
        const hp = new THREE.Vector3().setFromMatrixPosition(head.matrixWorld);
        const fwd = centre.clone().sub(hp); fwd.z = 0; fwd.normalize();
        const left = new THREE.Vector3(-fwd.y, fwd.x, 0);
        // behind the wearer, above and a little to the left: the gloves point away from the viewer as in the ego video
        const dir = fwd.clone().multiplyScalar(-1.0).addScaledVector(new THREE.Vector3(0, 0, 1), 0.85).addScaledVector(left, 0.55).normalize();
        stage.camera.position.copy(centre).addScaledVector(dir, Math.max(0.45, radius / Math.sin(THREE.MathUtils.degToRad(20)) * 0.72));
        controls.target.copy(centre);
        controls.update();
        state.framed = true;
      }
      if (layered) { v.set(-0.05, 0, 0.09).applyMatrix4(hands.right.nodes[0].matrixWorld); controls.target.lerp(v, k); }
      controls.update();
      // with the camera views on, the scene moves a little left and up, clear of the Ego view (top right) and the wrist views (bottom corners)
      const camsOn = !box.classList.contains('nocams'), k2 = Math.min(dt * 4, 1);
      state.off = (state.off || 0) + ((camsOn ? 1 : 0) - (state.off || 0)) * k2;
      stage.camera.clearViewOffset();
      if (EGOCAM) {                                   // ?egocam: exactly the left Ego camera (rectified), to check against the video
        egoM.multiplyMatrices(head.matrixWorld, unit.matrix).multiply(OPT);
        egoM.decompose(stage.camera.position, stage.camera.quaternion, v);
        stage.camera.clearViewOffset();
        const fov = (state.scene && state.scene.ego_fov) || 119.37;
        if (stage.camera.fov !== fov) { stage.camera.fov = fov; stage.camera.updateProjectionMatrix(); }
        stage.camera.updateMatrixWorld(true);
      }

      const placed = labels.map(el => {
        const m = anchors[el.dataset.layer];
        v.copy(m.geometry.boundingSphere.center).applyMatrix4(m.matrixWorld).project(stage.camera);
        return { el, x: (v.x * 0.5 + 0.5) * stage.width, y: (-v.y * 0.5 + 0.5) * stage.height };
      }).sort((a, b) => a.y - b.y);
      for (let i = 1; i < placed.length; i++) if (placed[i].y - placed[i - 1].y < 32) placed[i].y = placed[i - 1].y + 32;
      for (const { el, x, y } of placed) {
        const flip = x > stage.width * 0.5;   // labels on the right half open to the left
        el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)${flip ? ' translateX(-100%)' : ''}`;
        el.classList.toggle('flip', flip);
        el.classList.toggle('is-on', state.spread > 0.6);
      }
      drawCams();
      drawPeaks(f);
      const d = video.duration || 8;
      bar.style.width = `${(t / d) * 100}%`;
      time.textContent = `${t.toFixed(1)} s / ${d.toFixed(1)} s`;

    },
  });
  stage.scene.add(world);
  studio(stage, { env: 0.5 });
  // no scene background: the canvas stays transparent over the page's starfield, like the other demos
  stage.scene.add(new THREE.HemisphereLight(0xffffff, 0x9aa3ad, 1.6));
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
    if (egoOk) {                                                              // follow the mosaic clock
      if (Math.abs(egoVideo.currentTime - video.currentTime) > 0.08) egoVideo.currentTime = video.currentTime;
      if (video.paused && !egoVideo.paused) egoVideo.pause();
      else if (!video.paused && egoVideo.paused) egoVideo.play().catch(() => {});
    }
    camCanvases.forEach(({ c, ctx, k }) => {
      const r = c.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cw = Math.round(r.width * dpr), ch = Math.round(r.height * dpr);
      if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
      if (k === 0 && egoOk && egoVideo.readyState >= 2) {
        const ew = egoVideo.videoWidth, eh = egoVideo.videoHeight, s = Math.max(cw / ew, ch / eh);
        ctx.drawImage(egoVideo, (cw - ew * s) / 2, (ch - eh * s) / 2, ew * s, eh * s);
        return;
      }
      const s = Math.max(cw / W, ch / H), w = W * s, h = H * s;                 // cover: the panel is filled
      ctx.drawImage(video, (k % 2) * W, Math.floor(k / 2) * H, W, H, (cw - w) / 2, (ch - h) / 2, w, h);
    });
  }

  // ---------- peak force of each hand (the recording stores mN) ----------
  function drawPeaks(f) {
    sides.forEach((sd) => {
      const vals = state.clip.f(sd, f);
      let m = 0;
      for (let i = 0; i < vals.length; i++) m = Math.max(m, vals[i]);
      const u = (state.scene && state.scene.tactile_mN_per_unit) || 1;
      if (peaks[sd]) peaks[sd].textContent = `${(m * u / 1000).toFixed(2)}`;
    });
  }

  // ---------- task switching ----------
  async function setTask(t) {
    const token = ++state.token, name = t.dataset.clip;
    tasks.forEach((x) => x.setAttribute('aria-pressed', x === t));
    title.dataset.zh = TASK_ZH[name]; title.textContent = zh() ? TASK_ZH[name] : TASK_EN[name];
    box.classList.add('loading');
    const [S, C] = await Promise.all([
      fetch(`${BASE}scene_${name}.json`).then((r) => r.json()), loadClip(BASE, name),

    ]);
    if (token !== state.token) return;
    state.scene = S; state.clip = C; state.framed = false;
    sides.forEach((s) => { hands[s]._tactileKey = undefined; });
    objRoot.clear();
    state.objs = S.objects.map((o) => ({ T: o.T, node: null }));
    S.objects.forEach((o, k) => (o.asset.startsWith('prim:') ? Promise.resolve(primitive(o)) : model(o.asset)).then((m) => {
      if (token !== state.token) return;
      const R = new THREE.Matrix4().set(...o.fix[0], 0, ...o.fix[1], 0, ...o.fix[2], 0, 0, 0, 0, 1);
      const fixG = new THREE.Group(); fixG.quaternion.setFromRotationMatrix(R); fixG.add(m);
      if (o.scale) m.scale.setScalar(o.scale);
      look(o.label, m);
      const node = new THREE.Group(); node.add(fixG);
      objRoot.add(node); state.objs[k].node = node;
    }).catch(() => {}));
    if (S.table) {
      grid.position.z = S.table.z;
      grid.position.x = S.table.center[0]; grid.position.y = S.table.center[1];
    } else grid.position.z = Math.min(S.palm.left[0][2], S.palm.right[0][2]) - 0.15;

    video.src = `assets/media/views/${name}.mp4`;
    egoOk = false;
    egoVideo.src = `assets/media/views/${name}_cc.mp4`;
    egoVideo.load();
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
  const camsw = box.querySelector('.rp-camsw');
  if (camsw) camsw.addEventListener('click', () => {
    const on = camsw.getAttribute('aria-pressed') !== 'true';
    camsw.setAttribute('aria-pressed', on);
    box.classList.toggle('nocams', !on);
  });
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
    if (qs.get('t')) {                                   // ?t=SECONDS: hold that moment (previews); seek once the video can
      state.playing = false; video.pause(); icon();
      state.hold = +qs.get('t');
      const go = () => { video.currentTime = +qs.get('t'); };
      if (video.readyState >= 1) go(); else video.addEventListener('loadedmetadata', go, { once: true });
    }
    if (qs.get('mode') === 'layers') split.click();
  });
  return { stage, hands, setTask, video };
}

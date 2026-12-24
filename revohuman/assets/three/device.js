// Device section: one glove, three configurations. Switching adds parts to the same model:
// P1 = exoskeleton and wrist tracker; PTV1 adds touch cuffs and a wrist camera; PTVE1 is the whole kit on a standing
// figure: Ego head unit, both gloves, waist pack (capture PC + power bank) and a base station in front.
// Drag to rotate (no zoom, no pan, the wheel keeps scrolling the page). Hotspots follow the model.
import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';
import { Hand, ClipPlayer, addLights, egoFrame } from './glove.js';
import { createStage } from './stage.js';
import { wristCamera, egoUnit, setPropOpacity } from './props.js';
import { createBody, POSES, placeHand } from './body.js';
import { studio, productLook } from './fx.js';

const HAS = {                       // which parts each configuration has
  p1: { cuff: 0, wcam: 0, trk: 1 },          // P1 has the wrist tracker too (1204 poster: 6-DoF pose x 2 on all three)
  ptv1: { cuff: 1, wcam: 1, trk: 1 },
  ptve1: { cuff: 1, wcam: 1, trk: 1 },
};
const VIEW = {                      // orbit target and distance per configuration (palm frame: fingers +z, palm side +x)
  p1: { at: [0.0, 0.0, 0.09], dist: 0.76 },
  ptv1: { at: [0.0, 0.0, 0.09], dist: 0.76 },
  ptve1: { at: [0.40, -0.34, -0.95], dist: 6.0 },      // head frame: the whole figure and the base station
};
const FLASH = 0x2386d8;
// where the camera starts for each configuration: the gloves from the back of the hand (the exoskeleton faces you), the
// full kit from the front (the base station stands beside the wearer, not in front)
const DIRV = { p1: [-0.80, 0.52, 0.22], ptv1: [-0.80, 0.52, 0.22], ptve1: [0.80, 0.52, 0.20] };
{ const Q = new URLSearchParams(location.search), d = Q.get('dirv'), r = Q.get('dist'); if (d) DIRV.p1 = DIRV.ptv1 = d.split(',').map(Number); if (r) VIEW.p1.dist = VIEW.ptv1.dist = +r; }   // preview hooks: ?dirv=x,y,z&dist=m

export function initDevice(box, glove, clip) {
  const canvas = box.querySelector('canvas'), stageEl = box.querySelector('.dev-stage');
  const hand = new Hand(glove, 'right');
  const calm = new Float32Array(42);
  productLook(hand); hand.addGlow(); hand.glowMat.uniforms.uGain.value = 3.0;
  const player = new ClipPlayer(clip);

  // parts that fly in from a short distance
  const fly = {
    wcam: { obj: wristCamera(), home: new THREE.Vector3(0.016, -0.062, 0.036), from: new THREE.Vector3(0.08, 0, -0.04), parent: hand.nodes[0] },
  };
  fly.wcam.obj.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0.22, 0, 1).normalize());
  Object.values(fly).forEach((f) => { f.parent.add(f.obj); f.k = 0; });
  let cuffK = 0, trkK = 0, flash = { cuff: 0, wcam: 0 };

  // the full kit, worn: a figure standing at ease in the head frame, arms down, fingers relaxed
  const KIT_FRAME = 120;
  const relaxed = clip.q(0).map((x) => x * 0.45);
  const kit = new THREE.Group(), kroot = egoFrame(), body = createBody(), headUnit = egoUnit();
  const kitHands = { left: new Hand(glove, 'left'), right: new Hand(glove, 'right') };
  for (const s of ['left', 'right']) {
    const h = kitHands[s];
    productLook(h);
    h.setPose(relaxed); placeHand(h, kroot, POSES.rest[s]); h.setTactile(clip.f(s, KIT_FRAME));
    const cam = wristCamera();
    cam.position.set(0.016, -0.062, 0.036);   // on the lower bracket, little-finger side
    cam.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0.22, 0, 1).normalize());
    h.nodes[0].add(cam);
    kroot.add(h.group);
  }
  kit.add(kroot, headUnit, body.group);
  if (new URLSearchParams(location.search).has('dump')) window.__dev = { body, THREE, hand, kitHands, get stage() { return stage; }, get controls() { return controls; } };   // preview hook
  kit.updateMatrixWorld(true);
  body.update({ left: new THREE.Vector3().setFromMatrixPosition(kitHands.left.group.matrixWorld), right: new THREE.Vector3().setFromMatrixPosition(kitHands.right.group.matrixWorld) });
  kit.visible = false;

  // hotspot anchors
  const anchor = (parent, p) => { const o = new THREE.Object3D(); if (p) o.position.copy(p); parent.add(o); return o; };
  const centre = (mesh) => { mesh.geometry.computeBoundingSphere(); return mesh.geometry.boundingSphere.center.clone(); };
  const trk = hand.linkIndex('tracker_Link'), tip = hand.linkIndex('index_DIP_Link');
  const tipCuff = hand.cuffs.find((c) => c.def.link === tip);
  const anchors = {
    encoder: anchor(hand.nodes[hand.linkIndex('index_MCP_Link')]),
    tracker: anchor(hand.nodes[trk], centre(hand.nodes[trk].children[0])),
    cuff: anchor(hand.nodes[tip], centre(tipCuff.mesh)),
    wristcam: anchor(fly.wcam.obj),
    ego: anchor(headUnit),
    pack: anchor(body.anchors.pack),
    station: anchor(body.anchors.station),
    glove: anchor(kitHands.left.group, new THREE.Vector3(0, 0, 0.09)),
  };
  const hots = Array.from(box.querySelectorAll('.hot'));
  const lastCam = new THREE.Vector3(); let still = 0, userBusy = false;
  // hairlines from each point to its label (drawn under the labels)
  const lineSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  lineSvg.setAttribute('class', 'hot-lines'); lineSvg.setAttribute('aria-hidden', 'true');
  stageEl.append(lineSvg);
  for (const b of hots) { b._line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline'); lineSvg.append(b._line); }
  hots.forEach((b) => b.addEventListener('click', () => { const was = b.classList.contains('open'); hots.forEach((x) => x.classList.remove('open')); b.classList.toggle('open', !was); }));

  let cfg = box.dataset.cfg || 'ptv1';
  const DEV_T = 2.2;                                  // the recording's frame the still pose is taken from (s)
  const view = { at: new THREE.Vector3(...VIEW[cfg].at), dist: VIEW[cfg].dist };
  const dir = new THREE.Vector3(), v = new THREE.Vector3();
  let controls, dragging = false;

  const stage = createStage(canvas, {
    fov: 26,
    // no bloom pass: the canvas stays transparent over the page's starfield
    onFrame(dt, t) {
      hand.glowMat.uniforms.uScale.value = stage.height * stage.renderer.getPixelRatio() * 0.03;
      hand.glowMat.uniforms.uGain.value = 3.0 * cuffK;                  // P1 has no touch cuffs: no contact glow
      player.at(DEV_T);                                // 12-07: one still pose, nothing moves unless the visitor drags
      for (let k = 0; k < 42; k++) calm[k] = player.q[k] * 0.65;   // the recording's motion, small: an open, softly bent hand
      hand.setPose(calm);
      hand.setTactile(clip.f('right', player.frame), player.frame);

      const has = HAS[cfg], ease = Math.min(dt * 3.5, 1), full = cfg === 'ptve1';
      kit.visible = full; hand.group.visible = !full;
      headUnit.traverse((o) => { if (o.isMesh) o.visible = !body.fine; });   // the modelled figure brings its own head unit
      const before = cuffK;
      cuffK += (has.cuff - cuffK) * ease;
      if (has.cuff && before < 0.05 && cuffK >= 0.05) flash.cuff = 1;
      hand.setLayer('cuff', { opacity: cuffK, visible: cuffK > 0.02 });
      hand.setLayer('taxel', { opacity: cuffK * 0.95, visible: cuffK > 0.02 });
      trkK += (has.trk - trkK) * ease;
      hand.setLayer('tracker', { opacity: trkK, visible: trkK > 0.02 });
      hand.mats.cuff.emissive.setHex(FLASH);
      hand.mats.cuff.emissiveIntensity = flash.cuff * 0.6;
      for (const [name, f] of Object.entries(fly)) {
        const was = f.k;
        f.k += (has[name] - f.k) * ease;
        if (has[name] && was < 0.05 && f.k >= 0.05) flash[name] = 1;
        const e = 1 - Math.pow(1 - f.k, 3);
        f.obj.position.copy(f.home).addScaledVector(f.from, 1 - e);
        setPropOpacity(f.obj, f.k);
        const m = f.obj.userData.mats[0];
        m.emissive.setHex(FLASH); m.emissiveIntensity = flash[name] * 0.9;
      }
      for (const k in flash) flash[k] = Math.max(flash[k] - dt / 1.0, 0);

      // orbit: ease target and distance towards the configuration's view, keep the user's angle
      const tv = VIEW[cfg], kc = Math.min(dt * 2.5, 1);
      view.at.lerp(v.set(...tv.at), kc);
      view.dist += (tv.dist - view.dist) * kc;
      dir.copy(stage.camera.position).sub(controls.target).normalize();
      controls.target.copy(view.at);
      stage.camera.position.copy(view.at).addScaledVector(dir, view.dist);
      controls.update();

      // labels only while the view is still: any camera move (drag, zoom, a new configuration) hides them; 0.6 s still, back
      // (the slow auto-rotation does not count; a drag or wheel does, and so does the glide to a new configuration)
      const gliding = view.at.distanceTo(lastCam.set(...tv.at)) > 0.003 || Math.abs(tv.dist - view.dist) > 0.003;
      still = userBusy || gliding ? 0 : still + dt;
      stageEl.classList.toggle('hots-quiet', still < 0.6);
      // hotspots follow their anchors
      hand.group.updateMatrixWorld(true); kit.updateMatrixWorld(true);
      for (const b of hots) {
        const a = anchors[b.dataset.hot];
        v.setFromMatrixPosition(a.matrixWorld).project(stage.camera);
        const on = b.dataset.in.split(' ').includes(cfg) && v.z < 1 && Math.abs(v.x) < 0.96 && Math.abs(v.y) < 0.94;
        b.classList.toggle('is-on', on);
        if (!on) { b.classList.remove('open'); continue; }
        const x = (v.x * 0.5 + 0.5) * stage.width, y = (-v.y * 0.5 + 0.5) * stage.height;
        b.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
        b._xy = [x, y];
      }
      // labels always shown: to the side of the stage nearest the point, spread apart in height, a hairline back to it
      // In a narrow viewport labels from opposite sides can span the same column.
      const active = hots.filter(b => b.classList.contains('is-on'));
      const right = b => b._xy[0] > stage.width * .5;
      const narrow = stage.width < 550;
      const columns = narrow ? [active] : [active.filter(right), active.filter(b => !right(b))];
      for (const L of columns) {
        if (!L.length) continue;
        L.sort((p, q) => p._xy[1] - q._xy[1]);
        const gap = Math.min(narrow ? 44 : 52, (stage.height - 80) / Math.max(1, L.length - 1));
        let last = 40 - gap;
        for (const b of L) { b._ty = Math.max(b._xy[1], last + gap); last = b._ty; }
        let bottom = stage.height - 40;
        for (let i = L.length - 1; i >= 0; i--) {
          L[i]._ty = Math.min(L[i]._ty, bottom);
          bottom = L[i]._ty - gap;
        }
        for (const b of L) {
          const side = right(b) ? 'right' : 'left';
          const [x, y] = b._xy, sp = b.querySelector('span'), w = sp.offsetWidth, h = sp.offsetHeight;
          const colX = side === 'left' ? stage.width * 0.03 : stage.width * 0.97;
          const lx = side === 'left' ? colX : colX - w;                       // the label's left edge, stage coordinates
          sp.style.left = (lx - x + 7).toFixed(1) + 'px'; sp.style.right = 'auto';
          sp.style.top = (b._ty - y + 7 - h / 2).toFixed(1) + 'px';
          const ex = side === 'left' ? lx + w + 8 : lx - 8;
          b._line.setAttribute('points', `${x.toFixed(1)},${y.toFixed(1)} ${ex.toFixed(1)},${b._ty.toFixed(1)}`);
        }
      }
      for (const b of hots) b._line.style.opacity = b.classList.contains('is-on') ? 1 : 0;
    },
  });
  stage.scene.add(hand.group, kit);
  addLights(stage.scene);
  studio(stage, { env: 0.75 });
  stage.camera.up.set(0, 0, 1);
  stage.camera.position.copy(view.at).add(new THREE.Vector3(...DIRV[cfg]).normalize().multiplyScalar(view.dist));
  controls = new OrbitControls(stage.camera, canvas);
  controls.enableZoom = false; controls.enablePan = false;
  controls.enableDamping = true; controls.dampingFactor = 0.08;
  controls.autoRotate = false;                        // 12-07: no auto-rotation
  controls.minPolarAngle = 0.5; controls.maxPolarAngle = 2.5;
  controls.target.copy(view.at);
  canvas.style.touchAction = 'pan-y';                  // vertical swipes still scroll the page
  controls.addEventListener('start', () => { userBusy = true; });
  controls.addEventListener('end', () => { userBusy = false; });
  controls.addEventListener('start', () => { dragging = true; controls.autoRotate = false; hots.forEach((x) => x.classList.remove('open')); });
  controls.addEventListener('end', () => { dragging = false; });

  // P1 <-> PTV1 add or remove parts on the same hand. To or from PTVE1 (a whole figure, a different camera
  // distance) the canvas fades out, the scene switches and the camera jumps, then it fades back in.
  let swapTimer = 0;
  function setCfg(c) {
    if (!HAS[c]) return;
    clearTimeout(swapTimer);
    canvas.style.opacity = 1;
    if (c === cfg) return;
    still = 0;
    stageEl.classList.add('hots-quiet');
    if ((c === 'ptve1') === (cfg === 'ptve1')) { cfg = c; return; }
    canvas.style.transition = 'opacity .28s ease';
    canvas.style.opacity = 0;
    swapTimer = setTimeout(() => {
      cfg = c;
      view.at.set(...VIEW[c].at); view.dist = VIEW[c].dist;
      stage.camera.position.copy(view.at).add(new THREE.Vector3(...DIRV[cfg]).normalize().multiplyScalar(view.dist));
      controls.target.copy(view.at);
      canvas.style.opacity = 1;
    }, 300);
  }
  box.addEventListener('cfg', (e) => setCfg(e.detail));
  const want = new URLSearchParams(location.search).get('cfg');        // ?cfg=p1 for previews and stills
  if (want && HAS[want]) {
    box.dataset.cfg = want; setCfg(want);
    box.querySelectorAll('[role="tab"][data-cfg]').forEach((x) => x.setAttribute('aria-selected', x.dataset.cfg === want));
    Object.keys(fly).forEach((n) => { fly[n].k = HAS[want][n]; });
    cuffK = HAS[want].cuff; trkK = HAS[want].trk;
    view.at.set(...VIEW[want].at); view.dist = VIEW[want].dist;
    stage.camera.position.copy(view.at).add(new THREE.Vector3(...DIRV[cfg]).normalize().multiplyScalar(view.dist));
    controls.target.copy(view.at);
    controls.autoRotate = false;
  } else { cuffK = HAS[cfg].cuff; trkK = HAS[cfg].trk; Object.keys(fly).forEach((n) => { fly[n].k = HAS[cfg][n]; }); }
  return { stage, hand, setCfg, isDragging: () => dragging };
}

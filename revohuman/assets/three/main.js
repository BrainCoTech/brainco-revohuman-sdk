// Entry for the 3D sections. Decides whether this device gets 3D, then loads the scenes.
// Without WebGL (or with ?3d=0) the page keeps its stills and nothing from three.js is fetched.
import { initRadar } from './radar.js?v=1222a';
import { initTimeline } from './timeline.js';

function canRun3D() {
  // The head has already reserved the 3D layout. Confirm that a context is actually available.
  if (!document.documentElement.classList.contains('has3d')) return false;
  try {
    const c = document.createElement('canvas');
    return !!c.getContext('webgl2');
  } catch (e) { return false; }
}

// Preview hooks, also used to render the fallback stills: ?focus=system|device|hero shows that section alone,
// ?still=1 hides its text, ?step=N / ?cfg=NAME pick the state.
const Q = new URLSearchParams(location.search);
if (Q.get('focus')) {
  const f = Q.get('focus');
  document.documentElement.dataset.focus = f;
  document.querySelectorAll('main > *').forEach((el) => { if (el.id !== f && !(f === 'hero' && el.classList.contains('hero'))) el.style.display = 'none'; });
}
if (Q.get('still')) document.documentElement.dataset.still = '1';
if (Q.get('shot')) document.documentElement.dataset.shot = '1';      // headless screenshots: no CSS transitions

// Keep the title in sync in both the 3D replay and the native video player.
const replay = document.getElementById('rp');
const labTitle = replay?.querySelector('.rp-task')?.textContent;
function updateTaskTitle() {
  const selected = replay.querySelector('.task[aria-pressed="true"]');
  // app.js restores the full lab title from the markup whenever the language changes.
  const title = replay.querySelector('.rp-task');
  title.textContent = selected.dataset.clip === 'clip_lab'
    ? (document.documentElement.lang.startsWith('zh') ? title.dataset.zh : title._en ?? labTitle)
    : selected.querySelector('span').textContent;
}
if (replay) document.addEventListener('rh-lang', updateTaskTitle);

// Without 3D use the camera mosaic with native video controls.
function dataFallback() {
  const box = replay;
  if (!box) return;
  const video = box.querySelector('.rp-video'), tasks = Array.from(box.querySelectorAll('.task'));
  box.dataset.mode = 'video';
  video.controls = true; video.loop = true;
  function pick(t) {
    tasks.forEach((x) => x.setAttribute('aria-pressed', x === t));
    updateTaskTitle();
    video.src = `assets/media/views/${t.dataset.clip}.mp4`;
  }
  const want = tasks.find((t) => t.dataset.clip === Q.get('task'));
  if (want) pick(want);
  tasks.forEach((t) => t.addEventListener('click', () => {
    pick(t);
    video.play().catch(() => {});
  }));
  const ctrl = box.querySelector('.ctrl');
  if (ctrl) ctrl.hidden = true;
  // plays by itself while on screen (12-11)
  new IntersectionObserver(([e]) => { if (e.isIntersecting) video.play().catch(() => {}); else video.pause(); }, { threshold: 0.25 }).observe(box);
}

const radar = initRadar(document.getElementById('radar'), document.querySelector('.edge .legend'));
// the triangle plays by itself (11-26, no longer pinned to the scroll): once the section is on screen the five outlines
// draw one after another (0 grid only .. 4 RevoHuman done); off screen it resets. ?stage=N holds one stage for previews.
const edge = document.getElementById('edge');
let edgeT0 = null, edgeRaf = 0;
const EDGE_STEP = 0.9;                       // seconds per stage once the section is on screen
function edgeStage() {
  if (!edge) return;
  const r = edge.getBoundingClientRect(), hold = Q.get('stage'), H = window.innerHeight;
  if (edgeT0 === null && r.top < H * 0.6 && r.bottom > H * 0.4) edgeT0 = performance.now();
  if (r.top > H || r.bottom < 0) edgeT0 = null;              // off screen: plays again next time
  const f = hold !== null ? +hold : document.documentElement.dataset.still ? 3
    : edgeT0 === null ? 0 : Math.min(3, (performance.now() - edgeT0) / 1000 / EDGE_STEP);
  radar.stage(Math.floor(f + 0.02));
  if (window.RH3D && window.RH3D.edge) window.RH3D.edge.setStage(f);
  edge.dataset.stage = Math.floor(f + 0.02);
  if (edgeT0 !== null && f < 3 && !edgeRaf) edgeRaf = requestAnimationFrame(() => { edgeRaf = 0; edgeStage(); });
}
addEventListener('scroll', edgeStage, { passive: true });
addEventListener('resize', edgeStage);
setInterval(edgeStage, 500);
edgeStage();
initTimeline(document.getElementById('tl'));

if (canRun3D()) {
  // the glove model and the recording are shared by every scene; the hero starts as soon as they are in
  const gloveP = import('./glove.js').then(({ loadGlove, loadClip }) => Promise.all([loadGlove(), loadClip()]));
  const heroReady = Promise.all([import('./hero.js?v=1222c'), gloveP])
    .then(([m, [glove, clip]]) => m.initHero(document.getElementById('hero-canvas'), glove, clip))
    .then((h) => { document.documentElement.classList.add('hero3d'); return h; })
    .catch((e) => {
      console.error('hero failed', e);
      document.documentElement.classList.add('hero-fallback');
      return null;
    });
  try {
    const [glove, clip] = await gloveP;
    const [{ initSystem }, { initDevice }, { initReplay }, { initEdge }] = await Promise.all([
      import('./system.js?v=1222b'), import('./device.js?v=1211i'), import('./replay.js?v=1222a'), import('./edge.js?v=1211i'),
    ]);
    window.RH3D = {
      hero: await heroReady,
      system: initSystem(document.getElementById('system'), glove, clip),
      device: initDevice(document.getElementById('dev'), glove, clip),
      data: initReplay(replay, glove, updateTaskTitle),
      edge: initEdge(edge, document.getElementById('radar')),
    };
    edgeStage();
    // Signal readiness once the new scenes have had time to draw.
    requestAnimationFrame(() => requestAnimationFrame(() => document.documentElement.classList.add('ready3d')));
  } catch (e) {
    console.error('3D failed to start, falling back to stills', e);
    document.documentElement.classList.remove('has3d', 'ready3d', 'hero3d');
    Object.values(window.RH3D || {}).forEach((s) => { try { s && s.stage.dispose(); } catch (err) { /* already gone */ } });
    dataFallback();
  }
} else {
  document.documentElement.classList.remove('has3d');
  dataFallback();
}

// Device configuration tabs work with or without 3D (the stills switch through CSS).
const dev = document.getElementById('dev');
if (dev) {
  dev.querySelectorAll('[role="tab"][data-cfg]').forEach((b) => b.addEventListener('click', () => {
    if (window.__devPin) window.__devPin.go(b.dataset.cfg);   // a click stops the automatic tour (devpin.js)
    dev.dataset.cfg = b.dataset.cfg;
    dev.querySelectorAll('[role="tab"][data-cfg]').forEach((x) => x.setAttribute('aria-selected', x === b));
    dev.dispatchEvent(new CustomEvent('cfg', { detail: b.dataset.cfg }));
  }));
  if (!window.RH3D && Q.has('cfg')) {
    const tab = Array.from(dev.querySelectorAll('[role="tab"]')).find((t) => t.dataset.cfg === Q.get('cfg'));
    if (tab) tab.click();
  }
}

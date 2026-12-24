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
  const want = tasks.find(t => t.dataset.clip === Q.get('task')) || tasks.find(t => t.getAttribute('aria-pressed') === 'true');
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

// Load each section independently. A direct link or a click can arrive before
// the intersection observer runs, so all entry points share a one-shot start.
function nearby(node, margin, run) {
  if (!node) return;
  const target = document.getElementById(location.hash.slice(1));
  if (!window.IntersectionObserver || node.contains(target) || Q.get('focus') === node.id) {
    run();
    return;
  }
  const observer = new IntersectionObserver(entries => {
    if (entries.some(e => e.isIntersecting)) {
      observer.disconnect();
      run();
    }
  }, {rootMargin: margin + 'px 0px'});
  observer.observe(node);
}

const dev = document.getElementById('dev');
const system = document.getElementById('system');
if (canRun3D()) {
  const root = document.documentElement;
  const scenes = window.RH3D = {};
  const glove = import('./glove.js').then(m => m.loadGlove());
  let recording;
  const cap = () => recording ??= import('./glove.js').then(m => m.loadClip());
  const start = (key, node, margin, create, fallback) => {
    let pending;
    const begin = () => pending ??= create().then(view => {
      scenes[key] = view;
      if (key === 'edge') edgeStage();
    }).catch(err => {
      console.warn('Using preview for ' + key, err);
      fallback?.();
    });
    nearby(node, margin, begin);
    return begin;
  };

  Promise.all([import('./hero.js?v=1224p'), glove])
    .then(([m, model]) => m.initHero(document.getElementById('hero-canvas'), model))
    .then(view => {
      scenes.hero = view;
      root.classList.add('hero3d');
    }).catch(err => {
      console.warn('Using hero preview', err);
      root.classList.add('hero-fallback');
    }).finally(() => root.classList.add('ready3d'));

  const showDevice = start('device', dev, 110, async () => {
    const [m, model, clip] = await Promise.all([import('./device.js?v=1224p'), glove, cap()]);
    return m.initDevice(dev, model, clip);
  });
  dev?.addEventListener('cfg', showDevice, {once:true});

  // Remember a task picked while the player is still being loaded.
  const choose = e => {
    const task = e.target.closest('.task');
    if (!task) return;
    replay.querySelectorAll('.task').forEach(b => b.setAttribute('aria-pressed', b === task));
    updateTaskTitle();
    showReplay();
  };
  replay?.addEventListener('click', choose);
  const showReplay = start('data', document.getElementById('data'), 360, async () => {
    replay.classList.add('loading');
    const [m, model] = await Promise.all([import('./replay.js?v=1224p'), glove]);
    replay.removeEventListener('click', choose);
    return m.initReplay(replay, model, updateTaskTitle);
  }, () => {
    replay.removeEventListener('click', choose);
    replay.classList.remove('loading');
    dataFallback();
  });
  for (const link of document.querySelectorAll('a[href="#device"],a[href="#data"]')) {
    link.addEventListener('click', link.hash === '#device' ? showDevice : showReplay, {once:true});
  }
  start('system', system, 520, async () => {
    const [m, model, clip] = await Promise.all([import('./system.js?v=1224p'), glove, cap()]);
    return m.initSystem(system, model, clip);
  }, () => root.classList.add('system-fallback'));
  start('edge', edge, 460, async () => {
    const m = await import('./edge.js?v=1224p');
    return m.initEdge(edge, document.getElementById('radar'));
  });
} else {
  document.documentElement.classList.remove('has3d');
  dataFallback();
}

// Device configuration tabs work with or without 3D (the stills switch through CSS).
if (dev) {
  dev.querySelectorAll('[role="tab"][data-cfg]').forEach((b) => b.addEventListener('click', () => {
    if (window.__devPin) window.__devPin.go(b.dataset.cfg);   // a click stops the automatic tour (devpin.js)
    dev.dataset.cfg = b.dataset.cfg;
    dev.querySelectorAll('[role="tab"][data-cfg]').forEach((x) => x.setAttribute('aria-selected', x === b));
    dev.dispatchEvent(new CustomEvent('cfg', { detail: b.dataset.cfg }));
  }));
  if (Q.has('cfg')) {
    const tab = Array.from(dev.querySelectorAll('[role="tab"]')).find((t) => t.dataset.cfg === Q.get('cfg'));
    if (tab) tab.click();
  }
}

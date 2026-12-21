// One canvas = one stage: renderer, scene, camera and a render loop that only runs while the canvas is on screen.
import * as THREE from 'three';
import { EffectComposer } from '../../vendor/postprocessing/EffectComposer.js';
import { RenderPass } from '../../vendor/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../../vendor/postprocessing/UnrealBloomPass.js';
import { OutputPass } from '../../vendor/postprocessing/OutputPass.js';

/** 3D runs on screens >= 768 px with WebGL and without "reduce motion". Everything else gets stills. */
export function canRun3D() {
  if (window.innerWidth < 768) return false;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch (e) { return false; }
}

/**
 * @param canvas   the <canvas>; it is sized to its parent element
 * @param onFrame  (dt seconds, t seconds) => void, called before each render
 * @param bloom    optional {strength, radius, threshold}: render through a bloom pass (the canvas becomes opaque black)
 * @returns {renderer, scene, camera, frames, bloomPass, visible(), dispose()}; `frames` counts rendered frames
 */
export function createStage(canvas, { onFrame, fov = 28, near = 0.01, far = 20, bloom = null } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, window.innerWidth < 768 ? 1.5 : 2));   // phones: cap the fill cost
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(fov, 1, near, far);
  const stage = { renderer, scene, camera, frames: 0, width: 1, height: 1 };
  let composer = null;
  if (bloom) {
    renderer.setClearColor(0x000000, 1);
    composer = new EffectComposer(renderer);
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.addPass(new RenderPass(scene, camera));
    stage.bloomPass = new UnrealBloomPass(new THREE.Vector2(256, 256), bloom.strength ?? 0.6, bloom.radius ?? 0.5, bloom.threshold ?? 0.8);
    composer.addPass(stage.bloomPass);
    composer.addPass(new OutputPass());
  }

  function resize() {
    const box = canvas.parentElement.getBoundingClientRect();
    const w = Math.max(1, Math.round(box.width)), h = Math.max(1, Math.round(box.height));
    if (w === stage.width && h === stage.height) return;
    stage.width = w; stage.height = h;
    renderer.setSize(w, h, false);
    canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (composer) composer.setSize(w, h);
  }

  stage.visible = () => {
    if (document.hidden) return false;
    const r = canvas.getBoundingClientRect();
    return r.bottom > 0 && r.top < window.innerHeight && r.width > 0 && r.height > 0;
  };

  let last = 0, t = 0, raf = 0, alive = true;
  function loop(now) {
    if (!alive) return;
    raf = requestAnimationFrame(loop);
    if (!stage.visible()) { last = 0; return; }           // off screen: no simulation, no draw
    const dt = last ? Math.min((now - last) / 1000, 0.1) : 0;
    last = now; t += dt;
    resize();
    if (onFrame) onFrame(dt, t);
    if (composer) composer.render(); else renderer.render(scene, camera);
    stage.frames++;
  }
  resize();
  raf = requestAnimationFrame(loop);
  stage.dispose = () => { alive = false; cancelAnimationFrame(raf); renderer.dispose(); };
  return stage;
}

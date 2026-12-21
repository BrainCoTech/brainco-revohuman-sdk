// Shared looks: soft round particles (additive), a surface sampler that turns any mesh into a particle cloud,
// and slow drifting depth dust. Used where a solid model would look crude (the wearer) and for atmosphere.
import * as THREE from 'three';

const VERT = `
attribute vec3 color;
attribute float aSize;
uniform float uScale;
uniform float uTime;
varying vec3 vColor;
varying float vFade;
void main() {
  vec3 p = position;
  p.z += sin(uTime * 0.6 + position.x * 31.0 + position.y * 17.0) * 0.0015;   // a faint shimmer
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uScale * aSize / -mv.z;
  vColor = color;
  vFade = 1.0;
}`;
const FRAG = `
precision mediump float;
varying vec3 vColor;
uniform float uAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  float a = smoothstep(0.5, 0.0, d);
  a = a * a * uAlpha;
  gl_FragColor = vec4(vColor * a, a);
}`;

/** Additive round points. Set .uniforms.uScale each frame (about canvas height in device px x a factor). */
export function particleMaterial({ alpha = 1 } = {}) {
  return new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uScale: { value: 300 }, uAlpha: { value: alpha }, uTime: { value: 0 } },
  });
}

/**
 * Sample n points uniformly over the surfaces of every mesh under `root`, in root's frame.
 * colorOf(mesh) -> [r, g, b]; points get +-20% brightness jitter.
 */
export function sampleSurface(root, n, { colorOf = () => [0.36, 0.63, 0.9], size = [0.7, 1.4], seed = 11 } = {}) {
  let s = seed;
  const rand = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const tris = [];
  let total = 0;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  root.traverse((o) => {
    if (!o.isMesh) return;
    const M = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);
    const pos = o.geometry.attributes.position, idx = o.geometry.index;
    const col = colorOf(o);
    const nt = idx ? idx.count / 3 : pos.count / 3;
    for (let t = 0; t < nt; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3, i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1, i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      a.fromBufferAttribute(pos, i0).applyMatrix4(M);
      b.fromBufferAttribute(pos, i1).applyMatrix4(M);
      c.fromBufferAttribute(pos, i2).applyMatrix4(M);
      const area = b.clone().sub(a).cross(c.clone().sub(a)).length() / 2;
      if (area <= 0) continue;
      total += area;
      tris.push([a.clone(), b.clone(), c.clone(), total, col]);
    }
  });
  const P = new Float32Array(n * 3), C = new Float32Array(n * 3), S = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const r = rand() * total;
    let lo = 0, hi = tris.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (tris[m][3] < r) lo = m + 1; else hi = m; }
    const [A, B, Cc, , col] = tris[lo];
    let u = rand(), v = rand();
    if (u + v > 1) { u = 1 - u; v = 1 - v; }
    P[k * 3] = A.x + u * (B.x - A.x) + v * (Cc.x - A.x);
    P[k * 3 + 1] = A.y + u * (B.y - A.y) + v * (Cc.y - A.y);
    P[k * 3 + 2] = A.z + u * (B.z - A.z) + v * (Cc.z - A.z);
    const j = 0.8 + rand() * 0.4;
    C[k * 3] = col[0] * j; C[k * 3 + 1] = col[1] * j; C[k * 3 + 2] = col[2] * j;
    S[k] = size[0] + rand() * (size[1] - size[0]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('color', new THREE.BufferAttribute(C, 3));
  g.setAttribute('aSize', new THREE.BufferAttribute(S, 1));
  return g;
}

/** Slow drifting dust in a box around `centre` (half-size `half`), for depth. Call .update(t) each frame. */
export function dust(centre, half, n = 260, color = [0.27, 0.55, 0.9]) {
  let s = 5;
  const rand = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const P = new Float32Array(n * 3), C = new Float32Array(n * 3), S = new Float32Array(n), base = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < 3; i++) base[k * 3 + i] = centre.getComponent(i) + (rand() * 2 - 1) * half.getComponent(i);
    const j = 0.25 + rand() * 0.6;
    C[k * 3] = color[0] * j; C[k * 3 + 1] = color[1] * j; C[k * 3 + 2] = color[2] * j;
    S[k] = 0.6 + rand() * 1.8;
  }
  P.set(base);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('color', new THREE.BufferAttribute(C, 3));
  g.setAttribute('aSize', new THREE.BufferAttribute(S, 1));
  const mat = particleMaterial({ alpha: 0.9 });
  const pts = new THREE.Points(g, mat);
  pts.frustumCulled = false;
  pts.update = (t) => {
    for (let k = 0; k < n; k++) {
      P[k * 3] = base[k * 3] + Math.sin(t * 0.07 + k) * 0.02;
      P[k * 3 + 1] = base[k * 3 + 1] + Math.cos(t * 0.05 + k * 1.3) * 0.02;
      P[k * 3 + 2] = base[k * 3 + 2] + ((t * 0.006 + k * 0.37) % 1 - 0.5) * 0.04;
    }
    g.attributes.position.needsUpdate = true;
    mat.uniforms.uTime.value = t;
  };
  return pts;
}

/** The hero's studio treatment for any stage: filmic tone mapping and soft studio reflections. */
let roomEnv = null;
export async function studio(stage, { env = 0.7 } = {}) {
  const r = stage.renderer;
  r.toneMapping = THREE.ACESFilmicToneMapping;
  r.outputColorSpace = THREE.SRGBColorSpace;
  if (!roomEnv) roomEnv = (await import('../../vendor/RoomEnvironment.js')).RoomEnvironment;
  const pmrem = new THREE.PMREMGenerator(r);
  stage.scene.environment = pmrem.fromScene(new roomEnv(), 0.04).texture;
  stage.scene.environmentIntensity = env;
}

/** The hero's product materials on a glove: brushed-aluminium linkage, graphite tracker, white cuffs. */
export function productLook(hand) {
  const m = hand.mats;
  m.exo.color.setHex(0x8f9cab); m.exo.metalness = 0.7; m.exo.roughness = 0.3;
  m.tracker.color.setHex(0x2a313b); m.tracker.metalness = 0.15; m.tracker.roughness = 0.38;
  m.cuff.roughness = 0.5; m.cuff.metalness = 0; m.cuff.envMapIntensity = 0.55;
  for (const x of Object.values(m)) x.needsUpdate = true;
}

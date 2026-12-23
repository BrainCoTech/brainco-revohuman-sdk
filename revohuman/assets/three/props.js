// Simplified stand-ins for the parts we have no CAD of yet: wrist camera, Ego head unit, capture PC, camera frustum.
// Shapes and placement are indicative only. Units are metres.
import * as THREE from 'three';

const dark = () => new THREE.MeshStandardMaterial({ color: 0x47515e, metalness: 0.3, roughness: 0.5 });
const lens = () => new THREE.MeshStandardMaterial({ color: 0x0c0f13, metalness: 0.6, roughness: 0.15 });

function box(w, h, d, mat) { return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); }
function cyl(r, h, mat) { return new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 24), mat); }

/** Wrist camera module. Looks along +x of its own frame. */
export function wristCamera() {
  const g = new THREE.Group(), m = dark();
  g.add(box(0.016, 0.026, 0.022, m));
  const l = cyl(0.0065, 0.006, lens());
  l.rotation.z = Math.PI / 2;
  l.position.x = 0.010;
  g.add(l);
  g.userData.mats = [m];
  return g;
}

/** Ego head unit: head band and a front module with two cameras. Looks along +x, z up; origin at the front module. */
export function egoUnit() {
  const g = new THREE.Group(), m = dark();
  const band = new THREE.Mesh(new THREE.TorusGeometry(0.088, 0.008, 12, 64), m);
  band.position.set(-0.092, 0, 0.012);
  g.add(band);
  const top = new THREE.Mesh(new THREE.TorusGeometry(0.088, 0.006, 10, 40, Math.PI), m);
  top.rotation.x = Math.PI / 2;
  top.position.set(-0.092, 0, 0.012);
  g.add(top);
  const front = box(0.032, 0.150, 0.044, m);
  front.position.set(-0.006, 0, 0.004);
  g.add(front);
  for (const y of [-0.0325, 0.0325]) {
    const l = cyl(0.010, 0.008, lens());
    l.rotation.z = Math.PI / 2;
    l.position.set(0.012, y, 0);
    g.add(l);
  }
  g.userData.mats = [m];
  return g;
}

/** Capture PC: a small box with a status light. */
export function capturePC() {
  const g = new THREE.Group(), m = dark();
  g.add(box(0.12, 0.085, 0.028, m));
  const led = box(0.014, 0.003, 0.002, new THREE.MeshBasicMaterial({ color: 0x5da1e6 }));
  led.position.set(0.044, -0.034, 0.0145);
  g.add(led);
  g.userData.mats = [m];
  return g;
}

/** Camera frustum along +x: edge lines plus a faint far plane. hfov / vfov in degrees. */
export function frustum(hfov, vfov, len, color = 0x5da1e6) {
  const hy = Math.tan(THREE.MathUtils.degToRad(hfov / 2)) * len, hz = Math.tan(THREE.MathUtils.degToRad(vfov / 2)) * len;
  const c = [[len, hy, hz], [len, -hy, hz], [len, -hy, -hz], [len, hy, -hz]];
  const pts = [];
  for (let i = 0; i < 4; i++) { pts.push(0, 0, 0, ...c[i]); pts.push(...c[i], ...c[(i + 1) % 4]); }
  const g = new THREE.Group();
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const lm = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.55 });
  g.add(new THREE.LineSegments(lg, lm));
  const fg = new THREE.BufferGeometry();
  fg.setAttribute('position', new THREE.Float32BufferAttribute([...c[0], ...c[1], ...c[2], ...c[0], ...c[2], ...c[3]], 3));
  const fm = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.035, side: THREE.DoubleSide, depthWrite: false });
  g.add(new THREE.Mesh(fg, fm));
  g.userData.mats = [lm, fm];
  g.userData.base = [0.55, 0.035];
  return g;
}

/** Fade a prop (or frustum) in and out: k in 0..1. */
export function setPropOpacity(g, k) {
  g.visible = k > 0.01;
  const base = g.userData.base;
  g.userData.mats.forEach((m, i) => {
    const o = (base ? base[i] : 1) * k;
    m.transparent = true;                 // set once; three does not recompile when this flips later
    m.opacity = o;
    m.depthWrite = !base && o > 0.6;
  });
}

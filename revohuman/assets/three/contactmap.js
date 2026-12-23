// Contact Map panel: the cuffs of one glove unrolled flat, every taxel a dot coloured by its recorded force (the same
// one-hue orange ramp as the 3D heat). Columns: thumb .. little finger; rows: fingertip at the top, then the middle
// and proximal phalanges. Each cuff is cut open on the back of the finger, so the pad is in the middle of its tile.
import * as THREE from 'three';
import { HEAT, ramp } from './glove.js';

const COLS = [['thumb', '拇指', 'Thumb'], ['index', '食指', 'Index'], ['middle', '中指', 'Middle'], ['ring', '无名指', 'Ring'], ['little', '小指', 'Little']];
const ROWS = ['DIP', 'PIP', 'MCP'];

export function createContactMap(box, hand) {
  const zh = () => document.documentElement.lang.startsWith('zh');
  box.innerHTML = `<div class="cm-head"><b data-zt="接触图" data-en="Contact Map">${zh() ? '接触图' : 'Contact Map'}</b><span class="cm-sub"></span></div><div class="cm-plot"><canvas></canvas></div>
    <div class="cm-cols">${COLS.map(([, z, e]) => `<span data-zt="${z}" data-en="${e}">${zh() ? z : e}</span>`).join('')}</div>
    <div class="cm-scale"><span>0</span><i></i><span>${(HEAT.max / 1000).toFixed(2)} N</span><em data-zt="色标为本段录制的实时压力" data-en="Live force in this recording">${zh() ? '色标为本段录制的实时压力' : 'Live force in this recording'}</em></div>`;
  const sub = box.querySelector('.cm-sub');
  const colsEl = box.querySelector('.cm-cols');
  const canvas = box.querySelector('canvas'), ctx = canvas.getContext('2d');
  const setSub = () => { sub.textContent = zh() ? '右手 · 241 个触觉点 · 实时' : 'Right hand · 241 taxels · live'; };
  setSub();
  document.addEventListener('rh-lang', setSub);

  // unroll every cuff: (around the finger, along the finger) in mm, pad (+x of the link) in the middle
  const tiles = [];
  for (const c of hand.cuffs) {
    const name = hand.def.links[c.def.link].name;
    const col = COLS.findIndex(([k]) => name.includes(k)), row = ROWS.findIndex((r) => name.includes(r + '_'));
    if (col < 0 || row < 0) continue;
    const ax = c.def.axis, a = new THREE.Vector3(ax[0], ax[1], ax[2]), u = new THREE.Vector3(ax[3], ax[4], ax[5]).normalize();   // the cuff's centre line (link frame)
    const px = new THREE.Vector3(1, 0, 0).addScaledVector(u, -u.x).normalize(), py = new THREE.Vector3().crossVectors(u, px);
    const pts = [];
    const [t0, tk] = c.def.taxels;
    for (let i = 0; i < tk; i++) {
      const p = new THREE.Vector3(c.tax[i * 3], c.tax[i * 3 + 1], c.tax[i * 3 + 2]).sub(a);
      const along = p.dot(u), w = p.clone().addScaledVector(u, -along);
      const th = Math.atan2(w.dot(py), w.dot(px)), r = w.length();
      pts.push([th * r * 1000 * 0.55, along * 1000, t0 + i]);           // around the finger drawn at 0.55: squarer tiles
    }
    tiles.push({ col, row, pts });
  }
  // tile boxes (mm): widths and heights from their own taxels, a common cell grid
  const span = (t, k) => [Math.min(...t.pts.map((p) => p[k])), Math.max(...t.pts.map((p) => p[k]))];
  const cellW = Math.max(...tiles.map((t) => { const s = span(t, 0); return s[1] - s[0]; })) + 6;
  const rowH = ROWS.map((_, r) => Math.max(4, ...tiles.filter((t) => t.row === r).map((t) => { const s = span(t, 1); return s[1] - s[0]; })) + 7);
  const rowY = rowH.map((_, r) => rowH.slice(0, r).reduce((a, b) => a + b, 0)), cellH = rowH.reduce((a, b) => a + b, 0) / ROWS.length;
  const rgb = [0, 0, 0];

  function draw(f) {
    const r = canvas.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = Math.round(r.width * dpr), H = Math.round(r.height * dpr);
    if (!W || !H) return;
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    ctx.clearRect(0, 0, W, H);
    const s = Math.min(W / (COLS.length * cellW), H / (ROWS.length * cellH)), dot = Math.max(2.2 * dpr, s * 1.1);
    // Leave enough room below each finger for its Chinese label even on short screens.
    const pitch = Math.min(W / COLS.length, Math.max(cellW * s, zh() ? 48 * dpr : 0));
    const top = (H - ROWS.length * cellH * s) / 2, left = (W - COLS.length * pitch) / 2;
    colsEl.style.padding = `0 ${(left / dpr).toFixed(1)}px`;
    for (const t of tiles) {
      const sx = span(t, 0), sy = span(t, 1);
      const ox = left + (t.col + .5) * pitch - (sx[1] - sx[0]) * s / 2, oy = top + rowY[t.row] * s + (rowH[t.row] - (sy[1] - sy[0])) * s / 2;
      ctx.strokeStyle = 'rgba(255,255,255,.14)'; ctx.lineWidth = dpr;

      // heat: a soft spot per loaded taxel (sigma ~3.4 mm, as on the 3D cuffs), then the taxel grid on top
      ctx.save();
      ctx.beginPath(); ctx.rect(ox - 3 * s, oy - 2.5 * s, (sx[1] - sx[0] + 6) * s, (sy[1] - sy[0] + 5) * s); ctx.clip();
      ctx.globalCompositeOperation = 'lighter';
      for (const [x, y, k] of t.pts) {
        const v = f[k];
        if (v < HEAT.thr) continue;
        const X = ox + (x - sx[0]) * s, Y = oy + (sy[1] - y) * s, R = 6.5 * s;
        ramp(Math.pow(v / HEAT.max, 0.6), rgb);
        const c = `${(rgb[0] * 255) | 0},${(rgb[1] * 255) | 0},${(rgb[2] * 255) | 0}`, a = 0.35 + 0.5 * Math.min(v / HEAT.max, 1);
        const g = ctx.createRadialGradient(X, Y, 0, X, Y, R);
        g.addColorStop(0, `rgba(${c},${a})`); g.addColorStop(1, `rgba(${c},0)`);
        ctx.fillStyle = g; ctx.fillRect(X - R, Y - R, 2 * R, 2 * R);
      }
      ctx.restore();
      for (const [x, y, k] of t.pts) {
        const v = f[k], X = ox + (x - sx[0]) * s, Y = oy + (sy[1] - y) * s;      // fingertip side up
        if (v >= HEAT.thr) { ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(X, Y, dot * 0.55, 0, 6.283); ctx.fill(); }
        else { ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.fillRect(X - dot * 0.3, Y - dot * 0.3, dot * 0.6, dot * 0.6); }
      }
    }
  }
  return { draw };
}

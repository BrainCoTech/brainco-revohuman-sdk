// Engineering-drawing annotations over a 3D stage (the MG design language, kept light for a product page):
// a hairline runs from a point on the model to a label at the left or right edge; the point is a small ring,
// the line ends in a small open square. The model shows first, then the lines grow one by one (0.25 s each,
// staggered), then the labels fade in. Lines are 1 px, never glow, and follow their anchor as the model moves.
// Also draws joint circles + "bones" (polylines through projected points) for the motion step.
import * as THREE from 'three';

const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}, parent) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.append(e); return e; };

/**
 * @param host  positioned element over the canvas; the svg and labels are appended to it
 * @returns {{ set(items), bones(chains|null), update(camera, w, h, dt) }}
 *   items: [{ side: 'left'|'right', title, titleZh, value, anchor: () => THREE.Vector3 (world) }]
 *   chains: [[() => Vector3, ...], ...] polylines with a ring on every point
 */
export function createNotes(host) {
  const svg = el('svg', { class: 'notes-svg', 'aria-hidden': 'true' });
  const gBones = el('g', { class: 'notes-bones' }, svg);
  const gLines = el('g', { class: 'notes-lines' }, svg);
  const box = document.createElement('div');
  box.className = 'notes-labels';
  host.append(svg, box);
  const zh = () => document.documentElement.lang.startsWith('zh');
  let items = [], age = 0, chains = null, boneEls = [], boneAge = 0, slotted = false, reorderT = 0, fade = 0, pending = null;
  const v = new THREE.Vector3();

  function set(list) {
    gLines.replaceChildren(); box.replaceChildren();
    items = list.map((it, i) => {
      const g = el('g', {}, gLines);
      const line = el('polyline', { fill: 'none' }, g);
      const ring = el('circle', { r: 3.2 }, g);
      const end = el('rect', { width: 6, height: 6 }, g);
      const lab = document.createElement('div');
      lab.className = 'note-lab ' + it.side;
      lab.innerHTML = `<span class="n">${String(i + 1).padStart(2, '0')}</span><b data-en="${it.value}" data-zt="${it.valueZh || it.value}">${zh() ? (it.valueZh || it.value) : it.value}</b><em data-en="${it.title}" data-zt="${it.titleZh}">${zh() ? it.titleZh : it.title}</em>`;
      box.append(lab);
      return { ...it, g, line, ring, end, lab, y: null, len: 0 };
    });
    age = 0;
    slotted = false;
  }

  function bones(list) {
    gBones.replaceChildren();
    chains = list;
    boneEls = (list || []).map((ch) => ({ line: el('polyline', { fill: 'none' }, gBones), rings: ch.map((_, i) => el('circle', { r: i === 0 ? 3.6 : 2.6 }, gBones)) }));
    boneAge = 0;
  }

  const project = (p, cam, w, h) => { v.copy(p).project(cam); return [(v.x * 0.5 + 0.5) * w, (-v.y * 0.5 + 0.5) * h, v.z < 1]; };

  function update(cam, w, h, dt) {
    age += dt; boneAge += dt;
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    const narrow = w < 720;
    // label columns: left and right margins; labels keep their order by anchor height and keep a minimum gap
    const colX = { left: Math.max(24, w * 0.07), right: Math.min(w - 24, w * 0.93) };
    // pooled sides: the projected candidates, and a pick of the outermost ones (spread apart vertically)
    const pool = {};
    ['left', 'right'].forEach((side) => { const it = items.find((o) => o.side === side && o.pool); if (it) pool[side] = it.pool.map((f) => project(f(), cam, w, h)); });
    const choose = (side) => {
      const C = pool[side], n = items.filter((it) => it.side === side).length, sg = side === 'left' ? 1 : -1, sep = Math.min(90, h * 0.1);
      const order = C.map((_, j) => j).filter((j) => C[j][2]).sort((a, b) => sg * (C[a][0] - C[b][0]));
      const pick = [];
      for (const j of order) {                              // spread apart, but only among the outer ones
        if (pick.length >= n || sg * (C[j][0] - C[order[0]][0]) > 190) break;
        if (pick.every((q) => Math.abs(C[q][1] - C[j][1]) > sep)) pick.push(j);
      }
      while (pick.length < n && pick.length < order.length) {    // the rest: far from the picked ones in height, still outer
        let best = -1, bs = -Infinity;
        for (const j of order) {
          if (pick.includes(j)) continue;
          const dy = pick.length ? Math.min(...pick.map((q) => Math.abs(C[q][1] - C[j][1]))) : 0;
          const sc = Math.min(dy, sep) - 0.5 * sg * (C[j][0] - C[order[0]][0]);
          if (sc > bs) { bs = sc; best = j; }
        }
        pick.push(best);
      }
      return pick.sort((a, b) => C[a][1] - C[b][1]);
    };
    const score = (side, pick) => pick.reduce((s, j) => s + (side === 'left' ? 1 : -1) * pool[side][j][0], 0);
    if (!slotted) Object.keys(pool).forEach((side) => { const pk = choose(side); items.filter((it) => it.side === side).forEach((it, k) => { it.pick = pk[k]; }); });
    const pts = items.map((it) => (it.pool ? pool[it.side][it.pick ?? 0] : project(it.anchor(), cam, w, h)));
    // label slots: fixed, evenly spaced per side, in the order of the anchors when the step began (so the lines rarely
    // cross); the anchors move with the fingers, the labels do not
    if (!slotted && items.length) {
      slotted = true;
      ['left', 'right'].forEach((side) => {
        items.map((it, i) => ({ it, y: pts[i][1] })).filter((o) => o.it.side === side).sort((a, b) => a.y - b.y)
          .forEach((o, k) => { o.it.slot = k; });
      });
      // numbers follow the reading order: left column top to bottom, then the right column
      const order = ['left', 'right'].flatMap((side) => items.filter((it) => it.side === side).sort((a, b) => a.slot - b.slot));
      order.forEach((it, k) => { it.lab.querySelector('.n').textContent = String(k + 1).padStart(2, '0'); });
    }
    // every 1.2 s: if the anchors' vertical order on a side no longer matches the slots, fade the labels, re-slot, fade in
    reorderT += dt;
    if (slotted && reorderT > 1.2) {
      reorderT = 0;
      ['left', 'right'].forEach((side) => {
        if (pool[side]) {                                   // pooled: re-pick when the order breaks or a clearly outer set exists
          const list = items.filter((it) => it.side === side).sort((a, b) => a.slot - b.slot), now = list.map((it) => it.pick);
          const ok = now.every((j, k) => k === 0 || pool[side][now[k - 1]][1] <= pool[side][j][1]);
          const pk = choose(side);
          if (!ok || score(side, now) - score(side, pk) > 15 * pk.length) { fade = 1; pending = pending || {}; list.forEach((it, k) => { pending[items.indexOf(it)] = { slot: k, pick: pk[k] }; }); }
          return;
        }
        const list = items.map((it, i) => ({ it, y: pts[i][1] })).filter((o) => o.it.side === side);
        const want = list.slice().sort((a, b) => a.y - b.y);
        if (want.some((o, k) => o.it.slot !== k)) { fade = 1; pending = pending || {}; want.forEach((o, k) => { pending[items.indexOf(o.it)] = k; }); }
      });
    }
    if (fade > 0) {
      fade -= dt * 4;
      if (fade <= 0.5 && pending) {
        Object.entries(pending).forEach(([i, k]) => { if (typeof k === 'object') { items[i].slot = k.slot; items[i].pick = k.pick; } else items[i].slot = k; });
        pending = null;
        const order = ['left', 'right'].flatMap((side) => items.filter((it) => it.side === side).sort((a, b) => a.slot - b.slot));
        order.forEach((it, k) => { it.lab.querySelector('.n').textContent = String(k + 1).padStart(2, '0'); });
      }
    }
    const fadeA = fade > 0 ? Math.abs(fade - 0.5) * 2 : 1;
    box.style.opacity = fadeA; gLines.style.opacity = fadeA;
    const gap = narrow ? 64 : Math.min(130, h * 0.14);
    ['left', 'right'].forEach((side) => {
      const list = items.filter((it) => it.side === side), n = list.length, top = h * 0.5 - (n - 1) * gap / 2 + h * 0.02;
      list.forEach((it) => { it.y = top + (it.slot ?? 0) * gap; });
    });
    items.forEach((it, i) => {
      const [x0, y0, vis] = pts[i];
      const x1 = colX[it.side], y1 = it.y;
      const lw = it.lw || (it.lw = it.lab.offsetWidth) || 150;               // elbow just past the label's inner edge,
      const xe = x1 + (it.side === 'left' ? 1 : -1) * (lw + 18);              // so the slanted part never crosses its text
      const t = age - 0.45 - i * 0.12;                                          // model first, then line after line
      const k = Math.min(Math.max(t / 0.3, 0), 1);
      const seg1 = Math.hypot(xe - x0, y1 - y0), seg2 = Math.abs(x1 - xe), L = seg1 + seg2;
      it.line.setAttribute('points', `${x0.toFixed(1)},${y0.toFixed(1)} ${xe.toFixed(1)},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`);
      it.line.style.strokeDasharray = `${L.toFixed(1)} ${L.toFixed(1)}`;
      it.line.style.strokeDashoffset = ((1 - k) * L).toFixed(1);
      it.ring.setAttribute('cx', x0.toFixed(1)); it.ring.setAttribute('cy', y0.toFixed(1));
      it.end.setAttribute('x', (x1 - 3).toFixed(1)); it.end.setAttribute('y', (y1 - 3).toFixed(1));
      it.g.style.opacity = vis && t > 0 ? 1 : 0;
      it.end.style.opacity = k >= 1 ? 1 : 0;
      it.lab.style.transform = `translate(${x1.toFixed(1)}px, ${(y1 - 8).toFixed(1)}px) translate(${it.side === 'left' ? '0' : '-100%'}, -100%)`;
      it.lab.classList.toggle('on', vis && k >= 1);
    });
    if (chains) {
      const k = Math.min(Math.max((boneAge - 0.3) / 0.8, 0), 1);
      chains.forEach((ch, c) => {
        const ps = ch.map((f) => project(f(), cam, w, h));
        const kc = Math.min(Math.max(k * 1.6 - c * 0.12, 0), 1);
        boneEls[c].line.setAttribute('points', ps.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' '));
        boneEls[c].line.style.opacity = kc;
        boneEls[c].rings.forEach((r, i) => { r.setAttribute('cx', ps[i][0].toFixed(1)); r.setAttribute('cy', ps[i][1].toFixed(1)); r.style.opacity = kc > i / ch.length ? 1 : 0; });
      });
    }
  }
  return { set, bones, update, svg, box };
}

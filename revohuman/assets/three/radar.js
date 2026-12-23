// The comparison triangle, used as the transition from the hero to the system section.
// The hero's three tags (high-fidelity, scalable, efficient) become its three axes; while the block scrolls
// through the viewport the capture methods are drawn one after another and RevoHuman covers them last.
// Values are the Tech Blog benchmark (750 attempts per method), each axis scaled to the best method;
// precision runs from 25 mm contact error at the centre to exact at the edge. Same values as edge.js.
const AX = [['Task success', '任务成功率'], ['Precision', '接触精度'], ['Demos per hour', '每小时成功示范']];
const SERIES = [                                   // drawn in this order: stage 1, 2, then ours at stage 3
  { k: 'ego', en: 'Ego video · 19.82 mm', zh: '第一视角视频 · 19.82 mm', v: [1, (25 - 19.82) / 25, 1], color: '#8a9099', dash: '1.5 3.5' },
  { k: 'tele', en: 'Teleoperation · 47.1% · 59 / h', zh: '遥操作 · 47.1% · 59 / h', v: [47.1 / 99.6, 1, 59 / 262], color: '#a6adb5', dash: '5 4' },
  { k: 'ours', en: 'RevoHuman · 99.6% · 5.26 mm · 244 / h', zh: 'RevoHuman · 99.6% · 5.26 mm · 244 / h', v: [1, (25 - 5.26) / 25, 244 / 262], color: '#5da1e6', dash: '' },
];
const W = 400, H = 370, cx = 200, cy = 205, R = 122;
const ang = [-90, 30, 150].map((d) => d * Math.PI / 180);
const pt = (i, r) => [cx + Math.cos(ang[i]) * R * r, cy + Math.sin(ang[i]) * R * r];
const poly = (v) => v.map((x, i) => pt(i, x).map((n) => n.toFixed(1)).join(',')).join(' ');

/** @returns {{stage(n: number): void}} n = 0 axes only, 1..2 the other methods one by one, 3 = RevoHuman too */
export function initRadar(box, legend) {
  if (!box) return { stage() {} };
  const zh = () => document.documentElement.lang.startsWith('zh');
  let s = '<defs><linearGradient id="oursFill" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#acd0f4" stop-opacity=".30"/><stop offset="1" stop-color="#1a74bf" stop-opacity=".24"/></linearGradient></defs>';
  [0.25, 0.5, 0.75, 1].forEach((r) => { s += `<polygon class="grid" points="${poly([r, r, r])}" fill="none" stroke="rgba(255,255,255,${r === 1 ? 0.22 : 0.08})"/>`; });
  [0, 1, 2].forEach((i) => {
    const [x, y] = pt(i, 1), [lx, ly] = pt(i, i === 0 ? 1.1 : 1.02);
    s += `<line class="grid" x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" stroke="rgba(255,255,255,.1)"/>`;
    s += `<text class="axis" x="${lx}" y="${ly + (i === 0 ? -6 : 22)}" text-anchor="middle" font-family="Noto Sans SC, Roboto Flex" font-size="20" font-weight="500" fill="#fff" data-en="${AX[i][0]}" data-zt="${AX[i][1]}">${zh() ? AX[i][1] : AX[i][0]}</text>`;
  });
  SERIES.forEach((o) => {
    const ours = o.k === 'ours';
    s += `<polygon class="shape" data-k="${o.k}" points="${poly(o.v)}" fill="${ours ? 'url(#oursFill)' : 'none'}" stroke="${o.color}" stroke-width="${ours ? 2.6 : 1.4}" stroke-dasharray="${o.dash}" stroke-linejoin="round"/>`;
  });
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img">${s}</svg>`;
  const label = () => box.querySelector('svg').setAttribute('aria-label', zh()
    ? '三种采集方式的任务成功率、接触精度和每小时成功示范次数对比'
    : 'Benchmark of three capture methods on task success, contact precision and successful demos per hour');
  label();
  document.addEventListener('rh-lang', label);
  const shapes = Array.from(box.querySelectorAll('.shape'));
  shapes.forEach((p) => {
    p.style.transformBox = 'view-box'; p.style.transformOrigin = `${cx}px ${cy}px`;
    p.style.transform = 'scale(0)'; p.style.opacity = 0;
    p.style.transition = 'transform .9s cubic-bezier(.22,.7,.12,1), opacity .5s';
  });
  if (legend) {
    legend.innerHTML = SERIES.slice().reverse().map((o) => `<span data-k="${o.k}"><i style="border-top-color:${o.color};border-top-style:${o.dash ? (o.dash.startsWith('1') ? 'dotted' : 'dashed') : 'solid'}"></i><em data-en="${o.en}" data-zt="${o.zh}">${zh() ? o.zh : o.en}</em></span>`).join('');
  }
  let cur = -1;
  return {
    stage(n) {
      n = Math.min(Math.max(n | 0, 0), 3);
      if (n === cur) return;
      cur = n;
      shapes.forEach((p, i) => { const on = i < n; p.style.transform = on ? 'scale(1)' : 'scale(0)'; p.style.opacity = on ? 1 : 0; });
      if (legend) legend.querySelectorAll('span').forEach((el) => { el.classList.toggle('on', SERIES.findIndex((o) => o.k === el.dataset.k) < n); });
    },
  };
}

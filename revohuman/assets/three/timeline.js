const ROWS = [
  ['Joints', '关节', 200, 'Hz'],
  ['Touch', '触觉', 215, 'Hz', '≈215 Hz'],
  ['Head and wrist pose', '头部与腕部位姿', 125, 'Hz'],
  ['Ego head unit', 'Ego 头环', 30, 'FPS'],
  ['Wrist camera', '手腕相机', 30, 'FPS'],
];
export async function initTimeline(box) {
  if (!box) return null;
  const tl = { span_ms: 300 };
  const zh = () => document.documentElement.lang.startsWith('zh');
  const rows = ROWS.map(([en, z, hz, unit, shown]) => ({
    en, z, rate: shown || hz + ' ' + unit,
    t: Array.from({ length: Math.ceil(tl.span_ms * hz / 1000) }, (_, i) => i * 1000 / hz),
  }));
  box.innerHTML = rows.map((r) => `<div class="tl-row"><span class="tl-name" data-en="${r.en}" data-zt="${r.z}">${zh() ? r.z : r.en}</span><span class="tl-rate">${r.rate}</span><span class="tl-track">${r.t.map((t) => `<i style="left:${(t / tl.span_ms * 100).toFixed(2)}%"></i>`).join('')}</span></div>`).join('')
    + '<b class="tl-head"></b>';
  const head = box.querySelector('.tl-head'), tracks = Array.from(box.querySelectorAll('.tl-track'));
  const ticks = tracks.map((tr) => Array.from(tr.children));
  const last = rows.map(() => -1);
  let t0 = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    const r = box.getBoundingClientRect();
    if (document.hidden || r.width === 0 || r.bottom < 0 || r.top > innerHeight) return;
    if (!t0) t0 = now;
    const u = ((now - t0) / 9000) % 1, ms = u * tl.span_ms;       // 300 ms of data in 9 s: slowed 30 times
    const track = tracks[0].getBoundingClientRect();
    head.style.transform = `translateX(${(track.left - r.left + u * track.width).toFixed(1)}px)`;
    rows.forEach((row, k) => {
      let best = 0;
      for (let i = 1; i < row.t.length; i++) if (Math.abs(row.t[i] - ms) < Math.abs(row.t[best] - ms)) best = i;
      if (best !== last[k]) { if (last[k] >= 0) ticks[k][last[k]].classList.remove('hit'); ticks[k][best].classList.add('hit'); last[k] = best; }
    });
  }
  requestAnimationFrame(frame);
  return tl;
}

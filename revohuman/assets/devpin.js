// 设备区（11-26 起不钉住）：12-07 起不再自动轮播，默认显示 PTV1，访客点款式切换。
// “完整参数对比”按钮点开在下方展开对比表。
(() => {
  const sec = document.getElementById('device'), dev = document.getElementById('dev'), box = document.getElementById('cmp');
  const btn = document.querySelector('#device .cmp-link');
  if (!sec || !dev || !box || !btn) return;
  const root = document.documentElement, CFG = ['p1', 'ptv1', 'ptve1'], DWELL = 4.5;
  const tabs = Array.from(dev.querySelectorAll('[role="tab"][data-cfg]'));
  let auto = false;                     // 12-07: no automatic tour; PTV1 is shown first and the visitor picks
  let i = -1, t = 0, last = 0;

  const setCfg = (c) => {
    if (dev.dataset.cfg === c) return;
    dev.dataset.cfg = c;
    tabs.forEach((x) => x.setAttribute('aria-selected', x.dataset.cfg === c));
    dev.dispatchEvent(new CustomEvent('cfg', { detail: c }));
  };
  const stop = () => {
    if (!auto) return;
    auto = false;
    root.classList.remove('devauto');
    tabs.forEach((x) => x.style.removeProperty('--k'));
  };
  root.classList.toggle('devauto', auto);

  function tick(now) {
    if (!auto) return;
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    const r = dev.getBoundingClientRect(), on = r.top < innerHeight * 0.75 && r.bottom > innerHeight * 0.25 && !document.hidden;
    if (on) {
      if (i < 0) { i = 0; t = 0; setCfg(CFG[0]); }
      t += dt;
      if (t >= DWELL) { t = 0; i = (i + 1) % CFG.length; setCfg(CFG[i]); }
      tabs.forEach((x) => x.style.setProperty('--k', x.dataset.cfg === CFG[i] ? (t / DWELL).toFixed(3) : 0));
    }
    requestAnimationFrame(tick);
  }
  if (auto) requestAnimationFrame((now) => { last = now; tick(now); });

  // a tab click or a drag on the 3D view hands the device over to the visitor
  window.__devPin = { go() { stop(); return false; } };
  dev.addEventListener('pointerdown', (e) => { if (!e.target.closest('[role="tab"]')) stop(); });

  btn.addEventListener('click', () => {
    box.open = !box.open;
    btn.setAttribute('aria-expanded', box.open ? 'true' : 'false');
    if (box.open) requestAnimationFrame(() => {
      const headerHeight = document.querySelector('header.corp')?.offsetHeight || 0;
      scrollTo({ top: box.getBoundingClientRect().top + scrollY - headerHeight - 16, behavior: 'smooth' });
    });
  });
  box.addEventListener('toggle', () => btn.setAttribute('aria-expanded', box.open ? 'true' : 'false'));
})();

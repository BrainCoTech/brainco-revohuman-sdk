/* RevoHuman 官网 · 页面基础脚本
   中英切换、滚动淡入、视频按需播放、链接提示。3D 部分在 assets/three/ 下，由 main.js 加载。 */
(() => {
  'use strict';
  const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

  /* ---------- 中英切换 ---------- */
  const I18N = $$('[data-zh]');
  I18N.forEach((el) => { el._en = el.innerHTML; });
  const initialLang = document.documentElement.lang.startsWith('zh') ? 'zh' : 'en';
  let LANG = initialLang;
  const attributes = [];
  for (const attr of ['aria-label', 'alt']) {
    $$('main [data-zh-' + attr + ']').forEach(el => attributes.push({
      el, attr, en: el.getAttribute(attr), zh: el.getAttribute('data-zh-' + attr)
    }));
  }
  function setLang(l) {
    LANG = l;
    document.documentElement.lang = l === 'zh' ? 'zh-CN' : 'en';
    document.body.classList.toggle('zh', l === 'zh');
    I18N.forEach((el) => { el.innerHTML = l === 'zh' ? el.dataset.zh : el._en; });
    $$('[data-zt]').forEach((el) => { el.textContent = l === 'zh' ? el.dataset.zt : el.dataset.en; });
    attributes.forEach(({ el, attr, en, zh }) => el.setAttribute(attr, l === 'zh' ? zh : en));
    document.dispatchEvent(new CustomEvent('rh-lang', { detail: l }));
  }


  // 有脚本时才把待淡入的块先藏起来；脚本没跑起来，内容照样可见
  document.documentElement.classList.add('js');

  /* ---------- 按位置判断：该淡入的淡入，进入画面的视频播放、离开画面的暂停 ----------
     不用 IntersectionObserver：部分环境里滚动后不回调，内容会一直透明，直接按位置算更稳 */
  const visible = (el, ratio) => {
    const r = el.getBoundingClientRect(), h = innerHeight;
    const vis = Math.min(r.bottom, h) - Math.max(r.top, 0);
    return r.height > 0 && vis / Math.min(r.height, h) >= ratio;
  };
  const checks = [];
  let ticking = false;
  const runChecks = () => { ticking = false; checks.forEach((fn) => fn()); };
  const schedule = () => { if (!ticking) { ticking = true; setTimeout(runChecks, 60); } };
  addEventListener('scroll', schedule, { passive: true });
  addEventListener('resize', schedule);

  /* ---------- 视频：进入画面才播放，离开就暂停；减少动态效果时只显示封面 ---------- */
  const autoVideos = $$('video[data-auto]');
  autoVideos.forEach((v) => { v.muted = true; v.playsInline = true; if (v.dataset.rate) v.defaultPlaybackRate = v.playbackRate = +v.dataset.rate; });
  checks.push(() => autoVideos.forEach((v) => {
    const on = visible(v, 0.2);
    if (on && !RM && !v.dataset.held && v.paused && !(v.ended && !v.loop)) v.play().catch(() => {});
    else if (!on && !v.paused) v.pause();
  }));
  /* ---------- 文章里的按钮：照 revo2 / revo3 的跳转逻辑 ----------
     联系类按钮直接去公司 /contact 页（写在 href 里）；技术报告、论文、开源数据新标签打开，链接还没定时先提示；
     “对比三款配置”在本页滚到配置区并展开完整对比 */
  let toastTimer = 0;
  const toast = (msg) => {
    let t = $('.toast');
    if (!t) { t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); document.body.append(t); }
    t.textContent = msg; t.classList.add('on');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 2200);
  };
  $$('a[data-todo]').forEach((a) => a.addEventListener('click', (e) => {
    if (a.getAttribute('href') !== '#') return;
    e.preventDefault();
    toast(LANG === 'zh' ? '链接即将开放' : 'Link coming soon');
  }));
  $$('a[href="#configs"]').forEach((a) => a.addEventListener('click', () => { const d = $('#cmp'); if (d) d.open = true; }));

  /* ---------- 滚到哪儿淡入到哪儿，每块只淡入一次 ---------- */
  setLang(LANG);
  checks.push(() => $$('.in:not(.seen)').forEach((el) => { if (el.getBoundingClientRect().top < innerHeight * 0.92) el.classList.add('seen'); }));
  runChecks();
  // 兜底：有的环境不渲染时不派发滚动事件，每 0.6 秒再按位置算一次，保证内容不会一直藏着
  setInterval(() => { if (!document.hidden) runChecks(); }, 600);
})();

// 设备区的“完整参数对比”按钮和对比表由 devpin.js 管（11-26 起：不钉住，自动轮播三款，按钮点开对比表）

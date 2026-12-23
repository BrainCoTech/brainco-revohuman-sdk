// Page-wide starfield behind every section: three depth layers of small points that twinkle, drift very slowly and
// move with the scroll at different speeds (parallax). Plain 2D canvas, so it costs little and needs no WebGL.
// With "reduce motion" it draws one still frame.
(function () {
  var cv = document.getElementById('stars');
  if (!cv || !cv.getContext) return;
  var ctx = cv.getContext('2d');
  var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var LAYERS = [
    { n: 0.00034, r: [0.35, 0.8], a: [0.25, 0.55], par: 0.04, drift: 2 },     // far: many, faint, nearly still
    { n: 0.00012, r: [0.6, 1.2], a: [0.35, 0.8], par: 0.10, drift: 4 },
    { n: 0.000028, r: [1.0, 1.8], a: [0.55, 1.0], par: 0.20, drift: 7 },      // near: few, bright, move most
  ];
  var TINT = ['255,255,255', '214,231,255', '172,208,244', '255,255,255', '93,161,230'];
  var dpr = 1, W = 0, H = 0, stars = [];
  function rand(a, b) { return a + Math.random() * (b - a); }
  function build() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = innerWidth; H = innerHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    stars = [];
    var area = W * H * 1.6;                                   // the field is taller than the screen so parallax can wrap
    LAYERS.forEach(function (L, li) {
      var n = Math.round(area * L.n);
      for (var i = 0; i < n; i++) {
        stars.push({
          x: Math.random() * W, y: Math.random() * H * 1.6, r: rand(L.r[0], L.r[1]), a: rand(L.a[0], L.a[1]),
          tw: rand(0.4, 2.2), ph: Math.random() * 6.28, deep: Math.random() < 0.08 ? rand(0.6, 1) : 0.18,
          c: TINT[(Math.random() * TINT.length) | 0], L: li,
        });
      }
    });
  }
  var t0 = performance.now();
  function draw(now) {
    var t = (now - t0) / 1000, sy = window.scrollY || 0, span = H * 1.6;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    for (var i = 0; i < stars.length; i++) {
      var s = stars[i], L = LAYERS[s.L];
      var y = ((s.y - sy * L.par - t * L.drift) % span + span) % span - span * 0.3;
      if (y < -4 || y > H + 4) continue;
      var x = (s.x + t * L.drift * 0.35) % W;
      var tw = 1 - s.deep + s.deep * (0.5 + 0.5 * Math.sin(t * s.tw + s.ph));   // most stars barely change; a few twinkle hard
      var a = s.a * tw;
      ctx.fillStyle = 'rgba(' + s.c + ',' + a.toFixed(3) + ')';
      ctx.beginPath(); ctx.arc(x, y, s.r, 0, 6.2832); ctx.fill();
      if (s.r > 1.3 && a > 0.75) {                            // the brightest get a faint cross glint
        ctx.fillStyle = 'rgba(' + s.c + ',' + (a * 0.18).toFixed(3) + ')';
        ctx.fillRect(x - s.r * 4, y - 0.4, s.r * 8, 0.8); ctx.fillRect(x - 0.4, y - s.r * 4, 0.8, s.r * 8);
      }
    }
  }
  function loop(now) { if (!document.hidden) draw(now); requestAnimationFrame(loop); }
  build();
  addEventListener('resize', function () { build(); if (still) draw(performance.now()); });
  if (still) { draw(performance.now()); addEventListener('scroll', function () { draw(performance.now()); }, { passive: true }); }
  else requestAnimationFrame(loop);
})();

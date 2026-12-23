// Small synchronized camera movement, rendered from the same four fitted film scenes.
export async function mountFour(fig) {
  const cards = [...fig.querySelectorAll('.rf-four-g > li')];
  if(cards.length!==4)return;
  const images=await Promise.all(cards.map(async(_,i)=>{
    const image=new Image();
    image.src=new URL('../bench/spins/four-'+i+'.webp',import.meta.url).href;
    await image.decode();
    return image;
  }));
  const outs = cards.map((card, k) => {
    const st = document.createElement('div'); st.className = 'rf-3d rf-3d-four' + (k === 2 ? ' vf' : '') + (k === 1 ? ' sim' : '');
    const cv = document.createElement('canvas'); st.append(cv);
    if (k === 2) for (const c of ['tl', 'tr', 'bl', 'br']) { const i = document.createElement('i'); i.className = c; st.append(i); }
    if (k === 1) st.insertAdjacentHTML('beforeend', '<div class="sim-bar"><i></i><i></i><i></i><span>scene · contact model</span></div><div class="sim-side"><span>friction</span><b style="--v:.62"></b><span>stiffness</span><b style="--v:.4"></b><span>damping</span><b style="--v:.3"></b></div><div class="sim-thumb"></div>');
    card.insertBefore(st, card.firstChild);
    return { st, cv, ctx: cv.getContext('2d'), thumb: st.querySelector('.sim-thumb') };
  });
  fig.classList.add('t3d');

  let loop=0,last=-1;
  for(const o of outs){o.cv.width=480;o.cv.height=270;}
  function display(n){
    if(last===n)return;
    last=n;
    outs.forEach(({ctx},i)=>{
      ctx.clearRect(0,0,480,270);
      ctx.drawImage(images[i],n%5*480,Math.floor(n/5)*270,480,270,0,0,480,270);
    });
  }
  display(12);
  if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  function update(t){
    display(Math.round(12+12*Math.sin(t*.00035)));
    loop=requestAnimationFrame(update);
  }
  new IntersectionObserver(([entry])=>{
    cancelAnimationFrame(loop);
    if(entry.isIntersecting)loop=requestAnimationFrame(update);
  }).observe(fig);
}

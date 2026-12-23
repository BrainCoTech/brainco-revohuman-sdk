// Index 0 is always the initial view. The two examples come from different recordings.
const get=(el,selector)=>el.querySelector(selector);
const asset=key=>window.assets?.[key] || key;
const staticOnly=new URLSearchParams(location.search).get('3d')==='0';
export function prepareOverview(fig,choices){
  let page=0,seen=false,loadPad;
  const panels=[...fig.querySelectorAll('.ov-panel')];
  const hint=get(fig,'.br-hint'),video=get(fig,'video');
  const labels=['RevoHuman · right hand','Select a site · right hand','Synchronized views · 30 fps','Share of recording time'];
  function setHint(){
    const live=panels[page].querySelector('canvas:not([hidden])');
    hint.textContent=live?(page?'Select a site · Drag to rotate':'Drag to rotate · 241 tactile sites'):labels[page];
  }
  async function setup(panel,build,ready){
    const canvas=get(panel,'canvas'),reset=get(panel,'.br-reset');
    function fallback(){
      reset.hidden=canvas.hidden=true;
      ready?.(null);
      setHint();
    }
    if(staticOnly)return fallback();
    try {
      const view=panel===panels[0] ?
        await (await import('./spins.js')).makeSpin(canvas,fig.id,fallback) :
        await (await import('./scenes.js')).makeView(canvas,false,fallback,build);
      ready?.(view);
      reset.onclick=view.reset;
      reset.hidden=canvas.hidden=false;
      view.draw();
      setHint();
    }catch(error){console.warn('Overview image used',error);fallback();}
  }
  async function startPad(){
    const panel=panels[1],fields=get(panel,'.ov-fields'),sites=get(panel,'.ov-sites');
    const {contact}=await import('./overview-data.js');
    let finger=0,site,view;
    function select(i){
      site=i;
      const ring=contact.rings[finger],p=ring.points[i];
      [...sites.children].forEach((b,k)=>b.setAttribute('aria-pressed',String(ring.active[k]===i)));
      fields.replaceChildren();
      for(const [label,value] of [['Time',contact.time.toFixed(3)+' s'],['Position · mm',p.p.map(x=>x.toFixed(1)).join('  ')],
        ['Normal',p.n.map(x=>x.toFixed(3)).join('  ')],['Force',p.f.toFixed(1)+' mN']]){
        const line=document.createElement('div'),b=document.createElement('b');
        line.className='ov-line';
        b.textContent=value;
        line.append(label,b);
        fields.append(line);
      }
      get(panel,'.br-poster').src=asset('assets/bench/pads/'+p.site+'.webp');
      view?.reset();
      view?.update({finger,site});
    }
    function choose(i){
      finger=i;
      const ring=contact.rings[i];
      sites.replaceChildren();
      for(const k of ring.active){
        const b=document.createElement('button');
        b.type='button';
        b.textContent=ring.points[k].site;
        b.setAttribute('aria-label','Site '+b.textContent);
        b.onclick=()=>select(k);
        sites.append(b);
      }
      select(ring.active[0]);
    }
    choices(panel,'finger',choose);
    choose(0);
    await setup(panel,async()=> (await import('./overview-scene.js')).buildPad(contact.rings,select),v=>{
      view=v;view?.update({finger,site});
    });
  }
  const play=get(fig,'.ov-controls button'),slider=get(fig,'input'),out=get(fig,'output');
  let seeking=false;
  function display(index){
    slider.value=index;
    slider.style.setProperty('--pos',index/155*100+'%');
    out.textContent=(index/30).toFixed(2)+' s';
    slider.setAttribute('aria-valuetext',out.textContent);
  }
  function tick(){
    if(!seeking)display(Math.min(155,Math.floor(video.currentTime*30)));
    if(!video.paused)requestAnimationFrame(tick);
  }
  function playback(){
    play.textContent=video.paused?(video.ended?'Replay':'Play'):'Pause';
    play.setAttribute('aria-label',play.textContent+' comparison');
  }
  function unavailable(){
    play.disabled=slider.disabled=true;
    if(page===2)hint.textContent='Video unavailable · See original figure below';
  }
  video.addEventListener('error',unavailable);
  video.addEventListener('play',()=>{playback();tick();});
  video.addEventListener('pause',playback);
  video.addEventListener('ended',()=>{display(155);playback();});
  play.onclick=()=>{
    if(video.paused){
      if(+slider.value===155)video.currentTime=0;
      video.play().catch(e=>{if(e.name!=='AbortError')unavailable();});
    }else video.pause();
  };
  slider.oninput=()=>{
    video.pause();
    seeking=true;
    display(+slider.value);
    video.currentTime=(+slider.value+.25)/30;
  };
  video.onseeked=()=>{seeking=false;};
  new IntersectionObserver(([e])=>{if(!e.isIntersecting)video.pause();}).observe(video);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)video.pause();});
  const nav=choices(fig,'part',i=>{
    page=i;
    panels.forEach((panel,k)=>panel.hidden=k!==i);
    if(i===1&&!loadPad)loadPad=startPad().catch(()=>{get(panels[1],'.ov-fields').textContent='Contact detail unavailable. See original figure below.';});
    if(i===2){
      if(!video.getAttribute('src'))video.src=asset(video.dataset.movie);
      video.preload='auto';
    }else video.pause();
    setHint();
    if(i===2&&video.error)unavailable();
  });
  get(fig,'.ov-next').onclick=()=>{nav.children[1].click();nav.children[1].focus({preventScroll:true});
    if(nav.getBoundingClientRect().top<72)fig.scrollIntoView({block:'start',behavior:'instant'});};
  return {mount(){
    if(seen)return;
    seen=true;
    setup(panels[0]);
  }};
}

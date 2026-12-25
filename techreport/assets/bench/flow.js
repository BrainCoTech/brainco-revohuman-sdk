// A single animation loop for the visible figures. All video is silent.
const $=(root,key)=>root.querySelector(key);
const asset=key=>window.assets?.[key]||key;
const enabled=new URLSearchParams(location.search).get('3d')!=='0';
const reduce=matchMedia('(prefers-reduced-motion: reduce)');
const active=new Set(),controllers=new Map();
let raf=0;
function run(now){
  raf=0;
  for(const ctl of active)ctl.tick(now);
  if(active.size)raf=requestAnimationFrame(run);
}
const observer=new IntersectionObserver(entries=>{
  for(const e of entries)controllers.get(e.target).show(e.isIntersecting);
},{threshold:0});

export function attach(fig,setup){
  let visible=false,loaded=false,paused=reduce.matches,clock=0,last=0,client,drag=false;
  const box=$(fig,'.br-interactive');
  const api={asset,paused:()=>paused,playing:()=>visible&&!document.hidden&&!paused&&!drag,
    seek(t){clock=t;last=0;},
    async view(stage,build,rig=false,lost){
      if(!enabled)return null;
      const canvas=$(stage,'canvas');
      function fallback(){canvas.hidden=true;lost?.();}
      try {
        const {makeView}=await import('./scenes.js');
        const view=await makeView(canvas,rig,fallback,build);
        canvas.hidden=false;
        return view;
      }catch(error){fallback();console.warn('Using figure preview',fig.id,error);return null;}
    }
  };
  function refresh(){
    last=0;
    if(!client)return;
    const on=api.playing();
    if(on)active.add(ctl);
    else active.delete(ctl);
    if(on&&!raf)raf=requestAnimationFrame(run);
    client.visibility?.(visible&&!document.hidden);
    client.step?.(clock,0);
  }
  function toggle(){paused=!paused;refresh();}
  const ctl={tick(now){
      if(last&&now-last<1000/31)return;
      const dt=last?Math.min(.15,(now-last)/1000):0;
      last=now;clock+=dt;
      client.step?.(clock,dt);
    },
    show(on){visible=on;refresh();},
    async load(){
      if(loaded)return;
      loaded=true;
      try{client=await setup(fig,api);refresh();}
      catch(error){
        console.warn('Interactive figure unavailable',fig.id,error);
        const results=$(fig,'.br-results');
        if(results){results.hidden=false;box.hidden=true;}
      }
    }};
  controllers.set(fig,ctl);
  observer.observe(fig);
  document.addEventListener('visibilitychange',refresh);
  reduce.addEventListener('change',()=>{paused=reduce.matches;refresh();});
  const timeline=$(box,'input[type=range]:not(.lab-angle)');
  if(timeline&&!fig.classList.contains('lab-figure')){
    timeline.addEventListener('pointerdown',()=>{drag=true;refresh();});
    function finish(){if(drag){drag=false;refresh();}}
    window.addEventListener('pointerup',finish);
    window.addEventListener('pointercancel',finish);
    window.addEventListener('blur',finish);
  }
  let start;
  box.addEventListener('pointerdown',e=>{
    start=null;
    if(e.button||!e.isPrimary||e.target.closest('button,a,input,select,option,.lab-plot'))return;
    if(e.target.matches('canvas')&&fig.matches('#ts-rss,#fig-encoder'))return;
    if(e.target.closest('.one-pad .br-stage'))return;
    start=[e.clientX,e.clientY];
  });
  box.addEventListener('pointerup',e=>{
    if(start&&Math.hypot(e.clientX-start[0],e.clientY-start[1])<5)toggle();
    start=null;
  });
  box.addEventListener('pointercancel',()=>start=null);
  box.addEventListener('keydown',e=>{
    if(e.target.closest('button,input,select,a'))return;
    if(e.key===' '||e.key==='Enter'){e.preventDefault();toggle();}
  });
  box.tabIndex=0;
  box.setAttribute('aria-label','Animation. Press Space to pause or resume.');
  return ctl;
}

export async function grinding(fig,api){
  const label=$(fig,'.grip-site'),value=$(fig,'.grip-force'),time=$(fig,'.grip-time');
  const view=await api.view($(fig,'.br-stage'),async()=>{
    const {buildReplay}=await import('./motion.js');
    return buildReplay('lab',(frame,k,reading)=>{
      label.textContent=(k<33?'Thumb':'Index')+' · '+(k+1);
      value.textContent=reading.toFixed(2);
      time.textContent=(frame/30).toFixed(2)+' s';
    });
  });
  if(!view)$(fig,'.grip-values').hidden=true;
  return {step(t){view?.update({frame:Math.floor(t*30)%240});}};
}

// Use the native playback clock for every camera, 3D pose and measured readout.
function recording(fig,api,seconds,show){
  const video=$(fig,'video'),progress=$(fig,'.flow-range');
  let last=-1;
  function refresh(t){
    const frame=Math.min(seconds*30-1,Math.floor(t*30+1e-4));
    if(frame===last)return;
    last=frame;
    progress.value=t;
    progress.style.setProperty('--progress',100*t/seconds+'%');
    show(frame);
  }
  function visibility(){
    if(api.playing())video.play().catch(()=>{});
    else video.pause();
  }
  video.muted=true;
  video.src=api.asset(video.dataset.reel);
  // Paint the requested reading immediately and commit the last drag position
  // after any outstanding seek has completed, including on WebKit.
  let pending=null;
  function commit(){
    if(pending===null||video.seeking||!video.readyState)return;
    const t=pending;
    pending=null;
    if(Math.abs(video.currentTime-t)>=.005)video.currentTime=t;
  }
  function sync(){refresh(pending??video.currentTime);}
  function ready(){commit();sync();}
  video.addEventListener('seeked',ready);
  video.addEventListener('loadeddata',ready);
  progress.oninput=()=>{
    pending=Math.min(seconds-.02,progress.valueAsNumber);
    refresh(pending);
    commit();
  };
  refresh(0);
  return {visibility,step:sync};
}

export async function dataset(fig,api){
  const rows=[...fig.querySelectorAll('.rss-f8-item')];
  const contact=[...fig.querySelectorAll('.rss-tic-row')];
  const map=$(fig,'.flow-map');
  const ref=$(fig,'.rss-f8-c');
  map.append($(ref,'img').cloneNode(),$(ref,'.rss-cbar').cloneNode(true));
  const data=[4,3,5,6,7,2,0,1].map((k,i)=>{
    const row=contact[[1,4,2,3,0,5,6,7][i]];
    return [$(row,'span').textContent,$(rows[k],'b').textContent,$(row,'b').textContent];
  });
  let current=-1;
  return recording(fig,api,32,frame=>{
    const i=Math.floor(frame/120);
    if(i===current)return;
    current=i;
    const [name,share,touch]=data[i];
    $(fig,'.flow-name').textContent=name;
    $(fig,'.flow-share').textContent=share;
    $(fig,'.flow-contact').textContent=touch;
    $(fig,'.flow-range').setAttribute('aria-valuetext',name);
  });
}

export async function reprojection(fig,api){
  const stage=$(fig,'.br-stage');
  let view,frame=0;
  const clip=recording(fig,api,8,i=>{
    frame=i;
    view?.update({frame});
    $(fig,'.flow-range').setAttribute('aria-valuetext',(frame/30).toFixed(2)+' seconds');
  });
  // Keep a synchronized camera replay even on devices without WebGL.
  const fallback=()=>{stage.hidden=true;$(fig,'.flow-duo').classList.add('cameras-only');};
  api.view(stage,async()=>(await import('./motion.js')).buildReplay('pour'),false,fallback).then(next=>{
    view=next;
    if(!view)fallback();
    else view.update({frame});
  });
  return clip;
}

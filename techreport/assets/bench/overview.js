// A single clock drives all three scenes. The two experiments are independent.
export async function overview(fig,api){
  const get=s=>fig.querySelector(s);
  const scenes=[...fig.querySelectorAll('.one-scene')];
  const slider=get('.one-progress'),label=get('.one-bottom span');
  const movie=get('.one-air video'),stack=get('.one-stack');
  const poster=get('.one-pad .br-poster');
  const context=stack.getContext('2d');
  const start=6.4,replay=15.5,end=20.7;
  const labels=['Wearable','Mortar · contact','Toy airplane'];
  let rows=[],wear,pad,section=-1,current=-1,visible=api.playing(),offset=0,lastFrame=-1;
  let stacked=false,blocked=false;
  function stackFrames(){
    if(!stacked||movie.readyState<2||section!==2)return;
    const frame=Math.floor(movie.currentTime*30);
    if(frame===lastFrame)return;
    lastFrame=frame;
    context.drawImage(movie,0,0,740,520,0,0,740,520);
    context.drawImage(movie,740,0,740,520,0,520,740,520);
    scenes[2].classList.add('stacked');
  }
  const size=new ResizeObserver(()=>{
    stacked=get('.one-frame').clientWidth<=620;
    if(!stacked)scenes[2].classList.remove('stacked');
    lastFrame=-1;
    stackFrames();
  });
  size.observe(get('.one-frame'));
  function sync(force=false){
    if(section!==2){movie.pause();return;}
    if(movie.readyState>0&&(force||(!movie.seeking&&Math.abs(movie.currentTime-offset)>.18))){
      movie.currentTime=offset;
    }
    if(!visible||!api.playing()||blocked)movie.pause();
    else if(movie.paused&&!movie.ended)movie.play().catch(e=>{
      if(e.name!=='AbortError')blocked=true;
    });
    stackFrames();
  }
  movie.onloadedmetadata=()=>sync(true);
  movie.onloadeddata=movie.onseeked=stackFrames;
  movie.src=api.asset('assets/bench/airplane.mp4');
  movie.preload='auto';
  function showSite(i){
    if(!rows.length||current===i)return;
    current=i;
    const {finger,site,point:p}=rows[i];
    get('.one-site').textContent=(finger?'Index':'Thumb')+' · '+p.site;
    get('.one-force b').textContent=p.f.toFixed(1);
    const fields=fig.querySelectorAll('.one-pair b');
    fields[1].textContent=p.p.map(v=>v.toFixed(1)).join('  ');
    fields[2].textContent=p.n.map(v=>v.toFixed(3)).join('  ');
    poster.src=api.asset('assets/bench/pads/'+p.site+'.webp');
    pad?.update({finger,site});
  }
  function step(t,dt,seek=false){
    const p=t%end,k=p<start?0:p<replay?1:2;
    const entering=k!==section;
    if(entering){
      section=k;
      scenes.forEach((s,j)=>s.hidden=k!==j);
      label.textContent=labels[k];
      if(k!==2)movie.pause();
      else blocked=false;
    }
    slider.value=p;
    slider.style.setProperty('--progress',p/end*100+'%');
    if(k===0)wear?.drift(.75*Math.sin(p/start*Math.PI*2)-.1);
    if(k===1){
      showSite(Math.min(6,Math.floor((p-start)*7/(replay-start))));
      pad?.drift(.22*Math.sin((p-start)*1.5));
    }
    if(k===2){
      offset=p-replay;
      sync(entering||seek);
    }
    const desc=k===1?get('.one-site').textContent:labels[k];
    if(slider.getAttribute('aria-valuetext')!==desc)slider.setAttribute('aria-valuetext',desc);
  }
  function jump(t){
    api.seek(t);
    step(t,0,true);
  }
  slider.oninput=()=>jump(slider.valueAsNumber);
  step(0,0);
  // Independent loading keeps the timeline usable without WebGL.
  api.view(get('.one-wear .br-stage'),async()=> (await import('./overview-scene.js')).buildOverview())
    .then(view=>{wear=view;}).catch(error=>console.warn('Wearable preview active',error));
  import('./overview-data.js').then(async({contact})=>{
    rows=contact.rings.flatMap((ring,finger)=>ring.active.map(site=>({finger,site,point:ring.points[site]})));
    get('.one-pair b').textContent=contact.time.toFixed(3)+' s';
    pad=await api.view(get('.one-pad .br-stage'),async()=>{
      const {buildPad}=await import('./overview-scene.js');
      const model=buildPad(contact.rings,site=>{
        const i=rows.findIndex(r=>r.finger===rows[current]?.finger&&r.site===site);
        if(i!==-1)jump(start+(i+.04)*(replay-start)/rows.length);
      });
      model.update(rows[current]||rows[0]);
      return model;
    });
    if(current>=0)pad?.update(rows[current]);
  }).catch(error=>console.warn('Fingertip preview active',error));
  return {step,visibility(on){
    visible=on;
    if(!on)movie.pause();
    else sync(true);
  }};
}

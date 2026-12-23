import {windows, tracking} from './readings.js';

function joint(fig, choices, redraw) {
  const input=fig.querySelector('input'), output=fig.querySelector('output');
  const plot=fig.querySelector('.lab-plot');
  const x=deg=>37+deg*3, y=error=>68-error*280;
  let direction=1;
  function render() {
    const angle=+input.value;
    const all=windows.filter(row=>row[0]===direction);
    const selected=all.filter(row=>row[1]===angle);
    const value=Math.sqrt(all.reduce((sum,row)=>sum+row[4]**2,0)/all.length);
    fig.querySelector('.lab-summary strong').textContent=value.toFixed(4)+'°';
    output.textContent=angle+'°';
    input.setAttribute('aria-valuetext',output.textContent);
    input.style.setProperty('--fill',100*(angle-input.min)/(input.max-input.min)+'%');
    const signs=n=>(n>0?'+':'')+n.toFixed(4)+'°';
    const nodes=[0.2,0.1,0,-0.1,-0.2].map(n=>
      `<path d="M37 ${y(n)}h270" stroke="${n?'#ffffff20':'#ffffff65'}"/><text x="29" y="${y(n)+4}" text-anchor="end">${n}</text>`);
    for(let i=0;i<=90;i+=10)
      nodes.push(`<text x="${x(i)}" y="146" text-anchor="middle">${i}</text>`);
    nodes.push(`<rect x="${x(angle)-9}" width="18" y="5" height="126" rx="5" fill="#ff884c21"/>`);
    for(const [,target,cycle,ref,error] of all) {
      const active=target===angle;
      nodes.push(`<circle cx="${x(ref)}" cy="${y(error)}" r="${active?4:3}" fill="${active?'#ff884c':'#f5f5f7'}" stroke="#131315" stroke-width=".8"><title>Cycle ${cycle} · ${ref.toFixed(3)}° · ${signs(error)}</title></circle>`);
    }
    plot.innerHTML=nodes.join('');
    plot.setAttribute('aria-label','Replay error for '+all.length+' stationary windows, '+(direction?'extension':'flexion'));
    fig.querySelector('.lab-cycles').innerHTML=selected.map(([,target,cycle,ref,e])=>
      `<div title="Reference angle ${ref.toFixed(4)}°"><span>Cycle ${cycle}</span><b>${signs(e)}</b></div>`).join('');
    redraw({angle});
  }
  function setAngle(deg) {
    const old=input.value;
    input.value=String(Math.round(deg/10)*10);
    if(old!==input.value) render();
  }
  choices(fig,'direction',i=>{
    direction=i;
    const angle=input.value;
    input.min=i?0:10;
    input.max=i?80:90;
    input.value=angle;
    render();
  });
  input.addEventListener('input',render);
  plot.addEventListener('click',event=>{
    const p=new DOMPoint(event.clientX,event.clientY).matrixTransform(plot.getScreenCTM().inverse());
    setAngle((p.x-37)/3);
  });
  render();
  return {setAngle};
}

function bar(fig, choices, redraw) {
  const host=fig.querySelector('.lab-devices');
  let motion=0, device=0;
  const buttons=['HV tracker','MQ3 controller','Optical ring'].map((title,i)=>{
    const button=document.createElement('button');
    button.type='button';
    button.innerHTML='<span>'+title+'</span><strong></strong><div class="br-bar"><b></b></div>';
    button.onclick=()=>{device=i;render();};
    host.append(button);
    return button;
  });
  function render() {
    buttons.forEach((button,i)=>{
      const d=tracking[i*2+motion];
      button.setAttribute('aria-pressed',String(i===device));
      button.querySelector('strong').innerHTML=d.rmse.toFixed(2)+'<span> mm</span>';
      button.querySelector('.br-bar b').style.width=(d.rmse/15*100)+'%';
    });
    const d=tracking[device*2+motion];
    fig.querySelector('.lab-trials').textContent=d.trials.length+' trials per device';
    fig.querySelector('.lab-details').innerHTML=[
      ['Trial RMSE range',Math.min(...d.trials).toFixed(2)+'–'+Math.max(...d.trials).toFixed(2)+' mm'],
      ['Position P95',d.p95.toFixed(2)+' mm'],['Orientation RMS',d.angle.toFixed(2)+'°']
    ].map(([label,value])=>`<div><span>${label}</span><b>${value}</b></div>`).join('');
    redraw({device,motion});
  }
  choices(fig,'motion',i=>{ motion=i;render(); });
  render();
  return {};
}

function sync(fig, choices, redraw) {
  // Read the actual report, including the updated head tracker value.
  const events=[...fig.querySelectorAll('.rss-f3-mid svg text')].map(t=>t.textContent.trim())
    .filter(v=>/^\d+\.\d+$/.test(v));
  const table=fig.querySelector('.rss-clk-tbl tbody');
  const groups=['Camera','Tracker pose','Glove'];
  const labels=['Head','Left wrist','Right wrist','Head','Left wrist','Right wrist','Encoders','Left tactile','Right tactile'];
  const streams=fig.querySelector('.lab-streams');
  const demo=fig.querySelector('.lab-demo');
  const caption=fig.querySelector('.lab-event');
  let clock=0, index=0;
  function select(i) {
    index=i;
    streams.querySelectorAll('button').forEach((b,n)=>b.setAttribute('aria-pressed',String(n===index)));
    demo.querySelector('.lab-play span').textContent=i<3?'Pulse LED':'Move board';
    caption.textContent=clock?'Clock mapping · '+(index===6?'both hands':labels[i]):i<3?'LED · camera exposure':'Checkerboard · tracker pose';
    redraw({clock,index});
  }
  function render() {
    const unit=clock?'µs':'ms';
    const limit=clock?600:12;
    const header=document.createElement('div');
    header.className='lab-row lab-head';
    header.innerHTML=`<span>Stream</span><span>${unit}</span><span>P95</span><span>Max</span>`;
    streams.replaceChildren(header);
    for(let i=0;i<(clock?9:6);i++){
      const k=Math.floor(i/3);
      if(i%3===0){
        const label=document.createElement('div');
        label.className='lab-group';
        label.textContent=groups[k];
        streams.append(label);
      }
      const [p,m]=clock?[...table.rows].map(r=>r.cells[i+1].textContent.trim()):events.slice(i*2,i*2+2);
      const button=document.createElement('button');
      button.type='button';
      button.className='lab-row';
      button.setAttribute('aria-label',groups[k]+' '+labels[i]+', P95 '+p+' '+unit+', maximum '+m+' '+unit);
      button.innerHTML=`<span>${labels[i]}</span><i><b style="width:${100*p/limit}%"></b><em style="left:${100*m/limit}%"></em></i><span>${p}</span><span>${m}</span>`;
      button.onclick=()=>select(i);
      streams.append(button);
    }
    demo.classList.toggle('lab-clock',!!clock);
    select(index<6||clock?index:0);
  }
  choices(fig,'clock',i=>{clock=i;render();});
  render();
  return {select};
}

export function prepareLab(fig,choices) {
  let view,state,frame=0;
  const play=fig.querySelector('.lab-play');
  let name;
  const move=fig.id==='tracker-setup';
  const poster=fig.querySelector('.br-poster');
  let staticMode=false;
  // Select only the necessary still if WebGL is off or the renderer was lost.
  function showStill() {
    const {angle,device,motion,index}=state;
    const key=angle!==undefined ? 'joint-'+angle : move ? 'bar-'+device+'-'+motion :
      'sync-'+(index===6?'both':index<6?index%3:index-6);
    const name=({'joint-20':'joint','bar-0-0':'bar','sync-0':'sync'})[key] || 'stills/'+key;
    const path='assets/bench/'+name+'.webp';
    poster.src=window.assets?.[path] || path;
    if (move) poster.alt=['HV tracker','MQ3 controller','Optical ring'][device]+' on the reference bar';
  }
  function stop() {
    cancelAnimationFrame(frame);
    frame=0;
    if (name && play.textContent==='Stop') play.querySelector('span').textContent=name;
    if(staticMode) showStill();
    view?.update(state,0);
  }
  function set(next) {
    state=next;
    stop();
  }
  const setup={'fig-encoder':joint,'tracker-setup':bar,'ts-rss':sync}[fig.id];
  const actions=setup(fig,choices,set);
  if (play) {
    play.onclick=()=>{
      if (frame) return stop();
      const start=performance.now();
      name=play.textContent;
      play.querySelector('span').textContent='Stop';
      function tick(time) {
        const t=Math.max(0,(time-start)/(move?4200:3200));
        if(t>=1 || document.hidden) return stop();
        view.update(state,t);
        frame=requestAnimationFrame(tick);
      }
      frame=requestAnimationFrame(tick);
    };
    new IntersectionObserver(([entry])=>{if (!entry.isIntersecting && frame) stop();}).observe(fig);
  }
  return {actions,bind(next) {
    view=next;
    staticMode=!view;
    if(play) play.hidden=!next;
    stop();
  }};
}

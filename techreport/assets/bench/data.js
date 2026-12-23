const $=(node,s)=>node.querySelector(s);
const pathFor=name=>{
  const key='assets/bench/ch8/'+name+'.webp';
  return window.assets?.[key] || key;
};
function list(fig,selector,names,initial,change) {
  const host=$(fig,selector);
  const buttons=names.map((title,i)=>{
    const b=document.createElement('button');
    b.type='button';
    b.textContent=title;
    b.setAttribute('aria-pressed',String(i===initial));
    b.onclick=()=>{
      buttons.forEach(o=>o.setAttribute('aria-pressed',String(o===b)));
      change(i);
    };
    host.append(b);
    return b;
  });
  change(initial);
}
function photo(dest,src) {
  dest.alt=src.alt;
  dest.src=src.src;
}

function dataset(fig,choices,update) {
  const ref=$(fig,'.rss-f8-c');
  const map=$(fig,'.ds-map');
  map.append($(ref,'img').cloneNode(),$(ref,'.rss-cbar').cloneNode(true));
  function side(i) {
    map.hidden=i!==2;
    $(fig,'.br-hint').hidden=!map.hidden;
    $(fig,'.br-stage').hidden=!map.hidden;
    $(fig,'.ds-note').textContent=i===2?'Share of contact frames · all families':'241 sensors per hand · physical layout';
    update({side:i},i===1?'back':'palm',true);
  }
  choices(fig,'side',side);
  side(0);
  const rows=[...fig.querySelectorAll('.rss-f8-item')];
  const contact=[...fig.querySelectorAll('.rss-tic-row')];
  // The recording-time chart and the contact-time chart have different sort orders.
  const pairs=[4,3,5,6,7,2,0,1].map((index,i)=>[rows[index],contact[[1,4,2,3,0,5,6,7][i]]]);
  const labels=pairs.map(([,row])=>$(row,'span').textContent);
  list(fig,'.ds-families',labels,0,i=>{
    const [time,touch]=pairs[i];
    photo($(fig,'.ds-sample img'),$(time,'img'));
    $(fig,'.ds-sample strong').textContent=labels[i];
    $(fig,'.ds-metrics').innerHTML=[['Recording share',time],['Time in contact',touch]].map(([title,row])=>{
      const value=$(row,'b').textContent;
      return `<div><span>${title}</span><strong>${value}</strong><div class="br-bar"><b style="width:${value}"></b></div></div>`;
    }).join('');
  });
}

function reprojection(fig,choices,update) {
  const input=$(fig,'.ds-scrub input');
  const steps=fig.querySelectorAll('.ds-scrub button');
  const tiles=[...fig.querySelectorAll('[data-cam]')];
  const world=$(fig,'.ds-world');
  let layer=1,sample=3;
  function expand(active) {
    const zoom=active?.getAttribute('aria-pressed')!=='true'&&!!active;
    world.hidden=zoom;
    $(fig,'.br-hint').hidden=zoom;
    tiles.forEach(tile=>{
      const selected=zoom&&active===tile;
      tile.setAttribute('aria-pressed',String(selected));
      tile.hidden=zoom&&!selected;
      tile.title=selected?'Return to 3D':'Enlarge camera view';
      tile.setAttribute('aria-label',tile.title+' · '+$(tile,'span').textContent);
    });
  }
  tiles.forEach(tile=>tile.onclick=()=>expand(tile));
  $(fig,'.ds-views').addEventListener('keydown',e=>{if(e.key==='Escape')expand(null);});
  expand(null);
  function show(index){
    sample=index;
    const time=((4+sample*28)/30).toFixed(2)+' s';
    input.value=sample;
    input.setAttribute('aria-valuetext',time);
    input.style.setProperty('--fill',sample/8*100+'%');
    $(fig,'output').textContent=time;
    steps[0].disabled=sample===0;
    steps[1].disabled=sample===8;
    tiles.forEach((tile,i)=>{
      const overlay=i===0 && !!layer;
      tile.classList.toggle('ds-overlay',overlay);
      if(i===0)$(tile,'span').textContent=overlay?'Head · overlay':'Head camera';
      $(tile,'img').src=pathFor((overlay?'overlay-':'cams-')+sample);
    });
    update({sample,layer},'pour-'+sample+'-'+layer);
  }
  input.oninput=()=>show(+input.value);
  steps[0].onclick=()=>show(Math.max(0,sample-1));
  steps[1].onclick=()=>show(Math.min(8,sample+1));
  choices(fig,'layer',i=>{layer=i;show(sample);});
  show(sample);
}

// Task-level SNR, dB, from the report's snr_family.csv. Independent of the four stills.
const snr=[['All 80 tasks',22.9,37.9],['Screwing & insertion',24.8,37.5],
  ['In-hand reorientation',20.8,38.5],['Grasp & place',22.1,38.5],['Deformable objects',21.3,39.0],
  ['Fine pinching',20.7,36.4],['Tool use',18.1,39.1],['Bimanual coordination',28.1,37.1],['Multi-step',34.4,37.3]];
function referencing(fig,choices,update) {
  const sources=[...fig.querySelectorAll('.rss-f4-col')];
  let example=1,after=0;
  function show(){
    const row=sources[example];
    const records=[...row.querySelectorAll('.rss-f4-hand')];
    photo($(fig,'.ds-rgb'),$(row,'.rgb'));
    photo($(fig,'.ds-signal'),$(records[after],'img'));
    const [start,end]=records.map(item=>parseInt(item.textContent));
    $(fig,'.ds-count').innerHTML=`<strong>${after?end:start}</strong> active sites <span>${start-end} offsets ${after?'removed':'before correction'}</span>`;
    $(fig,'.ds-key span:last-child').hidden=!!after;
    update({example,after},'ref-'+example+'-'+after);
  }
  choices(fig,'reference',i=>{after=i;show();});
  list(fig,'.ds-examples',['No contact','Thumb + index','Thumb + two fingers','Thumb + middle base'],1,i=>{example=i;show();});
  const group=$(fig,'select');
  snr.forEach(([label],i)=>group.add(new Option(label,i)));
  group.onchange=()=>{
    const [,before,now]=snr[group.selectedIndex];
    $(fig,'.ds-gain strong').innerHTML=before.toFixed(1)+' <i>→</i> <b>'+now.toFixed(1)+' dB</b>';
  };
  group.onchange();
}

export function prepareData(fig,choices) {
  let view,state,still,staticView=false;
  const poster=$(fig,'.br-poster');
  function draw(){
    if(staticView) poster.src=pathFor(still);
    view?.update(state);
  }
  const setup={'fig-dataset':dataset,'fig-reproj':reprojection,'fig-snr':referencing}[fig.id];
  setup(fig,choices,(next,name,reset)=>{
    state=next;still=name;
    if(reset)view?.reset();
    draw();
  });
  return {bind(next){
    view=next;staticView=!next;
    draw();
  }};
}

import {prepareLab} from './lab.js';
import {overview} from './overview.js';
import {precision} from './precision.js';
import {snr} from './snr.js';
import {attach,grinding,dataset,reprojection} from './flow.js';
const controllers=new WeakMap();
const select = (root, selector) => root.querySelector(selector);
function choices(root, name, onChange) {
  const group = select(root, '[data-choice="' + name + '"]');
  const buttons = [...group.children];
  buttons.forEach((button, i) => button.addEventListener('click', () => {
    buttons.forEach(b => b.setAttribute('aria-pressed', String(b === button)));
    onChange(i);
  }));
  return group;
}

function reading(method, highlight) {
  const item = document.createElement('div');
  item.className = 'br-reading' + (highlight ? ' br-us' : '');
  item.innerHTML = '<span class="br-method"></span><strong></strong><div class="br-bar"><i><b></b></i></div><small></small>';
  item.firstChild.textContent = method;
  return item;
}

function plot(item, value, unit, start, end, max, fraction = 1, note = '') {
  select(item, 'strong').textContent = value;
  const suffix = document.createElement('span');
  suffix.textContent = unit;
  select(item, 'strong').append(suffix);
  const bar = select(item, '.br-bar i');
  bar.style.marginLeft = 100 * start / max + '%';
  bar.style.width = 100 * (end - start) / max + '%';
  bar.firstChild.style.width = 100 * fraction + '%';
  select(item, 'small').textContent = note;
}

function benchmark(fig, add) {
  const rows = [...fig.querySelector('tbody').rows];
  const times = [...fig.querySelectorAll('.eff-row')].map(row => ({
    total: select(row, '.eff-h').textContent.match(/of\s*([\d.]+)\s*h/)[1],
    recording: select(row, '.eff-h b').textContent,
    percent: select(row, '.eff-p b').textContent
  }));
  const items = ['Egocentric video', 'RevoHuman', 'Teleoperation'].map(add);
  const max = Math.max(...times.map(t => +t.total));
  let level = 0;
  function render(mode) {
    levels.hidden = !!mode;
    select(fig, '.br-time-key').hidden = !mode;
    items.forEach((item, i) => {
      if (mode) {
        const {total, recording, percent} = times[i];
        plot(item, total, 'h', 0, +total, max, percent / 100, recording + ' h recorded');
      } else {
        const number = select(rows[level].cells[i + 1], '.num').textContent.replace('%', '');
        plot(item, number, '%', 0, +number, 100);
      }
    });
  }
  const levels=select(fig,'.bench-level');
  levels.onchange=()=>{level=levels.selectedIndex;render(0);};
  choices(fig, 'mode', render);
  render(0);
}


function chapter5(fig){
  const lab=prepareLab(fig,choices);
  return async (fig,api)=>{
    const view=await api.view(select(fig,'.br-stage'),async()=>{
      const {buildLab}=await import('./lab-scenes.js');
      return buildLab(fig.id,lab.actions);
    },false,()=>lab.bind(null));
    lab.bind(view);
    return lab;
  };
}
function chapter6(fig){
  benchmark(fig,(label,index)=>{
    const item=reading(label,index===1);
    select(fig,'.br-readings').append(item);
    return item;
  });
  return async(fig,api)=>{
    const view=await api.view(select(fig,'.br-stage'));
    return {step(t){view?.drift(.5*Math.sin(.52*t));}};
  };
}
async function targetLayout(fig,api){
  const view=await api.view(select(fig,'.br-stage'),async()=>{
    const {precision}=await import('./scenes.js');
    return precision(true);
  });
  return {step(t){view?.update(null,t);}};
}
const setup={'fig-targets':targetLayout,'fig-overview':overview,'loop':grinding,'fig-utit':precision,
  'fig-dataset':dataset,'fig-reproj':reprojection,'fig-snr':snr};
const reader=document.getElementById('reader');
const near=new IntersectionObserver(entries=>{
  for(const e of entries)if(e.isIntersecting&&!reader.classList.contains('collapsed')){
    near.unobserve(e.target);
    controllers.get(e.target).load();
  }
},{rootMargin:'360px 0px'});
for(const fig of document.querySelectorAll('.br-figure')){
  try {
    const init=setup[fig.id]||(fig.id==='fig-bench75'?chapter6(fig):chapter5(fig));
    const ctl=attach(fig,init);
    const results=select(fig,'.br-results');
    if(results)results.hidden=true;
    select(fig,'.br-interactive').hidden=false;
    controllers.set(fig,ctl);
    near.observe(fig);
  }catch(error){console.warn('Using original figure',fig.id,error);}
}

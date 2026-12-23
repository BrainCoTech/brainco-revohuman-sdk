import {prepareLab} from './lab.js';

import {prepareData} from './data.js';

import {prepareOverview} from './overview.js';
const labs=new WeakMap();
// Chapter 6 views read the report's original, printable tables.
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

function precision(fig, add) {
  const rows = [...fig.querySelector('tbody').rows];
  const items = ['Egocentric video', 'RevoHuman'].map(add);
  const ruler = select(fig, '.br-ruler');
  function render(index) {
    const max = index === 2 ? 50 : 20;
    items.forEach((item, i) => {
      const value = rows[index].cells[i + 1].textContent.trim();
      const range = value.split('–').map(Number);
      plot(item, value, 'mm', range.length === 2 ? range[0] : 0, range.at(-1), max);
    });
    ruler.replaceChildren(...[0, 1, 2, 3, 4].map(i => {
      const tick = document.createElement('span');
      tick.textContent = max * i / 4;
      return tick;
    }));
  }
  choices(fig, 'metric', render);
  render(0);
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
  const levels = choices(fig, 'level', i => { level = i; render(0); });
  choices(fig, 'mode', render);
  render(0);
}

// Load the 3D renderer near the viewport. A loss of WebGL does not affect the data.
const observer = new IntersectionObserver(entries => {
  for (const {target: fig, isIntersecting} of entries) {
    if (!isIntersecting || fig.closest('.collapsed')) continue;
    observer.unobserve(fig);
    fig.dataset.loaded = 'true';
    mount(fig);
  }
}, {rootMargin: '360px 0px'});

async function mount(fig) {
  if(fig.id==='fig-overview')return labs.get(fig).mount();
  const canvas = select(fig, 'canvas');
  const hint = select(fig, '.br-hint');
  const reset = select(fig, '.br-reset');
  const targets = select(fig, '.br-targets');
  const lab=labs.get(fig);
  function fallback() {
    lab?.bind(null);
    canvas.hidden = reset.hidden = true;
    if (targets) targets.hidden = true;
    hint.textContent = 'Static view';
  }
  if (new URLSearchParams(location.search).get('3d') === '0') return fallback();
  try {
    const dataset=fig.classList.contains('ds-figure');
    let view;
    if(fig.classList.contains('lab-figure')){
      const [{makeView},{buildLab}]=await Promise.all([import('./scenes.js'),import('./lab-scenes.js')]);
      view=await makeView(canvas,false,fallback,()=>buildLab(fig.id,lab.actions));
    }else{
      const {makeSpin}=await import('./spins.js');
      view=await makeSpin(canvas,fig.id,fallback);
    }
    lab?.bind(view);
    if (targets) {
      let face = 0, target = 2;
      const points = choices(fig, 'target', i => {
        target = i;
        view.touch(face, target);
      });
      choices(fig, 'face', i => {
        face = i;
        [...points.children].forEach((el, j) => el.textContent = (i ? 'F' : 'T') + (j + 1));
        view.touch(face, target);
      });
      targets.hidden = false;
    }
    reset.onclick = view.reset;
    canvas.hidden = reset.hidden = false;
    hint.textContent = targets ? 'Drag to rotate' : 'Drag to rotate all three hands';
    if(lab) hint.textContent=fig.id==='fig-encoder'?'Drag the linkage to bend · Drag around it to rotate':fig.id==='ts-rss'?'Select a device · Drag to rotate':'Drag to rotate · Illustrative motion';
    if(dataset) hint.textContent=fig.id==='fig-reproj'?'Drag to rotate · Select a camera to enlarge':'Drag to rotate';
    view.draw();
  } catch (e) {
    console.warn('3D figure unavailable', e);
    fallback();
  }
}

for (const fig of document.querySelectorAll('.br-figure')) {
  const results = select(fig, '.br-results');
  const more = select(fig, '.br-more');
  const fill = fig.id === 'fig-utit' ? precision : benchmark;
  if(fig.id==='fig-overview') labs.set(fig,prepareOverview(fig,choices));
  else if(fig.classList.contains('lab-figure')) labs.set(fig,prepareLab(fig,choices));
  else if(fig.classList.contains('ds-figure')) labs.set(fig,prepareData(fig,choices));
  else fill(fig, (label, index) => {
    const item = reading(label, index === 1);
    select(fig, '.br-readings').append(item);
    return item;
  });
  more.onclick = () => {
    results.hidden = !results.hidden;
    more.setAttribute('aria-expanded', String(!results.hidden));
  };
  results.hidden = true;
  select(fig, '.br-interactive').hidden = false;
  observer.observe(fig);
}
const reader = document.getElementById('reader');
new MutationObserver(() => {
  if (!reader.classList.contains('collapsed')) {
    for (const fig of document.querySelectorAll('.br-figure:not([data-loaded])')) {
      observer.unobserve(fig);
      observer.observe(fig);
    }
  }
}).observe(reader, {attributes:true, attributeFilter:['class']});

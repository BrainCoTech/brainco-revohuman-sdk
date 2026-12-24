// Counts and images come from the same four measured pairs in the printable panel.
// The model highlights whole finger regions; it does not imply individual sensor IDs.
export async function snr(fig,api){
  const stage=fig.querySelector('.snr-stage');
  const flow=fig.querySelector('.snr-flow');
  const poster=stage.querySelector('.br-poster');
  const shot=flow.querySelector('.snr-shot img');
  const title=flow.querySelector('.snr-shot strong');
  const numbers=flow.querySelectorAll('.snr-values b');
  const cases=[...fig.querySelectorAll('.br-results .rss-f4-col')].map(row=>({
    img:row.querySelector('img.rgb'),
    label:row.querySelector('.rss-f4-ttl').textContent.trim(),
    counts:[...row.querySelectorAll('.rss-f4-hand')].map(el=>parseInt(el.textContent,10))
  }));
  if(cases.length!==4)throw new Error('Expected four rest-reference examples');
  const view=await api.view(stage,async()=> (await import('./data-scenes.js')).reference());
  let last=-1,mode=-1,lastFade=-1;
  function step(t){
    const example=(Math.floor(t/6)+1)%4;
    const time=t%6;
    const after=Number(time>=3);
    if(example!==last){
      const item=cases[example];
      shot.src=item.img.src;
      shot.alt=item.img.alt;
      title.textContent=item.label;
      numbers.forEach((el,i)=>el.textContent=String(item.counts[i]));
    }
    const changed=example!==last||mode!==after;
    if(changed){
      flow.dataset.phase=after?'after':'before';
      const item=cases[example];
      poster.alt=item.label+', '+item.counts[after]+' active sites '+(after?'after':'before')+' correction';
      poster.src=api.asset('assets/bench/ch8/ref-'+example+'-'+after+'.webp');
      last=example;
      mode=after;
    }
    // Dim the change of pose between filmed examples, keeping counts discrete.
    const edge=t===time?6-time:Math.min(time,6-time);
    if(edge<.24||flow.style.getPropertyValue('--snr-opacity')){
      if(edge<.24)flow.style.setProperty('--snr-opacity',String(.72+edge*1.16));
      else flow.style.removeProperty('--snr-opacity');
    }
    if(view){
      const fade=Math.max(0,Math.min(1,(3-time)*2.6));
      if(changed||fade!==lastFade)view.update({example,after,fade});
      lastFade=fade;
      view.drift(.47*Math.sin(t*Math.PI/6-.48));
    }
  }
  step(0);
  return {step};
}

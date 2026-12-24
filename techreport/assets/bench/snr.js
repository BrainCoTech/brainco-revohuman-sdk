// Each pair comes from one recorded example. The SNR covers all 80 tasks.
export async function snr(fig,api){
  const stage=fig.querySelector('.snr-stage');
  const poster=stage.querySelector('.br-poster');
  const numbers=fig.querySelectorAll('.snr-count b');
  const cases=[...fig.querySelectorAll('.br-results .rss-f4-col')].map(row=>({
    label:row.querySelector('.rss-f4-ttl').textContent.trim(),
    counts:[...row.querySelectorAll('.rss-f4-hand')].map(el=>parseInt(el.textContent,10))
  }));
  const view=await api.view(stage,async()=> (await import('./data-scenes.js')).reference());
  let last=-1,lastStrength=-1;
  function step(t){
    const example=(Math.floor(t/5)+1)%cases.length;
    const time=t%5;
    const changed=example!==last;
    if(changed){
      const {label,counts}=cases[example];
      numbers.forEach((el,i)=>el.textContent=String(counts[i]));
      const alt=label+'. '+counts[0]+' active sites before correction, '+counts[1]+' after.';
      stage.querySelector('canvas').setAttribute('aria-label',alt);
      poster.alt=alt;
      poster.src=api.asset('assets/bench/ch8/pair-'+example+'.webp');
      last=example;
    }
    if(view){
      const strength=.55+.45*Math.min(1,(5-time)/.22,t<.22?1:time/.22);
      if(changed||strength!==lastStrength)view.update({example,strength});
      lastStrength=strength;
      view.drift(.23*Math.sin(t*Math.PI/5-.25));
    }
  }
  step(0);
  return {step};
}

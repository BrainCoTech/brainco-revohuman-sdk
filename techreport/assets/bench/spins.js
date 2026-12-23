// The public report ships rendered views only. One decoded sheet per active figure.
export async function sheet(key){
  const img=new Image();
  img.src=new URL('./spins/'+key+'.webp',import.meta.url).href;
  await img.decode();
  return (ctx,angle,w,h)=>{
    const n=(Math.round(angle*18/Math.PI)%36+36)%36;
    const sw=img.naturalWidth/6,sh=img.naturalHeight/6;
    ctx.drawImage(img,n%6*sw,Math.floor(n/6)*sh,sw,sh,0,0,w,h);
  };
}
export async function makeSpin(canvas,id,fallback){
  const ctx=canvas.getContext('2d'),stage=canvas.parentElement,poster=stage.querySelector('.br-poster');
  const initial={'fig-overview':'overview','fig-bench75':'trio','fig-utit':'target-2',
    'fig-dataset':'atlas','fig-reproj':'pour-3-1','fig-snr':'ref-1-0'};
  const ratio={'fig-overview':510/480,'fig-bench75':760/276,'fig-utit':394/390,
    'fig-dataset':464/326,'fig-reproj':426/330,'fig-snr':384/334}[id];
  let key=initial[id],drawFrame=await sheet(key),angle=0,side=0,drag,face=0;
  function draw(){
    if(!drawFrame||!stage.clientWidth||!stage.clientHeight)return;
    const width=Math.round(Math.min(stage.clientWidth,stage.clientHeight*ratio)*Math.min(devicePixelRatio||1,2));
    if(!width)return;
    if(canvas.width!==width){canvas.width=width;canvas.height=Math.round(width/ratio);}
    ctx.clearRect(0,0,canvas.width,canvas.height);
    drawFrame(ctx,angle+side*Math.PI,canvas.width,canvas.height);
  }
  function reset(){angle=0;draw();}
  async function change(next,still){
    if(next===key)return draw();
    key=next;
    // Fall back to the matching thumbnail while a new measurement is loading.
    if(still)poster.src='assets/bench/ch8/'+still+'.webp';
    drawFrame=null;
    canvas.style.opacity=0;
    poster.style.visibility=still?'visible':'hidden';
    try {
      const frame=await sheet(next);
      if(next!==key)return;
      drawFrame=frame;
      draw();
      canvas.style.opacity='';
      poster.style.visibility='';
    }catch(error){
      if(next!==key)return;
      poster.style.visibility='';
      fallback();
    }
  }
  canvas.style.objectFit='contain';
  canvas.addEventListener('pointerdown',e=>{
    if(!e.isPrimary||e.button!==0)return;
    canvas.setPointerCapture(e.pointerId);
    drag={start:e.clientX,id:e.pointerId,angle};
  });
  canvas.addEventListener('pointermove',e=>{
    if(drag?.id!==e.pointerId)return;
    angle=drag.angle+(e.clientX-drag.start)*(id==='fig-bench75'?1:-1)*5.4/stage.clientWidth;
    draw();
  });
  canvas.addEventListener('lostpointercapture',()=>drag=null);
  canvas.addEventListener('keydown',e=>{
    const step={ArrowLeft:-1,ArrowRight:1,ArrowUp:1,ArrowDown:-1}[e.key];
    if(e.key==='Home')reset();
    else if(step){angle+=step*Math.PI/18;draw();}
    else return;
    e.preventDefault();
  });
  new ResizeObserver(draw).observe(stage);
  return {draw,reset,touch(i,k){
    if(i!==face){angle=0;face=i;}
    change('target-'+(i*5+k));
  },update(state){
    if(id==='fig-dataset'){side=Number(state.side===1);draw();return;}
    const next=id==='fig-snr'?'ref-'+state.example+'-'+state.after:'pour-'+state.sample+'-'+state.layer;
    change(next,next);
  }};
}

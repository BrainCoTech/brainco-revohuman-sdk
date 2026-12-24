import * as T from 'three';
import {v,black,steel,dark,cylinder,mano} from './scenes.js';
import {sites} from './ch8/sites.js';

// Common palm projection. These are finger regions from the four printed
// examples, not inferred sensor IDs or reconstructed grasp poses.
const examples=[
  {contact:[],      offset:[0,6,10]},
  {contact:[0,2],   offset:[2,4,11]},
  {contact:[0,3,6], offset:[2,4]},
  {contact:[0,7],   offset:[5,2]}
];

function spotTexture(){
  const tile=document.createElement('canvas');
  tile.width=tile.height=128;
  const ctx=tile.getContext('2d'),g=ctx.createRadialGradient(64,64,0,64,64,64);
  for(const [r,a] of [[0,1],[.087,1],[.17,.85],[.29,.56],[.48,.21],[.68,.05],[1,0]])
    g.addColorStop(r,'rgba(255,255,255,'+a+')');
  ctx.fillStyle=g;
  ctx.fillRect(0,0,128,128);
  return new T.CanvasTexture(tile);
}

export async function reference(){
  const hand=await mano(new URL('./mano-worn.glb',import.meta.url).href);
  const base=new T.Group();
  hand.add(base);
  base.position.set(.011,.0135,0);
  for(const [r,h,z,m] of [[.035,.029,-.023,black],[.0356,.005,-.01,dark],[.035,.002,-.034,steel]])
    cylinder(base,r,h,z,m).scale.y=.76;
  const pins=sites.flat();
  const dots=new T.InstancedMesh(new T.SphereGeometry(.0011,10,7),
    new T.MeshBasicMaterial({color:0x737780,toneMapped:false}),pins.length);
  pins.forEach((p,i)=>dots.setMatrixAt(i,new T.Matrix4().makeTranslation(...p)));
  hand.add(dots);
  const map=spotTexture();
  const warm=new T.SpriteMaterial({map,color:0xff761b,transparent:true,depthWrite:false,toneMapped:false});
  const cool=warm.clone();
  cool.color.setHex(0xb6e3ff);
  const scene=new T.Group();
  const pair=[hand,hand.clone()].map((model,side)=>{
    // Rotate about each palm's own center to keep the two views aligned.
    const pivot=new T.Group();
    scene.add(pivot);
    model.position.set(.010,-.033,0);
    pivot.add(model);
    const layers=examples.map(({contact,offset})=>{
      const layer=new T.Group();
      model.add(layer);
      function light(i,noise){
        const region=sites[i],c=region.reduce((s,p)=>s.add(v(...p)),v(0,0,0)).divideScalar(region.length);
        c.y=Math.max(...region.map(p=>p[1]))+.002;
        // The index offset sits above the contact patch in the source panel.
        if(i===2)c.z+=noise ? .006 : -.006;
        if(i===0){c.x-=.003;c.z+=.001;}
        const mark=new T.Sprite(noise?cool:warm);
        mark.position.copy(c);
        const d=noise ? .030 : .038;
        mark.scale.set(d,d,1);
        layer.add(mark);
      }
      contact.forEach(i=>light(i,false));
      if(!side)offset.forEach(i=>light(i,true));
      layer.visible=false;
      return layer;
    });
    return {pivot,layers};
  });
  return {scene,center:v(0,0,.083),yaw:0,elevation:.1,
    fit(aspect){
      const span=Math.max(.394,aspect*.268);
      pair[0].pivot.position.x=-span/4;
      pair[1].pivot.position.x=span/4;
      return span;
    },
    update({example,strength}){
      for(const {layers} of pair)layers.forEach((layer,i)=>layer.visible=i===example);
      warm.opacity=strength;
      cool.opacity=strength;
    },
    turn(yaw){for(const {pivot} of pair)pivot.rotation.z=Math.PI+yaw;}
  };
}

import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {v,material,glow,orange,rim,black,steel,rubber,dark,add,cylinder,mano} from './scenes.js';

const tau=Math.PI*2;
const white=material(0xd3d4d8,.35,.33);
const shell=material(0x51545b,.53,.27);
const lens=material(0x101119,.42,.1);
const bronze=material(0xf38a45,.52,.29);
const subtle=glow(0x73777f);
const group=(parent,x=0,y=0,z=0)=>{
  const g=new T.Group();
  g.position.set(x,y,z);parent.add(g);return g;
};
function box(g,x,y,z,a,b,c,m) {
  return add(g,new T.BoxGeometry(a,b,c),m,x,y,z);
}
function disc(g,x,y,z,r,h,m) {
  const obj=cylinder(g,r,h,z,m);
  obj.position.set(x,y,z);
  return obj;
}
function sphere(g,x,y,z,r,m) {
  return add(g,new T.SphereGeometry(r,24,14),m,x,y,z);
}
function ring(g,x,y,z,r,t,m,arc=tau) {
  return add(g,new T.TorusGeometry(r,t,8,96,arc),m,x,y,z);
}
function pipe(g,a,b,r,m) {
  const p=a.clone().lerp(b,.5);
  const o=add(g,new T.CylinderGeometry(r,r,a.distanceTo(b),16),m,...p.toArray());
  o.quaternion.setFromUnitVectors(v(0,1,0),b.clone().sub(a).normalize());
  return o;
}

let assets;
export async function buildLab(id,actions) {
  assets??=new GLTFLoader().loadAsync(new URL('./equipment.glb',import.meta.url).href);
  const {scene:parts}=await assets;
  function part(g,key,m) {
    const geo=parts.getObjectByName(key).geometry;
    if (!geo.attributes.normal) geo.computeVertexNormals();
    return add(g,geo,m,0,0,0);
  }
  return ({'fig-encoder':encoder,'tracker-setup':tracker,'ts-rss':timing})[id](part,actions);
}

function encoder(part,{setAngle}) {
  const scene=new T.Group();
  const moving=group(scene);
  part(scene,'mount',dark);
  for (const key of ['proximal','middle','distal']) part(moving,key,steel);
  for(const x of [.042,.068]) {
    const pin=group(moving,x,-.0011,-.012);
    pin.rotation.x=Math.PI/2;
    disc(pin,0,0,0,.0042,.0009,dark);
    disc(pin,0,0,.00065,.0026,.00065,steel);
    disc(pin,0,0,.001,.0012,.00015,black);
  }
  // The machined reference and the degree scale share the measured hinge axis.
  const axis=group(scene);
  axis.rotation.x=-Math.PI/2;
  disc(axis,0,0,.038,.024,.041,black);
  for(const [z,r,d,m] of [
    [.058,.023,.003,rubber],[.018,.0242,.0026,steel],[.021,.0241,.0012,bronze],
    [.015,.016,.004,shell],[.012,.010,.003,steel],[.005,.0033,.014,steel],
    [-.004,.0036,.003,black],[-.006,.0024,.001,orange]
  ]) disc(axis,0,0,z,r,d,m);
  for(let i=0;i<8;i++){
    const a=i*tau/8;
    disc(axis,.020*Math.cos(a),.020*Math.sin(a),.0165,.00125,.001,black);
  }
  for(let i=0;i<36;i++) {
    const g=group(axis,0,0,.053);
    g.rotation.z=i*tau/36;
    box(g,.024,0,0,.0004,.001,.006,dark);
  }
  // A fixed support and jaw hold only the base; the rest of the linkage is free.
  box(scene,-.031,.015,.004,.032,.005,.020,steel);
  box(scene,-.043,.001,.004,.010,.027,.020,shell);
  box(scene,-.027,-.004,.004,.025,.014,.013,dark);
  box(scene,-.031,-.012,.004,.014,.002,.012,steel);
  for(const x of [-.035,-.027]) disc(axis,x,-.004,-.013,.0017,.0015,black);
  for(const x of [-.026,-.015]) box(scene,x,-.0116,.004,.0006,.0006,.01,black);
  const arc=group(axis,0,0,.003);
  ring(arc,0,0,0,.094,.00022,subtle,Math.PI/2);
  for(let i=0;i<=45;i++){
    const g=group(arc);
    g.rotation.z=i*Math.PI/90;
    const len=i%5 ? .002 : .005;
    box(g,.094-len/2,0,0,len,i%5 ? .00026 : .00056,.0003,i%5 ? subtle : rim);
  }
  const marker=group(arc);
  for(let i=1;i<=16;i++) box(marker,.0055*i,0,-.001,.003,.00046,.00035,bronze);
  sphere(marker,.094,0,0,.0024,orange);
  const arcFinish=glow(0xff884c);
  arcFinish.side=T.DoubleSide;
  const sweep=add(arc,new T.RingGeometry(.0933,.0947,90,1,0,Math.PI/2),arcFinish,0,0,-.0004);
  const ray=new T.Raycaster();
  const model={scene,center:v(.019,.009,-.027),span:.179,elevation:.28,yaw:-.43,
    fit(aspect,yaw,pitch) {
      return Math.max(.172,.155*aspect)+.018*Math.abs(Math.sin(yaw))+.024*Math.abs(Math.sin(pitch));
    },
    update({angle}){
      const rad=angle*Math.PI/180;
      moving.rotation.y=marker.rotation.z=rad;
      sweep.geometry.setDrawRange(0,angle*6);
    },
    grab(point) {
      const normal=v(0,1,0);
      ray.setFromCamera(point,model.camera);
      if(Math.abs(ray.ray.direction.y)<.12) return;
      const plane=new T.Plane(normal,0);
      const p=ray.ray.intersectPlane(plane,v());
      if (!p || p.x<-.006 || p.z>.02 || p.length()>.102) return;
      if(!ray.intersectObject(moving,true).length && p.length()<.084) return;
      return cursor=>{
        ray.setFromCamera(cursor,model.camera);
        const hit=ray.ray.intersectPlane(plane,v());
        if(hit) setAngle(Math.atan2(-hit.z,hit.x)*180/Math.PI);
      };
    }};
  return model;
}

// Conceptual controller and ring adapters match the test photograph.
function controller(g) {
  const handle=group(g);
  handle.rotation.y=.41;
  disc(handle,0,0,.039,.015,.085,white);
  sphere(handle,0,0,.002,.015,white);
  const cap=group(handle,0,0,.082);
  cap.rotation.x=.64;
  sphere(cap,0,0,0,.032,white).scale.set(1,1,.66);
  disc(cap,0,0,.012,.029,.011,black);
  for(const [x,y] of [[.012,-.006],[.008,.01],[-.003,-.015]]){
    disc(cap,x,y,.019,.0045,.004,dark);
    disc(cap,x,y,.021,.0013,.0003,white);
  }
  disc(cap,-.0105,.006,.021,.004,.012,dark);
  disc(cap,-.0105,.006,.027,.009,.004,rubber);
  ring(cap,-.0105,.006,.029,.007,.0006,black);
}
function tracker(part) {
  const scene=new T.Group();
  const bar=group(scene);
  const paths=[];
  // Pivot the bar about its centre. The trajectory is a schematic, never a measured trace.
  const path=(i,t)=>v(.086*Math.sin(t*tau),0,i ? .033*Math.sin(t*tau*2):0);
  for(let i=0;i<2;i++){
    const curve=new T.CatmullRomCurve3(Array.from({length:97},(_,j)=>path(i,j/96)));
    paths.push(add(scene,new T.TubeGeometry(curve,96,.0013,6,false),bronze,0,0,-.072));
  }
  const cursor=sphere(scene,0,0,-.072,.005,orange);
  box(bar,0,0,0,.500,.021,.020,black);
  box(bar,0,-.0106,.004,.482,.0008,.002,shell);
  for(let i=-20;i<=20;i++){
    const len=i%5 ? .003:.007;
    box(bar,i*.01,-.0107,-.009+len/2,.0009,.0006,len,i%5?subtle:rim);
  }
  for(const sign of [-1,1]){
    box(bar,.223*sign,0,0,.025,.027,.026,steel);
    box(bar,.207*sign,0,0,.004,.024,.023,bronze);
    box(bar,.25*sign,0,.009,.049,.043,.009,white);
    disc(bar,.25*sign,0,.017,.019,.009,dark);
    disc(bar,.25*sign,0,.022,.014,.003,steel);
  }
  const markers=group(bar,-.25,0,.025);
  disc(markers,0,0,.004,.022,.01,black);
  for(const p of [v(-.035,0,.025),v(.009,0,.062),v(.033,.026,.024),v(.012,-.036,.013)]){
    pipe(markers,v(0,0,0),p,.0035,dark);
    sphere(markers,...p.toArray(),.0092,white);
  }
  const devices=Array.from({length:3},()=>group(bar,.25,0,.024));
  part(devices[0],'tracker',shell);
  controller(devices[1]);
  const optic=devices[2];
  disc(optic,0,0,.012,.015,.034,rubber);
  const circle=group(optic,0,0,.059);
  circle.rotation.x=Math.PI/2-.3;
  ring(circle,0,0,0,.044,.006,shell);
  ring(circle,0,0,.005,.044,.0012,steel);
  const center=v(0,0,.033);
  return {scene,center,span:.79,elevation:.29,yaw:-.22,
    fit(aspect,yaw,pitch) {
      const lateral=Math.abs(Math.sin(yaw-.22)*Math.sin(.29+pitch));
      return Math.max(.842,aspect*(.274+.66*lateral+.15*Math.abs(Math.sin(pitch))));
    },
    update({motion,device},t){
      devices.forEach((object,i)=>object.visible=i===device);
      paths.forEach((object,i)=>object.visible=i===motion);
      const p=path(motion,t);
      cursor.position.copy(p);cursor.position.z-=.072;
      bar.position.copy(p);
      bar.rotation.z=motion ? .34*Math.sin(t*tau):0;
      bar.rotation.y=motion ? .088*Math.sin(t*tau*2):0;
    }};
}

async function timing(part,{select}) {
  const scene=new T.Group();
  const worn=await mano(new URL('./mano-worn.glb',import.meta.url).href);
  const devices=[group(scene,0,.106,.074)];
  const head=devices[0];
  part(head,'headband',rubber);
  part(head,'visor',lens);
  const hub=part(head,'tracker',shell);
  hub.position.set(0,-.037,.049);
  const plate=group(scene,0,.22,.141);
  plate.rotation.x=-.52;
  box(plate,0,0,0,.243,.009,.191,white);
  for(let j=-3;j<=3;j++)for(let i=-4;i<=4;i++){
    if ((i+j)%2===0) box(plate,.024*i,-.005,.024*j,.024,.001,.024,black);
  }
  const post=box(scene,0,.218,.042,.046,.021,.101,dark);
  box(scene,0,.218,.001,.191,.023,.012,black);
  box(scene,0,.22,-.009,.192,.087,.011,shell);
  const led=group(scene,-.188,.172,.06);
  disc(scene,-.188,.172,.006,.021,.059,rubber);
  led.rotation.x=-.82;
  box(led,0,0,0,.055,.016,.068,black);
  box(led,0,-.009,0,.047,.002,.057,material(0x355068));
  const bulb=glow(0xffb582);
  const pulse=ring(led,0,-.013,0,.034,.0017,glow(0xffb06b));
  pulse.rotation.x=Math.PI/2;
  pulse.material.transparent=true;
  for(let i=-1;i<=1;i++) for(let j=-1;j<=1;j++)
    sphere(led,i*.013,-.012,j*.013,.0048,bulb);
  for(const sign of [-1,1]){
    const device=group(scene,sign*.226,-.126,.07);
    device.rotation.z=sign*.235;
    const hand=sign===1?worn:worn.clone();
    hand.rotation.x=-Math.PI/2;
    hand.scale.x=sign;
    device.add(hand);
    const cuff=group(device,sign*.011,-.027,-.013);
    cuff.rotation.x=-Math.PI/2;
    for (const [z,r,h,m] of [[-.006,.034,.028,black],[.009,.035,.006,rubber],[-.016,.035,.002,steel]]) {
      disc(cuff,0,0,z,r,h,m).scale.y=.805;
    }
    box(cuff,0,-.027,-.004,.049,.014,.034,dark);
    box(cuff,0,-.035,-.006,.039,.002,.022,black);
    box(cuff,0,-.0365,-.006,.012,.001,.002,orange);
    // Mirror the fitted hand and exoskeleton together. Only the wrist camera is added.
    const cam=group(device,sign*.079,.047,.043);
    pipe(cam,v(-sign*.052,0,-.022),v(0,0,0),.004,steel);
    box(cam,0,0,0,.023,.063,.019,rubber);
    box(cam,0,0,.010,.019,.045,.003,black);
    disc(cam,0,.016,.012,.004,.003,steel);
    disc(cam,0,.016,.014,.003,.001,lens);
    disc(cam,0,.032,0,.008,.006,lens).rotation.x=Math.PI/2;
    devices.push(device);
  }
  const indicators=devices.map((device,i)=>{
    const marker=group(device,0,i ? .072:-.055,i?-.081:-.095);
    ring(marker,0,0,0,i ? .130:.136,.002,orange);
    ring(marker,0,0,0,i ? .137:.143,.0005,bronze);
    return marker;
  });
  const ray=new T.Raycaster();
  let index=0;
  const model={scene,center:v(0,.078,.05),span:.784,yaw:0,elevation:1.126,
    fit(aspect,yaw,pitch) {
      return Math.max(.766,.605*aspect)+Math.abs(Math.sin(yaw))*.20+.18*Math.abs(Math.sin(pitch));
    },
    update(state,t){
      index=state.index;
      const active=index===6?[1,2]:[index<6?index%3:index-6];
      indicators.forEach((mark,i)=>mark.visible=active.includes(i));
      // Demonstrate only the event used by the selected stream.
      const phase=state.clock?0:Math.sin(Math.PI*t)**2;
      const progress=index<3?phase:0;
      const shift=index>=3?phase*Math.sin(t*tau):0;
      bulb.color.set(0xff9654).lerp(new T.Color(0xfffaf2),progress);
      pulse.visible=progress>0;
      pulse.material.opacity=progress;
      pulse.scale.setScalar(1+t*1.8);
      plate.position.x=.085*shift;
      plate.rotation.z=.52*shift;
      post.position.x=plate.position.x;
    },
    pick(point) {
      ray.setFromCamera(point,model.camera);
      const hit=ray.intersectObjects(devices,true)[0];
      if(!hit) return;
      let item=hit.object;
      while(item.parent!==scene) item=item.parent;
      const selected=devices.indexOf(item);
      if(selected>=0) select(index>=6 && selected ? selected+6 : selected+(index>=3&&index<6?3:0));
    }};
  return model;
}

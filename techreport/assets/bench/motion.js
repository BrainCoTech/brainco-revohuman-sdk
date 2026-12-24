import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {v,material,glow,black,dark,steel,add,cylinder} from './scenes.js';

const cache=new Map();
function readFile(name){
  const path='assets/bench/flow/'+name+'.bin';
  if(!cache.has(name))cache.set(name,(async()=>{
    const res=await fetch(window.assets?.[path]||path);
    if(!res.ok)throw Error(name+' could not be loaded');
    const buf=await res.arrayBuffer(),size=new DataView(buf).getUint32(0,true);
    const meta=JSON.parse(new TextDecoder().decode(new Uint8Array(buf,4,size)));
    return {...meta,read:([offset,n],type=Float32Array)=>new type(buf,4+size+offset,n)};
  })());
  return cache.get(name);
}
function group(parent){const g=new T.Group();parent.add(g);return g;}
function geometry(points,faces){
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.BufferAttribute(points,3));
  g.setIndex(new T.BufferAttribute(faces,1));
  g.computeVertexNormals();
  return g;
}
function position(obj,poses,index){
  obj.position.fromArray(poses,index*7);
  obj.quaternion.fromArray(poses,index*7+3).normalize();
}
const finishes={alloy:steel,titanium:material(0x878b92,.7,.24),pad:material(0x555961,.15,.44),
  graphite:material(0x363a40,.58,.26),skin:material(0x92969c,.105,.48)};
const amber=glow(0xff883f);
const loader=new GLTFLoader();

async function prop(scene,o,read,lab){
  const node=group(scene),poses=read(o.pose);
  if(o.asset==='prim:disc'){
    cylinder(node,.0625,.006,0,material(0x9c9185,.24,.5));
  }else{
    const url='assets/data/objects/'+o.asset+'.glb';
    const {scene:mesh}=await loader.loadAsync(window.assets?.[url]||url);
    const axes=group(node);
    // Same local axes, center, scale and solved world poses as RevoHuman replay.
    mesh.rotation.x=Math.PI/2;
    mesh.updateMatrixWorld(true);
    mesh.position.sub(new T.Box3().setFromObject(mesh).getCenter(v()));
    const finish=material(o.asset==='pestle'?0xc0b4a1:lab?0x92969c:0xc0b9ae,.17,.46);
    mesh.traverse(m=>{if(m.isMesh){m.material=finish;m.geometry.computeVertexNormals();}});
    axes.add(mesh);
    axes.scale.setScalar(o.scale);
    axes.quaternion.setFromRotationMatrix(new T.Matrix4().set(...o.fix[0],0,...o.fix[1],0,...o.fix[2],0,0,0,0,1));
  }
  return frame=>position(node,poses,frame);
}

export async function buildReplay(name,onContact){
  const [rig,record]=await Promise.all([readFile('rig'),readFile(name)]);
  const lab=name==='lab',scene=new T.Group();
  const props=await Promise.all(record.objects.map(o=>prop(scene,o,record.read,lab)));
  const parts=rig.parts.map(([j,key,p,t])=>[j,geometry(rig.read(p),rig.read(t,Uint16Array)),finishes[key]]);
  const faces=rig.read(rig.faces,Uint16Array);
  const hands=record.hands.map((h,side)=>{
    const {read}=record,root=group(scene),wrist=group(root);
    root.scale.y=side?1:-1;
    for(const [r,height,z,m] of [[.035,.034,-.008,black],[.036,.006,.01,dark],[.035,.002,-.022,steel]])
      cylinder(wrist,r,height,z,m).scale.x=.82;
    const joints=read(h.rig),palm=read(h.palm),cuff=read(h.wrist),signal=read(h.signal,Uint8Array);
    const nodes=Array.from({length:joints.length/record.frames/12},()=>{
      const n=group(root);n.matrixAutoUpdate=false;return n;
    });
    for(const [j,g,m] of parts)add(nodes[j],g,m,0,0,0);
    const keys=read(h.skin,Int16Array),size=keys.length/(cuff.length/3);
    const xyz=new Float32Array(size),skin=geometry(xyz,faces);
    const surface=add(root,skin,finishes.skin,0,0,0);
    surface.frustumCulled=false;
    const [link,local,normal]=rig.sites[side].map((a,i)=>rig.read(a,i?Float32Array:Uint8Array));
    const dots=new T.InstancedMesh(new T.SphereGeometry(1,9,6),amber,241);
    dots.frustumCulled=false;
    root.add(dots);
    const marker=new T.Matrix4(),p=v(),dir=v(),tip=v();
    const arrow=new T.ArrowHelper(v(0,0,1),v(),.031,0xff975a,.007,.005);
    if(lab&&side){
      // Keep the selected point and normal legible when the grip occludes the sensor.
      arrow.traverse(m=>{if(m.material){m.material.depthTest=false;m.material.depthWrite=false;m.renderOrder=6;}});
      const mark=new T.Mesh(new T.SphereGeometry(.004,16,12),glow(0xff8b45));
      mark.material.depthTest=false;mark.renderOrder=7;
      arrow.add(mark);
      root.add(arrow);
    }
    function point(k){
      return p.fromArray(local,k*3).applyMatrix4(nodes[link[k]].matrix);
    }
    return frame=>{
      position(root,palm,frame);
      nodes.forEach((n,i)=>{
        const k=(frame*nodes.length+i)*12;
        n.matrix.set(...joints.subarray(k,k+12),0,0,0,1);
        n.matrixWorldNeedsUpdate=true;
      });
      // The 30 Hz rig and sensors use the exact video frame. Only the fitted skin is interpolated.
      const a=Math.floor(frame/record.step),q=a*size;
      const f=(frame-a*record.step)/Math.min(record.step,record.frames-a*record.step-(lab?0:1));
      for(let i=0;i<size;i++)xyz[i]=(keys[q+i]*(1-f)+keys[q+i+size]*f)*.00001;
      skin.attributes.position.needsUpdate=true;
      skin.computeVertexNormals();
      wrist.position.fromArray(cuff,a*3).lerp(tip.fromArray(cuff,(a+1)*3),f);
      const values=signal.subarray(frame*241,(frame+1)*241);
      let count=0,best=0;
      for(let k=0;k<241;k++){
        if((k<33||(k>=57&&k<78))&&values[k]>values[best])best=k;
        if(values[k]<8)continue;
        const r=.00175+.00175*values[k]/255;
        marker.makeScale(r,r,r).setPosition(point(k));
        dots.setMatrixAt(count++,marker);
      }
      dots.count=count;
      dots.instanceMatrix.needsUpdate=true;
      if(lab&&side){
        arrow.visible=values[best]>=8;
        arrow.position.copy(point(best));
        dir.fromArray(normal,best*3).transformDirection(nodes[link[best]].matrix);
        arrow.setDirection(dir);
        onContact(frame+record.start,best,values[best]*record.units/1000);
      }
    };
  });
  let last=-1;
  return {scene,lightTarget:true,center:lab?v(-.151,.016,.081):v(.59,.08,.035),
    yaw:lab?.99:-Math.PI/2,elevation:lab?.86:.72,
    fit(aspect,yaw,pitch){
      return lab?Math.max(.406,aspect*(.263+.095*Math.abs(Math.sin(yaw))+.09*Math.abs(Math.sin(pitch)))):Math.max(.753,aspect*(.562+.16*Math.abs(Math.sin(yaw))+.08*Math.abs(Math.sin(pitch))));
    },
    update({frame}){
      frame=Math.max(0,Math.min(record.frames-1,frame));
      if(frame===last)return;
      last=frame;
      hands.forEach(play=>play(frame));
      props.forEach(play=>play(frame));
    }};
}

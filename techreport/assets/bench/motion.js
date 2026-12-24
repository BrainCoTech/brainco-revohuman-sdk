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

// The mortar is an octagonal solid with a spherical cavity, in metres.
// Build the rim and inner surface with consistent winding, including the pole.
function mortar(node){
  const half=.025266195,flat=.05634922,mouth=.04513405,depth=.03144237;
  const radius=(mouth*mouth+depth*depth)/(2*depth);
  const count=192;
  function surface(rows,finish){
    const vertices=[],faces=[];
    for(let j=0;j<rows.length;j++){
      const [size,z]=rows[j];
      for(let i=0;i<count;i++){
        const t=i*2*Math.PI/count,c=Math.cos(t),s=Math.sin(t);
        const r=size>0?size:-size/Math.max(Math.abs(c),Math.abs(s),(Math.abs(c)+Math.abs(s))/Math.SQRT2);
        vertices.push(r*c,r*s,z);
        if(!j)continue;
        const p=(j-1)*count+i,q=(j-1)*count+(i+1)%count;
        faces.push(p,q,q+count,p,q+count,p+count);
      }
    }
    const g=geometry(new Float32Array(vertices),new Uint16Array(faces));
    return add(node,g,finish,0,0,0);
  }
  const outer=material(0x73767c,.22,.42);
  outer.flatShading=true;
  surface([[0,-half],[-flat+.001,-half],[-flat,-half+.001],[-flat,half-.00018],[-flat+.00018,half]],outer);
  surface([[-flat+.00018,half],[mouth,half]],material(0x9a9ca1,.18,.4));
  const bowl=[];
  for(let j=56;j>=0;j--){
    const t=Math.asin(mouth/radius)*j/56;
    bowl.push([radius*Math.sin(t),half-depth+radius*(1-Math.cos(t))]);
  }
  const inner=surface(bowl,material(0x787a80,.1,.55));
  const pos=inner.geometry.attributes.position;
  const shades=[];
  for(let i=0;i<pos.count;i++){
    const light=.36+.64*(pos.getZ(i)-half+depth)/depth;
    shades.push(light,light,light);
  }
  inner.geometry.setAttribute('color',new T.Float32BufferAttribute(shades,3));
  inner.material.vertexColors=true;
  // A short local occlusion falloff reveals where the tool touches the bowl.
  const tint=inner.geometry.attributes.color;
  node.userData.shade=(x,y,z)=>{
    for(let i=0;i<pos.count;i++){
      const d2=(pos.getX(i)-x)**2+(pos.getY(i)-y)**2+(pos.getZ(i)-z)**2;
      const tone=shades[i*3]*(1-.87*Math.exp(-Math.max(0,d2-.00765**2)/.00010));
      tint.setXYZ(i,tone,tone,tone);
    }
    tint.needsUpdate=true;
  };
  // A softly fading work surface and a contact shadow beneath the base.
  const texture=document.createElement('canvas');
  texture.width=texture.height=512;
  const ctx=texture.getContext('2d'),fade=ctx.createRadialGradient(256,256,0,256,256,256);
  for(const [r,a] of [[0,1],[.45,1],[.7,.64],[1,0]])fade.addColorStop(r,'rgba(255,255,255,'+a+')');
  ctx.fillStyle=fade;ctx.fillRect(0,0,512,512);
  const plane=new T.MeshStandardMaterial({color:0x303136,roughness:.98,map:new T.CanvasTexture(texture),transparent:true,depthWrite:false});
  const floor=add(node,new T.PlaneGeometry(.49,.49),plane,0,0,-half-.00005);
  floor.receiveShadow=true;
  floor.onBeforeRender=()=>{floor.castShadow=false;};
  const shadow=texture.cloneNode();
  const g=shadow.getContext('2d');
  g.translate(256,256);g.filter='blur(16px)';
  g.fillStyle='#000';g.beginPath();
  for(let i=0;i<8;i++)g.lineTo(171*Math.cos((i+.5)*Math.PI/4),171*Math.sin((i+.5)*Math.PI/4));
  g.closePath();g.fill();
  const ao=add(node,new T.PlaneGeometry(.19,.19),new T.MeshBasicMaterial({map:new T.CanvasTexture(shadow),
    transparent:true,opacity:.88,depthWrite:false}),0,0,-half+.00003);
  ao.renderOrder=2;
}
function pestle(node){
  // Restore the cylindrical grip of the original physical lab model.
  const shaft=new T.CapsuleGeometry(.00765,.0837,28,96);
  const stick=add(node,shaft,material(0xd8c6a8,.08,.42),0,0,0);
  stick.rotation.x=Math.PI/2;
}
// Frame the swept volume rather than chasing each wrist position.
function grindingFrame(record,center,az,el){
  const hull=record.read(record.bounds);
  const x=Math.cos(az),y=Math.sin(az),s=Math.sin(el),c=Math.cos(el);
  let lo=Infinity,hi=-Infinity,bottom=Infinity,top=-Infinity;
  for(let i=0;i<hull.length;i+=3){
    const a=hull[i]*x+hull[i+1]*y;
    const b=(hull[i+1]*x-hull[i]*y)*s+hull[i+2]*c;
    lo=Math.min(lo,a);hi=Math.max(hi,a);
    bottom=Math.min(bottom,b);top=Math.max(top,b);
  }
  const u=(lo+hi)*.5,v=(top+bottom)*.5;
  center.set(x*u-y*s*v,y*u+x*s*v,c*v);
  // Keep the light target at the center of the actual working volume.
  const d=y*c*(-.147)-x*c*.026+s*.06;
  center.x+=y*c*d;
  center.y-=x*c*d;
  center.z+=s*d;
  return [hi-lo,top-bottom];
}

async function prop(scene,o,read,lab){
  const node=group(scene),poses=read(o.pose);
  if(lab){
    if(o.asset==='mortar')mortar(node);else pestle(node);
  }else if(o.asset==='prim:disc'){
    cylinder(node,.0625,.006,0,material(0x9c9185,.24,.5));
  }else{
    const url='assets/data/objects/'+o.asset+'.glb';
    const {scene:mesh}=await loader.loadAsync(window.assets?.[url]||url);
    const axes=group(node);
    // Same local axes, center, scale and solved world poses as RevoHuman replay.
    mesh.rotation.x=Math.PI/2;
    mesh.updateMatrixWorld(true);
    mesh.position.sub(new T.Box3().setFromObject(mesh).getCenter(v()));
    const finish=material(0xc0b9ae,.17,.46);
    mesh.traverse(m=>{if(m.isMesh){m.material=finish;m.geometry.computeVertexNormals();}});
    axes.add(mesh);
    axes.scale.setScalar(o.scale);
    axes.quaternion.setFromRotationMatrix(new T.Matrix4().set(...o.fix[0],0,...o.fix[1],0,...o.fix[2],0,0,0,0,1));
  }
  return frame=>{position(node,poses,frame);return node;};
}

export async function buildReplay(name,onContact){
  const [rig,record]=await Promise.all([readFile('rig'),readFile(name==='lab'?'grinding':name)]);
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
    const nodes=Array.from({length:joints.length/(lab?1:record.frames)/12},()=>{
      const n=group(root);n.matrixAutoUpdate=false;return n;
    });
    const pads=[];
    for(const [j,g,m] of parts){
      const touch=lab&&side&&m===finishes.pad&&(j===21||j===4);
      const part=add(nodes[j],g,touch?m.clone():m,0,0,0);
      if(touch){
        part.material.emissive.setHex(0xe87227);
        pads.push([part.material,j===21?0:57,j===21?33:78]);
      }
    }
    const keys=read(h.skin,Int16Array),size=keys.length/(cuff.length/3);
    const xyz=new Float32Array(size);
    if(lab){
      for(let i=0;i<size;i++)xyz[i]=keys[i]*.00001;
      wrist.position.fromArray(cuff);
      nodes.forEach((n,i)=>n.matrix.set(...joints.subarray(12*i,12*i+12),0,0,0,1));
    }
    const skin=geometry(xyz,faces);
    const surface=add(root,skin,finishes.skin,0,0,0);
    surface.frustumCulled=false;
    if(lab)return frame=>{
      position(root,palm,frame);
      if(!side)return;
      const values=signal.subarray(frame*241,(frame+1)*241);
      let best=0;
      for(const [mat,lo,hi] of pads){
        let peak=lo;
        for(let k=lo+1;k<hi;k++)if(values[k]>values[peak])peak=k;
        mat.emissiveIntensity=.6*Math.sqrt(values[peak]/255);
        if(values[peak]>values[best])best=peak;
      }
      onContact(frame+record.start,best,values[best]*record.units/1000);
    };
    const [link,local]=rig.sites[side].slice(0,2).map((a,i)=>rig.read(a,i?Float32Array:Uint8Array));
    const dots=new T.InstancedMesh(new T.SphereGeometry(1,9,6),amber,241);
    dots.frustumCulled=false;
    root.add(dots);
    const marker=new T.Matrix4(),p=v(),tip=v();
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
      const f=(frame-a*record.step)/Math.min(record.step,record.frames-a*record.step-1);
      for(let i=0;i<size;i++)xyz[i]=(keys[q+i]*(1-f)+keys[q+i+size]*f)*.00001;
      skin.attributes.position.needsUpdate=true;
      skin.computeVertexNormals();
      wrist.position.fromArray(cuff,a*3).lerp(tip.fromArray(cuff,(a+1)*3),f);
      const values=signal.subarray(frame*241,(frame+1)*241);
      let count=0;
      for(let k=0;k<241;k++){
        if(values[k]<8)continue;
        const r=.00175+.00175*values[k]/255;
        marker.makeScale(r,r,r).setPosition(point(k));
        dots.setMatrixAt(count++,marker);
      }
      dots.count=count;
      dots.instanceMatrix.needsUpdate=true;
    };
  });
  let last=-1;
  const center=lab?v(-.147,.026,.06):v(.59,.08,.035);
  return {scene,lightTarget:true,center,
    yaw:lab?3.76:-Math.PI/2,elevation:lab?.405:.72,
    fit(aspect,yaw,pitch){
      if(lab){
        const [width,height]=grindingFrame(record,center,this.yaw+yaw,this.elevation+pitch);
        return Math.max(width*1.15,height*aspect*1.22);
      }
      return Math.max(.753,aspect*(.562+.16*Math.abs(Math.sin(yaw))+.08*Math.abs(Math.sin(pitch))));
    },
    update({frame}){
      frame=Math.max(0,Math.min(record.frames-1,frame));
      if(frame===last)return;
      last=frame;
      hands.forEach(play=>play(frame));
      if(lab){
        const bowl=props[0](frame),tool=props[1](frame);
        const head=v(0,0,-.04185).applyQuaternion(tool.quaternion).add(tool.position)
          .sub(bowl.position).applyQuaternion(bowl.quaternion.clone().invert());
        bowl.userData.shade(head.x,head.y,head.z);
      }else props.forEach(play=>play(frame));
    }};
}

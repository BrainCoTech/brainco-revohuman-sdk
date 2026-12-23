import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {v,material,glow,black,steel,dark,orange,add,cylinder,mano} from './scenes.js';
import {sites,cuffs} from './ch8/sites.js';

const PI=Math.PI;
const group=parent=>{const o=new T.Group();parent.add(o);return o;};
const frost=glow(0xe4e4e7);
const warm=glow(0xff914e);
const dim=glow(0x95989c);
function dots(parent,points,radius,finish) {
  const mesh=new T.InstancedMesh(new T.SphereGeometry(radius,10,7),finish,points.length);
  points.forEach((p,i)=>mesh.setMatrixAt(i,new T.Matrix4().makeTranslation(...p)));
  mesh.instanceMatrix.needsUpdate=true;
  parent.add(mesh);
  return mesh;
}

async function worn() {
  const hand=await mano(new URL('./mano-worn.glb',import.meta.url).href);
  const base=group(hand);
  base.position.set(.011,.0135,0);
  for (const [r,h,z,m] of [[.035,.029,-.023,black],[.0356,.005,-.01,dark],[.035,.002,-.034,steel]])
    cylinder(base,r,h,z,m).scale.y=.76;
  return hand;
}
async function atlas() {
  const scene=new T.Group();
  const first=await worn();
  dots(first,sites.flat(),.00152,warm);
  const hands=[first,first.clone()];
  const pivots=hands.map((hand,i)=>{
    const pivot=group(scene);
    pivot.position.x=i ? .096:-.096;
    hand.scale.x=i?1:-1;
    hand.position.x=i ? .006:-.006;
    pivot.add(hand);return pivot;
  });
  let side=0;
  return {scene,center:v(0,0,.085),yaw:0,elevation:.15,
    fit(aspect){return Math.max(.397,.279*aspect);},
    update(state){side=state.side;},
    turn(yaw){pivots.forEach(p=>p.rotation.z=(side===1?0:PI)+yaw);}};
}

// Finger regions transcribed from the four before/after panels. These are not sensor IDs.
const regions=[
  {hand:1,contact:[],offset:[0,6,10]},
  {hand:-1,contact:[0,2],offset:[2,4,11]},
  {hand:-1,contact:[0,3,6],offset:[2,4]},
  {hand:1,contact:[0,7],offset:[5,2]}
];
async function reference() {
  const scene=new T.Group();
  const pivot=group(scene);
  const hand=await worn();
  pivot.add(hand);
  // Tint the complete region. Only the original panel identifies individual active sites.
  let bands;
  hand.traverse(o=>{if(o.userData.finish==='elastomer')bands=o;});
  const base=bands.material,active=material(0xf47631,.24,.35);
  const mesh=bands.geometry;
  mesh.clearGroups();
  let start=0;
  cuffs.forEach((n,i)=>{mesh.addGroup(start,n,i);start+=n;});
  if(start!==mesh.index.count)throw Error('Unexpected cuff topology');
  const cues=sites.map(cluster=>{
    const points=dots(hand,cluster,.00148,dim);
    const center=cluster.reduce((s,p)=>s.add(v(...p)),v(0,0,0)).divideScalar(cluster.length);
    const halo=add(hand,new T.TorusGeometry(.010,.00115,8,48),frost,center.x,
      Math.max(...cluster.map(p=>p[1]))+.003,center.z);
    halo.rotation.x=PI/2;
    return {points,halo};
  });
  return {scene,center:v(0,0,.085),yaw:0,elevation:.15,span:.29,
    fit(aspect){return Math.max(.232,aspect*.282);},
    update({example,after}) {
      const {hand:sign,contact,offset}=regions[example];
      hand.scale.x=sign;
      bands.material=cuffs.map((_,i)=>contact.includes(i)?active:base);
      cues.forEach(({points,halo},i)=>{
        points.material=contact.includes(i)?frost:dim;
        halo.visible=!after && offset.includes(i);
      });
    },
    turn(yaw){pivot.rotation.z=PI+yaw;}};
}

function applyPose(group,pose) {
  group.position.fromArray(pose);
  group.quaternion.fromArray(pose,3).normalize();
}
async function pour() {
  const scene=new T.Group();
  const url=new URL('./ch8/pour.bin',import.meta.url).href;
  const res=await fetch(url);
  if(!res.ok)throw Error('Cannot load recorded hand poses');
  const buffer=await res.arrayBuffer();
  const size=new DataView(buffer).getUint32(0,true);
  const data=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,4,size)));
  const read=([offset,n],type=Float32Array)=>new type(buffer,4+size+offset,n);
  function geometry(points,triangles) {
    const geo=new T.BufferGeometry();
    geo.setAttribute('position',new T.BufferAttribute(read(points),3));
    geo.setIndex(new T.BufferAttribute(read(triangles,Uint16Array),1));
    geo.computeVertexNormals();
    return geo;
  }
  const finish={alloy:steel,titanium:material(0x878b92,.7,.24),pad:material(0x575d66,.16,.41),
    graphite:material(0x363a40,.58,.25),skin:material(0x92969c,.11,.475)};
  const parts=data.parts.map(([j,key,p,t])=>[j,geometry(p,t),finish[key]]);
  const hands=[0,1].map(side=>{
    const root=group(scene);
    root.scale.y=side?1:-1;
    const wrist=group(root);
    for(const [r,h,z,m] of [[.035,.034,-.008,black],[.036,.006,.01,dark],[.035,.002,-.022,steel]]) {
      cylinder(wrist,r,h,z,m).scale.x=.82;
    }
    const links=parts.map(([j,geo,mat])=>{
      const obj=add(root,geo,mat,0,0,0);
      obj.matrixAutoUpdate=false;
      return {obj,j};
    });
    const skins=data.samples.map(row=>geometry(row.hands[side].skin,data.faces));
    const skin=add(root,skins[0],finish.skin,0,0,0);
    const signals=data.samples.map(row=>{
      const values=read(row.hands[side].signal);
      const points=[];
      for(let i=0;i<values.length;i+=4)points.push([values[i],values[i+1],values[i+2]]);
      return dots(root,points,.0029,orange);
    });
    return (row,i,layer)=>{
      const recorded=row.hands[side];
      applyPose(root,recorded.pose);
      wrist.position.fromArray(recorded.wrist);
      skin.geometry=skins[i];
      const transforms=read(recorded.rig);
      for(const {obj,j} of links){
        obj.matrix.fromArray(transforms,j*16).transpose();
        obj.matrixWorldNeedsUpdate=true;
      }
      signals.forEach((m,n)=>m.visible=!!layer&&n===i);
    };
  });
  const loader=new GLTFLoader();
  const files=[new URL('../data/objects/kettle.glb',import.meta.url).href,
    new URL('../data/objects/mug.glb',import.meta.url).href];
  const props=await Promise.all(files.map(async(file,i)=>{
    const {scene:model}=await loader.loadAsync(file);
    const obj=group(scene),axes=group(obj);
    model.rotation.x=PI/2;
    model.updateMatrixWorld(true);
    model.position.sub(new T.Box3().setFromObject(model).getCenter(v()));
    axes.add(model);
    axes.quaternion.setFromRotationMatrix(new T.Matrix4().set(
      ...data.fix[i][0],0,...data.fix[i][1],0,...data.fix[i][2],0,0,0,0,1));
    return obj;
  }));
  const saucer=group(scene);
  cylinder(saucer,.0625,.006,0,material(0xb5aea1,.22,.62));
  props.push(saucer);
  return {scene,lightTarget:true,center:v(.6,.101,.002),yaw:-PI/2,elevation:.88,
    fit(aspect,yaw,pitch){return Math.max(.736,aspect*(.496+.2*Math.abs(Math.sin(yaw))+.09*Math.abs(Math.sin(pitch))));},
    update({sample,layer}){
      const row=data.samples[sample];
      hands.forEach(show=>show(row,sample,layer));
      props.forEach((obj,i)=>applyPose(obj,row.objects[i]));
    }};
}

export function buildDataScene(id) {
  return ({'fig-dataset':atlas,'fig-reproj':pour,'fig-snr':reference})[id]();
}

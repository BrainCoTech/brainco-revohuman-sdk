import * as T from 'three';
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
// Finger regions transcribed from the four before/after panels. These are not sensor IDs.
const regions=[
  {hand:1,contact:[],offset:[0,6,10]},
  {hand:-1,contact:[0,2],offset:[2,4,11]},
  {hand:-1,contact:[0,3,6],offset:[2,4]},
  {hand:1,contact:[0,7],offset:[5,2]}
];
export async function reference() {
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
    update({example,after,fade=1}) {
      const {hand:sign,contact,offset}=regions[example];
      hand.scale.x=sign;
      bands.material=cuffs.map((_,i)=>contact.includes(i)?active:base);
      cues.forEach(({points,halo},i)=>{
        points.material=contact.includes(i)?frost:dim;
        halo.visible=!after && offset.includes(i);
        halo.scale.setScalar(.04+.96*fade);
      });
    },
    turn(yaw){pivot.rotation.z=PI+yaw;}};
}

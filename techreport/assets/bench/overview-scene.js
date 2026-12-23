import * as T from 'three';
import {v,material,glow,add} from './scenes.js';

// Keep the selected surface normal in view and preserve the local ring geometry.
export function buildPad(rings,onPick){
  const scene=new T.Group(),ray=new T.Raycaster();
  const idle=material(0x888e95,.54,.35),live=glow(0xff8b43),lit=glow(0xffe6cc);
  const dot=new T.SphereGeometry(.00085,20,14);
  const pointer=new T.ArrowHelper(v(0,0,1),v(),.009,0xff884c,.0023,.0021);
  const halo=new T.Mesh(new T.TorusGeometry(.0015,.00018,10,48),live);
  const groups=rings.map(ring=>{
    const pivot=new T.Group(),root=new T.Group(),geo=new T.BufferGeometry();
    geo.setAttribute('position',new T.Float32BufferAttribute(ring.vertices,3));
    geo.setIndex(ring.faces);
    geo.computeVertexNormals();
    const shell=add(root,geo,material(0x525860,.32,.41),0,0,0);
    shell.material.side=T.DoubleSide;
    const markers=ring.points.map(p=>add(root,dot,idle,...p.local));
    const center=new T.Box3().setFromObject(root).getCenter(v());
    root.position.copy(center.negate());
    pivot.add(root);
    scene.add(pivot);
    return {root,pivot,shell,markers};
  });
  let shown,ring;
  const model={scene,center:v(0,0,0),yaw:0,elevation:.1,
    fit(aspect){return Math.max(.047,aspect*.041);},
    update({finger,site}){
      ring=rings[finger];
      shown=groups[finger];
      groups.forEach(g=>g.pivot.visible=g===shown);
      const point=ring.points[site],axis=v(...ring.axis.slice(3)).normalize();
      const normal=v(...point.normal).normalize();
      const back=normal.clone().projectOnPlane(axis).normalize().negate();
      const right=v().crossVectors(back,axis);
      shown.pivot.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(right,back,axis).transpose());
      shown.pivot.rotateOnWorldAxis(v(0,0,1),-.60);
      shown.pivot.rotateOnWorldAxis(v(0,1,0),-.30);
      shown.root.add(pointer,halo);
      halo.position.fromArray(point.local);
      halo.quaternion.setFromUnitVectors(v(0,0,1),normal);
      pointer.position.copy(halo.position);
      pointer.setDirection(normal);
      shown.markers.forEach((d,i)=>{
        d.material=site===i?lit:ring.active.includes(i)?live:idle;
        d.scale.setScalar(ring.active.includes(i)?1.23:.87);
      });
    },
    pick(p){
      ray.setFromCamera(p,model.camera);
      const hit=ray.intersectObjects([shown.shell,...shown.markers],false)[0];
      const i=shown.markers.indexOf(hit?.object);
      if(ring.active.includes(i))onPick(i);
    }};
  return model;
}

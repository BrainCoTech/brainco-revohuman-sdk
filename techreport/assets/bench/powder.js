import * as T from 'three';

// Reconstruct the tool path in the mortar frame. All powder calculations use mm.
// The bed is a visual simulation, independent of the recorded touch channels.
function strokes(record,level,halfLength){
  const [cup,rod]=record.objects.map(o=>record.read(o.pose));
  const q=new T.Quaternion(),inv=new T.Quaternion();
  const head=new T.Vector3(),axis=new T.Vector3(),origin=new T.Vector3();
  const path=[];
  for(let f=0;f<record.frames;f++){
    const k=f*7;
    inv.fromArray(cup,k+3).normalize().invert();
    q.fromArray(rod,k+3).normalize().premultiply(inv);
    axis.set(0,0,1).applyQuaternion(q);
    head.fromArray(rod,k).sub(origin.fromArray(cup,k)).applyQuaternion(inv)
      .multiplyScalar(1000).addScaledVector(axis,-halfLength*1000);
    // Intersect the handle axis with the powder, stopping at its rounded end.
    const p=head.clone().addScaledVector(axis,Math.max(0,(level-head.z)/axis.z));
    path.push({x:p.x,y:p.y,head:head.clone(),axis:axis.clone()});
  }
  path.forEach((p,i)=>{
    const prev=path[(i+path.length-1)%path.length];
    const dx=p.x-prev.x,dy=p.y-prev.y;
    const len=Math.hypot(dx,dy);
    p.vx=dx/(len+.25);p.vy=dy/(len+.25);
    p.speed=Math.min(1,len/3);
  });
  return path;
}

export function addPowder(node,record,{radius,half,depth,shade},{halfLength,tipRadius}){
  const level=14,steps=44,n=2*steps+1,count=n*n;
  const path=strokes(record,level,halfLength);
  const floor=new Float32Array(count),rest=new Float32Array(count);
  const cut=new Float32Array(count),bank=new Float32Array(count);
  const colors=new Float32Array(3*count),grain=new Float32Array(count);
  const powder=new T.PlaneGeometry(steps*.002,steps*.002,n-1,n-1);
  const pos=powder.attributes.position;
  const shift=new Float32Array(2*count);
  let seed=4103;
  function rand(){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    return seed/4294967296;
  }
  const crumbs=[];
  for(let i=0;i<count;i++){
    const x=i%n-steps,y=steps-Math.floor(i/n),r2=x*x+y*y;
    const wall=(half-depth+radius)*1000-Math.sqrt(Math.max(0,(radius*1000)**2-r2));
    floor[i]=wall;
    // Irregular loose patches and a taper where the pile meets the concave wall.
    rest[i]=level+1.35*Math.sin(.145*x+.05*y)*Math.cos(.16*y)
      +.47*Math.sin(.44*x+.25*y)*Math.cos(.54*y-.17*x)
      +.4*(rand()-.5)-.00165*r2;
    grain[i]=.66+.67*rand();
    if(r2<38*38&&rand()<.155){
      crumbs.push({i,r:.28+.85*rand()**3,rotation:new T.Quaternion()
        .setFromEuler(new T.Euler(6*rand(),6*rand(),6*rand()))});
    }
  }
  // The square grid extends beyond the octagonal shell at its corners.
  // Keep only triangles inside the circular opening, including a margin under the wall.
  const indices=powder.index.array,disc=[];
  const inside=i=>(i%n-steps)**2+(steps-Math.floor(i/n))**2<=steps*steps;
  for(let i=0;i<indices.length;i+=3){
    const a=indices[i],b=indices[i+1],c=indices[i+2];
    if(inside(a)&&inside(b)&&inside(c))disc.push(a,b,c);
  }
  powder.setIndex(disc);
  powder.setAttribute('color',new T.BufferAttribute(colors,3));
  const sand=new T.Mesh(powder,new T.MeshStandardMaterial({
    color:0xf97010,vertexColors:true,roughness:1,metalness:0
  }));
  sand.name='Orange powder';
  sand.frustumCulled=false;
  node.add(sand);
  const bits=new T.InstancedMesh(new T.IcosahedronGeometry(1,0),
    new T.MeshStandardMaterial({roughness:1,flatShading:true}),crumbs.length);
  bits.name='Loose grains';
  bits.frustumCulled=false;
  node.add(bits);
  const col=new T.Color(),matrix=new T.Matrix4(),at=new T.Vector3(),scale=new T.Vector3();

  crumbs.forEach(({i},k)=>{
    bits.setColorAt(k,col.setHex(i%3===0?0xff9c35:0xeb6310).multiplyScalar(grain[i]));
  });

  // Finite stroke history makes the trail invariant to seeking, dropped frames
  // and the loop boundary. A groove fills from the sides as the pestle moves on.
  function update(frame){
    cut.fill(0);bank.fill(0);shift.fill(0);
    for(let age=0;age<24;age++){
      const p=path[(frame+path.length-age)%path.length];
      const weight=(1-age/24)**2;
      const x0=Math.max(0,Math.floor(steps+p.x)-20),x1=Math.min(n-1,x0+41);
      const y0=Math.max(0,Math.floor(steps-p.y)-20),y1=Math.min(n-1,y0+41);
      for(let j=y0;j<=y1;j++){
        const dy=steps-j-p.y;
        for(let k=x0;k<=x1;k++){
          const i=j*n+k,dx=k-steps-p.x;
          if(floor[i]>23)continue;
          const projected=dx*p.axis.x+dy*p.axis.y;
          const d2=dx*dx+dy*dy-projected*projected;
          if(d2>360)continue;
          const d=Math.sqrt(d2),toward=(dx*p.vx+dy*p.vy)/(d+1);
          const track=weight*Math.max(0,1-d2/144);
          cut[i]=Math.max(cut[i],track);
          const ridge=weight*Math.max(0,1-((d-11.6)/6.8)**2)**2;
          const pressure=ridge*(1+.7*p.speed*toward);
          if(pressure>bank[i]){
            bank[i]=pressure;
            shift[2*i]=pressure*(.14*dx+.9*p.vx);
            shift[2*i+1]=pressure*(.14*dy+.9*p.vy);
          }
        }
      }
    }
    let removed=0,capacity=0;
    for(let i=0;i<count;i++){
      const h=Math.max(0,rest[i]-floor[i]);
      bank[i]*=Math.min(1,h*.3)*(1-cut[i])**2;
      removed+=Math.min(h,cut[i]*9);
      capacity+=bank[i];
    }
    const gain=Math.min(6,removed/Math.max(1,capacity));
    const {head,axis}=path[frame];
    shade(head.x*.001,head.y*.001,head.z*.001);
    for(let i=0;i<count;i++){
      const x=i%n-steps,y=steps-Math.floor(i/n);
      const loose=bank[i]*gain;
      const z=Math.min(half*1000-1.5,rest[i]-9*cut[i]+loose);
      pos.setZ(i,z*.001);
      const dx=x-head.x,dy=y-head.y,dz=z-head.z;
      const along=Math.max(0,dx*axis.x+dy*axis.y+dz*axis.z);
      const d=Math.sqrt(Math.max(0,dx*dx+dy*dy+dz*dz-along*along));
      const contact=1-.68*Math.max(0,1-Math.abs(d-tipRadius*1000)/6);
      const intensity=grain[i]*contact*(1-.38*cut[i]+.055*loose);
      colors[3*i]=colors[3*i+1]=colors[3*i+2]=intensity;
    }
    pos.needsUpdate=true;
    powder.attributes.color.needsUpdate=true;
    powder.computeVertexNormals();

    // The larger crumbs slide with the advancing ridge, then settle or become
    // buried in the compressed track. Keep them below the lip and on the bed.
    for(let k=0;k<crumbs.length;k++){
      const {i,r,rotation}=crumbs[k];
      const x=i%n+shift[2*i],y=Math.floor(i/n)-shift[2*i+1];
      const ix=Math.floor(x),iy=Math.floor(y),j=iy*n+ix,u=x-ix,v=y-iy;
      const z=(1-v)*((1-u)*pos.getZ(j)+u*pos.getZ(j+1))
        +v*((1-u)*pos.getZ(j+n)+u*pos.getZ(j+n+1));
      const size=.001*r*Math.max(0,1-cut[i]*1.6)*Math.min(1,Math.max(0,(1000*z-floor[j]-r)/2));
      at.set((x-steps)*.001,(steps-y)*.001,z);
      scale.set(1.12*size,.83*size,.8*size);
      bits.setMatrixAt(k,matrix.compose(at,rotation,scale));
    }
    bits.instanceMatrix.needsUpdate=true;
  }
  return update;
}

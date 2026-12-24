import * as T from 'three';
import {bareHand} from '../three/skin.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/RoomEnvironment.js';

const v = (...p) => new T.Vector3(...p);
const Z = v(0, 0, 1);
const material = (color, metalness = .35, roughness = .38) =>
  new T.MeshStandardMaterial({color, metalness, roughness});
const glow = color => new T.MeshBasicMaterial({color});
const orange = glow(0xff843d), rim = glow(0xc3c4c7);
const black = material(0x28292c, .58, .32);
const steel = material(0xb5b9bf, .65, .29);
const rubber = material(0x44454a, .12, .63);
const dark = material(0x414248, .5, .39);
// Fixed, fitted film surfaces. Never substitute a browser hand if a file is unavailable.
const finishes = {
  MANO: material(0x92969c,.11,.475),
  alloy: material(0xbfc3ca,.73,.249),
  titanium: material(0x878b92,.72,.24),
  graphite: material(0x363a40,.58,.25),
  elastomer: material(0x575d66,.16,.41),
  wrist: material(0x292a2d,.12,.58),
};

function add(parent, geometry, mat, x, y, z) {
  const obj = new T.Mesh(geometry, mat);
  obj.position.set(x,y,z);
  parent.add(obj);
  return obj;
}
function cylinder(parent, radius, height, z, mat) {
  const obj = add(parent, new T.CylinderGeometry(radius,radius,height,96),mat,0,0,z);
  obj.rotation.x = Math.PI / 2;
  return obj;
}

// Station dimensions and metallic accents follow the three original film plinths.
function plinth(parent, x, accent) {
  const stand = new T.Group();
  stand.position.x = x;
  parent.add(stand);
  cylinder(stand, .093, .0196, -.0243, black);
  cylinder(stand, .0911, .003, -.0137, accent);
  cylinder(stand, .0932, .011, -.0071, dark);
  cylinder(stand, .0864, .0028, -.0017, black);
  add(stand,new T.TorusGeometry(.0813,.00072,8,96),accent,0,0,0);
  cylinder(stand, .0443, .023, .0108, black);
  cylinder(stand, .0401, .0023, .0212, dark);
}

async function mano(url, bare = false) {
  const {scene} = await new GLTFLoader().loadAsync(url);
  scene.traverse(o => {
    if (!o.isMesh) return;
    o.geometry.computeVertexNormals();
    o.userData.finish=o.material.name;
    o.material = bare ? bareHand() : finishes[o.material.name];
  });
  return scene;
}

async function collection() {
  const [bare, worn, {scene:robot}] = await Promise.all([
    mano(new URL('./mano-bare.glb',import.meta.url).href,true),
    mano(new URL('./mano-worn.glb',import.meta.url).href),
    new GLTFLoader().loadAsync(new URL('./revo3-open.glb',import.meta.url).href),
  ]);
  const shell = material(0xbabcc3,.55,.28);
  robot.traverse(o => {
    if (!o.isMesh) return;
    const name = o.material.name;
    o.material = name.includes('Tangerine') ? orange : name.includes('Carbon') ? rubber :
      name.includes('aluminium') ? steel : shell;
  });
  const scene = new T.Group();
  const turns = [];
  for (let i=0; i<3; ++i) {
    const x = (i-1)*.282;
    const turn = new T.Group();
    plinth(scene, x, i===1 ? orange : rim);
    turn.position.x = x;
    turns.push(turn);
    scene.add(turn);
    if (i===2) {
      robot.position.set(.009, -.009, .005);
      turn.add(robot);
      continue;
    }
    turn.add(i === 0 ? bare : worn);
  }
  return {scene,span:.846, center:v(0,0,.098), elevation:.205, yaw:0,
    turn(angle) { turns.forEach(obj=>obj.rotation.z=angle); }};
}

function fixture(scene) {
  // Coordinates in metres. UTIT report, section 3.1. T3 is the origin.
  // Left-hand order; X points to the back, Y to the left in the test frame.
  const half=.049025;
  const box = (x,y,z,a,b,c,mat) => add(scene,new T.BoxGeometry(a,b,c),mat,x,y,z);
  box(0,0,-.202,.164,.152,.012,dark);
  box(0,0,-.194,.151,.14,.004,steel);
  box(0,0,-.154,.056,.061,.077,black);
  box(0,0,-.117,.21,.051,.019,dark);
  for (const x of [-.09,.09]) box(x,0,-.1,.035,.05,.016,steel);
  box(0,0,-.103,.081,.081,.011,black);
  box(0,0,-half,2*half,2*half,2*half,material(0x91959c,.47,.34));
  // Machined edges, grooves, and recessed fasteners identify the two test faces.
  for (const sign of [-1,1]) {
    for (let i=1;i<10;i++) box(sign*half,0,-i*.009805,.00018,.098,.0006,dark);
    for(const y of [-.059,.059]){
      const bolt=cylinder(scene,.005,.001,-.1916,black);
      bolt.position.set(sign*.062,y,-.1916);
      box(sign*.062,y,-.191,.0058,.001,.0008,steel);
    }
    box(sign*.09,0,-.091,.028,.044,.002,dark);
    box(sign*.09,0,-.0898,.015,.001,.0005,steel);
  }
  box(0,0,-.119,.064,.067,.002,orange);
  const targets=[];
  for (const front of [false,true]) {
    const panel = new T.Group();
    panel.rotation.x = front ? Math.PI/2 : 0;
    panel.position.set(0,front ? -half : 0,front ? -half : 0);
    scene.add(panel);
    const grid = [];
    for (let j=-4;j<=4;j++) {
      const p = j*.01;
      grid.push(v(-.045,p,.0001),v(.045,p,.0001),v(p,-.045,.0001),v(p,.045,.0001));
    }
    panel.add(new T.LineSegments(new T.BufferGeometry().setFromPoints(grid),
      new T.LineBasicMaterial({color:0x303235,transparent:true,opacity:.65})));
    const pts = front ? [[-1,1],[1,1],[0,0],[-1,-1],[1,-1]] :
      [[1,-1],[-1,-1],[0,0],[1,1],[-1,1]];
    for (const [i,j] of pts) {
      const x=i*.04, y=j*.04;
      add(panel,new T.CircleGeometry(.0056,36),black,x,y,.00022);
      const dot=add(panel,new T.CircleGeometry(.0031,36),rim,x,y,.0003);
      const halo=add(panel,new T.RingGeometry(.0084,.0102,40),orange,x,y,.0004);
      const position = v(x,y,0).applyQuaternion(panel.quaternion).add(panel.position);
      targets.push({dot,halo,position});
    }
  }
  return targets;
}

// The left and right supports are the two reference rests in Figure A.1.
function addRests(scene){
  for(const side of [-1,1]){
    const plate=document.createElement('canvas');
    plate.width=128;plate.height=192;
    const c=plate.getContext('2d');
    c.fillStyle='#41444a';c.fillRect(0,0,128,192);
    c.fillStyle='#dedfe0';c.font='500 80px Arial';
    c.textAlign='center';c.textBaseline='middle';
    c.fillText(side<0?'L':'R',64,98);
    const map=new T.CanvasTexture(plate);
    map.colorSpace=T.SRGBColorSpace;
    add(scene,new T.PlaneGeometry(.028,.044),new T.MeshStandardMaterial({map,roughness:.53}),side*.09,0,-.08935);
  }
  const shadow=document.createElement('canvas');
  shadow.width=shadow.height=256;
  const c=shadow.getContext('2d');
  c.fillStyle='#000';c.filter='blur(10px)';
  c.fillRect(58,63,140,130);
  add(scene,new T.PlaneGeometry(.32,.32),new T.MeshBasicMaterial({
    map:new T.CanvasTexture(shadow),transparent:true,depthWrite:false,opacity:.83
  }),0,0,-.2081);
}

// In A.1 label one point at a time, in the fixture's own coordinate frame.
// Suppress the callout when the user has rotated that face out of sight.
function annotateTarget(ctx,camera,w,h,point,index,alpha){
  const front=index>=5;
  const facing=front?-camera.matrixWorld.elements[9]:camera.matrixWorld.elements[10];
  if(facing<.12||!alpha)return;
  const p=point.clone().project(camera);
  const x=(p.x+1)*w/2,y=(1-p.y)*h/2;
  const size=Math.min(.05*w,.044*h);
  const right=Math.min(w*.96,w*.78+size*4),end=right-size*1.72;
  if(end-x<size)return;
  ctx.save();
  ctx.globalAlpha=alpha*Math.min(1,(facing-.12)*5);
  ctx.lineWidth=Math.max(1,h*.002);
  ctx.beginPath();
  ctx.moveTo(x+size*.4,y);
  ctx.lineTo(end,y);
  ctx.strokeStyle='#ffa563';
  ctx.stroke();
  ctx.font='600 '+size+'px Arial, sans-serif';
  ctx.textAlign='right';
  ctx.textBaseline='middle';
  ctx.fillStyle='#ff9551';
  ctx.fillText((front?'F':'T')+(index%5+1),right,y+size*.04);
  ctx.restore();
}

export async function precision(layout = false) {
  const scene = new T.Group(), targets = fixture(scene);
  // The origin is the distal index contact. Move the fitted assembly as a unit.
  const pose = await mano(new URL('./mano-press-left.glb',import.meta.url).href);
  scene.add(pose);
  const center=v(), normal=v();
  const path=[2,4,3,0,6,9,7,8,5,1];
  const ease=x=>x*x*x*(10+x*(-15+6*x));
  const clamp=x=>Math.max(0,Math.min(x,1));
  let selected=2,opacity=1;
  const model={scene,center,yaw:.39,elevation:.41,
    fit(aspect,yaw=0,pitch=0){
      if(!layout)return Math.max(.482,aspect*.476);
      const margin=Math.min(1,Math.abs(yaw)+Math.abs(pitch))*.112;
      return Math.max(.504+margin,aspect*(.468+margin));
    },
    update(_,time){
      // Dwell on a marked point, lift, travel, then settle. Both face
      // changes use adjacent targets on opposite sides of the same edge.
      const beat=time/1.86, index=Math.floor(beat)%path.length;
      const i=path[index],j=path[(index+1)%path.length];
      const a=targets[i],b=targets[j],frontA=+(i>=5),frontB=+(j>=5);
      const travel=clamp((beat%1-.34)/.66);
      const u=ease(clamp((travel-.12)/.76));
      const face=frontA+(frontB-frontA)*u;
      const theta=face*Math.PI/2;
      const lift=(frontA===frontB ? .023 : .052)*Math.sin(travel*Math.PI)**2;
      normal.set(0,-Math.sin(theta),Math.cos(theta));
      pose.rotation.set(theta,0,.34-.46*face);
      pose.position.lerpVectors(a.position,b.position,u);
      // Keep the fingertip outside the rotating support plane through the
      // cube's leading edge. All of the remaining hand is behind the tip.
      const inset=(pose.position.y+.049025)*Math.sin(theta)-pose.position.z*Math.cos(theta);
      pose.position.addScaledVector(normal,.0004+lift+Math.max(0,inset));
      if(layout){
        center.set(-.034-.013*face,-.014-.031*face,-.024-.047*face);
        model.yaw=.42+.29*face;
        model.elevation=.68-.39*face;
        opacity=ease(clamp((Math.abs(travel-.42)-.025)*5));
      }else{
        center.set(-.052+.17*pose.position.x,-.033*face,-.041-.013*face+.26*lift);
        model.yaw=.39+.18*face;
        model.elevation=.41-.22*face;
      }
      selected=travel<.42?i:j;
      const active=targets[selected];
      for(const target of targets){
        target.dot.material=target===active?orange:rim;
        target.halo.visible=target===active;
      }
      active.halo.scale.setScalar(1+.22*Math.sin(travel*Math.PI)**2);
    }};
  if(layout){
    addRests(scene);
    model.annotate=(ctx,cam,w,h)=>annotateTarget(ctx,cam,w,h,targets[selected].position,selected,opacity);
  }
  model.update(null,0);
  return model;
}

export {v, material, glow, orange, rim, black, steel, rubber, dark, add, cylinder, mano};

// A single WebGL context serves every figure. Only draw on interaction or resize.
let renderer, environment;
const views = new Set();
function studio() {
  if (renderer) return;
  renderer=new T.WebGLRenderer({antialias:true,alpha:true});
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFShadowMap;
  renderer.toneMapping = T.NeutralToneMapping;
  renderer.setClearColor(0x000000,0);
  const generator = new T.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  environment = generator.fromScene(room,.035).texture;
  room.dispose();
  generator.dispose();
  renderer.domElement.addEventListener('webglcontextlost',e=>{
    e.preventDefault();
    views.forEach(view=>view.fallback());
  });
}

export async function makeView(canvas,rig,fallback,build) {
  studio();
  const model=build ? await build() : rig ? await precision() : await collection();
  const scene = new T.Scene();
  scene.environment=environment;
  scene.environmentIntensity=.43;
  scene.add(model.scene);
  model.scene.traverse(o=>{ if(o.isMesh && !o.material.isMeshBasicMaterial) o.castShadow=o.receiveShadow=true; });
  function light(x,y,z,color,power) {
    const key=new T.DirectionalLight(color,power);
    key.position.set(x,y,z);
    if(model.lightTarget) {
      key.position.add(model.center);
      key.target.position.copy(model.center);
      scene.add(key.target);
    }
    scene.add(key);
    if(x<0) {
      key.castShadow = true;
      const radius=rig ? .34 : .5;
      Object.assign(key.shadow.camera, {left:-radius,right:radius,top:radius,bottom:-radius,near:5,far:9});
      key.shadow.camera.updateProjectionMatrix();
      key.shadow.bias=-.00008;
      key.shadow.normalBias=.00055;
      key.shadow.radius=3;
      key.shadow.mapSize.set(1024,1024);
    }
  }
  light(-4,-3,5,0xf7f8ff,1.68);
  light(1,3,2,0xdce8ff,2.4);
  light(5,-1,1.5,0xffefe4,1.0);

  const context = canvas.getContext('2d');
  const camera = new T.OrthographicCamera(-1,1,1,-1,.01,5);
  camera.up.copy(Z);
  let yaw=0, pitch=0, face=0, frame, drift=0,manual=false;
  const stage=canvas.parentElement;

  function paint() {
    frame=0;
    const width=stage.clientWidth, height=stage.clientHeight;
    if (!width || !height || !canvas.isConnected || canvas.hidden) return;
    if (renderer.getContext().isContextLost()) { fallback(); return; }
    const density=Math.min(1.7,Math.max(1.35,devicePixelRatio));
    const w=Math.round(width*density),h=Math.round(height*density);
    if (canvas.width!==w || canvas.height!==h) {canvas.width=w;canvas.height=h;}
    if (renderer.domElement.width!==w || renderer.domElement.height!==h)
      renderer.setSize(w,h,false);
    const rotation=yaw+(manual?0:drift);
    const span=model.fit?.(w/h,rotation,pitch) ?? (face ? .473 : model.span);
    camera.right=span/2;camera.left=-camera.right;
    camera.top=span*h/(2*w);camera.bottom=-camera.top;
    camera.updateProjectionMatrix();
    const az=model.yaw+(rig || (build && !model.turn) ? rotation : 0)+(face ? .18 : 0);
    const el=model.elevation+pitch;
    const center=model.center;
    camera.position.set(Math.sin(az)*Math.cos(el),-Math.cos(az)*Math.cos(el),Math.sin(el)).add(center);
    camera.lookAt(center);
    model.turn?.(build ? -rotation : rotation);
    renderer.render(scene,camera);
    model.camera=camera;
    context.clearRect(0,0,w,h);
    context.drawImage(renderer.domElement,0,0);
    model.annotate?.(context,camera,w,h);
  }
  function draw() {
    if (!frame) frame=requestAnimationFrame(paint);
  }
  function reset() {manual=false;yaw=0;pitch=face ? -.22 : 0;draw();}
  function orbit(x,y) {
    if(!manual){yaw+=drift;manual=true;}
    yaw+=x;
    pitch=T.MathUtils.clamp(pitch+y,build ? -.1-model.elevation : rig ? -.38 : -.15,
      build ? 1.48-model.elevation : rig ? .95 : .33);
    draw();
  }
  let drag;
  function pointer(e) {
    const r=canvas.getBoundingClientRect();
    return new T.Vector2(2*(e.clientX-r.left)/r.width-1,1-2*(e.clientY-r.top)/r.height);
  }
  canvas.addEventListener('pointerdown',e=>{
    if (!e.isPrimary || e.button!==0) return;
    canvas.setPointerCapture(e.pointerId);
    drag={x:e.clientX,y:e.clientY,id:e.pointerId,distance:0,
      handle:model.grab?.(pointer(e))};
  });
  canvas.addEventListener('pointermove',e=>{
    if (drag?.id!==e.pointerId) return;
    const dx=e.clientX-drag.x, dy=e.clientY-drag.y;
    drag.x=e.clientX;drag.y=e.clientY;
    drag.distance+=Math.abs(dx)+Math.abs(dy);
    if(drag.handle) return drag.handle(pointer(e));
    orbit((rig || build ? -1 : 1)*dx*5.4/stage.clientWidth,e.pointerType==='touch' ? 0 : dy*.006);
  });
  canvas.addEventListener('pointerup',e=>{
    if(drag?.id===e.pointerId && drag.distance<5) model.pick?.(pointer(e));
    drag=null;
  });
  canvas.addEventListener('lostpointercapture',()=>drag=null);
  canvas.addEventListener('keydown',e=>{
    const keys={ArrowLeft:[-.18,0],ArrowRight:[.18,0],ArrowUp:[0,.09],ArrowDown:[0,-.09]};
    if (e.key==='Home') reset();
    else if (keys[e.key]) orbit(...keys[e.key]);
    else return;
    e.preventDefault();
  });
  new ResizeObserver(draw).observe(stage);
  views.add({fallback});
  return {draw:paint,reset,drift(value){drift=value;if(!manual)draw();},
    update(state,t) {model.update(state,t);draw();},touch(surface,point,lift) {
    model.touch(surface,point,lift);
    if (face !== surface) { face=surface; reset(); }
    else draw();
  }};
}

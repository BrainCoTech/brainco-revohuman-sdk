import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/RoomEnvironment.js';
import { Hand, loadGlove } from '../three/web/glove.js';

const v = (...p) => new T.Vector3(...p);
const Z = v(0, 0, 1);
const material = (color, metalness = .35, roughness = .38) =>
  new T.MeshStandardMaterial({color, metalness, roughness});
const glow = color => new T.MeshBasicMaterial({color});
const orange = glow(0xff843d), rim = glow(0xc3c4c7);
const black = material(0x28292c, .58, .32);
const steel = material(0xb5b9bf, .65, .29);
const rubber = material(0x44454a, .12, .63);
const graphite=material(0x494a50,.36,.5);
const dark = material(0x414248, .5, .39);
const human = material(0xb0b1b4, .19, .48);
const joint = material(0xc9cbd0, .6, .34);
joint.flatShading = true;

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

function glove(data, side, bare) {
  const h = new Hand(data, side);
  if (!h.skin) throw Error('Missing hand skin');
  h.skin.mesh.material = human;
  h.setLayer('tracker', {visible:false});
  h.setLayer('taxel', {visible:false});
  h.layers.exo.forEach(obj => {
    obj.visible = !bare;
    if (!bare && !obj.geometry.attributes.normal) obj.geometry.computeVertexNormals();
    obj.material = obj.parent.name.includes('palm') ? graphite : joint;
  });
  h.layers.cuff.forEach(obj => {
    obj.visible = !bare;
    obj.material = rubber;
  });
  return h;
}

async function collection(data) {
  const {scene:robot} = await new GLTFLoader().loadAsync(new URL('./revo3-open.glb',import.meta.url).href);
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
    const h = glove(data,'right',i===0);
    const pose = new Float32Array(42);
    pose.set([.045,.115,.035,-.055, .05,.14,.08,.01, .055,.17,.12,.05, .09,.205,.16,.077, .095,.135,.10,.2,.27],21);
    h.setPose(pose);
    h.group.rotation.z = Math.PI / 2+.10;
    h.group.position.set(.012,0,-.013);
    turn.add(h.group);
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

function precision(data) {
  const scene = new T.Group();
  const targets = fixture(scene);
  const h = glove(data,'left',false);
  const q = new Float32Array(42);
  q.set([.19,.21,.32,0, .41,1.31,.58,.02, .45,1.32,.68,-.04, .38,1.27,.72,-.09, -.2,.65,-.14,.3,.92]);
  h.setPose(q);
  h.setLayer('tracker', {visible:true});
  h.layers.tracker.forEach(obj=>{obj.geometry.computeVertexNormals();obj.material=dark;});
  // Close the cut end of the display hand with the black wrist band.
  const band = cylinder(h.group,.033,.024,.022,black);
  band.scale.x=.62;
  band.position.set(.006,.013,.022);
  const seam = cylinder(h.group,.0335,.0014,.016,graphite);
  seam.scale.x=.62;
  seam.position.set(.006,.013,.016);
  const pose = new T.Group();
  scene.add(pose);
  pose.add(h.group);
  h.group.rotation.y = Math.PI/2+.575;
  h.group.updateMatrixWorld(true);
  // Rest the actual distal index cuff on the surface, at its lowest vertex.
  const tip = h.cuffs.find(c=>h.nodes[c.def.link].name==='left_index_DIP_Link').mesh;
  const points = tip.geometry.attributes.position;
  const bottom = v(0,0,Infinity), p = v();
  for (let k=0;k<points.count;k++) {
    p.fromBufferAttribute(points,k).applyMatrix4(tip.matrixWorld);
    if (p.z < bottom.z) bottom.copy(p);
  }
  h.group.position.sub(bottom);
  const center=v(-.036,0,-.026);
  function touch(face,point) {
    const active=targets[face*5+point];
    for(const t of targets) {
      t.dot.material = t === active ? orange : rim;
      t.halo.visible = t === active;
    }
    pose.rotation.set(0,0,face ? -.40 : .21);
    if (face) pose.rotateOnWorldAxis(v(1,0,0),Math.PI/2);
    pose.position.copy(active.position);
    center.set(-.036,face ? -.047 : 0,face ? -.067 : -.026);
    const normal = face ? v(0,-1,0) : Z;
    pose.position.addScaledVector(normal,.0004);
  }
  touch(0,2);
  return {scene,span:.50,center,elevation:.38,yaw:.37,touch};
}

// A single WebGL context serves both views. Only draw on interaction or resize.
let renderer, data, environment;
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

export async function makeView(canvas,rig,fallback) {
  studio();
  data ??= loadGlove('assets/data/',{hands:true});
  const model=rig ? precision(await data) : await collection(await data);
  const scene = new T.Scene();
  scene.environment=environment;
  scene.environmentIntensity=.43;
  scene.add(model.scene);
  model.scene.traverse(o=>{ if(o.isMesh && !o.material.isMeshBasicMaterial) o.castShadow=o.receiveShadow=true; });
  function light(x,y,z,color,power) {
    const key=new T.DirectionalLight(color,power);
    key.position.set(x,y,z);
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
  let yaw=0, pitch=0, face=0, frame;
  const stage=canvas.parentElement;

  function paint() {
    frame=0;
    const width=stage.clientWidth, height=stage.clientHeight;
    if (!width || !height || !canvas.isConnected || canvas.hidden) return;
    if (renderer.getContext().isContextLost()) { fallback(); return; }
    const density=Math.min(2,Math.max(1.5,devicePixelRatio));
    const w=Math.round(width*density),h=Math.round(height*density);
    if (canvas.width!==w || canvas.height!==h) {canvas.width=w;canvas.height=h;}
    if (renderer.domElement.width!==w || renderer.domElement.height!==h)
      renderer.setSize(w,h,false);
    const span=face ? .493 : model.span;
    camera.right=span/2;camera.left=-camera.right;
    camera.top=span*h/(2*w);camera.bottom=-camera.top;
    camera.updateProjectionMatrix();
    const az=model.yaw+(rig ? yaw : 0)+(face ? .18 : 0);
    const el=model.elevation+pitch;
    const center=model.center;
    camera.position.set(Math.sin(az)*Math.cos(el),-Math.cos(az)*Math.cos(el),Math.sin(el)).add(center);
    camera.lookAt(center);
    model.turn?.(yaw);
    renderer.render(scene,camera);
    context.clearRect(0,0,w,h);
    context.drawImage(renderer.domElement,0,0);
  }
  function draw() {
    if (!frame) frame=requestAnimationFrame(paint);
  }
  function reset() {yaw=0;pitch=face ? -.22 : 0;draw();}
  function orbit(x,y) {
    yaw+=x;
    pitch=T.MathUtils.clamp(pitch+y,rig ? -.38 : -.15,rig ? .95 : .33);
    draw();
  }
  let drag;
  canvas.addEventListener('pointerdown',e=>{
    if (!e.isPrimary || e.button!==0) return;
    canvas.setPointerCapture(e.pointerId);
    drag={x:e.clientX,y:e.clientY,id:e.pointerId};
  });
  canvas.addEventListener('pointermove',e=>{
    if (drag?.id!==e.pointerId) return;
    const dx=e.clientX-drag.x, dy=e.clientY-drag.y;
    drag.x=e.clientX;drag.y=e.clientY;
    orbit((rig ? -1 : 1)*dx*5.4/stage.clientWidth,e.pointerType==='touch' ? 0 : dy*.006);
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
  return {draw:paint,reset,touch(surface,point) {
    model.touch(surface,point);
    if (face !== surface) { face=surface; reset(); }
    else draw();
  }};
}

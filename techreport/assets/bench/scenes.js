import * as T from 'three';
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

export {v, material, glow, orange, rim, black, steel, rubber, dark, add, cylinder};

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
  const model=await build();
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
  let yaw=0, pitch=0, face=0, frame;
  const stage=canvas.parentElement;

  function paint() {
    frame=0;
    const width=stage.clientWidth, height=model.overlay?Math.round(width*364/430):stage.clientHeight;
    if (!width || !height || !canvas.isConnected || canvas.hidden) return;
    if (renderer.getContext().isContextLost()) { fallback(); return; }
    const density=Math.min(2,Math.max(1.5,devicePixelRatio));
    const w=Math.round(width*density),h=Math.round(height*density);
    if (canvas.width!==w || canvas.height!==h) {canvas.width=w;canvas.height=h;}
    if (renderer.domElement.width!==w || renderer.domElement.height!==h)
      renderer.setSize(w,h,false);
    if(model.overlay){
      // The wrist layer and the live head rig must use exactly the same projection.
      pitch=0;
    }
    const turn=model.overlay?Math.round(yaw*18/Math.PI)*Math.PI/18:yaw;
    const span=model.fit?.(w/h,turn,pitch) ?? (face ? .473 : model.span);
    camera.right=span/2;camera.left=-camera.right;
    camera.top=span*h/(2*w);camera.bottom=-camera.top;
    camera.updateProjectionMatrix();
    const az=model.yaw+(rig || (build && !model.turn) ? turn : 0)+(face ? .18 : 0);
    const el=model.elevation+pitch;
    const center=model.center;
    camera.position.set(Math.sin(az)*Math.cos(el),-Math.cos(az)*Math.cos(el),Math.sin(el)).add(center);
    camera.lookAt(center);
    model.turn?.(build ? -yaw : yaw);
    renderer.render(scene,camera);
    model.camera=camera;
    context.clearRect(0,0,w,h);
    context.drawImage(renderer.domElement,0,0);
    model.overlay?.(context,turn,w,h);
  }
  function draw() {
    if (!frame) frame=requestAnimationFrame(paint);
  }
  function reset() {yaw=0;pitch=face ? -.22 : 0;draw();}
  function orbit(x,y) {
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
  return {draw:paint,reset,update(state,t) {model.update(state,t);draw();},touch(surface,point) {
    model.touch(surface,point);
    if (face !== surface) { face=surface; reset(); }
    else draw();
  }};
}

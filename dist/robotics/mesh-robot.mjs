import {THREE as T} from './vendor/three-robotics.mjs';

// A reusable, dimensioned visual assembly. Geometry is illustrative, not a
// manufacturing model: only wheel radius/track match the behavioral plant.
const colors = {
  aluminum:[0xabb2b9,.86,.37], steel:[0x90969c,.9,.29], black:[0x15191d,.06,.47],
  rubber:[0x1b1d20,.01,.88], tread:[0x23262a,.01,.82], rim:[0x939ba4,.81,.31],
  brass:[0xb99b57,.85,.34], pcb:[0x075d8d,.06,.49], redPCB:[0x7f191d,.05,.54],
  greenPCB:[0x155038,.04,.51], copper:[0xd8b45b,.78,.28], connector:[0x1d242a,.1,.58],
  green:[0x246442,.03,.56], red:[0xb41e29,.03,.47], wireBlack:[0x292f34,.02,.56],
  lens:[0x111d2b,.3,.2], white:[0xe8ecef,.1,.48], yellow:[0xd6ac38,.25,.5],
};
function material([color,metalness,roughness]){return new T.MeshPhysicalMaterial({color,metalness,roughness,clearcoat:metalness>.6?.12:.08,clearcoatRoughness:.36,anisotropy:metalness>.6?.36:0})}
const mats=Object.fromEntries(Object.entries(colors).map(([k,v])=>[k,material(v)]));
let surfaceTextures;
function makeTexture(kind){
  const canvas=document.createElement('canvas');canvas.width=canvas.height=256;const ctx=canvas.getContext('2d');const pixels=ctx.createImageData(256,256);let state=91721;
  const random=()=>{state=(1664525*state+1013904223)>>>0;return state/4294967296};
  for(let y=0;y<256;y++){const stripe=kind==='metal'?(random()-.5)*13:0;for(let x=0;x<256;x++){const i=4*(y*256+x),grain=(random()-.5)*(kind==='metal'?7:23),v=Math.max(0,Math.min(255,135+stripe+grain));pixels.data[i]=pixels.data[i+1]=pixels.data[i+2]=v;pixels.data[i+3]=255;}}
  ctx.putImageData(pixels,0,0);const t=new T.CanvasTexture(canvas);t.wrapS=t.wrapT=T.RepeatWrapping;t.repeat.set(3,3);return t;
}
export function applyMaterialStyle(style){
  if(!surfaceTextures)surfaceTextures={metal:makeTexture('metal'),rubber:makeTexture('rubber')};
  for(const [name,mat] of Object.entries(mats)){
    const realistic=style==='material', metallic=colors[name][1]>.6, rough=colors[name][2];
    mat.metalness=realistic?colors[name][1]:Math.min(.16,colors[name][1]);mat.roughness=realistic?rough:.82;mat.clearcoat=realistic?(metallic?.16:.06):0;mat.anisotropy=realistic&&metallic?.45:0;
    mat.roughnessMap=realistic&&(metallic||name==='rubber'||name==='tread')?(metallic?surfaceTextures.metal:surfaceTextures.rubber):null;
    mat.bumpMap=realistic&&(name==='aluminum'||name==='rubber')?(name==='aluminum'?surfaceTextures.metal:surfaceTextures.rubber):null;mat.bumpScale=name==='aluminum'?.000018:.00010;mat.needsUpdate=true;
  }
}
function mesh(parent,geometry,mat,x=0,y=0,z=0){const m=new T.Mesh(geometry,typeof mat==='string'?mats[mat]:mat);m.position.set(x,y,z);m.castShadow=true;m.receiveShadow=true;parent.add(m);return m}
function box(parent,w,h,d,mat,x=0,y=0,z=0){return mesh(parent,new T.BoxGeometry(w,h,d),mat,x,y,z)}
function cylinder(parent,r,h,mat,x=0,y=0,z=0,n=24,r2=r){return mesh(parent,new T.CylinderGeometry(r2,r,h,n),mat,x,y,z)}
function roundedPath(path,x0,y0,w,d,r){path.moveTo(x0+r,y0);path.lineTo(x0+w-r,y0);path.quadraticCurveTo(x0+w,y0,x0+w,y0+r);path.lineTo(x0+w,y0+d-r);path.quadraticCurveTo(x0+w,y0+d,x0+w-r,y0+d);path.lineTo(x0+r,y0+d);path.quadraticCurveTo(x0,y0+d,x0,y0+d-r);path.lineTo(x0,y0+r);path.quadraticCurveTo(x0,y0,x0+r,y0);return path}
function plate(parent,w,d,thick,y,mat,holes=[],slots=[],radius=.006){const shape=roundedPath(new T.Shape(),-w/2,-d/2,w,d,radius);for(const [x,z,r] of holes){const p=new T.Path();p.absarc(x,-z,r,0,Math.PI*2,true);shape.holes.push(p)}for(const [x,z,a,b] of slots){shape.holes.push(roundedPath(new T.Path(),x-a/2,-z-b/2,a,b,Math.min(a,b)*.45))}const g=new T.ExtrudeGeometry(shape,{depth:thick,bevelEnabled:true,bevelSize:.00045,bevelThickness:.00035,bevelSegments:2,steps:1,curveSegments:6});const m=mesh(parent,g,mat,0,y,0);m.rotation.x=-Math.PI/2;return m}
function screw(parent,x,y,z,r=.0026){cylinder(parent,r*1.17,.0004,'steel',x,y-.00086,z,24);cylinder(parent,r,.0019,'steel',x,y,z,24);box(parent,r*1.35,.00032,.00053,'black',x,y+.00103,z);box(parent,.00053,.00032,r*1.35,'black',x,y+.00104,z)}
function tube(parent,points,r,mat){const curve=new T.CatmullRomCurve3(points.map(p=>new T.Vector3(...p)));return mesh(parent,new T.TubeGeometry(curve,24,r,8,false),mat)}
function decal(parent,text,w,d,x,y,z,color='#edf6f5',bg='transparent'){
  const canvas=document.createElement('canvas');canvas.width=768;canvas.height=256;const ctx=canvas.getContext('2d');if(!ctx)return;
  if(bg!=='transparent'){ctx.fillStyle=bg;ctx.fillRect(0,0,canvas.width,canvas.height)}ctx.fillStyle=color;ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='600 135px Arial';ctx.fillText(text,384,128,735);
  const texture=new T.CanvasTexture(canvas);texture.colorSpace=T.SRGBColorSpace;
  const m=mesh(parent,new T.PlaneGeometry(w,d),new T.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2}),x,y,z);m.rotation.x=-Math.PI/2;m.castShadow=false;return m;
}
function header(parent,x,y,z,n,pitch=.00254){box(parent,pitch*n,.004,.004,'connector',x+(n-1)*pitch/2,y+.002,z);for(let i=0;i<n;i++){box(parent,.00065,.0025,.00065,'copper',x+i*pitch,y+.004,z)}}
function smd(parent,x,y,z,w=.003,d=.0018){box(parent,w,.0008,d,'connector',x,y,z);box(parent,.0007,.00045,d,'steel',x-w/2+.00035,y+.0005,z);box(parent,.0007,.00045,d,'steel',x+w/2-.00035,y+.0005,z)}
function makeUno(){const g=new T.Group();plate(g,.0686,.0534,.0016,0,'pcb',[[.029,-.021,.0016],[-.029,.021,.0016],[.029,.021,.0016],[-.029,-.021,.0016]],[],.0025);header(g,-.028,.002,-.022,10);header(g,.002,.002,-.022,8);header(g,-.028,.002,.022,8);header(g,-.003,.002,.022,6);box(g,.012,.008,.012,'steel',-.029,.005,-.009);box(g,.001,.0052,.0078,'black',-.035,.0055,-.009);box(g,.0012,.0013,.0054,'white',-.0359,.0049,-.009);for(const dz of [-.002,-.0007,.0007,.002])box(g,.0012,.0003,.0005,'copper',-.036,.0058,-.009+dz);box(g,.011,.008,.009,'connector',-.028,.005,.014);cylinder(g,.0023,.001,'black',-.034,.005,.014,14).rotation.z=Math.PI/2;
  box(g,.027,.0032,.008,'black',.009,.0034,.001);for(let i=0;i<14;i++){for(const z of [-.0055,.0075])box(g,.0009,.0007,.0025,'steel',-.003+i*.0018,.0023,z)}box(g,.008,.0018,.008,'black',-.015,.0028,-.004);box(g,.005,.0015,.003,'steel',-.013,.0034,.010);for(const [x,z] of [[-.018,.004],[-.019,.008],[.023,.013],[.025,-.009],[.025,-.013],[-.006,.014],[.017,.015]])smd(g,x,.0022,z);
  for(let i=0;i<6;i++){const x=-.013+i*.0034;pcbTrace(g,[[x,-.018],[x,-.011],[x+.004,-.007]]);pcbTrace(g,[[x,.018],[x,.013],[x+.003,.010]])}for(const z of [-.017,-.015,.014,.016]){const m=box(g,.021,.00010,.00022,'copper',.002,.00173,z);m.castShadow=false}box(g,.004,.002,.004,'white',.027,.003,.001);box(g,.002,.001,.002,'red',.027,.0046,.001);decal(g,'UNO R3',.019,.005,.010,.00215,-.012);decal(g,'ATMEGA328P',.023,.003,.009,.00505,.001,'#a8b1b8');decal(g,'USB',.006,.003,-.029,.0092,-.009,'#30363b');decal(g,'DIGITAL',.019,.004,-.009,.00215,-.017);decal(g,'POWER  ANALOG',.027,.004,.006,.00215,.017);return g}
function pcbTrace(parent,points){for(let i=1;i<points.length;i++){const [x0,z0]=points[i-1],[x1,z1]=points[i],dx=x1-x0,dz=z1-z0;const m=box(parent,Math.hypot(dx,dz),.00007,.00025,'copper',(x0+x1)/2,.00172,(z0+z1)/2);m.rotation.y=-Math.atan2(dz,dx);m.castShadow=false;}}
function makeDriver(){const g=new T.Group();plate(g,.043,.031,.0016,0,'redPCB',[[.018,.012,.0013],[-.018,-.012,.0013]],[],.002);box(g,.018,.006,.012,'black',-.002,.004,.0);for(let i=0;i<7;i++){const x=-.010+i*.0022;pcbTrace(g,[[x,-.008],[x-.003,-.012],[-.016,-.012]]);smd(g,-.017,.0021,-.005+i*.0018,.002,.0012)}decal(g,'MOTOR',.010,.003,.012,.00185,0,'#e5e5e2');for(let i=0;i<7;i++)box(g,.0013,.0075,.015,'black',-.009+i*.0022,.010,0);for(const z of [-.011,.011]){box(g,.016,.005,.006,'green',.009,.0035,z);for(let i=0;i<3;i++){cylinder(g,.0017,.0008,'steel',.004+i*.005,.0064,z,12);box(g,.002,.0003,.0005,'black',.004+i*.005,.007,z)}}box(g,.011,.005,.006,'green',-.011,.0035,-.011);for(const x of [-.0135,-.0085]){cylinder(g,.00165,.0008,'steel',x,.0064,-.011,12);box(g,.002,.0003,.0005,'black',x,.007,-.011)}cylinder(g,.0037,.008,'black',-.015,.005,.007);cylinder(g,.0036,.0004,'steel',-.015,.0092,.007);return g}
function makeWheel(side){const g=new T.Group();const tireProfile=[new T.Vector2(.023,-.010),new T.Vector2(.029,-.010),new T.Vector2(.031,-.007),new T.Vector2(.031,.007),new T.Vector2(.029,.010),new T.Vector2(.023,.010),new T.Vector2(.023,-.010)];const tire=mesh(g,new T.LatheGeometry(tireProfile,48),'rubber');tire.rotation.x=Math.PI/2;
  const rim=cylinder(g,.022,.020,'rim',0,0,0,40);rim.rotation.x=Math.PI/2;const hub=cylinder(g,.006,.023,'steel',0,0,0,24);hub.rotation.x=Math.PI/2;
  for(let i=0;i<6;i++){const a=i*Math.PI/3;const groove=box(g,.010,.0025,.0008,'black',.012*Math.cos(a),.012*Math.sin(a),side*.0105);groove.rotation.z=a;cylinder(g,.0013,.0012,'steel',.017*Math.cos(a),.017*Math.sin(a),side*.0108,12).rotation.x=Math.PI/2}
  // Repeated tread blocks are real meshes, batched into one draw call.
  const n=36, inst=new T.InstancedMesh(new T.BoxGeometry(.0025,.0010,.010),mats.tread,n*2);const o=new T.Object3D();for(let i=0;i<n;i++)for(let row=0;row<2;row++){const a=(i+row*.5)*Math.PI*2/n;o.position.set(.0310*Math.cos(a),.0310*Math.sin(a),(row?1:-1)*.005);o.rotation.set(0,0,a-Math.PI/2);o.updateMatrix();inst.setMatrixAt(i*2+row,o.matrix)}inst.castShadow=true;inst.receiveShadow=true;g.add(inst);return g}
export function createRobotMesh(){const bot=new T.Group();bot.name='Differential-drive line follower';bot.userData.partId='robot';const groups={};const part=(id,name)=>{const g=new T.Group();g.name=name;g.userData.partId=id;groups[id]=g;bot.add(g);return g};const chassis=part('chassis','Chassis');const holes=[[-.077,-.051,.002],[-.077,.051,.002],[.077,-.051,.002],[.077,.051,.002]],slots=[[-.052,.034,.023,.005],[.052,.034,.023,.005],[-.052,-.034,.023,.005],[.052,-.034,.023,.005]];
  plate(chassis,.18,.12,.003,.024,'aluminum',holes,slots);plate(chassis,.18,.12,.003,.058,'aluminum',holes,slots);
  for(const [x,z] of holes){cylinder(chassis,.0042,.032,'brass',x,.043,z,6);screw(chassis,x,.063,z,.0026);screw(chassis,x,.028,z,.0026)}
  // Passive support and sensor brackets are visual hardware, not new plant contacts.
  cylinder(chassis,.011,.0056,'steel',-.068,.021,0,24);box(chassis,.014,.010,.018,'black',-.068,.015,0);mesh(chassis,new T.SphereGeometry(.010,32,16),'steel',-.068,.010,0);
  for(const z of [-.026,.026]){box(chassis,.027,.003,.007,'aluminum',.080,.018,z);box(chassis,.004,.006,.007,'steel',.075,.022,z);screw(chassis,.075,.028,z,.0018)}
  const wheels=[];for(const side of [1,-1]){const wheel=makeWheel(side);wheel.position.set(0,.032,side*.065);wheel.name=side===1?'Left wheel':'Right wheel';const drive=part(side===1?'motor-left':'motor-right',side===1?'Left motor and wheel':'Right motor and wheel');drive.add(wheel);wheels.push(wheel);box(drive,.035,.020,.023,'yellow',-.004,.029,side*.039);const motor=cylinder(drive,.008,.023,'steel',-.021,.029,side*.039);motor.rotation.z=Math.PI/2;const axle=cylinder(drive,.003,.016,'steel',0,.032,side*.053);axle.rotation.x=Math.PI/2;}
  const uno=makeUno();for(const [x,z] of [[.029,-.021],[-.029,.021],[.029,.021],[-.029,-.021]]){cylinder(uno,.0024,.0055,'brass',x,-.0027,z,6);screw(uno,x,.0026,z,.00165)}uno.name='Arduino Uno illustrative mesh';uno.position.set(.012,.065,-.011);part('controller','Arduino controller').add(uno);const driver=makeDriver();for(const [x,z] of [[.018,.012],[-.018,-.012]]){cylinder(driver,.0022,.0055,'brass',x,-.0027,z,6);screw(driver,x,.0026,z,.00155)}driver.name='Motor driver illustrative mesh';driver.position.set(.046,.065,.028);part('driver','Motor driver').add(driver);
  const battery=part('battery','Battery pack');battery.position.set(-.054,.064,0);plate(battery,.052,.082,.026,0,'black',[],[],.006);box(battery,.053,.001,.018,'connector',0,.027,0);for(let i=0;i<8;i++)box(battery,.053,.00025,.0005,'black',0,.0276,-.007+i*.002);decal(battery,'6V  BATTERY',.042,.009,0,.0267,.026,'#e3e7e9');for(const z of [.023,.028]){box(battery,.004,.004,.004,'connector',.026,.018,z);box(battery,.0016,.002,.0016,'copper',.0285,.018,z)}
  const sensor=part('sensor','Optical line sensor');sensor.position.set(.099,.017,0);plate(sensor,.022,.066,.0018,0,'greenPCB',[[.006,.027,.0015],[.006,-.027,.0015]],[],.0015);header(sensor,-.009,.002,-.004,4,.00254);const sensors=[];for(const side of [1,-1]){box(sensor,.008,.007,.010,'connector',.006,-.003,side*.028);const lens=box(sensor,.005,.0018,.006,'lens',.006,-.007,side*.028);lens.material=lens.material.clone();sensors.push(lens);cylinder(sensor,.0015,.004,'steel',-.006,.003,side*.027);box(sensor,.003,.0027,.004,'yellow',-.003,.0028,side*.021)}
  // Curves join illustrative jack positions, not a validated harness/netlist.
  const harness=part('harness','Cable harness');
  tube(harness,[[-.0255,.082,.028],[-.014,.088,.043],[.017,.085,.023],[.0325,.072,.017]],.0012,'red');tube(harness,[[-.0255,.082,.023],[-.011,.086,.038],[.019,.083,.025],[.0375,.072,.017]],.0011,'wireBlack');
  for(const side of [1,-1]){const terminalZ=side===1?.039:.017; tube(harness,[[.050,.072,terminalZ],[.057,.068,side*.051],[.023,.046,side*.053],[-.010,.034,side*.040]],.001,'red');tube(harness,[[.055,.072,terminalZ],[.057,.065,side*.049],[.018,.043,side*.050],[-.010,.032,side*.038]],.0009,'wireBlack')}
  tube(harness,[[.039,.074,-.028],[.070,.081,-.025],[.094,.050,0],[.093,.027,0]],.001,'yellow');tube(harness,[[.034,.074,-.030],[.065,.079,-.027],[.091,.048,-.004],[.091,.025,-.003]],.001,'wireBlack');
  // Recenter only group pivots while preserving the original world geometry.
  // The actual board and motor/wheel meshes then rotate about their assembly origin.
  for(const [id,pivot] of [['controller',uno.position.clone()],['driver',driver.position.clone()],['motor-left',new T.Vector3(0,.032,.065)],['motor-right',new T.Vector3(0,.032,-.065)]]){
    const group=groups[id];group.position.copy(pivot);for(const child of group.children)child.position.sub(pivot);
  }
  return {bot,wheels,sensors,groups};
}

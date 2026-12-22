import {THREE as T} from './vendor/three-robotics.mjs';

// A reusable, dimensioned visual assembly. Geometry is illustrative, not a
// manufacturing model: only wheel radius/track match the behavioral plant.
const colors = {
  aluminum:[0xaab5bf,.7,.33], steel:[0x8c99a3,.85,.28], black:[0x202830,.1,.56],
  rubber:[0x25292e,.03,.87], tread:[0x31373c,.04,.8], rim:[0xb6c1cb,.7,.32],
  brass:[0xbba05f,.75,.32], pcb:[0x137ba5,.14,.44], redPCB:[0xa33234,.08,.51],
  greenPCB:[0x216c49,.08,.46], copper:[0xd8b45b,.78,.28], connector:[0x1d242a,.1,.58],
  green:[0x328354,.08,.5], red:[0xc82f37,.05,.4], wireBlack:[0x292f34,.02,.56],
  lens:[0x111d2b,.3,.2], white:[0xe8ecef,.1,.48], yellow:[0xd6ac38,.25,.5],
};
function material([color,metalness,roughness]){return new T.MeshStandardMaterial({color,metalness,roughness})}
const mats=Object.fromEntries(Object.entries(colors).map(([k,v])=>[k,material(v)]));
function mesh(parent,geometry,mat,x=0,y=0,z=0){const m=new T.Mesh(geometry,typeof mat==='string'?mats[mat]:mat);m.position.set(x,y,z);m.castShadow=true;m.receiveShadow=true;parent.add(m);return m}
function box(parent,w,h,d,mat,x=0,y=0,z=0){return mesh(parent,new T.BoxGeometry(w,h,d),mat,x,y,z)}
function cylinder(parent,r,h,mat,x=0,y=0,z=0,n=24,r2=r){return mesh(parent,new T.CylinderGeometry(r2,r,h,n),mat,x,y,z)}
function roundedPath(path,x0,y0,w,d,r){path.moveTo(x0+r,y0);path.lineTo(x0+w-r,y0);path.quadraticCurveTo(x0+w,y0,x0+w,y0+r);path.lineTo(x0+w,y0+d-r);path.quadraticCurveTo(x0+w,y0+d,x0+w-r,y0+d);path.lineTo(x0+r,y0+d);path.quadraticCurveTo(x0,y0+d,x0,y0+d-r);path.lineTo(x0,y0+r);path.quadraticCurveTo(x0,y0,x0+r,y0);return path}
function plate(parent,w,d,thick,y,mat,holes=[],slots=[],radius=.006){const shape=roundedPath(new T.Shape(),-w/2,-d/2,w,d,radius);for(const [x,z,r] of holes){const p=new T.Path();p.absarc(x,-z,r,0,Math.PI*2,true);shape.holes.push(p)}for(const [x,z,a,b] of slots){shape.holes.push(roundedPath(new T.Path(),x-a/2,-z-b/2,a,b,Math.min(a,b)*.45))}const g=new T.ExtrudeGeometry(shape,{depth:thick,bevelEnabled:true,bevelSize:.00045,bevelThickness:.00035,bevelSegments:2,steps:1,curveSegments:6});const m=mesh(parent,g,mat,0,y,0);m.rotation.x=-Math.PI/2;return m}
function screw(parent,x,y,z,r=.0026){cylinder(parent,r,.0019,'steel',x,y,z,18);box(parent,r*1.35,.00032,.00053,'black',x,y+.00103,z);box(parent,.00053,.00032,r*1.35,'black',x,y+.00104,z)}
function tube(parent,points,r,mat){const curve=new T.CatmullRomCurve3(points.map(p=>new T.Vector3(...p)));return mesh(parent,new T.TubeGeometry(curve,24,r,8,false),mat)}
function decal(parent,text,w,d,x,y,z,color='#edf6f5',bg='transparent'){
  const canvas=document.createElement('canvas');canvas.width=768;canvas.height=256;const ctx=canvas.getContext('2d');if(!ctx)return;
  if(bg!=='transparent'){ctx.fillStyle=bg;ctx.fillRect(0,0,canvas.width,canvas.height)}ctx.fillStyle=color;ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='600 135px Arial';ctx.fillText(text,384,128,735);
  const texture=new T.CanvasTexture(canvas);texture.colorSpace=T.SRGBColorSpace;
  const m=mesh(parent,new T.PlaneGeometry(w,d),new T.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2}),x,y,z);m.rotation.x=-Math.PI/2;m.castShadow=false;return m;
}
function header(parent,x,y,z,n,pitch=.00254){box(parent,pitch*n,.004,.004,'connector',x+(n-1)*pitch/2,y+.002,z);for(let i=0;i<n;i++){box(parent,.00065,.0025,.00065,'copper',x+i*pitch,y+.004,z)}}
function smd(parent,x,y,z,w=.003,d=.0018){box(parent,w,.0008,d,'connector',x,y,z);box(parent,.0007,.00045,d,'steel',x-w/2+.00035,y+.0005,z);box(parent,.0007,.00045,d,'steel',x+w/2-.00035,y+.0005,z)}
function makeUno(){const g=new T.Group();plate(g,.0686,.0534,.0016,0,'pcb',[[.029,-.021,.0016],[-.029,.021,.0016],[.029,.021,.0016],[-.029,-.021,.0016]],[],.0025);header(g,-.028,.002,-.022,10);header(g,.002,.002,-.022,8);header(g,-.028,.002,.022,8);header(g,-.003,.002,.022,6);box(g,.012,.008,.012,'steel',-.029,.005,-.009);box(g,.002,.004,.006,'black',-.034,.0048,-.009);box(g,.011,.008,.009,'connector',-.028,.005,.014);cylinder(g,.0023,.001,'black',-.034,.005,.014,14).rotation.z=Math.PI/2;
  box(g,.027,.0032,.008,'black',.009,.0034,.001);for(let i=0;i<14;i++){for(const z of [-.0055,.0075])box(g,.0009,.0007,.0025,'steel',-.003+i*.0018,.0023,z)}box(g,.008,.0018,.008,'black',-.015,.0028,-.004);box(g,.005,.0015,.003,'steel',-.013,.0034,.010);for(const [x,z] of [[-.018,.004],[-.019,.008],[.023,.013],[.025,-.009],[.025,-.013],[-.006,.014],[.017,.015]])smd(g,x,.0022,z);
  for(const z of [-.017,-.015,.014,.016]){const m=box(g,.021,.00014,.00032,'copper',.002,.00175,z);m.castShadow=false}box(g,.004,.002,.004,'white',.027,.003,.001);box(g,.002,.001,.002,'red',.027,.0046,.001);decal(g,'UNO',.017,.006,.010,.00215,-.013);decal(g,'DIGITAL',.019,.004,-.009,.00215,-.017);decal(g,'POWER  ANALOG',.027,.004,.006,.00215,.017);return g}
function makeDriver(){const g=new T.Group();plate(g,.043,.031,.0016,0,'redPCB',[[.018,.012,.0013],[-.018,-.012,.0013]],[],.002);box(g,.018,.006,.012,'black',-.002,.004,.0);for(let i=0;i<7;i++)box(g,.0013,.0075,.015,'black',-.009+i*.0022,.010,0);for(const z of [-.011,.011]){box(g,.016,.005,.006,'green',.009,.0035,z);for(let i=0;i<3;i++){cylinder(g,.0017,.0008,'steel',.004+i*.005,.0064,z,12);box(g,.002,.0003,.0005,'black',.004+i*.005,.007,z)}}cylinder(g,.0037,.008,'black',-.015,.005,.007);cylinder(g,.0036,.0004,'steel',-.015,.0092,.007);return g}
function makeWheel(side){const g=new T.Group();const tireProfile=[new T.Vector2(.023,-.010),new T.Vector2(.029,-.010),new T.Vector2(.031,-.007),new T.Vector2(.031,.007),new T.Vector2(.029,.010),new T.Vector2(.023,.010),new T.Vector2(.023,-.010)];const tire=mesh(g,new T.LatheGeometry(tireProfile,48),'rubber');tire.rotation.x=Math.PI/2;
  const rim=cylinder(g,.022,.020,'rim',0,0,0,40);rim.rotation.x=Math.PI/2;const hub=cylinder(g,.006,.023,'steel',0,0,0,24);hub.rotation.x=Math.PI/2;
  for(let i=0;i<6;i++){const a=i*Math.PI/3;const groove=box(g,.010,.0025,.0008,'black',.012*Math.cos(a),.012*Math.sin(a),side*.0105);groove.rotation.z=a;cylinder(g,.0013,.0012,'steel',.017*Math.cos(a),.017*Math.sin(a),side*.0108,12).rotation.x=Math.PI/2}
  // Repeated tread blocks are real meshes, batched into one draw call.
  const n=36, inst=new T.InstancedMesh(new T.BoxGeometry(.0025,.0010,.010),mats.tread,n*2);const o=new T.Object3D();for(let i=0;i<n;i++)for(let row=0;row<2;row++){const a=(i+row*.5)*Math.PI*2/n;o.position.set(.0310*Math.cos(a),.0310*Math.sin(a),(row?1:-1)*.005);o.rotation.set(0,0,a-Math.PI/2);o.updateMatrix();inst.setMatrixAt(i*2+row,o.matrix)}inst.castShadow=true;inst.receiveShadow=true;g.add(inst);return g}
export function createRobotMesh(){const bot=new T.Group();bot.name='Differential-drive line follower';const holes=[[-.077,-.051,.002],[-.077,.051,.002],[.077,-.051,.002],[.077,.051,.002]],slots=[[-.052,.034,.023,.005],[.052,.034,.023,.005],[-.052,-.034,.023,.005],[.052,-.034,.023,.005]];
  plate(bot,.18,.12,.003,.024,'aluminum',holes,slots);plate(bot,.18,.12,.003,.058,'aluminum',holes,slots);
  for(const [x,z] of holes){cylinder(bot,.0042,.032,'brass',x,.043,z,6);screw(bot,x,.063,z,.0026);screw(bot,x,.028,z,.0026)}
  const wheels=[];for(const side of [1,-1]){const wheel=makeWheel(side);wheel.position.set(0,.032,side*.065);wheel.name=side===1?'Left wheel':'Right wheel';bot.add(wheel);wheels.push(wheel);box(bot,.035,.020,.023,'yellow',-.004,.029,side*.039);const motor=cylinder(bot,.008,.023,'steel',-.021,.029,side*.039);motor.rotation.z=Math.PI/2;const axle=cylinder(bot,.003,.016,'steel',0,.032,side*.053);axle.rotation.x=Math.PI/2;}
  const uno=makeUno();uno.name='Arduino Uno illustrative mesh';uno.position.set(.012,.065,-.011);bot.add(uno);const driver=makeDriver();driver.name='Motor driver illustrative mesh';driver.position.set(.046,.065,.028);bot.add(driver);
  const battery=new T.Group();battery.name='Battery pack';battery.position.set(-.054,.064,0);plate(battery,.052,.082,.026,0,'black',[],[],.006);box(battery,.053,.001,.018,'connector',0,.027,0);for(let i=0;i<8;i++)box(battery,.053,.00025,.0005,'black',0,.0276,-.007+i*.002);decal(battery,'6 V',.023,.009,0,.0278,.026,'#d9e0e6');bot.add(battery);
  const sensor= new T.Group();sensor.name='Optical line sensor';sensor.position.set(.099,.017,0);plate(sensor,.022,.066,.0018,0,'greenPCB',[[.006,.027,.0015],[.006,-.027,.0015]],[],.0015);const sensors=[];for(const side of [1,-1]){box(sensor,.008,.007,.010,'connector',.006,-.003,side*.028);const lens=box(sensor,.005,.0018,.006,'lens',.006,-.007,side*.028);lens.material=lens.material.clone();sensors.push(lens);cylinder(sensor,.0015,.004,'steel',-.006,.003,side*.027);box(sensor,.003,.0027,.004,'yellow',-.003,.0028,side*.021)}bot.add(sensor);
  // Curves join illustrative jack positions, not a validated harness/netlist.
  tube(bot,[[ -.033,.087,.028],[-.016,.098,.045],[.022,.092,.047],[.055,.075,.039]],.0012,'red');tube(bot,[[-.033,.085,.023],[-.010,.094,.038],[.023,.087,.043],[.056,.073,.035]],.0011,'wireBlack');
  for(const side of [1,-1]){tube(bot,[[.048,.074,.028],[.055,.068,side*.051],[.023,.046,side*.053],[-.010,.034,side*.040]],.001,'red');tube(bot,[[.052,.074,.025],[.057,.065,side*.049],[.018,.043,side*.050],[-.010,.032,side*.038]],.0009,'wireBlack')}
  tube(bot,[[.039,.074,-.028],[.070,.081,-.025],[.094,.050,0],[.093,.027,0]],.001,'yellow');tube(bot,[[.034,.074,-.030],[.065,.079,-.027],[.091,.048,-.004],[.091,.025,-.003]],.001,'wireBlack');
  return {bot,wheels,sensors};
}

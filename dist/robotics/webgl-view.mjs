import {THREE as T,OrbitControls,RoomEnvironment} from './vendor/three-robotics.mjs';
import {createRobotMesh,applyMaterialStyle} from './mesh-robot.mjs';
import {createAssemblyDrawing,createDrawingContext} from './assembly-drawing.mjs';
import {movableParts,emptyLayout,clampPose} from './assembly-layout.mjs';
import {catalog} from './component-project.mjs';
import {terminals,endpointKey,edgeKey} from './connectivity.mjs';

export function createWebGLView(canvas,{onSelect=()=>{},onLayout=()=>{},onProjectPose=()=>{}}={}) {
  const renderer=new T.WebGLRenderer({canvas,antialias:true,alpha:false,powerPreference:'high-performance'});
  renderer.outputColorSpace=T.SRGBColorSpace;
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.02;
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFSoftShadowMap;
  renderer.setPixelRatio(Math.min(2,window.devicePixelRatio||1));
  const scene=new T.Scene();
  let environment;
  try {const room=new RoomEnvironment(),pmrem=new T.PMREMGenerator(renderer);environment=pmrem.fromScene(room,.025);scene.environment=environment.texture;room.dispose();pmrem.dispose()}catch{ /* Direct lights remain available. */ }
  scene.environmentIntensity=.52;
  const hemi=new T.HemisphereLight(0xf8fbff,0xa0a8ae,1.25);scene.add(hemi);
  const sun=new T.DirectionalLight(0xfffaf0,2.4);sun.position.set(.9,1.3,1.1);sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);sun.shadow.camera.left=-.6;sun.shadow.camera.right=.6;sun.shadow.camera.top=.55;sun.shadow.camera.bottom=-.55;sun.shadow.camera.near=.04;sun.shadow.camera.far=4;sun.shadow.normalBias=.00035;sun.shadow.bias=-.00015;sun.shadow.radius=3;scene.add(sun,sun.target);
  const fill=new T.DirectionalLight(0xd7e6ff,.65);fill.position.set(-1,.7,-.8);scene.add(fill);
  const rim=new T.DirectionalLight(0xfaf1da,1.15);rim.position.set(-.65,.85,.7);scene.add(rim);
  function gridTexture(dark) {
    const tile=document.createElement('canvas');tile.width=tile.height=512;const ctx=tile.getContext('2d');
    ctx.fillStyle=dark?'#263341':'#e2e7eb';ctx.fillRect(0,0,512,512);
    for(let i=0;i<10;i++){ctx.strokeStyle=dark?'rgba(181,199,217,.16)':'rgba(58,78,100,.18)';ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(i*51.2,0);ctx.lineTo(i*51.2,512);ctx.moveTo(0,i*51.2);ctx.lineTo(512,i*51.2);ctx.stroke()}
    ctx.strokeStyle=dark?'rgba(181,199,217,.30)':'rgba(58,78,100,.25)';ctx.lineWidth=2;ctx.strokeRect(0,0,512,512);
    const tex=new T.CanvasTexture(tile);tex.colorSpace=T.SRGBColorSpace;tex.wrapS=tex.wrapT=T.RepeatWrapping;tex.repeat.set(16,12);tex.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());return tex;
  }
  const lightGrid=gridTexture(false),darkGrid=gridTexture(true);
  const floor=new T.Mesh(new T.PlaneGeometry(8,6),new T.MeshStandardMaterial({color:0xffffff,map:lightGrid,roughness:.85,metalness:0}));floor.rotation.x=-Math.PI/2;floor.receiveShadow=true;scene.add(floor);

  const line=new T.Mesh(new T.PlaneGeometry(2.4,.036),new T.MeshStandardMaterial({color:0x202830,roughness:.92}));line.rotation.x=-Math.PI/2;line.position.set(.5,.0013,0);line.receiveShadow=true;scene.add(line);
  const {bot,wheels,sensors,groups}=createRobotMesh();scene.add(bot);
  const defaults=Object.fromEntries(movableParts.map(id=>[id,{position:groups[id].position.clone(),yaw:groups[id].rotation.y}]));
  const customRoot=new T.Group();customRoot.name='Custom design';customRoot.userData.partId='robot';customRoot.visible=false;scene.add(customRoot);
  // Clone the exact stock component meshes once, before any simulation motion.
  // Local origin is the centre of the base footprint at the bottom of the mesh.
  const templates=Object.fromEntries(Object.keys(catalog).map(type=>{
    const mesh=groups[type].clone(true);mesh.position.set(0,0,0);mesh.quaternion.identity();
    mesh.traverse(o=>{delete o.userData.partId;if(o.isMesh&&sensors.some(sensor=>sensor.material===o.material)){o.material=o.material.clone();o.material.emissive.setHex(0x000000);o.material.emissiveIntensity=0;}});
    // The driver template gets a separate generic control header. It is not
    // a manufacturer footprint; the stock robot mesh remains unchanged.
    if(type==='driver'){
      const header=new T.Mesh(new T.BoxGeometry(.0102,.004,.0026),new T.MeshStandardMaterial({color:0x26282d,roughness:.75}));
      header.position.set(-.01519,.0039,.0134);mesh.add(header);
      for(const t of terminals[type].filter(t=>t.kind==='signal')){
        const contact=new T.Mesh(new T.BoxGeometry(.00065,.0025,.00065),new T.MeshStandardMaterial({color:0xc49a5b,metalness:.7,roughness:.35}));
        contact.position.set(t.position[0],t.position[1]-.00125,t.position[2]);mesh.add(contact);
      }
    }
    // Catalog-only motor contacts on the upper gearbox housing; original simulation mesh stays unchanged.
    if(type.startsWith('motor-'))for(const t of terminals[type]){
      const contact=new T.Mesh(new T.BoxGeometry(.002,.003,.002),new T.MeshStandardMaterial({color:0xc9a35a,metalness:.7,roughness:.35}));
      contact.position.set(...t.position);contact.position.y-=.0015;mesh.add(contact);
    }
    const box=new T.Box3().setFromObject(mesh,true),centre=box.getCenter(new T.Vector3());
    mesh.position.set(-centre.x,-box.min.y,-centre.z);
    const wrapper=new T.Group();wrapper.add(mesh);return [type,wrapper];
  }));
  const wiresRoot=new T.Group();wiresRoot.name='Project wires';customRoot.add(wiresRoot);
  const wireMaterials={supply:new T.MeshStandardMaterial({color:0xb93435}),ground:new T.MeshStandardMaterial({color:0x30363c}),motor:new T.MeshStandardMaterial({color:0xba8732}),signal:new T.MeshStandardMaterial({color:0x257aa9})};
  let wires=[];
  let design=false,custom=false,project=[],customGroups={},layout=emptyLayout(),snap=true,drag=null;
  function activeGroups(){return custom?customGroups:groups}
  function activeRoot(){return custom?customRoot:bot}
  function movable(id){return custom?Object.hasOwn(customGroups,id):movableParts.includes(id)}
  function poseOf(id){return custom?project.find(p=>p.id===id)?.pose:layout[id]}
  function refreshWires(){
    for(const mesh of [...wiresRoot.children]){mesh.geometry.dispose();mesh.removeFromParent();}
    const positions=[],incident=new Map();
    for(const w of wires)for(const e of [w.from,w.to]){const key=endpointKey(e);if(!incident.has(key))incident.set(key,[]);incident.get(key).push(edgeKey(w));}
    for(const keys of incident.values())keys.sort();
    for(const w of wires){
      const a=customGroups[w.from.part],b=customGroups[w.to.part];if(!a||!b)continue;
      const ta=terminals[a.userData.type].find(t=>t.id===w.from.port),tb=terminals[b.userData.type].find(t=>t.id===w.to.port);
      const point=(g,t)=>customRoot.worldToLocal(g.children[0].localToWorld(new T.Vector3(...t.position)));
      const start=point(a,ta),end=point(b,tb);
      const aa=incident.get(endpointKey(w.from)),bb=incident.get(endpointKey(w.to)),key=edgeKey(w);
      const branch=aa.length>1||bb.length>1;
      const rise=(keys)=>keys.length>1?keys.indexOf(key)/(keys.length-1)*.012:0;
      const h=Math.max(start.y,end.y)+.018+Math.max(rise(aa),rise(bb));
      const first=branch?start.clone().lerp(end,.08):start.clone(),last=branch?end.clone().lerp(start,.08):end.clone();first.y=h;last.y=h;
      const curve=new T.CatmullRomCurve3([start,first,last,end]);
      const wire=new T.Mesh(new T.TubeGeometry(curve,24,.0011,8,false),wireMaterials[ta.kind]);wiresRoot.add(wire);
      positions.push([start.toArray(),end.toArray()]);
    }
    canvas.dataset.wireCount=String(positions.length);canvas.dataset.wireEndpoints=JSON.stringify(positions);
  }
  function applyProject(){for(const p of project){const g=customGroups[p.id];if(!g)continue;g.position.set(p.pose.x/1000,p.pose.y/1000,p.pose.z/1000);g.rotation.y=p.pose.yaw*Math.PI/180;}refreshWires();}
  function setProject(next,{snap:enabled=true,connections=wires}={}){
    snap=enabled;project=next;wires=connections;
    const ids=new Set(next.map(p=>p.id));
    if(custom&&selected!=='robot'&&(!ids.has(selected)||customGroups[selected]?.userData.type!==next.find(p=>p.id===selected)?.type))selectPart('robot',{notify:false});
    for(const [id,g] of Object.entries(customGroups))if(!ids.has(id)||g.userData.type!==next.find(p=>p.id===id)?.type){g.removeFromParent();delete customGroups[id];}
    for(const p of next)if(!customGroups[p.id]){const g=templates[p.type].clone(true);g.name=catalog[p.type];g.userData={partId:p.id,type:p.type};customGroups[p.id]=g;customRoot.add(g)}
    applyProject();canvas.dataset.projectCount=String(next.length);draw();
  }
  function setCustom(value){if(value===custom)return;selectPart('robot',{notify:false});custom=value;customRoot.visible=value;bot.visible=!value;view='';canvas.dataset.customMode=String(value);refreshBackdrop()}
  function applyLayout(){for(const id of movableParts){const g=groups[id],base=defaults[id],p=design?layout[id]:{x:0,y:0,z:0,yaw:0};g.position.copy(base.position).add(new T.Vector3(p.x/1000,p.y/1000,p.z/1000));g.rotation.y=base.yaw+p.yaw*Math.PI/180;}groups.harness.visible=!design;}
  function setLayout(next,{snap:enabled=true}={}){layout=next;snap=enabled;applyLayout();draw()}
  function setDesign(value){if(value===design)return;design=value;view='';applyLayout();refreshBackdrop();canvas.dataset.designMode=String(design);}

  // Subtle contact shadow prevents the model looking detached on a plain workbench.
  const shadowCanvas=document.createElement('canvas');shadowCanvas.width=128;shadowCanvas.height=128;
  const shadowCtx=shadowCanvas.getContext('2d');const shadowGradient=shadowCtx.createRadialGradient(64,64,5,64,64,64);shadowGradient.addColorStop(0,'rgba(16,23,30,.48)');shadowGradient.addColorStop(.55,'rgba(16,23,30,.25)');shadowGradient.addColorStop(1,'rgba(24,33,45,0)');shadowCtx.fillStyle=shadowGradient;shadowCtx.fillRect(0,0,128,128);
  const contactShadow=new T.Mesh(new T.PlaneGeometry(.245,.19),new T.MeshBasicMaterial({map:new T.CanvasTexture(shadowCanvas),transparent:true,depthWrite:false,opacity:.94}));contactShadow.rotation.x=-Math.PI/2;contactShadow.position.y=.0015;scene.add(contactShadow);
  const camera=new T.PerspectiveCamera(42,1,.005,15);
  let controls=new OrbitControls(camera,canvas),view='',theme='',style='',lastPosition=new T.Vector3(),hasFrame=false,lastFrame;
  controls.enableDamping=false;controls.enablePan=true;controls.minDistance=.095;controls.maxDistance=4;controls.maxPolarAngle=Math.PI*.49;controls.screenSpacePanning=true;
  const target=new T.Vector3();
  function resize(){const w=Math.max(1,canvas.clientWidth),h=Math.max(1,canvas.clientHeight);if(renderer.domElement.width!==Math.round(w*renderer.getPixelRatio())||renderer.domElement.height!==Math.round(h*renderer.getPixelRatio())){renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();}}
  let updatingFrame=false,disposed=false;
  function draw(){if(disposed||updatingFrame||canvas.hidden)return;resize();renderer.render(scene,camera)}
  controls.addEventListener('change',draw);
  const raycaster=new T.Raycaster(),pointer=new T.Vector2(),highlightMaterial=new T.LineBasicMaterial({color:0x1680ea,transparent:true,opacity:.88});
  let highlighted=[],down=null,selected='robot';
  function selectPart(id,{notify=true}={}){
    const gs=activeGroups();const next=Object.hasOwn(gs,id)?id:'robot';
    if(next===selected)return;
    for(const lines of highlighted){lines.parent?.remove(lines);lines.geometry.dispose();}highlighted=[];
    selected=next;canvas.dataset.selectedPart=next;
    if(next!=='robot'){
      const meshes=[];gs[next].traverse(obj=>{if(obj.isMesh&&!obj.isInstancedMesh&&obj.geometry)meshes.push(obj)});
      for(const obj of meshes){const geometry=new T.EdgesGeometry(obj.geometry,32),lines=new T.LineSegments(geometry,highlightMaterial);lines.name='Selection outline';lines.renderOrder=2;obj.add(lines);highlighted.push(lines);}
    }
    draw();if(notify)onSelect(next);
  }
  function setRay(event){const rect=canvas.getBoundingClientRect();pointer.set(2*(event.clientX-rect.left)/rect.width-1,1-2*(event.clientY-rect.top)/rect.height);raycaster.setFromCamera(pointer,camera);}
  function pick(event){setRay(event);for(const hit of raycaster.intersectObject(activeRoot(),true)){if(!hit.object.isMesh||hit.object.parent===wiresRoot)continue;let node=hit.object;while(node&&!node.userData.partId)node=node.parent;if(node?.visible&&node.userData.partId)return node.userData.partId;}return 'robot';}
  function onDown(event){if(!event.isPrimary||event.button!==0)return;down={x:event.clientX,y:event.clientY,id:event.pointerId};
    if(!design)return;const id=pick(event);if(!movable(id))return;
    selectPart(id);const group=activeGroups()[id],origin=group.getWorldPosition(new T.Vector3()),plane=new T.Plane(new T.Vector3(0,1,0),-origin.y),start=raycaster.ray.intersectPlane(plane,new T.Vector3());if(!start)return;
    drag={id,pointerId:event.pointerId,start,plane,pose:{...poseOf(id)},moved:false};controls.enabled=false;canvas.setPointerCapture(event.pointerId);event.preventDefault();event.stopImmediatePropagation();
  }
  function onMove(event){if(!drag||drag.pointerId!==event.pointerId)return;event.preventDefault();event.stopImmediatePropagation();setRay(event);const next=raycaster.ray.intersectPlane(drag.plane,new T.Vector3());if(!next)return;
    if(!drag.moved&&Math.hypot(event.clientX-down.x,event.clientY-down.y)<4)return;drag.moved=true;
    const delta=next.sub(drag.start),pose=clampPose({...drag.pose,x:drag.pose.x+delta.x*1000,z:drag.pose.z+delta.z*1000},snap);pose.y=drag.pose.y;pose.yaw=drag.pose.yaw;if(custom){project=project.map(p=>p.id===drag.id?{...p,pose}:p);applyProject();draw();onProjectPose(drag.id,pose)}else{layout={...layout,[drag.id]:pose};applyLayout();draw();onLayout(drag.id,pose);}
  }
  function cancelDrag(){if(!drag)return;const id=drag.pointerId;drag=null;down=null;controls.enabled=true;if(canvas.hasPointerCapture(id))canvas.releasePointerCapture(id)}
  function endDrag(event){if(!drag||event.pointerId!==drag.pointerId)return false;cancelDrag();event.stopImmediatePropagation();return true;}
  function onUp(event){if(endDrag(event))return;if(!down||event.pointerId!==down.id)return;const d=down;down=null;if(Math.hypot(event.clientX-d.x,event.clientY-d.y)>5)return;selectPart(pick(event));}
  function onCancel(event){if(!endDrag(event))down=null;}
  canvas.addEventListener('pointerdown',onDown,true);canvas.addEventListener('pointermove',onMove,true);canvas.addEventListener('pointerup',onUp,true);canvas.addEventListener('pointercancel',onCancel,true);canvas.dataset.selectedPart='robot';
  function setStyle(value){style=value;const realistic=value==='material'||value==='studio';applyMaterialStyle(realistic?'material':'technical');scene.environmentIntensity=realistic?.98:.35;hemi.intensity=realistic?.55:1.55;sun.intensity=realistic?3.15:1.75;fill.intensity=realistic?.6:.85;rim.intensity=realistic?1.15:0;renderer.toneMappingExposure=realistic?.88:1.1;canvas.dataset.renderStyle=value;refreshBackdrop();}

  function refreshBackdrop(){const dark=theme==='dark',studio=style==='studio';scene.background=new T.Color(dark?0x202935:0xf0f2f5);floor.material.map=studio?null:(dark?darkGrid:lightGrid);floor.material.color.setHex(studio?(dark?0x303944:0xe6e9eb):0xffffff);floor.material.needsUpdate=true;line.visible=!studio&&!design;line.material.color.setHex(dark?0x101a24:0x202830);}
  function setTheme(value){theme=value;refreshBackdrop();}
  function setCamera(mode,position){view=mode;const close=mode!=='track';target.copy(close?position:new T.Vector3(.5,0,0));target.y=mode==='track'?.035:custom?.015:.052;controls.target.copy(target);
    if(mode==='top') camera.position.copy(target).add(new T.Vector3(0,custom?.75:.40,.0001));
    else if(mode==='track') camera.position.copy(target).add(new T.Vector3(1.02,1.72,1.58));
    else camera.position.copy(target).add(new T.Vector3(...(custom?[.40,.36,.46]:[.205,.185,.235])));
    camera.lookAt(target);controls.update();
  }
  const position=new T.Vector3();
  function render(frame,{camera:mode='focus',theme:requestedTheme='light',fault='none',style:requestedStyle='material'}={}) {
    lastFrame=frame;
    if(![frame.x,frame.y,frame.heading].every(Number.isFinite))return;
    // OrbitControls.update() emits change during frame updates. Render once,
    // after all pose, camera and material state has been applied.
    updatingFrame=true;
    try{
      position.set(design?0:frame.x,0,design?0:frame.y);bot.position.copy(position);bot.rotation.y=design?0:-frame.heading;
      contactShadow.position.set(position.x,.0015,position.z);contactShadow.rotation.z=design?0:frame.heading;contactShadow.visible=!design;
      sun.target.position.copy(position);sun.position.copy(position).add(new T.Vector3(.7,1.1,.8));
      wheels[0].rotation.z=design?0:-frame.leftTicks*Math.PI*2/48;wheels[1].rotation.z=design?0:-frame.rightTicks*Math.PI*2/48;
      // Left corresponds to positive lateral coordinate in the plant.
      sensors[0].material.emissive.setHex(!design&&fault==='left-sensor-open'?0xb7242b:0x000000);sensors[0].material.emissiveIntensity=!design&&fault==='left-sensor-open'?.65:0;
      if(requestedTheme!==theme)setTheme(requestedTheme);
      if(requestedStyle!==style)setStyle(requestedStyle);
      if(view!==mode||!hasFrame)setCamera(mode,position);
      else if(mode!=='track') { const delta=new T.Vector3().subVectors(position,lastPosition);camera.position.add(delta);controls.target.add(delta);controls.update(); }
      lastPosition.copy(position);hasFrame=true;
    }finally{updatingFrame=false;}
    draw();
    canvas.dataset.renderer='webgl';canvas.dataset.designMode=String(design);canvas.dataset.leftTicks=design?'':String(frame.leftTicks);canvas.dataset.rightTicks=design?'':String(frame.rightTicks);
  }
  let drawingContext;
  return {render,selectPart,setLayout,setDesign,setCustom,setProject,cancelDrag,drawing({cancelled}={}){return createAssemblyDrawing(activeRoot(),{design,custom,cancelled,context:()=>drawingContext??=createDrawingContext()})},reset(){if(lastFrame){position.set(design?0:lastFrame.x,0,design?0:lastFrame.y);setCamera(view,position);draw()}},dispose(){if(disposed)return;disposed=true;drawingContext?.dispose();canvas.removeEventListener('pointerdown',onDown,true);canvas.removeEventListener('pointerup',onUp,true);canvas.removeEventListener('pointermove',onMove,true);canvas.removeEventListener('pointercancel',onCancel,true);controls.dispose();for(const lines of highlighted){lines.parent?.remove(lines);lines.geometry.dispose()}highlightMaterial.dispose();environment?.dispose();lightGrid.dispose();darkGrid.dispose();renderer.dispose();renderer.forceContextLoss()}};
}

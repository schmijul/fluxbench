import {THREE as T,OrbitControls,RoomEnvironment} from './vendor/three-robotics.mjs';
import {createRobotMesh,applyMaterialStyle} from './mesh-robot.mjs';
import {createAssemblyDrawing} from './assembly-drawing.mjs';

export function createWebGLView(canvas,{onSelect=()=>{}}={}) {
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
  // Subtle contact shadow prevents the model looking detached on a plain workbench.
  const shadowCanvas=document.createElement('canvas');shadowCanvas.width=128;shadowCanvas.height=128;
  const shadowCtx=shadowCanvas.getContext('2d');const shadowGradient=shadowCtx.createRadialGradient(64,64,5,64,64,64);shadowGradient.addColorStop(0,'rgba(16,23,30,.48)');shadowGradient.addColorStop(.55,'rgba(16,23,30,.25)');shadowGradient.addColorStop(1,'rgba(24,33,45,0)');shadowCtx.fillStyle=shadowGradient;shadowCtx.fillRect(0,0,128,128);
  const contactShadow=new T.Mesh(new T.PlaneGeometry(.245,.19),new T.MeshBasicMaterial({map:new T.CanvasTexture(shadowCanvas),transparent:true,depthWrite:false,opacity:.94}));contactShadow.rotation.x=-Math.PI/2;contactShadow.position.y=.0015;scene.add(contactShadow);
  const camera=new T.PerspectiveCamera(42,1,.005,15);
  let controls=new OrbitControls(camera,canvas),view='',theme='',style='',lastPosition=new T.Vector3(),hasFrame=false,lastFrame;
  controls.enableDamping=false;controls.enablePan=true;controls.minDistance=.095;controls.maxDistance=4;controls.maxPolarAngle=Math.PI*.49;controls.screenSpacePanning=true;
  const target=new T.Vector3();
  function resize(){const w=Math.max(1,canvas.clientWidth),h=Math.max(1,canvas.clientHeight);if(renderer.domElement.width!==Math.round(w*renderer.getPixelRatio())||renderer.domElement.height!==Math.round(h*renderer.getPixelRatio())){renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();}}
  function draw(){resize();renderer.render(scene,camera)}
  controls.addEventListener('change',draw);
  const raycaster=new T.Raycaster(),pointer=new T.Vector2(),highlightMaterial=new T.LineBasicMaterial({color:0x1680ea,transparent:true,opacity:.88});
  let highlighted=[],down=null,selected='robot';
  function selectPart(id,{notify=true}={}){
    const next=Object.hasOwn(groups,id)?id:'robot';
    if(next===selected)return;
    for(const lines of highlighted){lines.parent?.remove(lines);lines.geometry.dispose();}highlighted=[];
    selected=next;canvas.dataset.selectedPart=next;
    if(next!=='robot'){
      const meshes=[];groups[next].traverse(obj=>{if(obj.isMesh&&!obj.isInstancedMesh&&obj.geometry)meshes.push(obj)});
      for(const obj of meshes){const geometry=new T.EdgesGeometry(obj.geometry,32),lines=new T.LineSegments(geometry,highlightMaterial);lines.name='Selection outline';lines.renderOrder=2;obj.add(lines);highlighted.push(lines);}
    }
    draw();if(notify)onSelect(next);
  }
  function onDown(event){if(event.isPrimary&&event.button===0)down={x:event.clientX,y:event.clientY,id:event.pointerId}}
  function onUp(event){if(!down||event.pointerId!==down.id)return;const d=down;down=null;if(Math.hypot(event.clientX-d.x,event.clientY-d.y)>5)return;
    const rect=canvas.getBoundingClientRect();pointer.set(2*(event.clientX-rect.left)/rect.width-1,1-2*(event.clientY-rect.top)/rect.height);raycaster.setFromCamera(pointer,camera);
    const hit=raycaster.intersectObject(bot,true).find(result=>result.object.isMesh);let node=hit?.object;while(node&&!node.userData.partId)node=node.parent;
    selectPart(node?.userData.partId||'robot');
  }
  canvas.addEventListener('pointerdown',onDown);canvas.addEventListener('pointerup',onUp);canvas.addEventListener('pointercancel',()=>{down=null});canvas.dataset.selectedPart='robot';
  function setStyle(value){style=value;const realistic=value==='material'||value==='studio';applyMaterialStyle(realistic?'material':'technical');scene.environmentIntensity=realistic?.98:.35;hemi.intensity=realistic?.55:1.55;sun.intensity=realistic?3.15:1.75;fill.intensity=realistic?.6:.85;rim.intensity=realistic?1.15:0;renderer.toneMappingExposure=realistic?.88:1.1;canvas.dataset.renderStyle=value;refreshBackdrop();}

  function refreshBackdrop(){const dark=theme==='dark',studio=style==='studio';scene.background=new T.Color(dark?0x202935:0xf0f2f5);floor.material.map=studio?null:(dark?darkGrid:lightGrid);floor.material.color.setHex(studio?(dark?0x303944:0xe6e9eb):0xffffff);floor.material.needsUpdate=true;line.visible=!studio;line.material.color.setHex(dark?0x101a24:0x202830);}
  function setTheme(value){theme=value;refreshBackdrop();}
  function setCamera(mode,position){view=mode;const close=mode!=='track';target.copy(close?position:new T.Vector3(.5,0,0));target.y=mode==='track'?.035:.052;controls.target.copy(target);
    if(mode==='top') camera.position.copy(target).add(new T.Vector3(0,.40,.0001));
    else if(mode==='track') camera.position.copy(target).add(new T.Vector3(1.02,1.72,1.58));
    else camera.position.copy(target).add(new T.Vector3(.205,.185,.235));
    camera.lookAt(target);controls.update();
  }
  const position=new T.Vector3();
  function render(frame,{camera:mode='focus',theme:requestedTheme='light',fault='none',style:requestedStyle='material'}={}) {
    lastFrame=frame;
    if(![frame.x,frame.y,frame.heading].every(Number.isFinite))return;
    position.set(frame.x,0,frame.y);bot.position.copy(position);bot.rotation.y=-frame.heading;
    contactShadow.position.set(frame.x,.0015,frame.y);contactShadow.rotation.z=frame.heading;
    sun.target.position.copy(position);sun.position.copy(position).add(new T.Vector3(.7,1.1,.8));
    wheels[0].rotation.z=-frame.leftTicks*Math.PI*2/48;wheels[1].rotation.z=-frame.rightTicks*Math.PI*2/48;
    // Left corresponds to positive lateral coordinate in the plant.
    sensors[0].material.emissive.setHex(fault==='left-sensor-open'?0xb7242b:0x000000);sensors[0].material.emissiveIntensity=fault==='left-sensor-open'?.65:0;
    if(requestedTheme!==theme)setTheme(requestedTheme);
    if(requestedStyle!==style)setStyle(requestedStyle);
    if(view!==mode||!hasFrame)setCamera(mode,position);
    else if(mode!=='track') { const delta=new T.Vector3().subVectors(position,lastPosition);camera.position.add(delta);controls.target.add(delta);controls.update(); }
    lastPosition.copy(position);hasFrame=true;draw();
    canvas.dataset.renderer='webgl';canvas.dataset.leftTicks=String(frame.leftTicks);canvas.dataset.rightTicks=String(frame.rightTicks);
  }
  return {render,selectPart,drawing(){return createAssemblyDrawing(bot)},reset(){if(lastFrame){position.set(lastFrame.x,0,lastFrame.y);setCamera(view,position);draw()}},dispose(){canvas.removeEventListener('pointerdown',onDown);canvas.removeEventListener('pointerup',onUp);controls.dispose();for(const lines of highlighted){lines.parent?.remove(lines);lines.geometry.dispose()}highlightMaterial.dispose();environment?.dispose();lightGrid.dispose();darkGrid.dispose();renderer.dispose()}};
}

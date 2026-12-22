import {THREE as T} from './vendor/three-robotics.mjs';

// Model-local bounds from the actual mesh transforms, not a second set of CAD dimensions.
export function measureAssembly(assembly) {
  const box=new T.Box3().setFromObject(assembly,true);
  if(box.isEmpty()) throw Error('Empty assembly');
  const size=box.getSize(new T.Vector3()),center=box.getCenter(new T.Vector3());
  return {size,center,mm:{length:size.x*1000,width:size.z*1000,height:size.y*1000}};
}
export function drawingViews(size) {
  return [
    {name:'TOP',axes:'X / Z',direction:[0,1,0],up:[0,0,-1],w:size.x,h:size.z},
    {name:'FRONT',axes:'Z / Y',direction:[1,0,0],up:[0,1,0],w:size.z,h:size.y},
    {name:'SIDE',axes:'X / Y',direction:[0,0,1],up:[0,1,0],w:size.x,h:size.y},
  ];
}
function arrow(ctx,x,y,dx,dy){ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+dx*8-dy*3,y+dy*8+dx*3);ctx.lineTo(x+dx*8+dy*3,y+dy*8-dx*3);ctx.closePath();ctx.fill()}
function dimension(ctx,x0,y0,x1,y1,label,vertical=false){
  ctx.strokeStyle='#363f49';ctx.fillStyle='#363f49';ctx.lineWidth=1.4;ctx.beginPath();ctx.moveTo(x0,y0);ctx.lineTo(x1,y1);ctx.stroke();
  arrow(ctx,x0,y0,vertical?0:1,vertical?1:0);arrow(ctx,x1,y1,vertical?0:-1,vertical?-1:0);
  ctx.save();ctx.translate((x0+x1)/2,(y0+y1)/2);if(vertical)ctx.rotate(-Math.PI/2);
  ctx.font='600 17px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';const width=ctx.measureText(label).width+14;ctx.fillStyle='white';ctx.fillRect(-width/2,-13,width,26);ctx.fillStyle='#26313d';ctx.fillText(label,0,0);ctx.restore();
}
function guide(ctx,x0,y0,x1,y1){ctx.strokeStyle='#a2abb4';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(x0,y0);ctx.lineTo(x1,y1);ctx.stroke()}

const tileW=650,tileH=460;
// One offscreen renderer per studio. Retain the compiled drawing shaders instead
// of creating and force-losing a WebGL context for every export.
export function createDrawingContext(){
  const renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});renderer.setSize(tileW,tileH,false);renderer.setPixelRatio(1);renderer.outputColorSpace=T.SRGBColorSpace;
  renderer.toneMapping=T.NoToneMapping;
  const fill=new T.MeshStandardMaterial({color:0xf9fafb,metalness:0,roughness:.9});
  const edge=new T.LineBasicMaterial({color:0x34404b});
  return {renderer,fill,edge,dispose(){renderer.dispose();renderer.forceContextLoss();fill.dispose();edge.dispose();}};
}
const nextPaint=()=>new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)));
// A depth-tested orthographic rendering of the currently displayed assembly.
// This is an illustrative reference drawing; no hidden-line/tolerance or fabrication guarantee.
export async function createAssemblyDrawing(source,{design=false,custom=false,context,cancelled=()=>false}={}) {
  const assembly=source.clone(true);assembly.position.set(0,0,0);assembly.quaternion.identity();assembly.scale.set(1,1,1);
  const omit=[];assembly.traverse(o=>{if(!o.visible||o.isLineSegments||(o.isMesh&&o.material?.transparent&&o.material?.depthWrite===false))omit.push(o)});for(const o of omit)o.removeFromParent();
  // Snapshot before yielding, so live playback/other-tab edits cannot change the drawing's pose.
  await nextPaint();if(cancelled())return null;
  const owned=!context;context=typeof context==='function'?context():context??createDrawingContext();
  const {renderer,fill,edge}=context;const edgeGeometries=new Map();
  try {
    const {size,center,mm}=measureAssembly(assembly),views=drawingViews(size);
    const meshes=[];assembly.traverse(o=>{if(o.isMesh)meshes.push(o)});
    for(const mesh of meshes){mesh.material=fill;if(!mesh.isInstancedMesh){let geometry=edgeGeometries.get(mesh.geometry);if(!geometry){geometry=new T.EdgesGeometry(mesh.geometry,28);edgeGeometries.set(mesh.geometry,geometry)}mesh.add(new T.LineSegments(geometry,edge))}}
    const scene=new T.Scene();scene.background=new T.Color(0xffffff);scene.add(assembly,new T.HemisphereLight(0xffffff,0xadb4bd,1.9));
    const light=new T.DirectionalLight(0xffffff,2.1);light.position.set(2,3,4);scene.add(light);
    const columns=3,margin=32,gap=16,header=110,footer=86;
    const sheet=document.createElement('canvas');sheet.width=margin*2+columns*tileW+(columns-1)*gap;sheet.height=header+tileH+footer;
    const ctx=sheet.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,sheet.width,sheet.height);
    ctx.fillStyle='#16232d';ctx.font='700 36px system-ui';ctx.fillText('FLUXBENCH  /  ROBOTICS',margin,50);ctx.font='19px system-ui';ctx.fillStyle='#4b5964';ctx.fillText(custom?'Custom project • visual geometry only • dimensions in mm':design?'Design layout • no harness or validated fit • dimensions in mm':'Line follower • orthographic assembly reference • dimensions in mm',margin,82);
    const pixelsPerMetre=Math.min((tileW-150)/Math.max(...views.map(v=>v.w)),(tileH-125)/Math.max(...views.map(v=>v.h)));
    for(const [index,view] of views.entries()){
      await nextPaint();if(cancelled())return null;
      const x=margin+index*(tileW+gap),y=header;
      const fw=tileW/pixelsPerMetre,fh=tileH/pixelsPerMetre;const camera=new T.OrthographicCamera(-fw/2,fw/2,fh/2,-fh/2,.01,10);
      camera.up.set(...view.up);camera.position.copy(center).add(new T.Vector3(...view.direction));camera.lookAt(center);renderer.render(scene,camera);
      ctx.drawImage(renderer.domElement,x,y,tileW,tileH);ctx.strokeStyle='#d5dbe0';ctx.lineWidth=1;ctx.strokeRect(x+.5,y+.5,tileW-1,tileH-1);
      ctx.font='700 20px system-ui';ctx.fillStyle='#1b2832';ctx.textAlign='left';ctx.fillText(view.name,x+13,y+30);ctx.font='14px system-ui';ctx.fillStyle='#6b7783';ctx.fillText(view.axes,x+13,y+52);
      const cx=x+tileW/2,cy=y+tileH/2,halfW=view.w*pixelsPerMetre/2,halfH=view.h*pixelsPerMetre/2;
      const left=cx-halfW,right=cx+halfW,top=cy-halfH,bottom=cy+halfH,dy=bottom+30,dx=right+31;
      guide(ctx,left,bottom,left,dy+8);guide(ctx,right,bottom,right,dy+8);dimension(ctx,left,dy,right,dy,`${(view.w*1000).toFixed(1)} mm`);
      guide(ctx,right,top,dx+8,top);guide(ctx,right,bottom,dx+8,bottom);dimension(ctx,dx,top,dx,bottom,`${(view.h*1000).toFixed(1)} mm`,true);
    }
    ctx.textAlign='left';ctx.font='600 18px system-ui';ctx.fillStyle='#1b2832';ctx.fillText(`Model envelope: ${mm.length.toFixed(1)} × ${mm.width.toFixed(1)} × ${mm.height.toFixed(1)} mm (L × W × H)`,margin,header+tileH+32);
    ctx.font='16px system-ui';ctx.fillStyle='#5e6a74';ctx.fillText('Same display scale across views • geometry is illustrative, not a manufacturing or tolerance drawing.',margin,header+tileH+60);
    return {dataUrl:sheet.toDataURL('image/png'),mm};
  } finally {renderer.renderLists.dispose();for(const geometry of edgeGeometries.values())geometry.dispose();if(owned)context.dispose()}
}

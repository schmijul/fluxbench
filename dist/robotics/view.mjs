import { drawModel } from '../models.js';

/** Draw the simulation's planar state with three-dimensional geometry.
 * The view has no clock and never updates physics. Coordinates use metres.
 */
export function drawScene(canvas, { x, y, heading, leftTicks = 0, rightTicks = 0 }, { fault = "none", camera = "track", theme = "light" } = {}) {
  const ratio = Math.min(3, globalThis.devicePixelRatio || 1);
  const width = Math.max(1, canvas.clientWidth || 640);
  const height = Math.max(1, canvas.clientHeight || 360);
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
  const light=theme!=="dark";
  ctx.fillStyle = light?"#f0f2f4":"#19212b";
  ctx.fillRect(0, 0, width, height);
  const close=camera==='focus'||camera==='top', top=camera==='top';
  const s = close?Math.min(width/.45,height/.34):Math.min(width / 2.8, height / 1.65);
  const ox=close ? (Number.isFinite(x)?x:0) : .5, oy=close && Number.isFinite(y)?y:0;
  const project = ([px, py, pz]) => top ? [width/2+s*(px-ox),height*.5+s*(py-oy)] : [
    width / 2 + s * (0.91 * (px - ox) - 0.42 * (py-oy)),
    height * (close?.62:.56) + s * (0.24 * (px - ox) + 0.52 * (py-oy) - 0.82 * pz),
  ];
  const depth = ([px, py, pz]) => 0.35 * px + 0.76 * py + 0.57 * pz;
  function path(points) {
    ctx.beginPath();
    points.forEach((point, index) => {
      const [u, v] = project(point);
      if (index === 0) ctx.moveTo(u, v);
      else ctx.lineTo(u, v);
    });
  }
  function polygon(points, color, outline) {
    path(points);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    if (outline) {
      ctx.strokeStyle = outline;
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }
  }
  const l = -0.5, r = 1.5, n = -0.5, f = 0.5;
  polygon([[r,n,0],[r,f,0],[r,f,-0.05],[r,n,-0.05]], light?"#adb8c3":"#243544");
  polygon([[l,f,0],[r,f,0],[r,f,-0.05],[l,f,-0.05]], light?"#bac3cb":"#293d4d");
  polygon([[l,n,0],[r,n,0],[r,f,0],[l,f,0]], light?"#e5e9ec":"#334554",light?"#d0d7df":"#647687");
  ctx.strokeStyle = light?"#c8d0d9":"#506476";
  ctx.lineWidth = 0.8;
  for (let i = 1; i < 40; i++) {
    const xx = l + i / 20;
    path([[xx,n,0],[xx,f,0]]); ctx.stroke();
  }
  for (let i = 1; i < 20; i++) {
    const yy = n + i / 20;
    path([[l,yy,0],[r,yy,0]]); ctx.stroke();
  }
  polygon([[l,-0.018,0],[r,-0.018,0],[r,0.018,0],[l,0.018,0]], "#091525");
  if (![x, y, heading].every(Number.isFinite)) return;
  const c = Math.cos(heading), h = Math.sin(heading);
  const world = ([u,v,w]) => [x + c*u - h*v, y + h*u + c*v, w];
  const faces = [];
  const boardDrawing = [];
  function face(points, color) {
    const vertices = points.map(world);
    faces.push({ vertices, color, order: vertices.reduce((sum,p) => sum + depth(p), 0) / vertices.length });
  }
  function box(x0,y0,z0,x1,y1,z1, colors) {
    face([[x0,y0,z0],[x1,y0,z0],[x1,y0,z1],[x0,y0,z1]], colors[1]);
    face([[x0,y1,z0],[x1,y1,z0],[x1,y1,z1],[x0,y1,z1]], colors[2]);
    face([[x0,y0,z0],[x0,y1,z0],[x0,y1,z1],[x0,y0,z1]], colors[2]);
    face([[x1,y0,z0],[x1,y1,z0],[x1,y1,z1],[x1,y0,z1]], colors[1]);
    face([[x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1]], colors[0]);
  }
  if(typeof ctx.save==='function') {ctx.save();ctx.shadowColor='rgba(25,35,45,.22)';ctx.shadowBlur=close?18:5;ctx.shadowOffsetY=close?6:2;}
  polygon([[-0.10,-0.09,0],[0.105,-0.09,0],[0.12,-0.075,0],[0.12,0.075,0],[0.105,0.09,0],[-0.10,0.09,0]].map(world),light?'rgba(75,90,105,.12)':'rgba(0,0,0,.24)');
  if(typeof ctx.restore==='function')ctx.restore();
  // Illustrative component geometry. Actual motion and encoder state come from the model.
  const alu=["#c9d0d6","#8895a1","#a6b0bb"], black=["#36414b","#18232b","#273441"];
  function cutCorner(x0,y0,z0,x1,y1,z1,r,colors){
    const xy=[[x0+r,y0],[x1-r,y0],[x1,y0+r],[x1,y1-r],[x1-r,y1],[x0+r,y1],[x0,y1-r],[x0,y0+r]];
    xy.forEach((v,i)=>{const n=xy[(i+1)%xy.length];face([[...v,z0],[...n,z0],[...n,z1],[...v,z1]],colors[i%2+1])});
    face(xy.map(v=>[...v,z1]),colors[0]);
  }
  cutCorner(-.09,-.065,.024,.09,.065,.031,.009,alu);
  cutCorner(-.09,-.065,.066,.09,.065,.073,.009,alu);
  for(const u of [-.079,.079])for(const v of [-.053,.053]) box(u-.006,v-.006,.031,u+.006,v+.006,.066,["#d8bd72","#a38549","#bd9b57"]);
  if (close) {
    // Reuse the workbench's Uno geometry, scaled to this illustrative chassis.
    const scale=.00056, bx=-.003, by=-.042, bz=.073;
    const pos=(u,v,w)=>[bx+u*scale,by+v*scale,bz+w*scale];
    const detailFace=(points,color)=>boardDrawing.push(()=>polygon(points.map(world),color));
    const disk=(u,v,w,r,color)=>detailFace(Array.from({length:12},(_,i)=>pos(u+r*Math.cos(i*Math.PI/6),v+r*Math.sin(i*Math.PI/6),w)),color);
    drawModel('arduino',{
      box(u,v,w,a,b,h,color){const [x0,y0,z0]=pos(u,v,w),[x1,y1,z1]=pos(u+a,v+b,w+h);
        for (const points of [[[x0,y0,z0],[x1,y0,z0],[x1,y0,z1],[x0,y0,z1]],[[x0,y1,z0],[x1,y1,z0],[x1,y1,z1],[x0,y1,z1]],[[x0,y0,z0],[x0,y1,z0],[x0,y1,z1],[x0,y0,z1]],[[x1,y0,z0],[x1,y1,z0],[x1,y1,z1],[x1,y0,z1]],[[x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1]]])detailFace(points,color)
      },
      disc:disk,
      cylinder(u,v,w,r,h,color,top=color){disk(u,v,w+h,r,top)},
      line(u,v,w,U,V,W,color,width=.5){const r=Math.max(width,.3)/2,a=Math.atan2(V-v,U-u),dx=-Math.sin(a)*r,dy=Math.cos(a)*r;detailFace([pos(u+dx,v+dy,w),pos(U+dx,V+dy,W),pos(U-dx,V-dy,W),pos(u-dx,v-dy,w)],color)},
      label(u,v,w,text,color,size){if(typeof ctx.fillText==='function')boardDrawing.push(()=>{const [px,py]=project(world(pos(u,v,w)));ctx.font=`${Math.max(3, size*s*scale)}px system-ui`;ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle=color;ctx.fillText(text,px,py)})},
    });
  } else {
    box(-.01,-.043,.073,.064,.043,.077,["#1683a6","#07576e","#116e8a"]);
    box(.014,-.014,.077,.045,.009,.087,black);
    box(.049,-.017,.077,.066,.017,.092,["#c7cdd2","#83939d","#a6b2b9"]);
  }
  cutCorner(-.081,-.042,.073,-.018,.042,.113,.008,black);
  box(-.073,-.044,.089,-.060,.044,.116,["#56636d","#35424c","#44545e"]);
  for(const u of [-.079,.079])for(const v of [-.053,.053]) face(Array.from({length:12},(_,i)=>[u+.004*Math.cos(i*Math.PI/6),v+.004*Math.sin(i*Math.PI/6),.0735]),'#75818c');
  box(.025,.017,.078,.075,.05,.083,["#b84c43","#73332e","#91362e"]);
  box(.039,.024,.083,.061,.041,.094,black);
  for(const v of [-.048,.048])box(-.028,v-.012,.031,.025,v+.012,.060,["#d2d7da","#87939d","#a5b1ba"]);
  for (const side of [-1, 1]) {
    const center = side * 0.082, inner = center - 0.014, outer = center + 0.014;
    const angle=(side===1?leftTicks:rightTicks)*Math.PI*2/48;
    const ring = Array.from({length: 24}, (_,i) => {
      const a = i * Math.PI / 12 + angle;
      return [0.039 * Math.cos(a), 0.04 + 0.039 * Math.sin(a)];
    });
    const rim = (v, point) => [point[0],v,point[1]];
    face(ring.map(p => rim(inner,p)), "#263038");
    face(ring.map(p => rim(outer,p)), "#263038");
    const mid=side>0?outer:inner;
    face(ring.map(p=>[p[0]*.63,mid+side*.0006,.04+(p[1]-.04)*.63]),"#a3acb2");
    face(ring.map(p=>[p[0]*.24,mid+side*.001,.04+(p[1]-.04)*.24]),"#47555f");
    ring.forEach((p,i) => {
      const q = ring[(i+1) % ring.length];
      face([rim(inner,p),rim(inner,q),rim(outer,q),rim(outer,p)], i % 2 ? "#303943" : "#1d252c");
    });
  }
  for (const side of [-1, 1]) {
    box(0.09,side*0.042-0.01,0.024,0.118,side*0.042+0.01,0.05,
      [fault === "left-sensor-open" && side === 1 ? "#ff8b67" : "#f7e391","#b79144","#745836"]);
  }
  faces.sort((a,b) => a.order - b.order);
  faces.forEach(({vertices,color}) => polygon(vertices,color));
  boardDrawing.forEach(draw=>draw());
  if(camera!=='top') {
    // These are illustrative visual cables, not solved or routed physical geometry.
    for (const [pts,col] of [
      [[[-.03,-.034,.112],[-.008,-.034,.128],[.046,-.032,.104]],'#b83a39'],
      [[[-.03,.034,.112],[-.006,.045,.128],[.056,.041,.101]],'#26323d']]) {
      const points=pts.map(p=>project(world(p)));ctx.beginPath();ctx.moveTo(...points[0]);if(typeof ctx.quadraticCurveTo==='function')ctx.quadraticCurveTo(...points[1],...points[2]);else{ctx.lineTo(...points[1]);ctx.lineTo(...points[2])}ctx.strokeStyle=col;ctx.lineWidth=close?3:1.3;ctx.lineCap='round';ctx.stroke();
    }
  }
}

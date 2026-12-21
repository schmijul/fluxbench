/** Draw the simulation's planar state with three-dimensional geometry.
 * The view has no clock and never updates physics. Coordinates use metres.
 */
export function drawScene(canvas, { x, y, heading }, { fault = "none" } = {}) {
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
  ctx.fillStyle = "#0e1728";
  ctx.fillRect(0, 0, width, height);
  const s = Math.min(width / 2.8, height / 1.65);
  const project = ([px, py, pz]) => [
    width / 2 + s * (0.91 * (px - 0.5) - 0.42 * py),
    height * 0.56 + s * (0.24 * (px - 0.5) + 0.52 * py - 0.82 * pz),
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
  polygon([[r,n,0],[r,f,0],[r,f,-0.05],[r,n,-0.05]], "#1b3750");
  polygon([[l,f,0],[r,f,0],[r,f,-0.05],[l,f,-0.05]], "#254459");
  polygon([[l,n,0],[r,n,0],[r,f,0],[l,f,0]], "#486477", "#b6c8d7");
  ctx.strokeStyle = "#5e7c91";
  ctx.lineWidth = 0.8;
  for (let i = 1; i < 10; i++) {
    const xx = l + i / 5;
    path([[xx,n,0],[xx,f,0]]); ctx.stroke();
  }
  for (let i = 1; i < 5; i++) {
    const yy = n + i / 5;
    path([[l,yy,0],[r,yy,0]]); ctx.stroke();
  }
  polygon([[l,-0.018,0],[r,-0.018,0],[r,0.018,0],[l,0.018,0]], "#091525");
  if (![x, y, heading].every(Number.isFinite)) return;
  const c = Math.cos(heading), h = Math.sin(heading);
  const world = ([u,v,w]) => [x + c*u - h*v, y + h*u + c*v, w];
  const faces = [];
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
  polygon([[-0.10,-0.10,0],[0.12,-0.10,0],[0.12,0.10,0],[-0.10,0.10,0]].map(world), "#273c50");
  box(-0.09,-0.08,0.032,0.09,0.08,0.076, ["#55dbca","#20988f","#197568"]);
  box(-0.045,-0.044,0.076,0.026,0.044,0.104, ["#bee5e3","#4c929d","#36677b"]);
  for (const side of [-1, 1]) {
    const center = side * 0.082, inner = center - 0.014, outer = center + 0.014;
    const ring = Array.from({length: 16}, (_,i) => {
      const a = i * Math.PI / 8;
      return [0.039 * Math.cos(a), 0.04 + 0.039 * Math.sin(a)];
    });
    const rim = (v, point) => [point[0],v,point[1]];
    face(ring.map(p => rim(inner,p)), "#293246");
    face(ring.map(p => rim(outer,p)), "#293246");
    ring.forEach((p,i) => {
      const q = ring[(i+1) % ring.length];
      face([rim(inner,p),rim(inner,q),rim(outer,q),rim(outer,p)], i % 2 ? "#253249" : "#182337");
    });
  }
  for (const side of [-1, 1]) {
    box(0.09,side*0.042-0.01,0.024,0.118,side*0.042+0.01,0.05,
      [fault === "left-sensor-open" && side === 1 ? "#ff8b67" : "#f7e391","#b79144","#745836"]);
  }
  faces.sort((a,b) => a.order - b.order);
  faces.forEach(({vertices,color}) => polygon(vertices,color));
}

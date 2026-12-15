import { drawModel, sizes, sensorPinLocal } from './models.js';
import { componentTitle, customComponentName } from './component-names.js';
import { catalog } from './data.js';
import { routeJumper } from './bench/route.js';
import { routeMetrics, projectRoutePoint, pointAlongRoute, quadraticPoints, cubicPoints } from './bench/measure-route.js';

const TAU = Math.PI * 2;
const ISO_YAW = -Math.PI / 4;
const ISO_PITCH = 0.62;
const MIN_ZOOM = 0.18;
const MAX_ZOOM = 4.5;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const finite = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;

function roundedRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, Math.abs(width) / 2, Math.abs(height) / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function polygon(ctx, points) {
  if (!points.length) return;
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i += 1) ctx.lineTo(points[i].x, points[i].y);
  ctx.closePath();
}

function pointInPolygon(point, vertices) {
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i, i += 1) {
    const a = vertices[i];
    const b = vertices[j];
    const crosses = (a.y > point.y) !== (b.y > point.y)
      && point.x < ((b.x - a.x) * (point.y - a.y)) / ((b.y - a.y) || 1e-6) + a.x;
    if (crosses) inside = !inside;
  }
  return inside;
}

function partSize(type) {
  if (type === 'rfAirPath') return { w: 118, d: 34 };
  const raw = sizes[type] || {};
  if (Array.isArray(raw)) return { w: finite(raw[0], 54), d: finite(raw[1], 38) };
  return {
    w: finite(raw.w ?? raw.width ?? raw.x, 54),
    d: finite(raw.d ?? raw.depth ?? raw.h ?? raw.height ?? raw.y, 38),
  };
}

function modelPinLocal(type, name) {
  const sensorAnchor = sensorPinLocal(type, name);
  if (sensorAnchor) return sensorAnchor;

  const fixed = {
    usrp: {
      TX: [117, 20, 7],
      RX: [9, 20, 7],
      GND: [68.6, 70.4, 9.5],
    },
    amp: {
      IN: [6, 26, 7],
      OUT: [74, 26, 7],
      EN: [32.6, 44.1, 9.5],
      GND: [45.2, 44.1, 9.5],
    },
    rfFilter: { IN: [6, 16, 7], OUT: [72, 16, 7] },
    rfAirPath: { IN: [7, 17, 7], OUT: [111, 17, 7] },
    splitter: {
      IN: [6, 24, 7],
      OUT1: [66, 13, 7],
      OUT2: [66, 35, 7],
      GND: [36, 47, 6],
    },
    antenna: {
      IN: [6, 17.5, 7],
      GND: [35, 34, 5],
    },
    iqSource: {
      IQ_OUT: [76, 26, 7],
    },
    iqMonitor: {
      IQ_IN: [6, 29, 7],
    },
    levelShifter: {
      LV1: [3.6, 13.6, 9.5],
      HV1: [54.4, 13.6, 9.5],
      LV2: [3.6, 25.6, 9.5],
      HV2: [54.4, 25.6, 9.5],
      GND: [29, 36.6, 9.5],
    },
  };
  if (fixed[type]?.[name]) return fixed[type][name];

  if (type === 'usrp') {
    const fp0 = /^FP0\.([0-7])$/.exec(name);
    if (fp0) return [32.6 + Number(fp0[1]) * 4, 70.4, 9.5];
  }

  if (type === 'fpga') {
    if (name === 'IQ_IN') return [6, 25, 7];
    if (name === 'IQ_OUT') return [110, 25, 7];
    if (name === 'GND') return [20.8, 73.6, 9.5];
    const input = /^GPIO_IN([0-7])$/.exec(name);
    if (input) return [38.6 + Number(input[1]) * 5.2, 4.4, 9.5];
    const output = /^GPIO_OUT([0-7])$/.exec(name);
    if (output) return [38.6 + Number(output[1]) * 5.2, 73.6, 9.5];
  }

  if (type === 'arduino') {
    // Match the visible Uno socket strips authored in models.js. The model
    // intentionally omits serial D0/D1 from the public catalog.
    if (name === '3V3') return [41, 76.2, 9.5];
    if (name === '5V') return [45.2, 76.2, 9.5];
    if (name === 'GND') return [49.4, 76.2, 9.5];
    const digital = /^D(\d+)$/.exec(name);
    if (digital) {
      const number = Number(digital[1]);
      if (number >= 2 && number <= 7) return [37.6 + number * 4.2, 5.3, 9.5];
      if (number >= 8 && number <= 13) return [75.6 + (number - 8) * 4.2, 5.3, 9.5];
    }
    const analog = /^A([0-5])$/.exec(name);
    if (analog) return [71.6 + Number(analog[1]) * 4.2, 76.2, 9.5];
  }

  return null;
}

function pinAnchor(part, pin) {
  const info = catalog[part.type] || {};
  const pins = Array.isArray(info.pins) ? info.pins : [];
  let index = typeof pin === 'number' ? pin : pins.indexOf(pin);
  if (index < 0) index = 0;
  const count = Math.max(1, pins.length);
  const { w, d } = partSize(part.type);
  const name = pins[index] ?? String(pin ?? index + 1);
  const modelAnchor = modelPinLocal(part.type, name);
  if (modelAnchor) {
    return {
      x: part.x - w / 2 + modelAnchor[0],
      y: part.y - d / 2 + modelAnchor[1],
      z: modelAnchor[2],
      index,
      name,
    };
  }

  if (count <= 2) {
    return {
      x: part.x + (index === 0 ? -w / 2 - 3 : w / 2 + 3),
      y: part.y,
      z: 6,
      index,
      name,
    };
  }

  const upperCount = Math.ceil(count / 2);
  const upper = index < upperCount;
  const sideCount = upper ? upperCount : count - upperCount;
  const sideIndex = upper ? index : index - upperCount;
  const fraction = (sideIndex + 1) / (sideCount + 1);
  return {
    x: part.x + (upper ? -w / 2 + fraction * w : w / 2 - fraction * w),
    y: part.y + (upper ? -d / 2 - 3 : d / 2 + 3),
    z: 6,
    index,
    name,
  };
}

function makeNoopCallbacks(callbacks = {}) {
  return {
    onSelect: typeof callbacks.onSelect === 'function' ? callbacks.onSelect : () => {},
    onMove: typeof callbacks.onMove === 'function' ? callbacks.onMove : () => {},
    onPin: typeof callbacks.onPin === 'function' ? callbacks.onPin : () => {},
    onAdd: typeof callbacks.onAdd === 'function' ? callbacks.onAdd : () => {},
    onZoom: typeof callbacks.onZoom === 'function' ? callbacks.onZoom : () => {},
    onMeasure: typeof callbacks.onMeasure === 'function' ? callbacks.onMeasure : () => {},
    onReceivers: typeof callbacks.onReceivers === 'function' ? callbacks.onReceivers : () => {},
  };
}

export function createScene(canvas, callbacks = {}) {
  if (!canvas || typeof canvas.getContext !== 'function') {
    throw new TypeError('createScene requires a canvas element.');
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('The 2D canvas context is unavailable.');
  const events = makeNoopCallbacks(callbacks);
  const camera = { yaw: ISO_YAW, pitch: ISO_PITCH, scale: 1, panX: 0, panY: 0 };
  const view = { width: 1, height: 1, dpr: 1 };
  const livePositions = new Map();
  let sceneState = { parts: [], wires: [], selected: null, measurements: [] };
  let tool = 'select';
  let mode = 'iso';
  let pointer = null;
  let hoverPin = null;
  let hoverMeasure = false;
  const measureRoutes = new Map();
  let autoFitted = false;
  let hasFitted = false;
  let fitScale = 1;
  const staticThumbnail = callbacks?.__thumbnail === true;

  canvas.tabIndex = canvas.tabIndex >= 0 ? canvas.tabIndex : 0;
  canvas.setAttribute?.('role', 'application');
  canvas.setAttribute?.('aria-label', 'Interactive 3D circuit workspace');

  function syncCanvas() {
    const rect = canvas.getBoundingClientRect?.();
    const cssWidth = Math.max(1, Math.round(rect?.width || canvas.clientWidth || canvas.width || 640));
    const cssHeight = Math.max(1, Math.round(rect?.height || canvas.clientHeight || canvas.height || 420));
    const dpr = clamp(globalThis.devicePixelRatio || 1, 1, 2.5);
    const pixelWidth = Math.round(cssWidth * dpr);
    const pixelHeight = Math.round(cssHeight * dpr);
    const changed = canvas.width !== pixelWidth || canvas.height !== pixelHeight;
    if (changed) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    view.width = cssWidth;
    view.height = cssHeight;
    view.dpr = dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return changed;
  }

  function project(x, y, z = 0) {
    const cos = Math.cos(camera.yaw);
    const sin = Math.sin(camera.yaw);
    const rotatedX = cos * x - sin * y;
    const depth = sin * x + cos * y;
    return {
      x: view.width / 2 + camera.panX + rotatedX * camera.scale,
      y: view.height / 2 + camera.panY
        + depth * camera.scale * Math.sin(camera.pitch)
        - z * camera.scale * Math.cos(camera.pitch),
      depth,
    };
  }

  function unproject(screenX, screenY) {
    const rotatedX = (screenX - view.width / 2 - camera.panX) / camera.scale;
    const depth = (screenY - view.height / 2 - camera.panY)
      / (camera.scale * Math.max(0.08, Math.sin(camera.pitch)));
    const cos = Math.cos(camera.yaw);
    const sin = Math.sin(camera.yaw);
    return {
      x: cos * rotatedX + sin * depth,
      y: -sin * rotatedX + cos * depth,
    };
  }

  function actualPart(part) {
    const live = livePositions.get(part.id);
    return live ? { ...part, x: live.x, y: live.y } : part;
  }

  function performFit(redraw = true) {
    syncCanvas();
    const cos = Math.cos(camera.yaw);
    const sin = Math.sin(camera.yaw);
    const sinPitch = Math.sin(camera.pitch);
    const projected = [];
    const parts = sceneState.parts.map(actualPart);
    if (!parts.length) parts.push({ type: '', x: 0, y: 0 });
    for (const part of parts) {
      const { w, d } = partSize(part.type);
      const overflow = staticThumbnail ? 5 : 8;
      for (const [x, y] of [
        [part.x - w / 2 - overflow, part.y - d / 2 - overflow],
        [part.x + w / 2 + overflow, part.y - d / 2 - overflow],
        [part.x + w / 2 + overflow, part.y + d / 2 + overflow],
        [part.x - w / 2 - overflow, part.y + d / 2 + overflow],
      ]) {
        const rx = cos * x - sin * y;
        const depth = sin * x + cos * y;
        projected.push({ x: rx, y: depth * sinPitch });
        projected.push({ x: rx, y: depth * sinPitch - 16 * Math.cos(camera.pitch) });
      }
    }
    const xs = projected.map((point) => point.x);
    const ys = projected.map((point) => point.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const margin = staticThumbnail
      ? Math.max(4, Math.min(view.width, view.height) * 0.07)
      : Math.min(72, Math.max(30, Math.min(view.width, view.height) * 0.13));
    camera.scale = clamp(Math.min(
      (view.width - margin * 2) / Math.max(80, maxX - minX),
      (view.height - margin * 2) / Math.max(60, maxY - minY),
    ), MIN_ZOOM, staticThumbnail ? 4.2 : 2.8);
    camera.panX = -((minX + maxX) / 2) * camera.scale;
    camera.panY = -((minY + maxY) / 2) * camera.scale + (mode === 'top' ? 0 : 8);
    fitScale = camera.scale;
    autoFitted = true;
    hasFitted = true;
    if (redraw) draw();
  }

  function drawBackdrop() {
    if (staticThumbnail) {
      const neutral = ctx.createRadialGradient(view.width * 0.44, view.height * 0.37, 2, view.width / 2, view.height / 2, Math.max(view.width, view.height) * 0.7);
      neutral.addColorStop(0, '#ffffff');
      neutral.addColorStop(1, '#f1eff5');
      ctx.fillStyle = neutral;
      ctx.fillRect(0, 0, view.width, view.height);
      return;
    }
    const gradient = ctx.createLinearGradient(0, 0, view.width, view.height);
    gradient.addColorStop(0, '#faf9ff');
    gradient.addColorStop(0.55, '#f4f1fb');
    gradient.addColorStop(1, '#ece9f7');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, view.width, view.height);

    let step = 20;
    while (step * camera.scale < 13) step *= 2;
    const worldCorners = [unproject(0, 0), unproject(view.width, 0), unproject(view.width, view.height), unproject(0, view.height)];
    const minX = Math.floor(Math.min(...worldCorners.map((p) => p.x)) / step) * step;
    const maxX = Math.ceil(Math.max(...worldCorners.map((p) => p.x)) / step) * step;
    const minY = Math.floor(Math.min(...worldCorners.map((p) => p.y)) / step) * step;
    const maxY = Math.ceil(Math.max(...worldCorners.map((p) => p.y)) / step) * step;
    ctx.fillStyle = '#c9c1df';
    const dot = clamp(camera.scale * 0.78, 0.65, 1.35);
    let count = 0;
    for (let x = minX; x <= maxX && count < 4500; x += step) {
      for (let y = minY; y <= maxY && count < 4500; y += step) {
        const point = project(x, y, 0);
        if (point.x > -4 && point.x < view.width + 4 && point.y > -4 && point.y < view.height + 4) {
          ctx.beginPath();
          ctx.arc(point.x, point.y, dot, 0, TAU);
          ctx.fill();
          count += 1;
        }
      }
    }

    if (camera.scale > 0.55) {
      const origin = project(0, 0, 0);
      ctx.strokeStyle = 'rgba(118, 94, 163, .08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, origin.y);
      ctx.lineTo(view.width, origin.y);
      ctx.moveTo(origin.x, 0);
      ctx.lineTo(origin.x, view.height);
      ctx.stroke();
    }

    const vignette = ctx.createRadialGradient(view.width / 2, view.height / 2, 20, view.width / 2, view.height / 2, Math.max(view.width, view.height) * 0.72);
    vignette.addColorStop(0, 'rgba(255,255,255,0)');
    vignette.addColorStop(1, 'rgba(95,76,135,.06)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, view.width, view.height);
  }

  function makeGraphics(origin) {
    // Public part coordinates identify the placement centre, while model files
    // deliberately use the more convenient top-left local coordinate system.
    const modelSize = partSize(origin.type);
    const localOrigin = { x: origin.x - modelSize.w / 2, y: origin.y - modelSize.d / 2 };
    const world = (x, y, z = 0) => ({ x: localOrigin.x + x, y: localOrigin.y + y, z });
    const screen = (x, y, z = 0) => project(localOrigin.x + x, localOrigin.y + y, z);

    return {
      box(x, y, z, width, depth, height, color = '#6d5f87') {
        const x0 = x;
        const x1 = x + width;
        const y0 = y;
        const y1 = y + depth;
        const floor = [screen(x0, y0, z), screen(x1, y0, z), screen(x1, y1, z), screen(x0, y1, z)];
        const top = [screen(x0, y0, z + height), screen(x1, y0, z + height), screen(x1, y1, z + height), screen(x0, y1, z + height)];

        if (z <= 1) {
          ctx.save();
          ctx.shadowColor = 'rgba(52, 39, 72, .28)';
          ctx.shadowBlur = clamp(12 * camera.scale, 6, 22);
          ctx.shadowOffsetY = clamp(7 * camera.scale, 3, 12);
          ctx.fillStyle = 'rgba(67, 50, 91, .18)';
          polygon(ctx, floor);
          ctx.fill();
          ctx.restore();
        }

        const faces = [
          { points: [floor[1], floor[2], top[2], top[1]], shade: 'rgba(24,18,38,.22)' },
          { points: [floor[2], floor[3], top[3], top[2]], shade: 'rgba(24,18,38,.12)' },
          { points: [floor[3], floor[0], top[0], top[3]], shade: 'rgba(255,255,255,.04)' },
          { points: [floor[0], floor[1], top[1], top[0]], shade: 'rgba(24,18,38,.08)' },
        ];
        for (const face of faces) {
          polygon(ctx, face.points);
          ctx.fillStyle = color;
          ctx.fill();
          ctx.fillStyle = face.shade;
          ctx.fill();
        }
        polygon(ctx, top);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.16)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(42,31,57,.22)';
        ctx.lineWidth = 0.75;
        ctx.stroke();
      },

      disc(x, y, z, radius, color = '#7c68a1') {
        const center = screen(x, y, z);
        const axisX = screen(x + radius, y, z);
        const axisY = screen(x, y + radius, z);
        ctx.save();
        ctx.translate(center.x, center.y);
        ctx.transform(
          (axisX.x - center.x) / radius,
          (axisX.y - center.y) / radius,
          (axisY.x - center.x) / radius,
          (axisY.y - center.y) / radius,
          0,
          0,
        );
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, TAU);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = 'rgba(40,27,58,.28)';
        ctx.lineWidth = 0.8 / Math.max(camera.scale, 0.2);
        ctx.stroke();
        ctx.restore();
        ctx.save();
        ctx.globalAlpha = 0.24;
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(center.x - radius * camera.scale * 0.18, center.y - radius * camera.scale * 0.12, Math.max(0.6, radius * camera.scale * 0.16), 0, TAU);
        ctx.fill();
        ctx.restore();
      },

      cylinder(x, y, z, radius, height, side, top = side) {
        const ring = Array.from({ length: 28 }, (_, index) => {
          const angle = TAU * index / 28;
          const px = x + radius * Math.cos(angle);
          const py = y + radius * Math.sin(angle);
          return [screen(px, py, z), screen(px, py, z + height)];
        });
        for (let index = 0; index < ring.length; index += 1) {
          const [a, upperA] = ring[index];
          const [b, upperB] = ring[(index + 1) % ring.length];
          if (a.x >= b.x) continue;
          polygon(ctx, [a, b, upperB, upperA]);
          ctx.fillStyle = side;
          ctx.fill();
        }
        polygon(ctx, ring.map(([, point]) => point));
        ctx.fillStyle = top;
        ctx.fill();
      },

      line(x1, y1, z1, x2, y2, z2, color = '#56486f', width = 1) {
        const start = screen(x1, y1, z1);
        const end = screen(x2, y2, z2);
        ctx.beginPath();
        ctx.moveTo(start.x, start.y);
        ctx.lineTo(end.x, end.y);
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(0.75, width * camera.scale);
        ctx.lineCap = 'round';
        ctx.stroke();
      },

      label(x, y, z, text, color = '#302840', size = 8) {
        const point = screen(x, y, z);
        const alongX = screen(x + 1, y, z);
        const angle = Math.atan2(alongX.y - point.y, alongX.x - point.x);
        const fontSize = clamp(size * camera.scale, 3.2, 11);
        ctx.save();
        ctx.translate(point.x, point.y);
        ctx.rotate(angle);
        ctx.font = `600 ${fontSize}px Inter, ui-sans-serif, system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = color;
        ctx.fillText(String(text), 0, 0);
        ctx.restore();
      },

      project: (x, y, z = 0) => screen(x, y, z),
      world,
      scale: camera.scale,
    };
  }

  function screenRect(part) {
    const { w, d } = partSize(part.type);
    const a = project(part.x - w / 2, part.y - d / 2, 0);
    const b = project(part.x + w / 2, part.y + d / 2, 0);
    return { left: Math.min(a.x, b.x), right: Math.max(a.x, b.x),
      top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y) };
  }

  function drawCable(wire, partsById, wireIndex = 0, previousRoutes = []) {
    const fromPart = partsById.get(wire.from?.[0]);
    const toPart = partsById.get(wire.to?.[0]);
    if (!fromPart || !toPart) return;
    const from = pinAnchor(fromPart, wire.from?.[1]);
    const to = pinAnchor(toPart, wire.to?.[1]);
    const start = project(from.x, from.y, from.z + 1);
    const end = project(to.x, to.y, to.z + 1);
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const distance = Math.hypot(dx, dy);
    const bend = clamp(distance * 0.24, 24, 82) * ((from.index + to.index) % 2 ? -1 : 1);
    const nx = distance ? -dy / distance : 0;
    const ny = distance ? dx / distance : 1;
    const c1 = { x: start.x + dx * 0.32 + nx * bend, y: start.y + dy * 0.15 + ny * bend - 14 };
    const c2 = { x: start.x + dx * 0.68 + nx * bend, y: start.y + dy * 0.85 + ny * bend - 14 };
    const orthogonal = mode === 'top'
      ? routeJumper(start, end, screenRect(fromPart), screenRect(toPart),
        [...partsById.values()].filter(p => p.id !== fromPart.id && p.id !== toPart.id).map(screenRect),
        wireIndex, previousRoutes, sceneState.wires.length)
      : null;
    if (orthogonal) previousRoutes.push(orthogonal);
    const lines = [];
    const projected = [start];
    if (orthogonal) {
      // The hit path follows the same rounded corners as the visible wire.
      for (let i = 1; i < orthogonal.length - 1; i += 1) {
        const before = orthogonal[i - 1], point = orthogonal[i], after = orthogonal[i + 1];
        const beforeLength = Math.hypot(point.x - before.x, point.y - before.y);
        const afterLength = Math.hypot(after.x - point.x, after.y - point.y);
        const r = Math.min(5, beforeLength / 2, afterLength / 2);
        if (!r) { lines.push([point]); projected.push(point); continue; }
        const entrance = { x: point.x + (before.x - point.x) * r / beforeLength,
          y: point.y + (before.y - point.y) * r / beforeLength };
        const exit = { x: point.x + (after.x - point.x) * r / afterLength,
          y: point.y + (after.y - point.y) * r / afterLength };
        lines.push([entrance, point, exit]);
        projected.push(entrance, ...quadraticPoints(entrance, point, exit));
      }
      projected.push(end);
    } else projected.push(...cubicPoints(start, c1, c2, end));
    measureRoutes.set(wire, routeMetrics(projected));
    const path = () => {
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      if (orthogonal) {
        for (const [entrance, point, exit] of lines) {
          ctx.lineTo(entrance.x, entrance.y);
          if (point) ctx.quadraticCurveTo(point.x, point.y, exit.x, exit.y);
        }
        ctx.lineTo(end.x, end.y);
      } else ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, end.x, end.y);
    };

    const measured = sceneState.measurements.some(point => point.kind === 'wire' && point.wire === wire);
    ctx.save();
    path();
    ctx.strokeStyle = measured ? '#403963' : 'rgba(48,35,64,.20)';
    ctx.lineWidth = measured ? 7 : mode === 'top' ? 5 : clamp(6 * camera.scale, 3.5, 8);
    ctx.lineCap = 'round';
    ctx.shadowColor = 'rgba(38,27,53,.32)';
    ctx.shadowBlur = mode === 'top' ? 2 : 8;
    ctx.shadowOffsetY = mode === 'top' ? 1 : 6;
    ctx.stroke();
    ctx.shadowColor = 'transparent';
    path();
    ctx.strokeStyle = wire.color || '#7c5cff';
    ctx.lineWidth = measured ? 4 : mode === 'top' ? 3 : clamp(3.6 * camera.scale, 2.4, 5.5);
    ctx.stroke();
    path();
    ctx.strokeStyle = 'rgba(255,255,255,.44)';
    ctx.lineWidth = clamp(0.85 * camera.scale, 0.5, 1.2);
    ctx.stroke();
    ctx.restore();
  }

  function drawPartShadow(part) {
    const { w, d } = partSize(part.type);
    const points = [
      project(part.x - w / 2, part.y - d / 2, 0), project(part.x + w / 2, part.y - d / 2, 0),
      project(part.x + w / 2, part.y + d / 2, 0), project(part.x - w / 2, part.y + d / 2, 0),
    ];
    ctx.save();
    ctx.filter = `blur(${clamp(5 * camera.scale, 3, 9)}px)`;
    ctx.fillStyle = 'rgba(54,41,73,.13)';
    polygon(ctx, points.map((point) => ({ x: point.x + 4, y: point.y + 8 })));
    ctx.fill();
    ctx.restore();
  }

  function drawSelection(part) {
    const { w, d } = partSize(part.type);
    const padding = 5;
    const points = [
      project(part.x - w / 2 - padding, part.y - d / 2 - padding, 1),
      project(part.x + w / 2 + padding, part.y - d / 2 - padding, 1),
      project(part.x + w / 2 + padding, part.y + d / 2 + padding, 1),
      project(part.x - w / 2 - padding, part.y + d / 2 + padding, 1),
    ];
    ctx.save();
    ctx.strokeStyle = '#7d5ce7';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.shadowColor = 'rgba(125,92,231,.28)';
    ctx.shadowBlur = 8;
    polygon(ctx, points);
    ctx.stroke();
    ctx.restore();
  }

  function drawChipLabel(part, number) {
    const { w, d } = partSize(part.type);
    const anchor = project(part.x + w / 2 + 7, part.y + d / 2 + 7, 3);
    const clampLabel = customComponentName(part) || part.type === 'rfAirPath';
    let title = componentTitle(part);
    ctx.save();
    ctx.font = '600 11px Inter, ui-sans-serif, system-ui, sans-serif';
    if (clampLabel) {
      const limit = Math.max(20, Math.min(140, canvas.clientWidth - 36));
      const letters = Array.from(title);
      while (letters.length && ctx.measureText(title).width > limit) {
        letters.pop();
        title = letters.join('') + '…';
      }
    }
    const width = ctx.measureText(title).width + 26;
    const x = clampLabel && anchor.x >= 0 && anchor.x <= canvas.clientWidth
      ? Math.max(2, Math.min(anchor.x - 10, canvas.clientWidth - width - 2))
      : anchor.x - 10;
    const y = anchor.y - 12;
    ctx.shadowColor = 'rgba(48,35,69,.15)';
    ctx.shadowBlur = 9;
    ctx.shadowOffsetY = 3;
    roundedRect(ctx, x, y, width, 22, 11);
    ctx.fillStyle = 'rgba(255,255,255,.92)';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = 'rgba(112,91,151,.18)';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x + 11, y + 11, 7, 0, TAU);
    ctx.fillStyle = '#7253d6';
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = '700 8px Inter, ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(number), x + 11, y + 11.5);
    ctx.fillStyle = '#403650';
    ctx.font = '600 11px Inter, ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(title, x + 22, y + 11.5);
    ctx.restore();
  }

  function pinsForPart(part) {
    const pins = catalog[part.type]?.pins || [];
    return pins.map((name, index) => ({ ...pinAnchor(part, index), name }));
  }

  function drawPins(part) {
    const pins = pinsForPart(part);
    for (const pin of pins) {
      const point = project(pin.x, pin.y, pin.z);
      const hovered = hoverPin?.id === part.id && hoverPin.pin === pin.name;
      const radius = hovered ? 7 : 5;
      ctx.save();
      ctx.shadowColor = hovered ? 'rgba(111,75,223,.48)' : 'rgba(57,42,78,.2)';
      ctx.shadowBlur = hovered ? 9 : 4;
      ctx.beginPath();
      ctx.arc(point.x, point.y, radius, 0, TAU);
      ctx.fillStyle = hovered ? '#6947dc' : '#8367de';
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = '700 7px Inter, ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(pin.index + 1), point.x, point.y + 0.5);
      if (hovered) {
        ctx.font = '600 10px Inter, ui-sans-serif, system-ui, sans-serif';
        const width = ctx.measureText(pin.name).width + 12;
        roundedRect(ctx, point.x - width / 2, point.y - 25, width, 17, 8);
        ctx.fillStyle = '#322741';
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.fillText(pin.name, point.x, point.y - 16.5);
      }
      ctx.restore();
    }
  }

  function drawConnectedPins(part) {
    const names = new Set(sceneState.wires.flatMap(wire => [wire.from, wire.to])
      .filter(endpoint => endpoint?.[0] === part.id).map(endpoint => endpoint[1]));
    for (const name of names) {
      const pin = pinAnchor(part, name);
      const point = project(pin.x, pin.y, pin.z + 1);
      ctx.save();
      ctx.fillStyle = '#283149';
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(point.x, point.y, 3.5, 0, TAU);
      ctx.fill();
      ctx.stroke();
      // Name each connected pin so the jumper endpoint is interpretable even
      // when the board is not selected. Draw a subtle backing for contrast.
      ctx.font = '600 10px Inter, ui-sans-serif, system-ui, sans-serif';
      const rect = screenRect(part);
      const above = Math.abs(point.y - rect.top) <= Math.abs(point.y - rect.bottom);
      const textY = point.y + (above ? -10 : 10);
      const width = ctx.measureText(String(name)).width + 6;
      roundedRect(ctx, point.x - width / 2, textY - 6, width, 12, 3);
      ctx.fillStyle = 'rgba(255,255,255,.92)';
      ctx.fill();
      ctx.fillStyle = '#283149';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(name), point.x, textY);
      ctx.restore();
    }
  }

  function drawAirPath(g) {
    // Open space between the two antennas is not an RF cable. Only the
    // external connectors participate in wire routing or cable attenuation.
    const tx = '#5d3ec7', rx = '#16676a';
    g.box(0, 0, 0, 118, 34, 6, '#ded5ed');
    for (const [x, color] of [[7, tx], [111, rx]]) {
      const dir = x < 50 ? 1 : -1;
      g.disc(x, 17, 7, 4, '#46395f');
      g.line(x, 17, 7.5, x + dir * 16, 17, 7.5, color, 1.8);
      g.line(x + dir * 17, 10, 7.5, x + dir * 17, 24, 7.5, color, 2.7);
      g.line(x + dir * 18, 12, 7.5, x + dir * 25, 17, 7.5, color, 1.7);
      g.line(x + dir * 18, 22, 7.5, x + dir * 25, 17, 7.5, color, 1.7);
      g.label(x + dir * 22, 28, 8, dir > 0 ? 'TX' : 'RX', color, 6.5);
    }
    for (let x = 43; x <= 73; x += 8) g.line(x, 17, 7.5, x + 3, 17, 7.5, '#705d90', 1.5);
  }

  function draw() {
    const changed = syncCanvas();
    if (changed && autoFitted) performFit(false);
    ctx.clearRect(0, 0, view.width, view.height);
    drawBackdrop();

    const parts = sceneState.parts.map(actualPart);
    const partsById = new Map(parts.map((part) => [part.id, part]));
    const previousRoutes = [];
    measureRoutes.clear();
    sceneState.wires.forEach((wire, index) => drawCable(wire, partsById, index, previousRoutes));

    const sorted = [...parts].sort((a, b) => {
      const da = Math.sin(camera.yaw) * a.x + Math.cos(camera.yaw) * a.y;
      const db = Math.sin(camera.yaw) * b.x + Math.cos(camera.yaw) * b.y;
      return da - db;
    });
    sorted.forEach(drawPartShadow);
    for (const part of sorted) {
      if (sceneState.selected === part.id) drawSelection(part);
      const graphics = makeGraphics(part);
      try {
        if (part.type === 'rfAirPath') drawAirPath(graphics);
        else drawModel(part.type, graphics, Boolean(sceneState.active?.[part.id]));
      } catch (error) {
        const { w, d } = partSize(part.type);
        graphics.box(0, 0, 0, w, d, 7, '#75658e');
        graphics.label(0, 0, 8, part.type, '#fff', 8);
        console.warn?.(`Could not draw the ${part.type} model.`, error);
      }
      if (part.type === 'led' && sceneState.active?.[part.id]) {
        ctx.save();
        ctx.shadowColor = '#58ef8a';
        ctx.shadowBlur = clamp(22 * camera.scale, 12, 34);
        graphics.disc(17, 11, 5.45, 5.7, 'rgba(91, 246, 139, .72)');
        graphics.disc(16.1, 10.1, 5.52, 2.1, '#e4ffeb');
        ctx.restore();
      }
      if (!staticThumbnail && mode === 'top') drawConnectedPins(part);
      if (!staticThumbnail) drawChipLabel(part, sceneState.parts.findIndex((item) => item.id === part.id) + 1);
      if (!staticThumbnail && (tool === 'wire' || sceneState.selected === part.id)) drawPins(part);
    }
    if (!staticThumbnail) {
      sceneState.measurements.forEach(point => {
        let marker;
        if (point.kind === 'wire') marker = pointAlongRoute(measureRoutes.get(point.wire), point.fraction);
        else if (partsById.has(point.id)) {
          const pin = pinAnchor(partsById.get(point.id), point.pin);
          marker = project(pin.x, pin.y, pin.z + 1);
        }
        if (!marker) return;
        ctx.save();
        ctx.beginPath();
        ctx.arc(marker.x, marker.y, 6, 0, TAU);
        ctx.fillStyle = point.pinned ? '#a55b06' : '#5737b8';
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2;
        ctx.fill(); ctx.stroke();
        ctx.restore();
      });
      const incoming = new Set(sceneState.wires.filter(w => w.to?.[1] === 'RX').map(w => w.to[0]));
      events.onReceivers(parts.filter(p => p.type === 'usrp' && incoming.has(p.id)).map(p => {
        const {d} = partSize(p.type);
        const anchor = project(p.x, p.y - d / 2 - 9, 3);
        return {id: p.id, ...anchor, selectable: tool === 'select'};
      }));
    }
  }

  function normalizeState(nextState = {}) {
    return {
      parts: Array.isArray(nextState.parts) ? nextState.parts.map((part, index) => ({
        ...part,
        id: part.id ?? `part-${index + 1}`,
        x: finite(part.x),
        y: finite(part.y),
      })) : [],
      wires: Array.isArray(nextState.wires) ? nextState.wires : [],
      selected: nextState.selected ?? null,
      active: nextState.active && typeof nextState.active === 'object' ? nextState.active : {},
      measurements: Array.isArray(nextState.measurements) ? nextState.measurements : [],
    };
  }

  function partHit(point) {
    const candidates = sceneState.parts.map(actualPart).map((part) => {
      const { w, d } = partSize(part.type);
      const footprint = [
        project(part.x - w / 2, part.y - d / 2, 0), project(part.x + w / 2, part.y - d / 2, 0),
        project(part.x + w / 2, part.y + d / 2, 0), project(part.x - w / 2, part.y + d / 2, 0),
      ];
      return { part, footprint, depth: Math.sin(camera.yaw) * part.x + Math.cos(camera.yaw) * part.y };
    }).sort((a, b) => b.depth - a.depth);
    return candidates.find((candidate) => pointInPolygon(point, candidate.footprint))?.part || null;
  }

  function pinHit(point, measure = false, touch = false) {
    let best = null;
    for (const rawPart of sceneState.parts) {
      const part = actualPart(rawPart);
      for (const pin of pinsForPart(part)) {
        if (measure && sceneState.selected !== part.id && !sceneState.wires.some(w =>
          [w.from, w.to].some(endpoint => endpoint?.[0] === part.id && endpoint[1] === pin.name))) continue;
        const screen = project(pin.x, pin.y, pin.z + (measure ? 1 : 0));
        const distance = Math.hypot(screen.x - point.x, screen.y - point.y);
        if (distance <= (measure ? touch ? 12 : 8 : 11) && (!best || distance < best.distance)) {
          best = { id: part.id, pin: pin.name, distance };
        }
      }
    }
    return best;
  }

  function measureHit(point, part, touch) {
    const pin = pinHit(point, true, touch);
    if (pin) return { kind: 'pin', id: pin.id, pin: pin.pin };
    // Parts are painted over cables. Never select a hidden segment through a board.
    if (part) return null;
    let nearest = null;
    for (const [wire, route] of measureRoutes) {
      const hit = projectRoutePoint(route, point);
      if (hit && hit.distance <= (touch ? 16 : 8) &&
          (!nearest || hit.distance <= nearest.distance)) nearest = {kind: 'wire', wire, ...hit};
    }
    return nearest;
  }

  function eventPoint(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function updateCursor() {
    if (pointer) canvas.style.cursor = pointer.kind === 'drag' ? 'grabbing' : pointer.kind === 'orbit' ? 'grabbing' : 'move';
    else if (tool === 'wire') canvas.style.cursor = hoverPin ? 'crosshair' : 'cell';
    else if (tool === 'orbit') canvas.style.cursor = 'grab';
    else canvas.style.cursor = hoverMeasure ? 'pointer' : 'default';
  }

  function onPointerDown(event) {
    if (pointer || (event.button !== 0 && event.button !== 1 && event.button !== 2)) return;
    const point = eventPoint(event);
    canvas.focus?.({ preventScroll: true });
    canvas.setPointerCapture?.(event.pointerId);

    if (tool === 'wire' && event.button === 0) {
      const hit = pinHit(point);
      if (hit) {
        events.onPin(hit.id, hit.pin);
        hoverPin = hit;
        draw();
        return;
      }
    }

    const hit = partHit(point);
    const measure = tool === 'select' && event.button === 0 && !event.shiftKey && !event.altKey
      ? measureHit(point, hit, event.pointerType === 'touch')
      : null;
    const wantsPan = event.button !== 0 || event.shiftKey || event.altKey || (!hit && tool !== 'orbit');
    if (tool === 'orbit' && !wantsPan && event.button === 0) {
      pointer = { kind: 'orbit', id: event.pointerId, start: point, yaw: camera.yaw, pitch: camera.pitch };
    } else if (wantsPan || tool === 'orbit') {
      pointer = { kind: 'pan', id: event.pointerId, start: point, panX: camera.panX, panY: camera.panY };
      if (!hit && !measure && tool === 'select' && event.button === 0) events.onSelect(null);
    } else if (hit && tool === 'select') {
      const worldPoint = unproject(point.x, point.y);
      pointer = {
        kind: 'drag', id: event.pointerId, start: point, part: hit,
        offsetX: hit.x - worldPoint.x, offsetY: hit.y - worldPoint.y,
      };
      if (!measure) {
        // The inspector can open over the finger. Suppress compatibility mouse
        // presses so selecting a part cannot also edit the field underneath.
        if (event.pointerType === 'touch') event.preventDefault();
        events.onSelect(hit.id);
      }
    } else if (!hit && tool === 'select') {
      events.onSelect(null);
    }
    if (pointer) pointer.measure = measure;
    autoFitted = false;
    updateCursor();
  }

  function onPointerMove(event) {
    const point = eventPoint(event);
    if (!pointer || pointer.id !== event.pointerId) {
      if (tool === 'wire') {
        const next = pinHit(point);
        if (next?.id !== hoverPin?.id || next?.pin !== hoverPin?.pin) {
          hoverPin = next;
          draw();
        }
      }
      hoverMeasure = tool === 'select' && !!measureHit(point, partHit(point), false);
      updateCursor();
      return;
    }

    if (pointer.measure) {
      if (Math.hypot(point.x - pointer.start.x, point.y - pointer.start.y) < 6) return;
      pointer.measure = null;
      if (pointer.kind === 'drag') events.onSelect(pointer.part.id);
      else if (pointer.kind === 'pan') events.onSelect(null);
    }
    if (pointer.kind === 'drag') {
      const worldPoint = unproject(point.x, point.y);
      const x = Math.round((worldPoint.x + pointer.offsetX) * 10) / 10;
      const y = Math.round((worldPoint.y + pointer.offsetY) * 10) / 10;
      livePositions.set(pointer.part.id, { x, y });
      events.onMove(pointer.part.id, x, y);
    } else if (pointer.kind === 'pan') {
      camera.panX = pointer.panX + point.x - pointer.start.x;
      camera.panY = pointer.panY + point.y - pointer.start.y;
    } else if (pointer.kind === 'orbit') {
      camera.yaw = pointer.yaw + (point.x - pointer.start.x) * 0.008;
      camera.pitch = clamp(pointer.pitch - (point.y - pointer.start.y) * 0.006, 0.24, 1.48);
      mode = 'iso';
    }
    draw();
  }

  function onPointerUp(event) {
    if (!pointer || pointer.id !== event.pointerId) return;
    const measurement = event.type === 'pointerup' && Math.hypot(eventPoint(event).x - pointer.start.x, eventPoint(event).y - pointer.start.y) < 6
      ? pointer.measure : null;
    if (pointer.kind === 'drag') {
      const live = livePositions.get(pointer.part.id);
      if (live) events.onMove(pointer.part.id, live.x, live.y);
    }
    pointer = null;
    canvas.releasePointerCapture?.(event.pointerId);
    if (measurement) events.onMeasure(measurement);
    updateCursor();
  }

  function applyZoom(factor, focalPoint) {
    const before = focalPoint ? unproject(focalPoint.x, focalPoint.y) : null;
    camera.scale = clamp(camera.scale * factor, MIN_ZOOM, MAX_ZOOM);
    if (before && focalPoint) {
      const moved = project(before.x, before.y, 0);
      camera.panX += focalPoint.x - moved.x;
      camera.panY += focalPoint.y - moved.y;
    }
    autoFitted = false;
    events.onZoom(Math.round((camera.scale / Math.max(fitScale, 0.001)) * 100));
    draw();
  }

  function onWheel(event) {
    event.preventDefault();
    const factor = Math.exp(-event.deltaY * 0.0012);
    applyZoom(factor, eventPoint(event));
  }

  function onDragOver(event) {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  }

  function onDrop(event) {
    event.preventDefault();
    const type = event.dataTransfer?.getData('text/plain')?.trim();
    if (!type || !catalog[type]) return;
    const point = eventPoint(event);
    const world = unproject(point.x, point.y);
    events.onAdd(type, Math.round(world.x), Math.round(world.y));
  }

  function onKeyDown(event) {
    if (event.key === '0') performFit();
    if (event.key === '+' || event.key === '=') applyZoom(1.15);
    if (event.key === '-') applyZoom(1 / 1.15);
  }

  if (!staticThumbnail) {
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('contextmenu', (event) => event.preventDefault());
    canvas.addEventListener('dragover', onDragOver);
    canvas.addEventListener('drop', onDrop);
    canvas.addEventListener('keydown', onKeyDown);
  }

  const resizeObserver = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver(() => draw())
    : null;
  if (!staticThumbnail) resizeObserver?.observe(canvas);

  const api = {
    render(nextState) {
      sceneState = normalizeState(nextState);
      if (!pointer) livePositions.clear();
      if (!hasFitted || nextState?.fit === true) performFit(false);
      draw();
      return api;
    },
    zoom(factor) {
      applyZoom(finite(factor, 1));
      return api;
    },
    fit() {
      performFit();
      return api;
    },
    setTool(nextTool) {
      if (!['select', 'wire', 'orbit'].includes(nextTool)) return api;
      tool = nextTool;
      hoverPin = null;
      hoverMeasure = false;
      updateCursor();
      draw();
      return api;
    },
    setView(nextView) {
      if (!['iso', 'top'].includes(nextView)) return api;
      mode = nextView;
      camera.yaw = nextView === 'top' ? 0 : ISO_YAW;
      camera.pitch = nextView === 'top' ? Math.PI / 2 : ISO_PITCH;
      performFit();
      return api;
    },
  };

  syncCanvas();
  draw();
  return api;
}

export function thumbnail(canvas, type) {
  const scene = createScene(canvas, { __thumbnail: true });
  scene.render({
    parts: [{ id: `thumbnail-${type}`, type, x: 0, y: 0 }],
    wires: [],
    selected: null,
  });
  return scene;
}

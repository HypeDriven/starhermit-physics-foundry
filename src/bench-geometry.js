const shapeNames = new Set(['box', 'ramp', 'blob', 'gear', 'figure']);

export function shapePoints(shape, w, h, slope = 1) {
  const x = w / 2, y = h / 2;
  if (shape === 'box') return [[-x, -y], [x, -y], [x, y], [-x, y]];
  if (shape === 'ramp') return [[-x, -y], [x, -y], [x * slope, y]];
  if (shape === 'figure') return [[-x, -y], [x, -y], [x, y], [-x, y]];
  return Array.from({ length: 12 }, (_, i) => {
    const angle = i * Math.PI / 6;
    const bulge = shape === 'blob' && i % 3 === 0 ? 0.91 : 1;
    return [Math.cos(angle) * x * bulge, Math.sin(angle) * y * bulge];
  });
}

export function createShape(command, density) {
  const { shape, w, h, angle, slope } = command;
  if (!shapeNames.has(shape) || ![w, h, angle].every(Number.isFinite)) return null;
  if (w < 0.4 || h < 0.4 || w > 4 || h > 4 || Math.abs(angle) > Math.PI) return null;
  const points = shapePoints(shape, w, h, slope === -1 ? -1 : 1);
  let doubleArea = 0;
  for (let i = 0; i < points.length; i++) {
    const [x, y] = points[i];
    const [nx, ny] = points[(i + 1) % points.length];
    doubleArea += x * ny - nx * y;
  }
  const mass = density * Math.abs(doubleArea) / 2;
  return { shape, w, h, angle, slope: slope === -1 ? -1 : 1, spin: 0, mass, invMass: 1 / mass };
}

export function rotate(x, y, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  return [x * c - y * s, x * s + y * c];
}

function outline(body) {
  if (!body.shape) return null;
  return shapePoints(body.shape, body.w, body.h, body.slope).map(([lx, ly]) => {
    const [x, y] = rotate(lx, ly, body.angle);
    return [body.x + x, body.y + y];
  });
}

export function bounds(body) {
  const points = outline(body);
  if (!points) return [body.x - body.r, body.y - body.r, body.x + body.r, body.y + body.r];
  return [Math.min(...points.map((p) => p[0])), Math.min(...points.map((p) => p[1])),
    Math.max(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1]))];
}

export function hitsBody(body, x, y) {
  if (!body.shape) return Math.hypot(x - body.x, y - body.y) <= body.r;
  const points = outline(body);
  return points.every(([px, py], i) => {
    const [nx, ny] = points[(i + 1) % points.length];
    return (nx - px) * (y - py) - (ny - py) * (x - px) >= -1e-6;
  });
}

function axes(points, otherBody, otherPoints) {
  const edges = points.map(([x, y], i) => {
    const [nx, ny] = points[(i + 1) % points.length];
    return [ny - y, x - nx];
  });
  if (!otherPoints) {
    const nearest = points.reduce((a, b) => Math.hypot(b[0] - otherBody.x, b[1] - otherBody.y) < Math.hypot(a[0] - otherBody.x, a[1] - otherBody.y) ? b : a);
    edges.push([nearest[0] - otherBody.x, nearest[1] - otherBody.y]);
  }
  return edges;
}

function projection(body, points, nx, ny) {
  if (!points) {
    const center = body.x * nx + body.y * ny;
    return [center - body.r, center + body.r];
  }
  const dots = points.map(([x, y]) => x * nx + y * ny);
  return [Math.min(...dots), Math.max(...dots)];
}

export function shapeContact(a, b) {
  const ap = outline(a), bp = outline(b);
  if (!ap && !bp) return null;
  const directions = [...(ap ? axes(ap, b, bp) : []), ...(bp ? axes(bp, a, ap) : [])];
  let contact = null;
  for (const [x, y] of directions) {
    const length = Math.hypot(x, y);
    if (length < 1e-8) continue;
    let nx = x / length, ny = y / length;
    const [amin, amax] = projection(a, ap, nx, ny), [bmin, bmax] = projection(b, bp, nx, ny);
    const forward = amax - bmin, backward = bmax - amin;
    if (forward <= 0 || backward <= 0) return null;
    if (backward < forward) { nx = -nx; ny = -ny; }
    const overlap = Math.min(forward, backward);
    if (!contact || overlap < contact.overlap) contact = { nx, ny, overlap };
  }
  return contact;
}

export function interpretStroke(points, shape) {
  if (points.length < 2) return null;
  const first = points[0], last = points.at(-1);
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  if (Math.hypot(maxX - minX, maxY - minY) < 0.4) return null;
  const w = Math.max(0.4, Math.min(4, maxX - minX)), h = Math.max(0.4, Math.min(4, maxY - minY));
  return { shape, w, h, x: (minX + maxX) / 2, y: (minY + maxY) / 2, angle: 0, slope: (last.x - first.x) * (last.y - first.y) < 0 ? -1 : 1 };
}

export function pivotJoint(a, b, joint, dt, drive) {
  const [ax, ay] = rotate(joint.ax, joint.ay, a.angle || 0);
  const [bx, by] = rotate(joint.bx, joint.by, b.angle || 0);
  const dx = b.x + bx - a.x - ax, dy = b.y + by - a.y - ay;
  const total = a.invMass + b.invMass;
  const fa = a.invMass / total, fb = b.invMass / total;
  a.x += dx * fa; a.y += dy * fa;
  b.x -= dx * fb; b.y -= dy * fb;
  const dvx = b.vx - (b.spin || 0) * by - a.vx + (a.spin || 0) * ay;
  const dvy = b.vy + (b.spin || 0) * bx - a.vy - (a.spin || 0) * ax;
  a.vx += dvx * fa * 0.4; a.vy += dvy * fa * 0.4;
  b.vx -= dvx * fb * 0.4; b.vy -= dvy * fb * 0.4;
  if (!drive) return;
  if (joint.type === 'hinge') {
    a.spin = (a.spin || 0) + (ax * dvy - ay * dvx) * fa * 0.08;
    b.spin = (b.spin || 0) - (bx * dvy - by * dvx) * fb * 0.08;
    return;
  }
  let target = 0;
  if (joint.type === 'motor') target = 3;
  else if (joint.type === 'weld') {
    const error = (a.angle || 0) + joint.relative - (b.angle || 0);
    target = Math.atan2(Math.sin(error), Math.cos(error)) / dt * 0.2;
  } else return;
  const turn = (target - ((b.spin || 0) - (a.spin || 0))) * 0.25;
  a.spin = (a.spin || 0) - turn * fa;
  b.spin = (b.spin || 0) + turn * fb;
}

export function meshGears(a, b) {
  if (a.shape !== 'gear' || b.shape !== 'gear') return;
  const ar = a.w * 0.5, br = b.w * 0.5;
  if (Math.abs(Math.hypot(a.x - b.x, a.y - b.y) - ar - br) > 0.25) return;
  const mismatch = ((a.spin || 0) * ar + (b.spin || 0) * br) / (ar * ar + br * br);
  a.spin = (a.spin || 0) - mismatch * ar;
  b.spin = (b.spin || 0) - mismatch * br;
}

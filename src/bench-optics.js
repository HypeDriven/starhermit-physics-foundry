import { rotate } from './bench-geometry.js';

function cutRopes(state, x, y, nx, ny, distance, removed) {
  for (const joint of state.joints) {
    if (joint.type !== 'rope' || removed.has(joint.id)) continue;
    const a = state.bodies.find((body) => body.id === joint.a);
    const b = state.bodies.find((body) => body.id === joint.b);
    if (!a || !b) continue;
    const dx = b.x - a.x, dy = b.y - a.y, determinant = nx * dy - ny * dx;
    if (Math.abs(determinant) < 1e-8) continue;
    const ax = a.x - x, ay = a.y - y;
    const t = (ax * dy - ay * dx) / determinant;
    const u = (ax * ny - ay * nx) / determinant;
    if (t > 0 && t < distance && u >= 0 && u <= 1) removed.add(joint.id);
  }
}

export function traceBenchBeams(state) {
  const beams = [], removed = new Set();
  for (const emitter of state.bodies) {
    if (emitter.optic !== 'laser') continue;
    let x = emitter.x, y = emitter.y, angle = emitter.angle || 0, previous = emitter;
    for (let bounce = 0; bounce < 4; bounce++) {
      const [nx, ny] = rotate(1, 0, angle);
      const toEdge = (p, n, max) => Math.abs(n) < 1e-8 ? Infinity : ((n > 0 ? max : 0) - p) / n;
      let distance = Math.max(0, Math.min(toEdge(x, nx, state.chamber.w), toEdge(y, ny, state.chamber.h)));
      let hit = null, offset = 0;
      for (const body of state.bodies) {
        if (body === previous || body === emitter || body.water) continue;
        const dx = body.x - x, dy = body.y - y;
        const along = dx * nx + dy * ny, across = dx * -ny + dy * nx;
        const radius = body.w ? Math.min(body.w, body.h) / 2 : body.r;
        if (along < 0.03 || Math.abs(across) >= radius) continue;
        const contact = body.optic === 'lens' ? along : Math.max(0.03, along - Math.sqrt(radius * radius - across * across));
        if (contact < distance) { distance = contact; hit = body; offset = across / radius; }
      }
      const endX = x + nx * distance, endY = y + ny * distance;
      beams.push({ x, y, endX, endY });
      cutRopes(state, x, y, nx, ny, distance, removed);
      if (hit?.optic === 'target') hit.heat = Math.min(100, (hit.heat || 0) + 2);
      if (hit?.optic !== 'lens') break;
      angle += offset * 0.7;
      x = endX; y = endY; previous = hit;
    }
  }
  state.joints = state.joints.filter((joint) => !removed.has(joint.id));
  state.beams = beams;
}

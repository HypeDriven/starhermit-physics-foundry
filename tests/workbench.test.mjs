import test from 'node:test';
import assert from 'node:assert/strict';
import { hitsBody, interpretStroke, meshGears, rotate } from '../src/bench-geometry.js';
import { traceBenchBeams } from '../src/bench-optics.js';
import { CHAMBER, DT, stepRun } from '../src/rules.js';
import { createGameSession } from '../src/session.js';
import { BENCH_EDIT_LIMIT, BENCH_LEVEL, decodeScene, encodeScene, motionSample } from '../src/workbench.js';

function bench() {
  return createGameSession({ level: BENCH_LEVEL, seed: BENCH_LEVEL.seed });
}
function send(session, command) {
  const result = session.dispatch(command);
  assert.equal(result.error, null, `${command.type} ${command.tool ?? command.joint ?? ''}`);
  return result.state;
}
function spawn(session, x, y, shape, options = {}) {
  return send(session, { type: 'spawn', material: 'wood', x, y,
    ...(shape ? { shape, w: 1.5, h: 1.5, angle: 0 } : {}), ...options }).bodies.at(-1);
}
function link(session, joint, a, b) {
  return send(session, { type: 'joint', joint, a: a.id, b: b.id }).joints.at(-1);
}
function tool(session, id, target) {
  return send(session, { type: 'tool', tool: id, target: target.id });
}

test('empty Workbench runs through the old timeout and returns to its exact layout', () => {
  const s = bench();
  assert.equal(s.state.bodies.length, 0);
  assert.equal(s.state.goals.total, 0);
  send(s, { type: 'run' });
  assert.equal(s.step(8100).state.phase, 'run');
  assert.equal(s.state.tick, 8100);
  assert.equal(s.stateHashes.length, 0);
  s.stopBench();
  spawn(s, 8, 7);
  const original = s.hash();
  send(s, { type: 'run' });
  s.step(60);
  s.stopBench();
  assert.equal(s.hash(), original);
  assert.equal(s.undo().ok, true);
  assert.equal(s.state.bodies.length, 0);
});

test('drawn boxes, ramps and blobs have distinct boundaries and collide with balls', () => {
  for (const shape of ['box', 'ramp', 'blob']) {
    const s = bench();
    const spec = interpretStroke([{ x: 4, y: 3 }, { x: 6, y: 5 }], shape);
    assert.deepEqual([spec.x, spec.y, spec.w, spec.h], [5, 4, 2, 2]);
    const body = spawn(s, spec.x, spec.y, shape, spec);
    assert.equal(hitsBody(body, 5.25, 3.8), true);
    assert.equal(hitsBody(body, 4.1, 4.9), shape === 'box');
    const initial = shape === 'ramp' ? spawn(s, 5.75, 5.14) : spawn(s, 5, shape === 'blob' ? 5.35 : 5.44);
    send(s, { type: 'run' });
    const ball = s.step(1).state.bodies[1];
    assert.ok(ball.y > initial.y - 10 * DT * DT + 0.002, `${shape} made physical contact`);
  }
  assert.equal(interpretStroke([{ x: 5, y: 5 }, { x: 5.05, y: 5.05 }], 'box'), null);
});

test('Workbench reports impacts between parts without counting hits on the chamber', () => {
  const s = bench();
  const floorBox = spawn(s, 9, 0.75, 'box');
  const fallingBall = spawn(s, 9, 5);
  const separateBall = spawn(s, 13, 5);
  send(s, { type: 'run' });
  const collisions = s.step(120).events.filter(event => event.type === 'part-impact');
  assert.ok(collisions.length > 0, 'the falling ball hits the box');
  assert.ok(collisions.every(event => event.a === floorBox.id && event.b === fallingBall.id));
  assert.ok(collisions.every(event => event.b !== separateBall.id), 'wall impacts are not part impacts');
  assert.ok(collisions.every(event => event.closingSpeed >= 0.25 && event.impulse > 0));
});

test('rope holds its extension but leaves slack when the ends come together', () => {
  const s = bench();
  const a = spawn(s, 6, 5), b = spawn(s, 10, 5);
  const rope = link(s, 'rope', a, b);
  send(s, { type: 'run' });
  for (const [speed, expected] of [[-10, 'slack'], [10, 'taut']]) {
    const state = { ...s.state, bodies: s.state.bodies.map((body, i) => ({ ...body, vx: i ? speed : 0 })) };
    const [left, right] = stepRun(state, 1).state.bodies;
    if (expected === 'slack') assert.ok(right.x - left.x < rope.restLength);
    else {
      assert.ok(Math.abs(right.x - left.x - rope.restLength) < 1e-8);
      assert.ok(Math.abs(right.vx - left.vx) < 1e-8);
    }
  }
});

test('hinge allows a relative angle around a shared pivot and the motor drives it', () => {
  for (const type of ['hinge', 'motor', 'weld']) {
    const s = bench();
    const a = spawn(s, 6, 6, 'box'), b = spawn(s, 8, 6, 'box');
    const joint = link(s, type, a, b);
    send(s, { type: 'run' });
    const start = { ...s.state, bodies: [s.state.bodies[0], { ...s.state.bodies[1], spin: 1.5 }] };
    const [left, right] = stepRun(start, 12).state.bodies;
    const [ax, ay] = rotate(joint.ax, joint.ay, left.angle);
    const [bx, by] = rotate(joint.bx, joint.by, right.angle);
    assert.ok(Math.hypot(left.x + ax - right.x - bx, left.y + ay - right.y - by) < 1e-8);
    if (type === 'hinge') assert.ok(right.angle - left.angle > 0.2);
    if (type === 'motor') assert.ok(right.spin - left.spin > 2.5);
    if (type === 'weld') assert.ok(Math.abs(right.angle - left.angle) < 0.1);
  }
  const a = { shape: 'gear', w: 2, spin: 3, x: 5, y: 5 };
  const b = { shape: 'gear', w: 1, spin: 0, x: 6.5, y: 5 };
  meshGears(a, b);
  assert.ok(a.spin > 0 && b.spin < 0);
  assert.ok(Math.abs(a.spin * a.w + b.spin * b.w) < 1e-8);
});

test('a character can stand, grab a nearby part and launch until rocket fuel runs out', () => {
  const s = bench();
  const figure = spawn(s, 5.5, 0.75, 'figure', { w: 0.8 });
  const part = spawn(s, 7, 0.75);
  link(s, 'grab', figure, part);
  send(s, { type: 'run' });
  assert.ok(Math.abs(s.step(12).state.bodies[0].y - 0.75) < 0.08);
  s.stopBench();
  tool(s, 'rocket', figure);
  send(s, { type: 'run' });
  const started = s.step(20).state.bodies[0];
  assert.ok(started.y > figure.y && started.fuel === 70);
  const ended = s.step(90).state.bodies[0];
  assert.equal(ended.fuel, 0);
  assert.ok(s.step(1).state.bodies[0].vy <= ended.vy);
});

test('cutter produces separate colliders and converted water spreads and pushes', () => {
  const s = bench();
  const shape = spawn(s, 6, 6, 'box', { w: 2 });
  const cut = tool(s, 'cutter', shape);
  assert.equal(cut.bodies.length, 2);
  assert.equal(cut.bodies.reduce((sum, b) => sum + b.mass, 0), shape.mass);
  assert.equal(s.undo().ok, true);
  const receiver = spawn(s, 6.45, 5.46);
  const water = tool(s, 'water', shape).bodies.filter((b) => b.water);
  assert.equal(water.length, 8);
  assert.ok(Math.abs(water.reduce((sum, b) => sum + b.mass, 0) - shape.mass) < 1e-8);
  send(s, { type: 'run' });
  const after = s.step(40).state.bodies;
  const drops = after.filter((b) => b.water);
  assert.equal(drops.length, 8);
  assert.ok(Math.max(...drops.map((b) => b.x)) - Math.min(...drops.map((b) => b.x)) > 1.02);
  assert.ok(after.find((b) => b.id === receiver.id).x > receiver.x);
});

test('laser bends through a lens, warms a target and cuts an intersecting rope', () => {
  const s = bench();
  const laser = spawn(s, 2, 4), lens = spawn(s, 5, 4.3), target = spawn(s, 9, 5.76);
  const a = spawn(s, 7, 3.8), b = spawn(s, 7, 6.3);
  for (const [id, body] of [['laser', laser], ['lens', lens], ['target', target]]) tool(s, id, body);
  link(s, 'rope', a, b);
  const state = structuredClone(s.state);
  traceBenchBeams(state);
  assert.equal(state.beams.length, 2);
  assert.ok(state.beams[1].endY > state.beams[1].y);
  assert.equal(state.bodies.find((body) => body.id === target.id).heat, 2);
  assert.equal(state.joints.length, 0);
});

test('tilt and shake change motion and graph samples report speed and force', () => {
  const s = bench();
  spawn(s, 6, 7);
  send(s, { type: 'run' });
  const tilted = send(s, { type: 'jostle', tool: 'tilt', x: 1, y: 0 });
  assert.equal(tilted.gravityX, 8);
  const shaken = send(s, { type: 'jostle', tool: 'shake', x: 0, y: 1 });
  assert.equal(shaken.bodies[0].vy, 5);
  const sample = motionSample(shaken.bodies, s.step(1).state.bodies, DT);
  assert.ok(sample.speed > 0 && sample.force > 0);
});

test('scene data round-trips edits and rejects invalid, oversized or future scenes', () => {
  const s = bench();
  const a = spawn(s, 6, 5, 'box'), b = spawn(s, 8, 5);
  link(s, 'rope', a, b);
  tool(s, 'rocket', a);
  const data = encodeScene(s.commandLog);
  assert.equal(data.includes(s.sessionId), false);
  const reopened = bench();
  for (const command of decodeScene(data)) send(reopened, command);
  assert.equal(reopened.hash(), s.hash());
  assert.equal(decodeScene('nonsense'), null);
  assert.equal(decodeScene(data.replace('"version":1', '"version":2')), null);
  assert.equal(decodeScene(data.replace('"type":"spawn"', '"type":"run"')), null);
  assert.equal(decodeScene(data.replace('"x":6', `"x":${CHAMBER.w + 1}`)), null);
  assert.equal(decodeScene(data.replace('"material":"wood"', '"material":"constructor"')), null);
  assert.equal(decodeScene(encodeScene(Array(BENCH_EDIT_LIMIT + 1).fill({ type: 'spawn' }))), null);
});

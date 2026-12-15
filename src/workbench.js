import { applyCommand, BENCH_JOINT_TYPES, createSession, MATERIALS } from './rules.js';

export const BENCH_LEVEL = Object.freeze({
  id: 'workbench', version: 1, name: 'Workbench', mode: 'workbench', seed: 1,
  theme: 'foundry-core', difficulty: 0, timeLimitTicks: null, spawnBudget: 32,
  allowedMaterials: Object.keys(MATERIALS), allowedJoints: Object.keys(BENCH_JOINT_TYPES),
  payloads: [], targets: [], obstacles: [], hazards: [], par: { spawns: 0, timeTicks: 0 },
  intro: 'Build freely, run the chamber, or save a scene to try again.', mechanicsIntroduced: [],
});

export const BENCH_EDIT_LIMIT = 160;
export const SCENE_TEXT_LIMIT = 48000;
const SCENE_FORMAT = 'physics-foundry-scene';
const EDIT_FIELDS = {
  spawn: ['material', 'x', 'y', 'shape', 'w', 'h', 'angle', 'slope'],
  joint: ['joint', 'a', 'b'],
  delete: ['target'],
  tool: ['tool', 'target'],
};

function cleanEdit(edit) {
  if (!edit || typeof edit !== 'object' || !Object.hasOwn(EDIT_FIELDS, edit.type)) return null;
  const result = { type: edit.type };
  for (const key of EDIT_FIELDS[edit.type]) {
    if (Object.hasOwn(edit, key)) {
      const value = edit[key];
      if (typeof value !== 'number' && (typeof value !== 'string' || value.length > 24)) return null;
      result[key] = value;
    }
  }
  return result;
}

export function encodeScene(edits) {
  return JSON.stringify({ format: SCENE_FORMAT, version: 1, edits: edits.map(cleanEdit) });
}

export function decodeScene(text) {
  if (typeof text !== 'string' || text.length > SCENE_TEXT_LIMIT) return null;
  let scene;
  try { scene = JSON.parse(text); } catch { return null; }
  if (scene?.format !== SCENE_FORMAT || scene.version !== 1 || !Array.isArray(scene.edits) || scene.edits.length > BENCH_EDIT_LIMIT) return null;
  let state = createSession({ level: BENCH_LEVEL, seed: BENCH_LEVEL.seed });
  const edits = [];
  for (const input of scene.edits) {
    const edit = cleanEdit(input);
    if (!edit) return null;
    const result = applyCommand(state, { ...edit, id: `import-${edits.length}` });
    if (result.error) return null;
    state = result.state;
    edits.push(edit);
  }
  return edits;
}

export function motionSample(previous, current, dt) {
  const byId = new Map(previous.map((body) => [body.id, body]));
  let speed = 0, force = 0;
  for (const body of current) {
    speed = Math.max(speed, Math.hypot(body.vx, body.vy));
    const before = byId.get(body.id);
    if (before) force = Math.max(force, body.mass * Math.hypot(body.vx - before.vx, body.vy - before.vy) / dt);
  }
  return { speed, force };
}

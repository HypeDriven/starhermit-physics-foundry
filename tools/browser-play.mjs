// Plays the web package in Chrome on the machine's GPU (~/games/tools/
// gpu-chrome.mjs; GPU_ADAPTER=software for headless SwiftShader), the loader
// index.html that `npm run package` writes, at a desktop viewport, a phone
// (DPR 3) and a phone held sideways (DPR 3): on the desktop Journey chamber 1
// is run from the tray to its results, chamber 2 is built by a mouse click in
// the chamber (spawning at the click) and run by the R key, then paused by
// Escape; on the phone lesson 1 is played by finger (a tap in the chamber
// spawns, Run from the tray) to its results; sideways the Speedrun Bay
// challenge is paused and resumed from the rail and run to its results.
// Widgets and the bodies' named targets are found through the page's
// accessibility mirror of the engine's UI. Screenshots of each step go to
// --shots. Fails on console errors or warnings, the runtime's error screen, or
// a view that does not finish.
//   node tools/browser-play.mjs [GAME_DIR] [--shots OUT_DIR]
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';

const args = process.argv.slice(2);
const dir = resolve(args[0] && !args[0].startsWith('--') ? args[0] : '.');
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const shots = opt('--shots', null);
const mirror = opt('--engine-mirror', null);
const selectedViews = opt('--views', '').split(',').filter(Boolean);

function findPlaywright() {
  try { return createRequire(import.meta.url)('playwright-core'); } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; }
  const roots = [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))];
  for (const r of roots) {
    const p = join(r, 'node_modules', 'playwright-core');
    if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core');
  }
  throw new Error('playwright-core not found');
}
const { chromium } = findPlaywright();

const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/plain', '.wasm': 'application/wasm',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  if (path === 'api/v1/time') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ serverTime: Date.now(), serverTimeIso: new Date().toISOString() })); return; }
  const parts = path.split('/');
  if (parts.some((p) => p.startsWith('.') || p === '..') || ['tests', 'tools', 'node_modules'].includes(parts[0])) { res.writeHead(404).end(); return; }
  const file = join(dir, path);
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
const url = `${origin}/${mirror ? '?quality=low&webgl2' : ''}`;

const views = [
  { name: 'desktop', viewport: { width: 1280, height: 800 } },
  { name: 'phone', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 },
  { name: 'landscape', viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 },
  { name: 'workbench', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 },
];

const { launchChrome } = await import(process.env.STARHERMIT_CHROME_HELPER || '/home/albert/games/tools/gpu-chrome.mjs');
const { browser, gpu, close } = await launchChrome(chromium);
console.log(`# chrome on ${gpu}`);
let failed = false;
for (const v of views) {
  if (selectedViews.length && !selectedViews.includes(v.name)) continue;
  const ctx = await browser.newContext({ viewport: v.viewport, isMobile: v.isMobile, hasTouch: v.hasTouch, deviceScaleFactor: v.deviceScaleFactor });
  if (v.name === 'workbench') await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  if (mirror) {
    const engineRoot = resolve(mirror);
    const engineVersion = readFileSync(join(dir, 'starhermit.txt'), 'utf8').match(/^engine.version=(.+)$/m)[1];
    await ctx.addInitScript(() => Object.defineProperty(navigator, 'gpu', { configurable: true, value: undefined }));
    await ctx.route(`https://engine.starhermit.com/engine/${engineVersion}/**`, async (route) => {
      const member = new URL(route.request().url()).pathname.split(`/engine/${engineVersion}/`)[1];
      const file = resolve(engineRoot, member);
      if (!file.startsWith(engineRoot + sep)) return route.abort();
      return route.fulfill({ path: file, contentType: types[extname(file)] ?? 'application/octet-stream', headers: { 'access-control-allow-origin': '*' } });
    });
    await ctx.route('https://api.starhermit.com/**', (route) => route.fulfill({ json: {}, headers: { 'access-control-allow-origin': '*' } }));
  }
  const page = await ctx.newPage();
  const cdp = v.hasTouch ? await ctx.newCDPSession(page) : null;
  const problems = [];
  const environment = /^No available adapters\.$|GL Driver Message/;
  page.on('console', (m) => {
    const platformRoute = /\/api\//.test(m.location()?.url ?? '');
    if ((m.type() === 'error' || m.type() === 'warning') && !environment.test(m.text()) && !platformRoute) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('response', (r) => { if (r.status() >= 400 && !/\/api\//.test(r.url())) problems.push(`http ${r.status()}: ${r.url()}`); });
  await page.goto(url, { waitUntil: 'load', timeout: 120000 });
  const started = await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 }).then(() => true, () => false);
  await page.waitForTimeout(4000);
  const shot = async (name) => { if (shots) { mkdirSync(shots, { recursive: true }); await page.screenshot({ path: join(shots, `${v.name}-${name}.png`) }); } };
  const access = page.locator('#starhermit-access');
  const action = (name) => access.getByRole('button', { name, exact: true }).or(access.getByRole('checkbox', { name, exact: true })).first();
  const find = (name) => action(name).or(access.getByText(name, { exact: true })).first();
  const bounds = async (el, name) => {
    for (let attempt = 0; attempt < 16; attempt++) {
      const rect = await el.boundingBox();
      if (rect?.width > 0 && rect.height > 0) return rect;
      await page.waitForTimeout(100);
    }
    throw new Error(`missing bounds for ${name}`);
  };
  /** A tap / click at window coordinates (CSS px). */
  const tapAt = async (x, y) => {
    if (cdp) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
      await page.waitForTimeout(80);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else await page.mouse.click(x, y);
    await page.waitForTimeout(250);
  };
  /** The window point of chamber coordinates, from a payload's named target (one unit wide) and its chamber position. */
  const chamberPoint = async (payloadName, px, py, x, y) => {
    const b = await bounds(find(payloadName), payloadName);
    const u = b.width;
    return { x: b.x + b.width / 2 + (x - px) * u, y: b.y + b.height / 2 - (y - py) * u };
  };
  const results = async (text) => { await page.getByText('Score breakdown').first().waitFor({ state: 'attached', timeout: 60000 }); await page.getByText(text).first().waitFor({ state: 'attached', timeout: 5000 }); await page.waitForTimeout(600); };
  /** A press on a widget (or a table target): the mouse on the desktop, a finger on the phones. */
  const press = async (name) => {
    const el = action(name);
    await el.waitFor({ timeout: 15000 }).catch((e) => { throw new Error(`press ${name}: ${e.message.split('\n')[0]}`); });
    let b = await bounds(el, name);
    for (let i = 0; i < 12 && (b.height < 30 || b.y + b.height > v.viewport.height - 4); i++) {
      await page.mouse.move(v.name === 'landscape' ? b.x + b.width / 2 : v.viewport.width / 2, v.name === 'landscape' ? 200 : v.viewport.height / 2);
      await page.mouse.wheel(0, 200);
      await page.waitForTimeout(250);
      b = await bounds(el, name);
    }
    const x = b.x + b.width / 2, y = b.y + b.height / 2;
    if (v.name === 'workbench') console.log(`  press ${name} at ${Math.round(x)},${Math.round(y)}`);
    if (cdp) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
      await page.waitForTimeout(80);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else await page.mouse.click(x, y);
    await page.waitForTimeout(250);
  };
  let reached = false;
  try {
    await shot('title');
    if (v.name === 'desktop') {
      await press('Play');
      await find('Run (R)').waitFor({ timeout: 30000 });
      await page.waitForTimeout(1500);
      await shot('journey-1');
      await press('Run (R)');
      await page.waitForTimeout(500);
      await shot('journey-1-run');
      await results('Delivery complete');
      await shot('journey-1-results');
      await press('Next chamber');
      await find('Wood payload 1').waitFor({ timeout: 30000 });
      await page.waitForTimeout(1000);
      // journey-2 (payload at 8, 8): a wood ball at (7.5, 7.25) nudges it onto the ramp's far side (tools/gen-plays.mjs)
      const p = await chamberPoint('Wood payload 1', 8, 8, 7.5, 7.25);
      await page.mouse.move(p.x, p.y);
      await page.waitForTimeout(200);
      await tapAt(p.x, p.y);
      await find('Wood ball 1').waitFor({ timeout: 10000 });
      await shot('journey-2-spawned');
      await page.keyboard.press('KeyR');
      await page.waitForTimeout(300);
      await page.keyboard.press('Escape');
      await find('Resume').waitFor({ timeout: 15000 });
      await shot('pause');
      await press('Resume');
      await results('Delivery complete');
      await shot('journey-2-results');
    } else if (v.name === 'phone') {
      await press('All modes');
      await press('Learn');
      await find('Wood payload 1').waitFor({ timeout: 30000 });
      await page.waitForTimeout(1500);
      await shot('lesson-1');
      await press('Spawn at cursor (Enter)');
      await find('Wood ball 1').waitFor({ timeout: 10000 });
      await page.waitForTimeout(400);
      await shot('lesson-1-spawned');
      await page.getByText(/Lesson complete/).first().waitFor({ timeout: 30000 });
      await shot('lesson-1-results');
    } else if (v.name === 'landscape') {
      await press('All modes');
      await press('Challenge');
      await page.waitForTimeout(800);
      await press('Speedrun Bay');
      if (!(await find('Rubber payload 1').waitFor({ timeout: 8000 }).then(() => true, () => false))) await press('Speedrun Bay');
      await find('Rubber payload 1').waitFor({ timeout: 30000 });
      await page.waitForTimeout(1500);
      await shot('challenge-2');
      await press('Pause (Esc)');
      await find('Resume').waitFor({ timeout: 15000 });
      await shot('pause');
      await press('Resume');
      // the tray column scrolls on a short landscape screen: wheel it down to Run
      const w = await find('Wood (1)').boundingBox();
      await page.mouse.move(w.x + w.width / 2, w.y + w.height / 2);
      await page.mouse.wheel(0, 600);
      await page.waitForTimeout(500);
      await page.waitForTimeout(500);
      if (process.env.PF_DUMP) console.log('  runbox', JSON.stringify(await action('Run (R)').boundingBox().catch(() => null)), JSON.stringify(w));
      await page.keyboard.press('KeyR');
      await page.waitForTimeout(800);
      await shot('challenge-2-run');
      await results('Delivery complete');
      await shot('challenge-results');
    } else {
      await press('All modes');
      await press('New scene');
      await press('Box');
      await press('Place at cursor (Enter)');
      await action('Steel box 1').waitFor({ timeout: 15000 });
      const anchor = await bounds(action('Steel box 1'), 'Steel box 1');
      if (!cdp) throw new Error('missing Workbench touch input');
      const x = anchor.x + anchor.width / 2, y = anchor.y + anchor.height / 2;
      const swipe = async (x1, y1, x2, y2) => {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x1, y: y1, id: 1 }] });
        await page.waitForTimeout(150);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x2, y: y2, id: 1 }] });
        await page.waitForTimeout(150);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      };
      await swipe(x - 83, y + 40, x - 60, y + 61);
      await find('Steel box 2').waitFor({ timeout: 10000 });
      console.log('  touch stroke placed a second box');
      await press('Scene');
      await press('Save scene');
      await find('Scene saved on this device').waitFor({ timeout: 10000 }).catch(async () => { await press('Save scene'); await find('Scene saved on this device').waitFor({ timeout: 10000 }); });
      await press('Copy scene');
      await find('Scene copied').waitFor({ timeout: 10000 });
      await page.waitForTimeout(500);
      const shared = await page.evaluate(() => navigator.clipboard.readText());
      if (JSON.parse(shared).edits.length < 2) throw new Error('clipboard does not have both parts: ' + shared.slice(0, 300));
      await shot('scene-saved');
      await press('Run (R)');
      await press('Motion graph');
      await page.getByText(/Speed [0-9.]+ u\/s/).first().waitFor({ timeout: 15000 });
      await press('Shake');
      await press('Tilt right');
      await swipe(x + 42, y + 16, x - 65, y + 16);
      await access.getByRole('button', { name: 'Tilt left', exact: true }).and(access.locator('[aria-pressed="true"]')).waitFor({ timeout: 12000 });
      console.log('  chamber swipe changed tilt from right to left');
      await shot('motion');
      await press('Stop and edit');
      await find('Steel box 2').waitFor({ timeout: 10000 });
      await page.reload({ waitUntil: 'load', timeout: 120000 });
      await press('All modes');
      await press('Load saved scene');
      await find('Steel box 2').waitFor({ timeout: 10000 });
      await shot('scene-restored');
      await page.reload({ waitUntil: 'load', timeout: 120000 });
      await press('All modes');
      await press('Paste scene');
      await page.keyboard.insertText('{broken');
      await press('Open scene');
      await find('Enter valid Physics Foundry scene data.').waitFor({ timeout: 10000 });
      const sceneField = page.getByRole('textbox', { name: 'Scene data', exact: true }).first();
      const field = await sceneField.boundingBox();
      if (!field) throw new Error('missing scene import text field');
      await tapAt(field.x + field.width / 2, field.y + field.height / 2);
      await page.keyboard.press('End');
      for (let i = 0; i < 12; i++) await page.keyboard.press('Backspace');
      await page.keyboard.insertText(shared);
      await page.waitForTimeout(300);
      await press('Open scene');
      await find('Steel box 2').waitFor({ timeout: 10000 });
      await shot('scene-imported');
    }
    reached = true;
  } catch (e) { problems.push(`play: ${String(e.message || e).split("\n")[0]} @${(String(e.stack).match(/browser-play\.mjs:(\d+)/) || [])[1]}`); await shot('failed'); if (process.env.PF_DUMP) console.log('  tilt:', await access.getByRole('button', { name: 'Tilt left', exact: true }).evaluateAll((els) => els.map((e) => e.outerHTML.slice(0, 300)).join(' | ')).catch(() => '?'));
  if (process.env.PF_DUMP) console.log('  access:', (await access.innerText().catch(() => '?')).replace(/\s+/g, ' ').slice(0, 900)); }
  const state = await page.evaluate(() => document.documentElement.dataset.starhermit ?? '');
  const ok = started && state === 'running' && problems.length === 0 && reached;
  failed ||= !ok;
  console.log(`${ok ? 'ok' : 'not ok'} - ${v.name} played: started=${started} state=${state || '-'} played=${reached}`);
  for (const p of problems) console.log(`  ${p}`);
  await ctx.close();
}
await close();
server.close();
process.exit(failed ? 1 : 0);

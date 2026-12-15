// Casual 2-minute playtest through the real UI. node tests/playtest/casual.mjs
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
const dir = resolve('.');
const out = resolve('out/playtest/casual'); mkdirSync(out, { recursive: true });
function findPW() {
  try { return createRequire(import.meta.url)('playwright-core'); } catch (e) {}
  for (const r of [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))]) {
    const p = join(r, 'node_modules', 'playwright-core');
    if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core');
  }
  throw new Error('no playwright-core');
}
const { chromium } = findPW();
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  if (path === 'api/v1/time') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ serverTime: Date.now(), serverTimeIso: new Date().toISOString() })); return; }
  const parts = path.split('/');
  if (parts.some((p) => p.startsWith('.') || p === '..') || ['tests', 'tools', 'node_modules', 'out'].includes(parts[0])) { res.writeHead(404).end(); return; }
  const file = join(dir, path);
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;
const { launchChrome } = await import(process.env.STARHERMIT_CHROME_HELPER || '/home/albert/games/tools/gpu-chrome.mjs');
const { browser, gpu, close } = await launchChrome(chromium);
console.log('# chrome on', gpu);
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const problems = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/No available adapters|GL Driver/.test(m.text()) && !/\/api\//.test(m.location()?.url ?? '')) problems.push(m.text()); });
page.on('pageerror', (e) => problems.push('pageerror ' + e.message));
await page.goto(url, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 }).catch(() => {});
await page.waitForTimeout(4000);
const access = page.locator('#starhermit-access');
let n = 0, t0 = Date.now();
const shot = async (label) => { n++; const f = String(n).padStart(2, '0'); await page.screenshot({ path: `${out}/${f}.png` }).catch(() => {}); console.log(`[${f}] t=${((Date.now() - t0) / 1000) | 0}s ${label}`); };
const dump = async (label) => {
  const btns = await access.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.innerText || '').trim()).filter(Boolean)).catch(() => []);
  const txt = (await access.innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 500);
  console.log(`  ${label} BUTTONS: ${btns.join(' | ')}\n  TEXT: ${txt}`);
};
const has = async (name) => (await access.getByRole('button', { name, exact: true }).count()) > 0;
const press = async (name, opt = {}) => {
  const el = access.getByRole('button', { name, exact: opt.exact ?? true }).first();
  try {
    await el.waitFor({ timeout: opt.timeout ?? 6000 });
    const b = await el.boundingBox();
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await page.waitForTimeout(400);
    console.log('  click', name); return true;
  } catch (e) { console.log('  MISSING', name); return false; }
};
const results = (re, ms) => page.getByText(re).first().waitFor({ state: 'attached', timeout: ms }).then(() => true, () => false);
try {
  await shot('title'); await dump('title');
  await press('Play');
  await page.waitForTimeout(2000); await shot('after play'); await dump('play');
  // spawn by clicking in chamber a few times
  for (const [x, y] of [[700, 300], [760, 250], [820, 300], [880, 260]]) { await page.mouse.click(x, y); await page.waitForTimeout(300); }
  await shot('clicked chamber'); await dump('spawned');
  await press('Run (R)'); await page.waitForTimeout(3000); await shot('running'); await dump('running');
  const won = await results(/Score breakdown/, 40000); console.log('  results?', won);
  await shot('results'); await dump('results');
  if (!won) { await page.keyboard.press('Escape'); await page.waitForTimeout(500); await shot('paused'); await dump('paused'); }
  // lose attempt: retry then run without spawning
  await press('Retry', { exact: false, timeout: 2000 });
  await page.waitForTimeout(1500); await shot('retry'); await dump('retry');
  await press('Run (R)', { timeout: 3000 }); await page.waitForTimeout(8000); await shot('empty run'); await dump('empty run');
  await press('Resume', { timeout: 1500 });
  await page.keyboard.press('Escape'); await page.waitForTimeout(600);
  await press('Leave chamber'); await page.waitForTimeout(1500); await shot('left'); await dump('left');
  await press('All modes'); await page.waitForTimeout(800); await shot('modes'); await dump('modes');
  await press('New scene', { timeout: 3000 });
  await page.waitForTimeout(1500); await shot('workbench'); await dump('workbench');
  for (const m of ['Box', 'Ball', 'Ramp', 'Blob', 'Character']) { if (await press(m, { timeout: 1500 })) { await dump('picked ' + m); for (const [x, y] of [[600, 300], [700, 250], [800, 300]]) { await page.mouse.click(x, y); await page.waitForTimeout(250); } await press('Place at cursor (Enter)'); await page.keyboard.press('Enter'); await page.waitForTimeout(300); await shot('placed ' + m); } }
  await dump('placed');
  await press('Run (R)', { timeout: 3000 }); await page.waitForTimeout(4000); await shot('wb run'); await dump('wb run');
  await press('Shake', { timeout: 2000 }); await page.waitForTimeout(3000); await shot('shake');
  await press('Motion graph', { timeout: 2000 }); await page.waitForTimeout(2000); await shot('graph'); await dump('graph');
  await page.waitForTimeout(20000); await shot('end');
} catch (e) { console.log('FAIL', e.message); await shot('failed'); }
console.log('PROBLEMS', JSON.stringify(problems.slice(0, 10)));
await close(); server.close();

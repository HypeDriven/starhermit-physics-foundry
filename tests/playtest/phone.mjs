import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
const dir = resolve('.');
const out = resolve('out/playtest/phone'); mkdirSync(out, { recursive: true });
function findPW() {
  try { return createRequire(import.meta.url)('playwright-core'); } catch {}
  for (const r of [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))]) {
    const p = join(r, 'node_modules', 'playwright-core');
    if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core');
  }
  throw new Error('no playwright-core');
}
const { chromium } = findPW();
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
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
const url = `http://127.0.0.1:${server.address().port}/`;
const { launchChrome } = await import(process.env.STARHERMIT_CHROME_HELPER || '/home/albert/games/tools/gpu-chrome.mjs');
const { browser, close } = await launchChrome(chromium);
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/adapter|GL Driver/.test(m.text())) console.log('CONSOLE', m.type(), m.text().slice(0, 200)); });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await page.goto(url, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 }).catch(() => {});
await page.waitForTimeout(4000);
const access = page.locator('#starhermit-access');
let n = 0;
const shot = async (label) => {
  n++; const f = String(n).padStart(2, '0');
  await page.screenshot({ path: join(out, `${f}.png`) }).catch(() => {});
  const txt = (await access.innerText().catch(() => '?')).replace(/\s+/g, ' ').slice(0, 700);
  const btns = await access.getByRole('button').evaluateAll((e) => e.filter((x) => x.getBoundingClientRect().width > 0).map((x) => x.getAttribute('aria-label') || x.innerText)).catch(() => []);
  console.log(`--- ${f} ${label}\n TEXT: ${txt}\n BTNS: ${btns.join(' | ').slice(0, 600)}`);
};
const tapAt = async (x, y) => {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
  await page.waitForTimeout(80);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(300);
};
const el = (name) => access.getByRole('button', { name, exact: true }).or(access.getByRole('checkbox', { name, exact: true })).first();
const press = async (name, quiet) => {
  const e = el(name);
  try { await e.waitFor({ timeout: 8000 }); } catch { console.log('MISSING', name); return false; }
  let b = await e.boundingBox();
  for (let i = 0; i < 10 && b && (b.y + b.height > 840 || b.y < 0); i++) { await page.mouse.move(195, 420); await page.mouse.wheel(0, b.y < 0 ? -200 : 200); await page.waitForTimeout(250); b = await e.boundingBox(); }
  if (!b) { console.log('NOBOX', name); return false; }
  await tapAt(b.x + b.width / 2, b.y + b.height / 2);
  console.log('tap', name);
  return true;
};
const pressRe = async (re) => {
  const names = await access.getByRole('button').evaluateAll((e) => e.map((x) => x.getAttribute('aria-label') || x.innerText));
  const m = names.find((x) => re.test(x)); if (m) return press(m); console.log('no match', re); return false;
};
await shot('title');
await press('All modes'); await page.waitForTimeout(800); await shot('modes');
const waitBtn = async (n, ms = 40000) => { await el(n).waitFor({ timeout: ms }).catch(() => console.log('timeout waiting', n)); await page.waitForTimeout(500); };
await press('Learn'); await page.waitForTimeout(2000); await shot('learn-1');
await press('Spawn at cursor (Enter)'); await page.waitForTimeout(1500); await shot('learn-spawned');
await press('Run (R)'); await waitBtn('Modes'); await shot('learn-1-result');
await press('Modes'); await page.waitForTimeout(1500); await shot('modes2');
await press('Journey'); await page.waitForTimeout(3000); await shot('journey');
await pressRe(/^(Play|Start|Continue|Chamber 1.*)$/); await page.waitForTimeout(1500); await shot('journey-chamber');
// LOSE: run with nothing placed
await press('Run (R)'); await page.waitForTimeout(5000); await shot('lose-run');
await waitBtn('Retry', 60000); await shot('lose-result');
await press('Retry'); await page.waitForTimeout(1500);
await press('Spawn at cursor (Enter)'); await shot('spawned');
await press('Run (R)'); await waitBtn('Modes', 60000); await shot('run-result');
if (!(await pressRe(/Next chamber/))) { await press('Modes'); }
await page.waitForTimeout(2000); await shot('after');
await press('Pause (Esc)'); await page.waitForTimeout(800); await shot('pause');
await press('Leave chamber'); await page.waitForTimeout(1500); await shot('left');
await press('All modes');
// Workbench
await press('All modes'); await press('New scene'); await page.waitForTimeout(2000); await shot('wb');
await press('Box'); await press('Place at cursor (Enter)'); await page.waitForTimeout(800); await shot('wb-box');
await press('Run (R)'); await page.waitForTimeout(3000); await shot('wb-run');
await press('Shake'); await page.waitForTimeout(1500); await shot('wb-shake');
await press('Motion graph'); await page.waitForTimeout(1500); await shot('wb-graph');
await close(); server.close(); process.exit(0);

import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
const dir = resolve('.');
const out = resolve('out/playtest/desktop'); mkdirSync(out, { recursive: true });
function findPlaywright() {
  try { return createRequire(import.meta.url)('playwright-core'); } catch (e) {}
  for (const r of [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))]) {
    const p = join(r, 'node_modules', 'playwright-core');
    if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core');
  }
  return createRequire('/')('/node_modules/playwright-core');
}
const { chromium } = findPlaywright();
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/plain', '.wasm': 'application/wasm', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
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
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const problems = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/adapters|GL Driver|\/api\//.test(m.text())) problems.push(m.text()); });
page.on('pageerror', (e) => problems.push('pageerror ' + e.message));
await page.goto(url, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 }).catch(() => {});
await page.waitForTimeout(4000);
const access = page.locator('#starhermit-access');
let n = 0;
const log = [];
const dump = async (label) => {
  const t = await access.evaluate((e) => e.innerText).catch(() => '?');
  const btns = await access.getByRole('button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.textContent.trim())).catch(() => []);
  const s = `--- ${label}\nTEXT: ${t.replace(/\n+/g, ' | ').slice(0, 700)}\nBUTTONS: ${btns.join(' ; ').slice(0, 900)}`;
  console.log(s); log.push(s);
};
const shot = async (label) => { n++; await page.screenshot({ path: join(out, String(n).padStart(2, '0') + '.png') }).catch(() => {}); await dump(`${n} ${label}`); };
const press = async (name, opts = {}) => {
  const el = access.getByRole('button', { name, exact: opts.exact ?? true }).or(access.getByRole('checkbox', { name, exact: true })).first();
  try {
    await el.waitFor({ timeout: 8000 });
    const b = await el.boundingBox();
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await page.waitForTimeout(opts.wait ?? 600);
    return true;
  } catch (e) { console.log('!! cannot press', name); return false; }
};
const key = async (k, w = 400) => { await page.keyboard.press(k); await page.waitForTimeout(w); };

const txt = () => access.evaluate((e) => e.innerText).catch(() => '');
const waitText = async (re, ms = 60000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (re.test(await txt())) return true; await page.waitForTimeout(500); } return false; };
const cham = async (name, px, py, x, y) => { const b = await access.getByRole('button', { name, exact: true }).first().boundingBox(); return { x: b.x + b.width / 2 + (x - px) * b.width, y: b.y + b.height / 2 - (y - py) * b.width }; };
await shot('title');
await press('Play'); await page.waitForTimeout(1500); await shot('first drop');
await press('Run (R)'); await waitText(/Score breakdown/); await shot('results1 (win)');
await press('Retry'); await page.waitForTimeout(1000); await shot('retry');
await press('Run (R)'); await waitText(/Score breakdown/); await shot('retry result (compare score)');
await press('Next chamber'); await page.waitForTimeout(1500); await shot('chamber 2');
let p = await cham('Wood payload 1', 8, 8, 7.5, 7.25);
await page.mouse.move(p.x, p.y); await page.waitForTimeout(200); await page.mouse.click(p.x, p.y); await page.waitForTimeout(600); await shot('spawned ball');
await key('KeyR'); await waitText(/Score breakdown/); await shot('chamber 2 result');
// lose attempt: run with nothing spawned
await press('Retry'); await page.waitForTimeout(1000); await press('Run (R)'); await waitText(/Score breakdown/, 150000); await shot('chamber 2 empty run (lose?)');
await press('Retry'); await page.waitForTimeout(1000); await key('Escape'); await shot('pause menu'); await press('Help'); await shot('help');
const open = async (names) => { for (const m of names) if (await press(m, { exact: false })) return m; return null; };
await key('Escape'); await open(['Modes', 'Quit', 'Menu', 'Main menu', 'Title']); await shot('after quit');
for (const m of ['Daily challenge', 'Journey', 'Leaderboards', 'Profile & settings', 'How to play', 'All modes']) {
  if (await press(m)) { await page.waitForTimeout(1500); await shot('title->' + m);
    if (m === 'All modes') {
      for (const mm of ['Challenge', 'Workbench', 'Practice', 'Score chase', 'Learn']) { if (await press(mm)) { await page.waitForTimeout(1500); await shot('mode ' + mm); await key('Escape'); await shot(mm + ' esc'); await open(['Back', 'Modes', 'Quit', 'Menu']); await press('All modes'); } }
    }
    else { await open(['Back', 'Close', 'Modes', 'Quit', 'Menu']); }
  }
}
await shot('end');
console.log('PROBLEMS', problems.slice(0, 10));
writeFileSync(join(out, 'log.txt'), log.join('\n') + '\nPROBLEMS ' + problems.join('\n'));
await close?.(); server.close(); process.exit(0);

/**
 * Local smoke test + screenshot capture.
 *
 * Serves the project over HTTP, drives the real UI in Chromium and fails on any
 * console error. Screenshots land in docs/screenshots/ for the submission.
 *
 *   node scripts/shots.mjs
 */
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = join(ROOT, 'docs', 'screenshots');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

function serve() {
  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      const path = normalize(join(ROOT, url.pathname === '/' ? 'index.html' : url.pathname));
      if (!path.startsWith(ROOT)) throw new Error('forbidden');
      const body = await readFile(path);
      response.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream' });
      response.end(body);
    } catch {
      response.writeHead(404).end('not found');
    }
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

const run = async () => {
  const { server, port } = await serve();
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 });
  const errors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));

  const base = `http://127.0.0.1:${port}`;
  await page.goto(`${base}/index.html`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.querySelector('#data-chip')?.textContent.includes('pro games'));
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.querySelector('#data-chip')?.textContent.includes('pro games'));

  await page.screenshot({ path: join(OUT, '01-draft-room.png'), fullPage: true });

  // Drive a real draft: pick a few bans and picks from the recommendation panel.
  const clicks = [0, 0, 0, 0, 0, 0];
  for (const index of clicks) {
    const rows = page.locator('#recs .rec');
    const count = await rows.count();
    if (!count) break;
    await rows.nth(Math.min(index, count - 1)).click();
    await page.waitForTimeout(120);
  }
  await page.screenshot({ path: join(OUT, '02-draft-in-progress.png'), fullPage: true });

  // Set teams so comfort/deny parts activate.
  const teams = await page.locator('#our-team option').evaluateAll((options) => options.map((option) => option.value).filter(Boolean));
  await page.selectOption('#our-team', teams[0]);
  await page.selectOption('#opponent-team', teams[1]);
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(OUT, '03-draft-with-teams.png'), fullPage: true });

  await page.click('[data-view="scouting"]');
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(OUT, '04-scouting.png'), fullPage: true });

  await page.click('[data-view="lab"]');
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(OUT, '05-champion-lab.png'), fullPage: true });

  await page.click('[data-view="replay"]');
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(OUT, '06-replay-library.png'), fullPage: true });

  const summary = await page.evaluate(() => ({
    chip: document.querySelector('#data-chip').textContent,
    replayRows: document.querySelectorAll('.replay-item').length,
    labRows: document.querySelectorAll('#lab-table tbody tr').length,
  }));

  await browser.close();
  server.close();

  if (errors.length) {
    console.error('console errors:', errors.slice(0, 10));
    process.exitCode = 1;
  }
  console.log(JSON.stringify(summary, null, 2));
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});

/**
 * End-to-end check of the draft flow in a real browser.
 *
 * Fills a whole board from the recommendation panel, records the winner, and
 * asserts that the next game opens with the Fearless ledger applied.
 *
 *   node scripts/e2e.mjs
 */
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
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
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

const checks = [];
function check(name, condition, detail = '') {
  checks.push({ name, ok: Boolean(condition), detail });
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

const run = async () => {
  const { server, port } = await serve();
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.querySelector('#data-chip')?.textContent.includes('pro games'));
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.querySelector('#data-chip')?.textContent.includes('pro games'));

  // Draft a full board from the top recommendation every time.
  for (let index = 0; index < 20; index += 1) {
    const first = page.locator('#recs .rec').first();
    if (!(await first.count())) break;
    const champion = await first.getAttribute('data-champion');
    await first.click();
    void champion;
    await page.waitForTimeout(60);
  }

  const boardText = await page.locator('#board').innerText();
  check('board fills all 20 steps', boardText.includes('record the winner'), boardText.split('\n')[0]);
  const pickCards = await page.locator('.pick-card:not(.empty)').count();
  check('ten picks are on the board', pickCards === 10, `${pickCards} picks`);

  const firstGamePicks = await page.locator('.pick-card:not(.empty) .pick-name').allInnerTexts();

  await page.click('[data-winner="blue"]');
  await page.waitForTimeout(200);
  check('series score updates', (await page.locator('#blue-score').innerText()) === '1');
  check('game two opens', (await page.locator('#board').innerText()).includes('game 2'));

  const ledger = await page.locator('.ledger').first().innerText();
  check('fearless ledger carries game 1', firstGamePicks.some((name) => ledger.includes(name)), ledger.slice(0, 80).replace(/\n/g, ' '));

  const used = await page.locator('#picker .champ.used').count();
  check('picked champions are locked in game 2', used >= 10, `${used} locked`);

  const lockedNames = await page.locator('#picker .champ.used .nm').allInnerTexts();
  check('no game 1 pick is available again', firstGamePicks.every((name) => lockedNames.includes(name)));

  await page.screenshot({ path: join(ROOT, 'docs/screenshots/07-game-two.png'), fullPage: true });

  await page.click('[data-view="scouting"]');
  await page.waitForTimeout(200);
  const report = await page.locator('#scout-markdown').inputValue();
  check('scouting report renders', report.startsWith('# Scouting report'));

  await browser.close();
  server.close();

  if (errors.length) check('no page errors', false, errors.slice(0, 3).join(' | '));
  else check('no page errors', true);

  const failed = checks.filter((item) => !item.ok);
  console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
  if (failed.length) process.exitCode = 1;
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});

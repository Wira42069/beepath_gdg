// Browser test of the whole student flow against the production build and a throwaway database.
//   npm run build && npm run e2e          (builds first if there is no build yet)
//   SHOTS=some/dir npm run e2e            also saves screenshots
//   E2E_BROWSER=chrome npm run e2e        use installed Chrome instead of Playwright's Chromium
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { chromium } from 'playwright';
import { seedDataset } from '../lib/seed.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nextBin = path.join(root, 'node_modules', 'next', 'dist', 'bin', 'next');
const shots = process.env.SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });
const shot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true }); };
const env = { ...process.env, NEXT_TELEMETRY_DISABLED: '1' };
const readData = (p) => JSON.parse(fs.readFileSync(path.join(root, 'data', p), 'utf8'));

/** A real PNG of the given size (for upload checks). */
function png(w, h) {
  const raw = Buffer.alloc((w * 3 + 1) * h, 0xcc);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

if (!fs.existsSync(path.join(root, '.next', 'BUILD_ID'))) {
  console.log('No production build yet, running next build...');
  const b = spawnSync(process.execPath, [nextBin, 'build'], { cwd: root, stdio: 'inherit', env });
  if (b.status !== 0) process.exit(b.status ?? 1);
}

// Fresh database seeded with the sample data, so the test never touches .data/beepath.db.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'beepath-e2e-'));
const dbUrl = `file:${path.join(tmp, 'e2e.db')}`;
const seedClient = createClient({ url: dbUrl });
await seedDataset(seedClient, { dataset: 'sample', dataDir: path.join(root, 'data') });
seedClient.close();

const port = 3900 + Math.floor(Math.random() * 90);
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, [nextBin, 'start', '-p', String(port), '-H', '127.0.0.1'], {
  cwd: root,
  env: { ...env, TURSO_DATABASE_URL: dbUrl, BEEPATH_DATASET: 'sample' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (d) => { serverLog += d; });
server.stderr.on('data', (d) => { serverLog += d; });
for (let i = 0; ; i++) {
  try { if ((await fetch(base)).ok) break; } catch { /* not up yet */ }
  if (i > 120) throw new Error(`Server did not start:\n${serverLog}`);
  await new Promise((r) => setTimeout(r, 500));
}

const roles = readData('roles.json');
const sampleCount = readData('sample/certificates.json').length;
const cssCount = readData('sample/mappings.json').filter((m) => m.skillId === 'fe-css').length;
const browser = await chromium.launch(process.env.E2E_BROWSER === 'chrome' ? { channel: 'chrome' } : {});
const errors = [];
const watch = (p) => {
  p.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) errors.push(`console: ${m.text()}`); });
};
const noSideScroll = (p) => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  watch(page);

  // Home
  await page.goto(base);
  await page.getByRole('heading', { name: /What role do you want/ }).waitFor();
  assert.match(await page.locator('.banner').innerText(), /sample data/i);
  assert.equal(await page.locator('.role-card.soon').count(), roles.filter((r) => r.status !== 'available').length);
  await shot(page, '1-home');

  // Path map: full width, no side panel; Add to My paths
  await page.getByRole('link', { name: /Frontend Developer/ }).click();
  await page.locator('.node').first().waitFor();
  assert.equal(await page.locator('.node').count(), 12);
  assert.equal(await page.locator('.panel').count(), 0, 'no side panel any more');
  assert.match(await page.locator('.progress').innerText(), /covered 0 of 12 stages/);
  await page.getByRole('button', { name: '+ Add to My paths' }).click();
  await page.getByRole('button', { name: '✓ In My paths' }).waitFor();
  await shot(page, '2-path-map');

  // Stage page
  await page.getByRole('link', { name: /CSS and layout/ }).click();
  await page.waitForURL(/\/role\/frontend\/fe-css$/);
  await page.getByRole('heading', { level: 1, name: 'CSS and layout' }).waitFor();
  assert.equal(await page.locator('.picks .ccard').count(), 3, 'top 3 picks');
  assert.equal(await page.locator('#stage-results .ccard').count(), cssCount - 3, 'the rest listed below');
  assert.match(await page.locator('.picks .ccard').first().innerText(), /CSS Layout Mastery/);
  await page.getByText('Learn it free').waitFor();
  await shot(page, '3-stage');

  // Search hides top picks and lives in the URL
  await page.getByLabel('Search certificates').fill('flexbox');
  await page.waitForURL(/q=flexbox/);
  await page.locator('.picks').waitFor({ state: 'detached' });
  assert.equal(await page.locator('#stage-results .ccard').count(), 1);
  await page.getByLabel('Also search the whole archive').check();
  await page.waitForURL(/all=1/);
  await page.getByLabel('Search certificates').fill('sql');
  await page.waitForURL(/q=sql/);
  await page.locator('#stage-others .ccard').first().waitFor();
  assert.match(await page.locator('#stage-others').innerText(), /Not recommended for this stage/);
  await page.getByLabel('Sort results').selectOption('az');
  await page.waitForURL(/sort=az/);
  await page.getByRole('button', { name: 'Clear search and filters' }).click();
  await page.locator('.picks .ccard').first().waitFor();
  assert.doesNotMatch(page.url(), /[?&](q|all|sort)=/);

  // Back from a certificate keeps the search
  await page.getByLabel('Search certificates').fill('css');
  await page.waitForURL(/q=css/);
  await page.locator('#stage-results .ccard').first().waitFor();
  await page.locator('#stage-results .ccard').first().click();
  await page.waitForURL(/\/certificate\/.+\?stage=fe-css/);
  await page.getByRole('link', { name: '← Back to CSS and layout' }).click();
  await page.waitForURL(/\/role\/frontend\/fe-css\?q=css/);
  assert.equal(await page.getByLabel('Search certificates').inputValue(), 'css', 'search kept on return');
  await page.getByRole('button', { name: 'Clear search and filters' }).click();
  await page.locator('.picks .ccard').first().waitFor();

  // Certificate page
  await page.locator('.picks .ccard').first().click();
  await page.waitForURL(/\/certificate\/s-007\?stage=fe-css/);
  await page.getByRole('heading', { level: 1, name: /CSS Layout Mastery/ }).waitFor();
  assert.match(await page.locator('.callout-stage').innerText(), /Recommended for CSS and layout/);
  const google = await page.getByRole('link', { name: 'Search on Google ↗' }).getAttribute('href');
  assert.match(google, /^https:\/\/www\.google\.com\/search\?q=%22CSS%20Layout%20Mastery/);
  assert.match(await page.locator('.match-list').innerText(), /Frontend Developer › CSS and layout/);
  await page.getByText('No reviews yet', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Rate this certificate' }).count(), 0, 'rating only after completion');

  // Completion: bad files are refused, the sample file works
  await page.getByRole('button', { name: 'Mark as completed' }).click();
  const fileInput = page.locator('.proof-form input[type="file"]');
  await fileInput.setInputFiles({ name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('MZ this is not a pdf') });
  await page.locator('.form-error').getByText(/not a real JPG, PNG, TIFF or PDF/).waitFor();
  await fileInput.setInputFiles({ name: 'tiny.png', mimeType: 'image/png', buffer: png(100, 100) });
  await page.locator('.form-error').getByText(/at least 700 x 700/).waitFor();
  await fileInput.setInputFiles({ name: 'cert.docx', mimeType: 'application/msword', buffer: Buffer.from('x') });
  await page.locator('.form-error').getByText(/JPG, JPEG, PNG, TIFF or PDF file/).waitFor();
  await page.getByRole('button', { name: 'Use a sample file' }).click();
  await page.locator('.chosen').getByText('Sample file').waitFor();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.locator('.done-line').getByText('Completed ✓').waitFor();
  assert.match(await page.locator('.proof-line').innerText(), /sample-certificate\.png/);
  const [popup] = await Promise.all([ctx.waitForEvent('page'), page.getByRole('button', { name: 'View', exact: true }).click()]);
  assert.match(popup.url(), /^blob:/, 'proof opens from this device');
  await popup.close();

  // Stage prompt after completing from a stage
  await page.getByText('Is CSS and layout done?').waitFor();
  await page.getByRole('button', { name: 'Mark stage done' }).click();
  await page.locator('.callout-mini').waitFor({ state: 'detached' });

  // Review: personal details blocked, then saved
  await page.getByRole('button', { name: 'Rate this certificate' }).click();
  await page.getByRole('button', { name: '4 stars' }).click();
  await page.locator('.review-form textarea').fill('Great intro. WA me 0812 3456 7890');
  await page.getByRole('button', { name: 'Save review' }).click();
  await page.locator('.form-error').getByText(/phone number or student ID/).waitFor();
  await page.locator('.review-form textarea').fill('Great intro to Grid. Took me two weekends.');
  await page.getByRole('button', { name: 'Save review' }).click();
  await page.getByRole('button', { name: 'Edit review' }).waitFor();
  await page.locator('.cert-rating').getByText('4.0').waitFor();
  assert.match(await page.locator('.cert-rating').innerText(), /from 1 rating · 1 comment/);
  assert.match(await page.locator('.reviews li').first().innerText(), /You[\s\S]*Great intro to Grid/);
  await shot(page, '4-certificate');

  // Another student sees it as an anonymous review, and the stage card shows the rating
  const other = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const op = await other.newPage();
  watch(op);
  await op.goto(`${base}/certificate/s-007`);
  await op.locator('.reviews li').first().waitFor();
  assert.match(await op.locator('.reviews li').first().innerText(), /Student[\s\S]*Great intro to Grid/);
  assert.equal(await op.getByRole('button', { name: 'Rate this certificate' }).count(), 0);
  await op.goto(`${base}/role/frontend/fe-css`);
  assert.match(await op.locator('.picks .ccard').first().innerText(), /4\.0 \(1 rating · 1 comment\)/);
  await other.close();

  // API: junk refused, browser ids never returned
  const bad = await page.request.post(`${base}/api/reviews`, { data: { certificateId: 's-007', clientId: 'abcdefgh-1', stars: 9 } });
  assert.equal(bad.status(), 400);
  const mail = await page.request.post(`${base}/api/reviews`, { data: { certificateId: 's-007', clientId: 'abcdefgh-1', stars: 3, comment: 'mail me a@b.co' } });
  assert.equal(mail.status(), 400);
  const cross = await page.request.post(`${base}/api/reviews`, { data: {}, headers: { origin: 'https://evil.example' } });
  assert.equal(cross.status(), 403);
  const list = await (await page.request.get(`${base}/api/reviews?certificateId=s-007`)).json();
  assert.equal(list.total, 1);
  const myId = await page.evaluate(() => localStorage.getItem('beepath.v1.anonId'));
  assert.ok(!JSON.stringify(list).includes(JSON.parse(myId)), 'browser id is never sent back');

  // A second completion with a link
  await page.goto(`${base}/certificate/s-016?stage=fe-js`);
  await page.getByRole('button', { name: 'Mark as completed' }).click();
  await page.locator('.proof-form').getByRole('radio', { name: 'Link' }).click();
  await page.getByLabel('Link to your certificate').fill('javascript:alert(1)');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.locator('.form-error').getByText(/https:\/\/ or http:\/\//).waitFor();
  await page.getByLabel('Link to your certificate').fill('https://example.org/verify/ABC123');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('link', { name: 'Your certificate link ↗' }).waitFor();
  await page.getByRole('button', { name: 'Not yet' }).click();

  // My progress: picked paths only, proof, remove, CV
  await page.getByRole('link', { name: 'My progress' }).click();
  await page.getByRole('heading', { name: 'My progress' }).waitFor();
  await page.locator('.tcert').nth(1).waitFor();
  assert.equal(await page.locator('#h-paths ~ .cards .card').count(), 1, 'only the picked path');
  assert.match(await page.locator('.card', { hasText: 'Frontend Developer' }).first().innerText(), /1 of 12 stages done/);
  assert.equal(await page.locator('.card', { hasText: 'Backend Developer' }).count(), 0);
  assert.match(await page.locator('.chips li', { hasText: 'CSS and layout' }).first().innerText(), /certificate completed/);
  assert.equal(await page.locator('.tcert').count(), 2);
  const linkCard = page.locator('.tcert', { hasText: 'Certificate link' });
  await linkCard.getByRole('button', { name: 'More actions' }).click();
  await linkCard.getByRole('menuitem', { name: 'Remove' }).click();
  await page.locator('.confirm').getByRole('button', { name: 'Remove' }).click();
  await page.locator('.tcert').nth(1).waitFor({ state: 'detached' });
  assert.equal(await page.locator('.tcert').count(), 1);
  const cv = await page.locator('#cv-text').inputValue();
  assert.match(cv, /CERTIFICATIONS\n- CSS Layout Mastery/);
  assert.match(cv, /SKILLS\nFrontend Developer: CSS and layout/);
  await page.reload();
  await page.locator('.tcert').first().waitFor();
  assert.equal(await page.locator('.tcert').count(), 1, 'completions survive reload');
  await shot(page, '6-my-progress');
  await page.getByRole('button', { name: 'Remove from My paths' }).click();
  await page.getByText("You haven't picked a path yet.").waitFor();
  assert.equal(await page.locator('.tcert').count(), 1, 'certificates stay when a path is removed');

  // Archive: cards open certificate pages
  await page.getByRole('link', { name: 'Archive' }).click();
  await page.getByRole('heading', { name: 'Certificate archive' }).waitFor();
  assert.match(await page.locator('#arch-count').innerText(), new RegExp(`Showing ${Math.min(50, sampleCount)} of ${sampleCount} `));
  await page.getByLabel('Search certificates').fill('kotlin');
  await page.waitForURL(/q=kotlin/);
  await page.getByLabel('Search certificates').fill('flexbox');
  await page.waitForURL(/q=flexbox/);
  await page.locator('#arch-list .ccard').first().click();
  await page.waitForURL(/\/certificate\/s-007\?from=archive/);
  assert.match(await page.locator('.cert-rating').innerText(), /4\.0/);
  await page.getByRole('link', { name: '← Back to archive' }).click();
  await page.waitForURL(/\/archive\?q=flexbox/);
  await page.getByLabel('Filter by stage').selectOption({ label: 'CSS and layout' });
  await page.waitForURL(/skill=fe-css/);
  await page.locator('#arch-count', { hasText: /best fit first/ }).waitFor();
  await shot(page, '7-archive');

  // Old side-panel links redirect; unknown pages are not found
  await page.goto(`${base}/role/frontend?skill=fe-css`);
  await page.waitForURL(/\/role\/frontend\/fe-css$/);
  const missing = await page.goto(`${base}/role/frontend/nope`);
  assert.equal(missing.status(), 404);
  assert.equal((await page.goto(`${base}/certificate/nope`)).status(), 404);
  await page.goto(`${base}/role/nope`);
  await page.getByText("isn't available yet").waitFor();

  // Phone: no sideways scrolling; actions come right after the certificate heading
  const m = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const mp = await m.newPage();
  watch(mp);
  for (const route of ['/', '/role/frontend', '/role/frontend/fe-css?all=1&q=a', '/certificate/s-007?stage=fe-css', '/archive', '/me']) {
    await mp.goto(`${base}${route}`);
    await mp.locator('h1').first().waitFor();
    assert.equal(await noSideScroll(mp), true, `no horizontal scroll on ${route}`);
  }
  await mp.goto(`${base}/certificate/s-007?stage=fe-css`);
  const sideTop = (await mp.locator('.cert-side').boundingBox()).y;
  const aboutTop = (await mp.locator('#h-about').boundingBox()).y;
  assert.ok(sideTop < aboutTop, 'find and complete actions come before the details on phones');
  await shot(mp, '8-certificate-phone');
  await mp.goto(`${base}/role/frontend/fe-css`);
  await shot(mp, '9-stage-phone');
  await m.close();

  assert.deepEqual(errors, [], 'no console or page errors');
  console.log('e2e passed');
} catch (err) {
  console.error(serverLog.split('\n').slice(-30).join('\n'));
  throw err;
} finally {
  await browser.close();
  const exited = new Promise((r) => server.once('exit', r));
  server.kill();
  await exited;
  // Windows can hold the database file a moment after the server exits; a leftover temp dir is harmless.
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* ignore */ }
}

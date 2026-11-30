// Runs scripts/tag-gemini.mjs end to end against a local fake of the Gemini API, so the request
// the real SDK sends, response parsing, saving, retries, skipping, stopping and the output files
// are all exercised without an API key.   node --test tests/tagging-cli.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const ok = (c) => (/sql/i.test(c.title)
  ? { id: c.id, category: 'Databases', careerRelevant: true, level: 'Beginner', skills: [{ skillId: 'da-sql', relevance: 0.92 }, { skillId: 'be-sql', relevance: 0.66 }], reason: 'SQL course.' }
  : { id: c.id, category: 'Engineering & Construction', careerRelevant: false, level: 'Unknown', skills: [], reason: 'Not a tech skill.' });

/** A fake Gemini endpoint. `respond(items, call)` returns { status, body } or a results array. */
function fakeGemini(respond) {
  const requests = [];
  let calls = 0;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      calls += 1;
      const json = JSON.parse(body);
      requests.push({ url: req.url, json });
      const prompt = json.contents[0].parts[0].text;
      const items = JSON.parse(prompt.slice(prompt.indexOf('[')));
      const r = respond(items, calls);
      if (!Array.isArray(r)) {
        res.writeHead(r.status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(r.body));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify({ results: r }) }] }, finishReason: 'STOP' }] }));
    });
  });
  return { server, requests, get calls() { return calls; } };
}
const apiError = (status, message, statusText) => ({ status, body: { error: { code: status, message, status: statusText } } });

const baseCerts = (n) => Array.from({ length: n }, (_, i) => ({
  id: `b-${i + 1}`, title: i % 2 ? `Teknisi K3 Listrik ${i}` : `SQL for Beginners ${i}`, code: `CERT00000${i + 1}`, issuer: 'Dicoding',
  category: null, providerType: 'third_party', url: null, price: null, hours: 10, level: null, source: 'binus_archive', sample: false,
}));

async function withDataset(certs, mappings, fn) {
  const name = `tagtest-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  const dir = path.join(root, 'data', name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'certificates.json'), JSON.stringify(certs));
  fs.writeFileSync(path.join(dir, 'mappings.json'), JSON.stringify(mappings));
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ dataSource: 'binus_archive', label: 'test' }));
  try {
    await fn(name, dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function withFake(respond, fn) {
  const fake = fakeGemini(respond);
  await new Promise((r) => fake.server.listen(0, '127.0.0.1', r));
  const env = { ...process.env, GEMINI_API_KEY: 'test-key', GEMINI_BASE_URL: `http://127.0.0.1:${fake.server.address().port}` };
  try {
    await fn(fake, env);
  } finally {
    fake.server.close();
  }
}

/** Runs the CLI; resolves with { code, stdout } whatever the exit code. */
function cli(name, env, ...args) {
  return new Promise((resolve) => {
    execFile(process.execPath, [path.join(root, 'scripts', 'tag-gemini.mjs'), '--dataset', name, '--rpm', '6000', ...args], { cwd: root, env },
      (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout: stdout + stderr }));
  });
}
const readJson = (dir, f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));

test('tags, saves, keeps manual matches, adds reasons, writes the review sheet', { timeout: 120_000 }, async () => {
  const certs = [
    { ...baseCerts(1)[0], id: 'b-1', title: 'SQL for Beginners' },
    { ...baseCerts(2)[1], id: 'b-2', title: 'Teknisi K3 Listrik' },
    { ...baseCerts(1)[0], id: 'b-3', title: 'Advanced SQL Queries', code: 'CERT000003' },
  ];
  const maps = [
    { certificateId: 'b-2', skillId: 'fe-css', relevance: 0.5, method: 'keyword' },
    { certificateId: 'b-3', skillId: 'be-sql', relevance: 0.85, method: 'manual' },
  ];
  await withDataset(certs, maps, async (name, dir) => {
    await withFake((items, call) => {
      if (call === 1) return apiError(429, 'Quota exceeded for GenerateRequestsPerMinutePerProjectPerModel. "retryDelay": "1s"', 'RESOURCE_EXHAUSTED');
      return items.filter((_, i) => !(call === 2 && i === 1)).map(ok); // drop one answer: it is asked again
    }, async (fake, env) => {
      const first = await cli(name, env);
      assert.equal(first.code, 0, first.stdout);
      assert.match(first.stdout, /429/, 'a per-minute limit is waited out');
      assert.match(first.stdout, /Tagged 3\/3 certificates \(2 career-relevant\)/);

      const req = fake.requests.at(-1);
      assert.match(req.url, /models\/gemini-3\.1-flash-lite:generateContent/, 'Flash-Lite is the default');
      assert.equal(req.json.generationConfig.responseMimeType, 'application/json');
      assert.ok(req.json.generationConfig.responseJsonSchema.properties.results);
      assert.equal(req.json.generationConfig.temperature, 0);

      assert.deepEqual(readJson(dir, 'certificates.json').map((c) => [c.id, c.careerRelevant, c.category]), [
        ['b-1', true, 'Databases'], ['b-2', false, 'Engineering & Construction'], ['b-3', true, 'Databases'],
      ]);
      assert.deepEqual(readJson(dir, 'mappings.json'), [
        { certificateId: 'b-3', skillId: 'be-sql', relevance: 0.85, method: 'manual' },
        { certificateId: 'b-1', skillId: 'da-sql', relevance: 0.92, method: 'llm', reason: 'SQL course.' },
        { certificateId: 'b-1', skillId: 'be-sql', relevance: 0.66, method: 'llm', reason: 'SQL course.' },
        { certificateId: 'b-3', skillId: 'da-sql', relevance: 0.92, method: 'llm', reason: 'SQL course.' },
      ]);
      assert.equal(readJson(dir, 'meta.json').tagging.model, 'gemini-3.1-flash-lite');
      assert.match(fs.readFileSync(path.join(dir, 'llm-review.csv'), 'utf8').split('\n')[0], /^why,certificateId,code,title/);

      const before = fake.calls;
      const again = await cli(name, env);
      assert.equal(fake.calls, before, 'saved answers are not asked again');
      assert.match(again.stdout, /Tagged 3\/3/);
    });
  });
});

test('a batch that keeps failing is recorded and skipped; the rest carry on', { timeout: 120_000 }, async () => {
  await withDataset(baseCerts(4), [], async (name, dir) => {
    await withFake((items) => (items.some((c) => c.id === 'b-2') ? apiError(500, 'Internal error', 'INTERNAL') : items.map(ok)), async (fake, env) => {
      const r = await cli(name, env, '--batch', '1', '--retries', '1');
      assert.equal(r.code, 0, r.stdout);
      assert.match(r.stdout, /Skipped 1 certificates/);
      assert.match(r.stdout, /Tagged 3\/4 certificates/);
      const failures = fs.readFileSync(path.join(dir, 'llm-failures.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
      assert.deepEqual(failures.map((f) => f.ids), [['b-2']]);
      assert.equal(readJson(dir, 'certificates.json').filter((c) => c.category).length, 3, 'saved answers were applied');
    });
  });
});

test('three failed batches in a row stop the run, and saved answers are still applied', { timeout: 120_000 }, async () => {
  await withDataset(baseCerts(6), [], async (name, dir) => {
    await withFake((items, call) => (call === 1 ? items.map(ok) : apiError(503, 'Service unavailable', 'UNAVAILABLE')), async (fake, env) => {
      const r = await cli(name, env, '--batch', '1', '--retries', '0');
      assert.equal(r.code, 2, r.stdout);
      assert.match(r.stdout, /3 batches in a row failed/);
      assert.equal(fake.calls, 4, 'stops instead of trying the remaining batches');
      assert.equal(readJson(dir, 'certificates.json').filter((c) => c.category).length, 1);
    });
  });
});

test('the daily quota stops cleanly; a wrong key stops at once', { timeout: 120_000 }, async () => {
  await withDataset(baseCerts(3), [], async (name, dir) => {
    await withFake((items, call) => (call === 1 ? items.map(ok) : apiError(429, 'Quota exceeded for metric GenerateRequestsPerDayPerProjectPerModel-FreeTier', 'RESOURCE_EXHAUSTED')), async (fake, env) => {
      const r = await cli(name, env, '--batch', '1');
      assert.equal(r.code, 0, r.stdout);
      assert.match(r.stdout, /daily quota .* is used up/);
      assert.equal(fake.calls, 2);
      assert.equal(readJson(dir, 'certificates.json').filter((c) => c.category).length, 1);
    });
    await withFake(() => apiError(400, 'API key not valid. Please pass a valid API key.', 'INVALID_ARGUMENT'), async (fake, env) => {
      const r = await cli(name, env, '--batch', '1');
      assert.equal(r.code, 2, r.stdout);
      assert.match(r.stdout, /Check GEMINI_API_KEY/);
      assert.equal(fake.calls, 1, 'no retries for a wrong key');
    });
  });
});

test('a trial samples across the archive and leaves the dataset untouched', { timeout: 120_000 }, async () => {
  await withDataset(baseCerts(10), [], async (name, dir) => {
    const before = fs.readFileSync(path.join(dir, 'certificates.json'), 'utf8');
    await withFake((items) => items.map(ok), async (fake, env) => {
      const r = await cli(name, env, '--sample', '4');
      assert.equal(r.code, 0, r.stdout);
      assert.match(r.stdout, /Trial with gemini-3\.1-flash-lite: 4\/4 certificates tagged/);
      assert.equal(fs.readFileSync(path.join(dir, 'certificates.json'), 'utf8'), before);
      assert.ok(fs.existsSync(path.join(dir, 'llm-trial-gemini-3.1-flash-lite.jsonl')));
      const csv = fs.readFileSync(path.join(dir, 'llm-trial-gemini-3.1-flash-lite.csv'), 'utf8').trim().split('\n');
      assert.equal(csv.length, 5);
      const r2 = await cli(name, env, '--sample', '4', '--model', 'gemini-3.8-flash');
      assert.equal(r2.code, 0, r2.stdout);
      assert.ok(fs.existsSync(path.join(dir, 'llm-trial-gemini-3.8-flash.csv')), 'each model keeps its own trial files');
      assert.ok(!fs.existsSync(path.join(dir, 'llm-tags.jsonl')));
    });
  });
});

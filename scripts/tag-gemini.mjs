#!/usr/bin/env node
// Offline, one-time AI tagging of the imported archive with Gemini (structured JSON output).
// For each certificate it picks one category from data/categories.json, decides whether it is
// relevant to a tech career at all, and matches it to up to 3 stages from data/roles.json.
// Students never trigger this; the results are reviewed and stored as fixed data.
//
//   npm run tag -- --dataset binus --dry-run        # print the prompt, call nothing (free)
//   npm run tag -- --dataset binus --sample 40      # trial: 40 certificates from across the archive,
//                                                    #   kept in separate files, data left untouched
//   npm run tag -- --dataset binus                  # tag everything (resumes; saved ones are skipped)
//   npm run tag -- --dataset binus --apply-only     # re-apply saved tags after re-running the importer
//   --model <id>   default gemini-3.1-flash-lite (or GEMINI_MODEL); --rpm <n> requests per minute (default 4)
//
// Needs GEMINI_API_KEY (environment or a git-ignored .env file; get one at aistudio.google.com).
// Each batch of 20 is saved as soon as it is answered. A batch that keeps failing is recorded in
// llm-failures.jsonl and skipped; the run stops after 3 failed batches in a row, when the daily quota
// is used up, or on a wrong key or model name. Whatever was saved is applied either way.
// Writes, in data/<dataset>/: certificates.json (category, careerRelevant, level), mappings.json
// (method "llm"; "manual" rows are never touched), meta.json, llm-tags.jsonl (saved answers) and
// llm-review.csv (the sample to hand-check).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import * as T from './tagging/lib.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (fs.existsSync(path.join(root, '.env'))) process.loadEnvFile(path.join(root, '.env'));

const { values: args } = parseArgs({
  options: {
    dataset: { type: 'string', default: 'binus' },
    model: { type: 'string', default: process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite' },
    batch: { type: 'string', default: '20' },
    sample: { type: 'string' },
    rpm: { type: 'string', default: '4' },
    retries: { type: 'string', default: '5' },
    retag: { type: 'boolean', default: false },
    'dry-run': { type: 'boolean', default: false },
    'apply-only': { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h' },
  },
});
if (args.help) {
  console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 22).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
  process.exit(0);
}

const dir = path.join(root, 'data', args.dataset);
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const writeJson = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 2) + '\n', 'utf8');
if (!fs.existsSync(path.join(dir, 'certificates.json'))) {
  console.error(`No ${path.relative(root, dir)}/certificates.json. Run the importer first (see README).`);
  process.exit(1);
}

const trial = args.sample != null;
const sampleSize = trial ? Math.max(1, Number(args.sample) || 40) : 0;
const modelSlug = args.model.replace(/[^a-z0-9.-]+/gi, '_');
const certs = readJson(path.join(dir, 'certificates.json'));
const mappings = readJson(path.join(dir, 'mappings.json'));
const meta = readJson(path.join(dir, 'meta.json'));
const roles = readJson(path.join(root, 'data', 'roles.json'));
const categories = readJson(path.join(root, 'data', 'categories.json'));
const skills = T.allowedSkills(roles);
const skillIds = skills.map((s) => s.id);
const files = trial
  ? { cache: path.join(dir, `llm-trial-${modelSlug}.jsonl`), review: path.join(dir, `llm-trial-${modelSlug}.csv`) }
  : { cache: path.join(dir, 'llm-tags.jsonl'), review: path.join(dir, 'llm-review.csv') };
const failuresPath = path.join(dir, 'llm-failures.jsonl');

const cache = new Map();
if (fs.existsSync(files.cache)) {
  for (const line of fs.readFileSync(files.cache, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { const e = JSON.parse(line); cache.set(e.id, e); } catch { /* half-written last line */ }
  }
}
const hashOf = new Map(certs.map((c) => [c.id, T.inputHash(c, skillIds, categories)]));
const fresh = (c) => cache.get(c.id)?.hash === hashOf.get(c.id);

const pool = trial ? (() => { const pick = new Set(T.trialSample(certs.map((c) => c.id), sampleSize)); return certs.filter((c) => pick.has(c.id)); })() : certs;
const todo = args['apply-only'] ? [] : pool.filter((c) => args.retag || !fresh(c));
const batches = T.chunk(todo, Math.max(1, Number(args.batch)));

if (args['dry-run']) {
  console.log('=== system prompt ===\n' + T.systemPrompt(skills, categories));
  console.log('\n=== first batch ===\n' + (batches[0] ? T.userPrompt(batches[0]) : '(nothing to tag)'));
  console.log(`\n${todo.length} certificates to tag in ${batches.length} requests with ${args.model}${trial ? ` (trial of ${pool.length})` : ''}. ${pool.length - todo.length} already saved.`);
  process.exit(0);
}

/** Tags what's left. Never throws for API problems: returns why it stopped. */
async function tagAll() {
  if (!todo.length) return { status: 'done' };
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return { status: 'fatal', message: 'GEMINI_API_KEY is not set. Put it in .env (GEMINI_API_KEY=...) or the environment.' };
  const { GoogleGenAI } = await import('@google/genai');
  // GEMINI_BASE_URL is only for tests (a local fake API); normally the SDK's default endpoint is used.
  const ai = new GoogleGenAI({ apiKey, ...(process.env.GEMINI_BASE_URL ? { httpOptions: { baseUrl: process.env.GEMINI_BASE_URL } } : {}) });
  const system = T.systemPrompt(skills, categories);
  const schema = T.responseSchema(skillIds, categories);
  const gap = 60_000 / Math.max(0.1, Number(args.rpm));
  const maxRetries = Math.max(0, Number(args.retries));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let last = 0;

  // One request, with waits for per-minute limits and retries for passing trouble.
  async function ask(batch) {
    for (let attempt = 0; ; attempt++) {
      const wait = last + gap - Date.now();
      if (wait > 0) await sleep(wait);
      last = Date.now();
      try {
        const res = await ai.models.generateContent({
          model: args.model,
          contents: T.userPrompt(batch),
          config: { systemInstruction: system, responseMimeType: 'application/json', responseJsonSchema: schema, temperature: 0 },
        });
        return { ok: true, data: JSON.parse(res.text ?? '{}') };
      } catch (err) {
        const kind = T.classifyError(err);
        const short = `${err?.status ?? err?.name ?? 'error'}: ${String(err?.message ?? err).split('\n')[0].slice(0, 160)}`;
        if (kind === 'daily' || kind === 'fatal' || kind === 'skip' || attempt >= maxRetries) return { ok: false, kind, message: short };
        const backoff = kind === 'rate' ? (T.retryDelayMs(err) ?? 30_000) : Math.min(120_000, 5000 * 2 ** attempt);
        console.log(`  ! ${short}. Retrying in ${Math.round(backoff / 1000)}s`);
        await sleep(backoff);
      }
    }
  }

  const out = fs.createWriteStream(files.cache, { flags: 'a' });
  let done = 0, skipped = 0, inARow = 0, result = { status: 'done' };
  const started = Date.now();
  try {
    for (const [i, batch] of batches.entries()) {
      let pending = batch, failure = null;
      for (let round = 0; round < 2 && pending.length; round++) {
        const answer = await ask(pending);
        if (!answer.ok) { failure = answer; break; }
        const { tags, missing, problems } = T.validateResults(answer.data, pending, skillIds, categories);
        for (const [id, tag] of tags) {
          out.write(JSON.stringify({ id, hash: hashOf.get(id), model: args.model, promptVersion: T.PROMPT_VERSION, taggedAt: new Date().toISOString(), ...tag }) + '\n');
          cache.set(id, { id, hash: hashOf.get(id), ...tag });
          done += 1;
        }
        if (problems.length) console.log(`  ! ${problems.length} invalid answers: ${problems.slice(0, 3).join('; ')}`);
        pending = pending.filter((c) => missing.includes(c.id));
      }
      if (failure?.kind === 'daily') {
        result = { status: 'daily', message: `The daily quota for ${args.model} is used up. Run the same command again after it resets (midnight Pacific time).` };
        break;
      }
      if (failure?.kind === 'fatal') {
        result = { status: 'fatal', message: `Gemini refused the request (${failure.message}). Check GEMINI_API_KEY and the model name (--model).` };
        break;
      }
      if (pending.length) {
        skipped += pending.length;
        fs.appendFileSync(failuresPath, JSON.stringify({ at: new Date().toISOString(), model: args.model, ids: pending.map((c) => c.id), error: failure?.message ?? 'no valid answer for these certificates' }) + '\n');
        console.log(`  ! Skipped ${pending.length} certificates (${failure?.message ?? 'no valid answer'}). Recorded in llm-failures.jsonl; the next run retries them.`);
        inARow = failure ? inARow + 1 : 0;
        if (inARow >= 3) {
          result = { status: 'failures', message: '3 batches in a row failed, so tagging stopped to save requests. Check the errors above and run again later.' };
          break;
        }
      } else {
        inARow = 0;
      }
      const perBatch = (Date.now() - started) / (i + 1);
      console.log(`[tag] ${done}/${todo.length} tagged${skipped ? `, ${skipped} skipped` : ''} - about ${Math.round((perBatch * (batches.length - i - 1)) / 60000)} min left`);
    }
  } finally {
    await new Promise((r) => out.end(r));
  }
  return result;
}

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function reviewRows(ids, sampleIds) {
  const byId = new Map(certs.map((c) => [c.id, c]));
  const sample = new Set(sampleIds);
  return ids.map((id) => {
    const c = byId.get(id), t = cache.get(id);
    return [sample.has(id) ? 'random sample' : 'borderline', id, c.code ?? '', c.title, c.issuer ?? '', t.careerRelevant, t.category,
      t.skills.map((s) => `${s.skillId}:${s.relevance}`).join(' '), t.reason, '', ''];
  });
}
const header = ['why', 'certificateId', 'code', 'title', 'issuer', 'careerRelevant', 'category', 'skills', 'reason', 'verdict (ok / wrong)', 'notes'];
const writeCsv = (file, rows) => fs.writeFileSync(file, [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\n') + '\n', 'utf8');

const result = await tagAll();
const tagged = pool.filter(fresh);

if (trial) {
  // Trials never touch the dataset: they only write their own answers and review sheet.
  const ids = tagged.map((c) => c.id);
  writeCsv(files.review, reviewRows(ids, ids));
  const relevant = tagged.filter((c) => cache.get(c.id).careerRelevant).length;
  console.log(`\nTrial with ${args.model}: ${tagged.length}/${pool.length} certificates tagged (${relevant} career-relevant).`);
  console.log(`Check ${path.relative(root, files.review)}. To compare a model, run the same --sample with --model <other>.`);
} else {
  const tagsById = new Map(tagged.map((c) => [c.id, cache.get(c.id)]));
  const { certs: outCerts, mappings: outMaps } = T.applyTags(certs, mappings, tagsById);
  writeJson(path.join(dir, 'certificates.json'), outCerts);
  writeJson(path.join(dir, 'mappings.json'), outMaps);
  const relevant = [...tagsById.values()].filter((t) => t.careerRelevant).length;
  const mapped = new Set(outMaps.map((m) => m.certificateId)).size;
  meta.notice = `Categories, relevance and stage matches were suggested by ${args.model} (offline, prompt v${T.PROMPT_VERSION}) and must be spot-checked by the team (llm-review.csv) before being presented as curated.`;
  meta.tagging = { model: args.model, promptVersion: T.PROMPT_VERSION, tagged: tagsById.size, careerRelevant: relevant, at: new Date().toISOString() };
  meta.counts = { ...(meta.counts ?? {}), certificates: outCerts.length, mapped, mappings: outMaps.length };
  writeJson(path.join(dir, 'meta.json'), meta);

  // Human spot-check: a fixed random 10% (at least 30) of everything tagged, plus every borderline match.
  const sample = T.reviewSample([...tagsById.keys()]);
  const borderline = [...tagsById].filter(([, t]) => t.careerRelevant && t.skills.some((s) => s.relevance < 0.7)).map(([id]) => id);
  const rows = reviewRows([...new Set([...sample, ...borderline])], sample);
  writeCsv(files.review, rows);
  console.log(`\nTagged ${tagsById.size}/${certs.length} certificates (${relevant} career-relevant), ${mapped} matched to stages (${outMaps.length} matches).`);
  if (tagsById.size < certs.length) console.log(`${certs.length - tagsById.size} not tagged yet: run the same command again.`);
  console.log(`Review ${path.relative(root, files.review)} (${rows.length} rows). Fix a wrong match in mappings.json and set its method to "manual" so re-tagging keeps it.`);
  console.log(`Then: npm run validate && npm run db:seed -- --dataset ${args.dataset}`);
}

if (result.status !== 'done') {
  console.log(`\nStopped early: ${result.message}`);
  console.log('Everything answered so far is saved and was applied above.');
  process.exit(result.status === 'daily' ? 0 : 2);
}

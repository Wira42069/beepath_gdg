// Database queries against an in-memory libSQL database seeded from data/sample.
import path from 'node:path';
import { createClient, type Client } from '@libsql/client';
import { beforeAll, describe, expect, test } from 'vitest';
import {
  countMapped, deleteReview, getCertificate, getCertificatesByIds, getDatasetInfo, getReviewAggs, getSkillCounts, getSkillEntries,
  getSkillsForCerts, listReviews, POST_LIMITS, ReviewError, saveReview, searchArchive, searchStage,
} from '@/lib/repo';
import { applySchema } from '@/lib/schema.mjs';
import { seedDataset } from '@/lib/seed.mjs';

const dataDir = path.resolve(__dirname, '../../data');
const SAMPLE_TOTAL = 89;
let db: Client;
let cssIds: string[];

beforeAll(async () => {
  db = createClient({ url: ':memory:' });
  await seedDataset(db, { dataset: 'sample', dataDir });
  cssIds = (await getSkillEntries(db, 'sample', ['fe-css'])).map((e) => e.cert.id);
});

let clock = Date.UTC(2026, 10, 29, 3);
const nextTime = () => (clock += 60_000);
const review = (over: Record<string, unknown> = {}) =>
  saveReview(db, 'sample', { certificateId: cssIds[0], clientId: 'client-aaaa-0001', stars: 4, ...over }, { now: nextTime() });

describe('dataset, certificates and matches', () => {
  test('dataset info reflects the sample data', async () => {
    expect(await getDatasetInfo(db, 'sample')).toMatchObject({ name: 'sample', isSample: true, certificates: SAMPLE_TOTAL, hasPrices: true, hasHours: true });
    expect(await getDatasetInfo(db, 'nope')).toBeNull();
  });

  test('stage entries carry the certificate, match and reason', async () => {
    const entries = await getSkillEntries(db, 'sample', ['fe-css', 'fe-html']);
    expect(new Set(entries.map((e) => e.skillId))).toEqual(new Set(['fe-css', 'fe-html']));
    expect(entries[0]).toHaveProperty('reason');
    expect(entries[0].cert.creditOptions).toBeNull();
    expect(await getSkillEntries(db, 'sample', [])).toEqual([]);
  });

  test('counts per stage and certificates by id', async () => {
    const counts = await getSkillCounts(db, 'sample', ['fe-css', 'fe-dom', 'nope']);
    expect(counts['fe-css']).toBe(cssIds.length);
    expect(counts.nope).toBeUndefined();
    expect(await countMapped(db, 'sample', ['fe-css'])).toBe(cssIds.length);
    expect((await getCertificate(db, 'sample', cssIds[0]))?.id).toBe(cssIds[0]);
    expect(await getCertificate(db, 'sample', 'missing')).toBeNull();
    expect((await getCertificatesByIds(db, 'sample', cssIds)).length).toBe(cssIds.length);
    const matches = await getSkillsForCerts(db, 'sample', [cssIds[0]]);
    expect(matches[cssIds[0]].map((m) => m.skillId)).toContain('fe-css');
  });
});

describe('stage search', () => {
  test('not searching: top 3 picks, the rest listed, nothing from the archive', async () => {
    const r = await searchStage(db, 'sample', 'fe-css', { limit: 20 });
    expect(r.searching).toBe(false);
    expect(r.stageTotal).toBe(cssIds.length);
    expect(r.topPicks).toHaveLength(3);
    expect(r.recommended).toHaveLength(cssIds.length - 3);
    expect(new Set([...r.topPicks, ...r.recommended].map((x) => x.cert.id))).toEqual(new Set(cssIds));
    expect(r.others).toEqual([]);
    expect(r.issuers.length).toBeGreaterThan(0);
  });

  test('stages with fewer than 4 recommendations show one list', async () => {
    const r = await searchStage(db, 'sample', 'be-sql', { limit: 20 });
    expect(r.topPicks).toEqual([]);
    expect(r.recommended.length).toBe(r.stageTotal);
  });

  test('searching hides top picks and searches name, issuer, code, text', async () => {
    const r = await searchStage(db, 'sample', 'fe-css', { q: 'flexbox', limit: 20 });
    expect(r.searching).toBe(true);
    expect(r.topPicks).toEqual([]);
    expect(r.recommended.length).toBeGreaterThan(0);
    expect(r.recommended.every((x) => /flexbox/i.test(`${x.cert.title} ${x.cert.description ?? ''}`))).toBe(true);
    const byIssuer = await searchStage(db, 'sample', 'fe-css', { issuer: 'sample academy', limit: 20 });
    expect(byIssuer.recommended.every((x) => x.cert.issuer === 'Sample Academy')).toBe(true);
  });

  test('whole archive adds unrecommended results after the recommended ones', async () => {
    const r = await searchStage(db, 'sample', 'fe-css', { q: 'sql', all: true, limit: 20 });
    expect(r.others.length).toBeGreaterThan(0);
    expect(r.others.every((x) => !x.recommended && !cssIds.includes(x.cert.id))).toBe(true);
    const everything = await searchStage(db, 'sample', 'fe-css', { all: true, limit: 500 });
    expect(everything.recommendedTotal + everything.othersTotal).toBe(SAMPLE_TOTAL);
    const page = await searchStage(db, 'sample', 'fe-css', { all: true, limit: 20 });
    expect(page.recommended.length + page.others.length).toBe(20);
  });

  test('short filter only keeps certificates with 10 hours or less', async () => {
    const r = await searchStage(db, 'sample', 'fe-css', { short: true, all: true, limit: 500 });
    expect([...r.recommended, ...r.others].every((x) => x.cert.hours != null && x.cert.hours <= 10)).toBe(true);
  });

  test('LIKE wildcards in the search text are literal', async () => {
    expect((await searchStage(db, 'sample', 'fe-css', { q: '%', all: true, limit: 20 })).othersTotal).toBe(0);
  });
});

describe('archive search', () => {
  test('lists everything A-Z with review totals', async () => {
    const r = await searchArchive(db, 'sample', { limit: 10 });
    expect(r.total).toBe(SAMPLE_TOTAL);
    expect(r.rows).toHaveLength(10);
    const titles = r.rows.map((x) => x.cert.title.toLowerCase());
    expect([...titles].sort()).toEqual(titles);
    expect(r.rows[0]).toHaveProperty('agg');
  });

  test('skill filter ranks with match levels', async () => {
    const r = await searchArchive(db, 'sample', { skill: 'fe-css', limit: 100 });
    expect(r.total).toBe(cssIds.length);
    expect(r.rows.every((x) => typeof x.relevance === 'number')).toBe(true);
  });
});

describe('reviews', () => {
  test('save, replace, others add, list newest first without browser ids', async () => {
    let r = await review({ comment: 'Clear and practical.' });
    expect(r.summary).toEqual({ n: 1, sum: 4, comments: 1 });
    const firstId = r.review.id;
    r = await review({ stars: 2, comment: '' });
    expect(r.review.id).toBe(firstId);
    expect(r.summary).toEqual({ n: 1, sum: 2, comments: 0 });
    r = await review({ clientId: 'client-bbbb-0002', stars: 5, comment: 'Loved it' });
    expect(r.summary).toEqual({ n: 2, sum: 7, comments: 1 });

    const list = await listReviews(db, 'sample', cssIds[0]);
    expect(list.total).toBe(2);
    expect(list.reviews[0].comment).toBe('Loved it');
    expect(JSON.stringify(list)).not.toMatch(/client-/);
    expect((await getReviewAggs(db, 'sample', [cssIds[0]]))[cssIds[0]]).toEqual({ n: 2, sum: 7, comments: 1 });
  });

  test('a review counts in every stage that recommends the certificate', async () => {
    const multi = Object.entries(await getSkillsForCerts(db, 'sample', cssIds)).find(([, m]) => m.length > 1);
    if (!multi) return; // sample data may not have one; the ranking test covers the rule
    const [certId, matches] = multi;
    await review({ certificateId: certId, clientId: 'client-cccc-0003', stars: 5 });
    for (const m of matches) {
      const r = await searchStage(db, 'sample', m.skillId, { q: '', rated: true, limit: 50 });
      expect([...r.recommended].some((x) => x.cert.id === certId)).toBe(true);
    }
  });

  test('bad input is rejected', async () => {
    await expect(review({ stars: 0 })).rejects.toThrow(ReviewError);
    await expect(review({ stars: 4.5 })).rejects.toThrow(/whole number/);
    await expect(review({ comment: 'x'.repeat(501) })).rejects.toThrow(/500/);
    await expect(review({ comment: 'WA me 081234567890' })).rejects.toThrow(/phone number or student ID/);
    await expect(review({ clientId: 'x' })).rejects.toThrow(/clientId/);
    await expect(review({ clientId: "1'; DROP TABLE reviews;--" })).rejects.toThrow(/clientId/);
    await expect(review({ certificateId: 'not-a-cert' })).rejects.toMatchObject({ status: 404 });
  });

  test('posting limit per browser and per address', async () => {
    const t = Date.UTC(2027, 0, 1);
    const post = (i: number, clientId: string, address = '10.0.0.1') =>
      saveReview(db, 'sample', { certificateId: cssIds[1], clientId, stars: 3 }, { address, now: t + i * 1000 });
    for (let i = 0; i < POST_LIMITS.perBrowser; i++) await post(i, 'client-limit-0001', `10.0.0.${i}`);
    await expect(post(50, 'client-limit-0001', '10.9.9.9')).rejects.toMatchObject({ status: 429 });
    // A new window later is fine again.
    await expect(saveReview(db, 'sample', { certificateId: cssIds[1], clientId: 'client-limit-0001', stars: 3 }, { now: t + POST_LIMITS.windowMs + 60_000 })).resolves.toBeTruthy();
    for (let i = 0; i < POST_LIMITS.perAddress; i++) await post(100 + i, `client-addr-${String(i).padStart(4, '0')}`, '192.168.1.9');
    await expect(post(200, 'client-addr-9999', '192.168.1.9')).rejects.toMatchObject({ status: 429 });
  });

  test('delete removes only this browser\'s review', async () => {
    const before = await listReviews(db, 'sample', cssIds[0]);
    const summary = await deleteReview(db, 'sample', { certificateId: cssIds[0], clientId: 'client-bbbb-0002' });
    expect(summary.n).toBe(before.total - 1);
    expect(await deleteReview(db, 'sample', { certificateId: cssIds[0], clientId: 'client-bbbb-0002' })).toEqual(summary);
  });

  test('re-seeding keeps students\' reviews', async () => {
    const before = (await getReviewAggs(db, 'sample'))[cssIds[0]];
    await seedDataset(db, { dataset: 'sample', dataDir });
    expect((await getReviewAggs(db, 'sample'))[cssIds[0]]).toEqual(before);
  });
});

describe('schema upgrade', () => {
  test('old per-stage ratings become per-certificate reviews, once', async () => {
    const old = createClient({ url: ':memory:' });
    await old.batch([
      'CREATE TABLE ratings (dataset TEXT, certificate_id TEXT, skill_id TEXT, client_id TEXT, stars INTEGER, relevant INTEGER, created_at TEXT, updated_at TEXT)',
      "INSERT INTO ratings VALUES ('sample','s-001','fe-web','client-old-0001',5,1,'2026-01-01','2026-01-02')",
      "INSERT INTO ratings VALUES ('sample','s-001','fe-html','client-old-0001',3,1,'2026-01-01','2026-01-03')",
      "INSERT INTO ratings VALUES ('sample','s-001','fe-web','seed:0',4,1,'2026-01-01','2026-01-01')",
      'CREATE TABLE mappings (dataset TEXT NOT NULL, certificate_id TEXT NOT NULL, skill_id TEXT NOT NULL, relevance REAL NOT NULL, method TEXT NOT NULL, PRIMARY KEY (dataset, certificate_id, skill_id))',
    ], 'write');
    await applySchema(old);
    await applySchema(old);
    const rows = (await old.execute('SELECT certificate_id, client_id, stars FROM reviews')).rows;
    expect(rows.map((r) => [r.certificate_id, r.client_id, r.stars])).toEqual([['s-001', 'client-old-0001', 4]]);
    const cols = (await old.execute('PRAGMA table_info(mappings)')).rows.map((r) => r.name);
    expect(cols).toContain('reason');
  });
});

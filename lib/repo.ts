// Database queries. Every function takes the client and dataset explicitly so tests can run them
// against an in-memory database; lib/data.ts wraps them for the app.
import crypto from 'node:crypto';
import type { Client, InValue, Row } from '@libsql/client';
import { bayesianAverage, DEFAULT_RANK, emptyAgg, rankCertificates, type RankConfig } from './ranking';
import { checkComment, checkStars } from './reviewText';
import type { Certificate, CreditOption, DatasetInfo, DatasetMeta, MappingMethod, PublicReview, ReviewAgg, SkillEntry } from './types';

const CERT_COLS = `c.id, c.title, c.code, c.issuer, c.institution, c.category, c.description, c.outcomes,
  c.credit_earning, c.credit_options, c.provider_type, c.url, c.price_amount, c.price_currency, c.hours, c.duration_text,
  c.level, c.sample, c.career_relevant`;

const str = (v: unknown) => (v == null ? null : String(v));
const num = (v: unknown) => (v == null ? null : Number(v));
const placeholders = (n: number) => Array.from({ length: n }, () => '?').join(', ');
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

function parseCredit(v: unknown): CreditOption[] | null {
  if (v == null) return null;
  try {
    const list = JSON.parse(String(v));
    return Array.isArray(list) && list.length ? list : null;
  } catch {
    return null;
  }
}

export function rowToCert(r: Row): Certificate {
  const price = r.price_amount == null ? null : { amount: Number(r.price_amount), currency: str(r.price_currency) || 'IDR' };
  return {
    id: String(r.id),
    title: String(r.title),
    code: str(r.code),
    issuer: str(r.issuer),
    institution: str(r.institution),
    category: str(r.category),
    description: str(r.description),
    outcomes: str(r.outcomes),
    creditEarning: str(r.credit_earning),
    creditOptions: parseCredit(r.credit_options),
    providerType: r.provider_type === 'campus' ? 'campus' : 'third_party',
    url: str(r.url),
    price,
    hours: num(r.hours),
    durationText: str(r.duration_text),
    level: str(r.level),
    sample: Number(r.sample) === 1,
    careerRelevant: r.career_relevant == null ? null : Number(r.career_relevant) === 1,
  };
}

/* ---------- datasets, certificates, matches ---------- */

export async function getDatasetInfo(db: Client, dataset: string): Promise<DatasetInfo | null> {
  const metaRow = await db.execute({ sql: 'SELECT meta FROM datasets WHERE name = ?', args: [dataset] });
  if (!metaRow.rows.length) return null;
  const meta = JSON.parse(String(metaRow.rows[0].meta)) as DatasetMeta;
  const c = await db.execute({
    sql: `SELECT COUNT(*) AS n,
            COALESCE(SUM(price_amount IS NOT NULL), 0) AS priced,
            COALESCE(SUM(hours IS NOT NULL), 0) AS timed,
            COALESCE(SUM(career_relevant IS NOT NULL), 0) AS tagged
          FROM certificates WHERE dataset = ?`,
    args: [dataset],
  });
  const row = c.rows[0];
  return {
    name: dataset,
    meta,
    isSample: meta.dataSource === 'sample',
    certificates: Number(row.n),
    hasPrices: Number(row.priced) > 0,
    hasHours: Number(row.timed) > 0,
    hasRelevanceTags: Number(row.tagged) > 0,
  };
}

/** Certificates recommended for these stages. Entries the AI pass marked unrelated are left out. */
export async function getSkillEntries(db: Client, dataset: string, skillIds: string[]): Promise<SkillEntry[]> {
  if (!skillIds.length) return [];
  const r = await db.execute({
    sql: `SELECT m.skill_id, m.relevance, m.method, m.reason, ${CERT_COLS}
          FROM mappings m JOIN certificates c ON c.dataset = m.dataset AND c.id = m.certificate_id
          WHERE m.dataset = ? AND m.skill_id IN (${placeholders(skillIds.length)})
            AND (c.career_relevant IS NULL OR c.career_relevant = 1)`,
    args: [dataset, ...skillIds],
  });
  return r.rows.map((row) => ({
    cert: rowToCert(row),
    skillId: String(row.skill_id),
    relevance: Number(row.relevance),
    method: String(row.method) as MappingMethod,
    reason: str(row.reason),
  }));
}

/** How many certificates each stage recommends (for the path map). */
export async function getSkillCounts(db: Client, dataset: string, skillIds: string[]): Promise<Record<string, number>> {
  if (!skillIds.length) return {};
  const r = await db.execute({
    sql: `SELECT m.skill_id, COUNT(*) AS n FROM mappings m
          JOIN certificates c ON c.dataset = m.dataset AND c.id = m.certificate_id
          WHERE m.dataset = ? AND m.skill_id IN (${placeholders(skillIds.length)})
            AND (c.career_relevant IS NULL OR c.career_relevant = 1)
          GROUP BY m.skill_id`,
    args: [dataset, ...skillIds],
  });
  return Object.fromEntries(r.rows.map((row) => [String(row.skill_id), Number(row.n)]));
}

export async function countMapped(db: Client, dataset: string, skillIds: string[]): Promise<number> {
  if (!skillIds.length) return 0;
  const r = await db.execute({
    sql: `SELECT COUNT(DISTINCT m.certificate_id) AS n FROM mappings m
          JOIN certificates c ON c.dataset = m.dataset AND c.id = m.certificate_id
          WHERE m.dataset = ? AND m.skill_id IN (${placeholders(skillIds.length)})
            AND (c.career_relevant IS NULL OR c.career_relevant = 1)`,
    args: [dataset, ...skillIds],
  });
  return Number(r.rows[0].n);
}

export async function getCategories(db: Client, dataset: string): Promise<string[]> {
  const r = await db.execute({
    sql: 'SELECT DISTINCT category FROM certificates WHERE dataset = ? AND category IS NOT NULL ORDER BY category',
    args: [dataset],
  });
  return r.rows.map((row) => String(row.category));
}

export async function getCertificate(db: Client, dataset: string, id: string): Promise<Certificate | null> {
  const r = await db.execute({ sql: `SELECT ${CERT_COLS} FROM certificates c WHERE c.dataset = ? AND c.id = ?`, args: [dataset, id] });
  return r.rows.length ? rowToCert(r.rows[0]) : null;
}

export async function getCertificatesByIds(db: Client, dataset: string, ids: string[]): Promise<Certificate[]> {
  if (!ids.length) return [];
  const r = await db.execute({
    sql: `SELECT ${CERT_COLS} FROM certificates c WHERE c.dataset = ? AND c.id IN (${placeholders(ids.length)})`,
    args: [dataset, ...ids],
  });
  return r.rows.map(rowToCert);
}

export type CertMatch = { skillId: string; relevance: number; method: MappingMethod; reason: string | null };

/** certId -> the stages that recommend it, strongest first. */
export async function getSkillsForCerts(db: Client, dataset: string, certIds: string[]): Promise<Record<string, CertMatch[]>> {
  if (!certIds.length) return {};
  const r = await db.execute({
    sql: `SELECT certificate_id, skill_id, relevance, method, reason FROM mappings
          WHERE dataset = ? AND certificate_id IN (${placeholders(certIds.length)}) ORDER BY relevance DESC`,
    args: [dataset, ...certIds],
  });
  const out: Record<string, CertMatch[]> = {};
  for (const row of r.rows) {
    (out[String(row.certificate_id)] ??= []).push({
      skillId: String(row.skill_id), relevance: Number(row.relevance), method: String(row.method) as MappingMethod, reason: str(row.reason),
    });
  }
  return out;
}

/* ---------- review totals ---------- */

/** Review totals per certificate id (all certificates when ids are not given). */
export async function getReviewAggs(db: Client, dataset: string, certIds?: string[]): Promise<Record<string, ReviewAgg>> {
  const args: InValue[] = [dataset];
  let where = 'dataset = ?';
  if (certIds) {
    if (!certIds.length) return {};
    where += ` AND certificate_id IN (${placeholders(certIds.length)})`;
    args.push(...certIds);
  }
  const r = await db.execute({
    sql: `SELECT certificate_id, COUNT(*) AS n, SUM(stars) AS total,
            SUM(CASE WHEN comment IS NOT NULL AND comment <> '' THEN 1 ELSE 0 END) AS comments
          FROM reviews WHERE ${where} GROUP BY certificate_id`,
    args,
  });
  const out: Record<string, ReviewAgg> = {};
  for (const row of r.rows) out[String(row.certificate_id)] = { n: Number(row.n), sum: Number(row.total), comments: Number(row.comments) };
  return out;
}

/* ---------- stage page search ---------- */

export type { StageSort } from './repo-types';
import type { StageSort } from './repo-types';
export type StageQuery = {
  q?: string;
  issuer?: string;
  rated?: boolean; // only certificates with at least one review
  short?: boolean; // 10 hours or less (only where hours are listed)
  all?: boolean; // also search the whole archive
  sort?: StageSort;
  limit: number;
};
export type StageRow = { cert: Certificate; agg: ReviewAgg | null; relevance: number | null; method: MappingMethod | null; recommended: boolean };
export type StageResult = {
  /** Top 3 recommendations, only when not searching and the stage has at least 4. */
  topPicks: StageRow[];
  /** Recommended rows to show (after top picks), already limited. */
  recommended: StageRow[];
  recommendedTotal: number;
  /** Whole-archive rows that this stage does not recommend, already limited. */
  others: StageRow[];
  othersTotal: number;
  /** Everything the stage recommends, ignoring search and filters. */
  stageTotal: number;
  searching: boolean;
  issuers: string[];
};

const SHORT_HOURS = 10;

function textHit(c: Certificate, needle: string) {
  return [c.title, c.code, c.issuer, c.institution, c.description, c.outcomes].some((t) => (t ?? '').toLowerCase().includes(needle));
}

/** Search a stage's recommendations, optionally widened to the whole archive. Recommended rows come first. */
export async function searchStage(db: Client, dataset: string, skillId: string, query: StageQuery, rank: RankConfig = DEFAULT_RANK): Promise<StageResult> {
  const q = (query.q ?? '').trim().toLowerCase();
  const issuer = (query.issuer ?? '').trim().toLowerCase();
  const sort: StageSort = query.sort ?? 'best';
  const searching = Boolean(q || issuer || query.rated || query.short || query.all || sort !== 'best');

  const entries = await getSkillEntries(db, dataset, [skillId]);
  const aggs = await getReviewAggs(db, dataset, entries.map((e) => e.cert.id));
  const ranked = rankCertificates(entries, aggs, {}, rank);
  const issuers = [...new Set(entries.map((e) => e.cert.issuer).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b));

  const keep = (c: Certificate, agg: ReviewAgg | null) =>
    (!q || textHit(c, q))
    && (!issuer || [c.issuer, c.institution].some((t) => (t ?? '').toLowerCase().includes(issuer)))
    && (!query.rated || (agg?.n ?? 0) > 0)
    && (!query.short || (typeof c.hours === 'number' && c.hours <= SHORT_HOURS));
  const stars = (agg: ReviewAgg | null) => bayesianAverage(agg?.sum ?? 0, agg?.n ?? 0, rank);

  let recs = ranked.filter((e) => keep(e.cert, e.agg));
  if (sort === 'rated') recs = [...recs].sort((a, b) => Number((b.agg?.n ?? 0) > 0) - Number((a.agg?.n ?? 0) > 0) || stars(b.agg) - stars(a.agg) || b.score - a.score);
  if (sort === 'az') recs = [...recs].sort((a, b) => a.cert.title.localeCompare(b.cert.title));
  const toRow = (e: (typeof ranked)[number]): StageRow => ({ cert: e.cert, agg: e.agg, relevance: e.relevance, method: e.method, recommended: true });

  const showPicks = !searching && ranked.length >= 4;
  const topPicks = showPicks ? ranked.slice(0, 3).map(toRow) : [];
  const listed = showPicks ? recs.slice(3) : recs;
  const recommended = listed.slice(0, query.limit).map(toRow);

  let others: StageRow[] = [];
  let othersTotal = 0;
  if (query.all) {
    const exclude = entries.map((e) => e.cert.id);
    const where = ['c.dataset = ?', '(c.career_relevant IS NULL OR c.career_relevant = 1)'];
    const args: InValue[] = [dataset];
    if (exclude.length) { where.push(`c.id NOT IN (${placeholders(exclude.length)})`); args.push(...exclude); }
    if (q) {
      const like = `%${escapeLike(q)}%`;
      where.push(`(${['title', 'code', 'issuer', 'institution', 'description', 'outcomes'].map((f) => `c.${f} LIKE ? ESCAPE '\\'`).join(' OR ')})`);
      args.push(like, like, like, like, like, like);
    }
    if (issuer) {
      const like = `%${escapeLike(issuer)}%`;
      where.push(`(c.issuer LIKE ? ESCAPE '\\' OR c.institution LIKE ? ESCAPE '\\')`);
      args.push(like, like);
    }
    if (query.short) { where.push('c.hours IS NOT NULL AND c.hours <= ?'); args.push(SHORT_HOURS); }
    if (query.rated) where.push('COALESCE(r.n, 0) > 0');
    const from = `FROM certificates c LEFT JOIN (
        SELECT certificate_id, COUNT(*) AS n, SUM(stars) AS total FROM reviews WHERE dataset = ? GROUP BY certificate_id
      ) r ON r.certificate_id = c.id WHERE ${where.join(' AND ')}`;
    const fromArgs: InValue[] = [dataset, ...args];
    othersTotal = Number((await db.execute({ sql: `SELECT COUNT(*) AS n ${from}`, args: fromArgs })).rows[0].n);
    const room = Math.max(0, query.limit - listed.length);
    if (room > 0 && othersTotal > 0) {
      const order = sort === 'rated'
        ? `(COALESCE(r.n, 0) > 0) DESC, (${rank.priorMean * rank.priorWeight} + COALESCE(r.total, 0)) / (${rank.priorWeight} + COALESCE(r.n, 0)) DESC, c.title COLLATE NOCASE`
        : 'c.title COLLATE NOCASE, c.id';
      const r = await db.execute({ sql: `SELECT ${CERT_COLS} ${from} ORDER BY ${order} LIMIT ?`, args: [...fromArgs, room] });
      const certs = r.rows.map(rowToCert);
      const otherAggs = await getReviewAggs(db, dataset, certs.map((c) => c.id));
      others = certs.map((c) => ({ cert: c, agg: otherAggs[c.id] ?? null, relevance: null, method: null, recommended: false }));
    }
  }

  return { topPicks, recommended, recommendedTotal: listed.length, others, othersTotal, stageTotal: ranked.length, searching, issuers };
}

/* ---------- archive page ---------- */

export type ArchiveQuery = {
  q?: string;
  skill?: string;
  category?: string;
  freeOnly?: boolean;
  maxHours?: number;
  showUnrelated?: boolean;
  limit: number;
};
export type ArchiveRow = { cert: Certificate; relevance: number | null; agg: ReviewAgg | null };
export type ArchiveResult = { rows: ArchiveRow[]; total: number; unrelatedHidden: number };

/**
 * The whole archive with filters. With a skill, results are that stage's recommendations ranked by
 * fit (match + stars); without one, everything matching, A-Z.
 */
export async function searchArchive(db: Client, dataset: string, query: ArchiveQuery, rank: RankConfig = DEFAULT_RANK): Promise<ArchiveResult> {
  const q = (query.q ?? '').trim();
  const unrelated = query.showUnrelated
    ? 0
    : Number((await db.execute({ sql: 'SELECT COUNT(*) AS n FROM certificates WHERE dataset = ? AND career_relevant = 0', args: [dataset] })).rows[0].n);

  if (query.skill) {
    const entries = await getSkillEntries(db, dataset, [query.skill]);
    const aggs = await getReviewAggs(db, dataset, entries.map((e) => e.cert.id));
    const needle = q.toLowerCase();
    const ranked = rankCertificates(entries, aggs, { freeOnly: query.freeOnly, maxHours: query.maxHours }, rank)
      .filter((e) => (!query.category || e.cert.category === query.category) && (!needle || textHit(e.cert, needle)));
    return { rows: ranked.slice(0, query.limit).map((e) => ({ cert: e.cert, relevance: e.relevance, agg: e.agg })), total: ranked.length, unrelatedHidden: unrelated };
  }

  const where = ['c.dataset = ?'];
  const args: InValue[] = [dataset];
  if (q) {
    const like = `%${escapeLike(q)}%`;
    where.push(`(${['title', 'code', 'issuer', 'institution', 'category', 'description', 'outcomes'].map((f) => `c.${f} LIKE ? ESCAPE '\\'`).join(' OR ')})`);
    args.push(like, like, like, like, like, like, like);
  }
  if (query.category) { where.push('c.category = ?'); args.push(query.category); }
  if (query.freeOnly) where.push('c.price_amount = 0');
  if (query.maxHours) { where.push('c.hours IS NOT NULL AND c.hours <= ?'); args.push(query.maxHours); }
  if (!query.showUnrelated) where.push('(c.career_relevant IS NULL OR c.career_relevant = 1)');
  const whereSql = where.join(' AND ');

  const total = Number((await db.execute({ sql: `SELECT COUNT(*) AS n FROM certificates c WHERE ${whereSql}`, args })).rows[0].n);
  const r = await db.execute({
    sql: `SELECT ${CERT_COLS} FROM certificates c WHERE ${whereSql} ORDER BY c.title COLLATE NOCASE, c.id LIMIT ?`,
    args: [...args, query.limit],
  });
  const certs = r.rows.map(rowToCert);
  const aggs = await getReviewAggs(db, dataset, certs.map((c) => c.id));
  return { rows: certs.map((c) => ({ cert: c, relevance: null, agg: aggs[c.id] ?? null })), total, unrelatedHidden: unrelated };
}

/* ---------- reviews ---------- */

export const REVIEW_PAGE = 10;
export const POST_LIMITS = { windowMs: 10 * 60_000, perBrowser: 10, perAddress: 30 };

export class ReviewError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

const CLIENT_ID = /^[A-Za-z0-9-]{8,64}$/;

function toPublic(row: Row): PublicReview {
  return { id: String(row.id), stars: Number(row.stars), comment: str(row.comment), createdAt: String(row.created_at), updatedAt: String(row.updated_at) };
}

/** Newest first. Never returns browser ids. */
export async function listReviews(db: Client, dataset: string, certificateId: string, offset = 0, limit = REVIEW_PAGE): Promise<{ reviews: PublicReview[]; total: number }> {
  const total = Number((await db.execute({ sql: 'SELECT COUNT(*) AS n FROM reviews WHERE dataset = ? AND certificate_id = ?', args: [dataset, certificateId] })).rows[0].n);
  const r = await db.execute({
    sql: `SELECT id, stars, comment, created_at, updated_at FROM reviews
          WHERE dataset = ? AND certificate_id = ? ORDER BY updated_at DESC, id LIMIT ? OFFSET ?`,
    args: [dataset, certificateId, Math.min(50, Math.max(1, limit)), Math.max(0, offset)],
  });
  return { reviews: r.rows.map(toPublic), total };
}

export async function getReviewAgg(db: Client, dataset: string, certificateId: string): Promise<ReviewAgg> {
  return (await getReviewAggs(db, dataset, [certificateId]))[certificateId] ?? emptyAgg();
}

/** A simple posting limit: each key may write a few times per window. Old entries are pruned. */
async function checkPostLimit(db: Client, keys: { key: string; max: number }[], now: number) {
  const since = now - POST_LIMITS.windowMs;
  for (const { key, max } of keys) {
    const n = Number((await db.execute({ sql: 'SELECT COUNT(*) AS n FROM write_log WHERE key = ? AND at > ?', args: [key, since] })).rows[0].n);
    if (n >= max) throw new ReviewError('You are posting reviews too quickly. Please wait a few minutes and try again.', 429);
  }
  await db.batch([
    ...keys.map(({ key }) => ({ sql: 'INSERT INTO write_log (key, at) VALUES (?, ?)', args: [key, now] })),
    { sql: 'DELETE FROM write_log WHERE at < ?', args: [now - 24 * 3600_000] },
  ], 'write');
}

/** Turns a request address into a key that is not the address itself. */
export function addressKey(address: string | null | undefined): string | null {
  if (!address) return null;
  const salt = process.env.BEEPATH_HASH_SALT || 'beepath-review-limit';
  return `ip:${crypto.createHash('sha256').update(`${salt}:${address}`).digest('hex').slice(0, 24)}`;
}

export type ReviewInput = { certificateId: unknown; clientId: unknown; stars: unknown; comment?: unknown };

function checkIds(certificateId: unknown, clientId: unknown): asserts certificateId is string {
  if (typeof certificateId !== 'string' || !certificateId || certificateId.length > 64) throw new ReviewError('certificateId is required');
  if (typeof clientId !== 'string' || !CLIENT_ID.test(clientId)) throw new ReviewError('clientId must be 8-64 letters, digits or dashes');
}

/**
 * Creates or replaces this browser's review of a certificate. Only stars are required.
 * "Only after completing it" is enforced by the app's screens; the server cannot check it.
 */
export async function saveReview(db: Client, dataset: string, input: ReviewInput, opts: { address?: string | null; now?: number } = {}): Promise<{ review: PublicReview; summary: ReviewAgg }> {
  const { certificateId, clientId, stars } = input;
  checkIds(certificateId, clientId);
  if (!checkStars(stars)) throw new ReviewError('stars must be a whole number from 1 to 5');
  const comment = checkComment(input.comment);
  if (!comment.ok) throw new ReviewError(comment.error);
  const exists = await db.execute({ sql: 'SELECT 1 FROM certificates WHERE dataset = ? AND id = ?', args: [dataset, certificateId] });
  if (!exists.rows.length) throw new ReviewError('That certificate is not in the archive', 404);

  const now = opts.now ?? Date.now();
  const keys = [{ key: `client:${clientId}`, max: POST_LIMITS.perBrowser }];
  const ip = addressKey(opts.address);
  if (ip) keys.push({ key: ip, max: POST_LIMITS.perAddress });
  await checkPostLimit(db, keys, now);

  const iso = new Date(now).toISOString();
  const existing = await db.execute({
    sql: 'SELECT id FROM reviews WHERE dataset = ? AND certificate_id = ? AND client_id = ?',
    args: [dataset, certificateId, clientId as string],
  });
  const id = existing.rows.length ? String(existing.rows[0].id) : crypto.randomBytes(6).toString('hex');
  if (existing.rows.length) {
    await db.execute({
      sql: 'UPDATE reviews SET stars = ?, comment = ?, updated_at = ? WHERE dataset = ? AND id = ?',
      args: [stars, comment.value, iso, dataset, id],
    });
  } else {
    await db.execute({
      sql: `INSERT INTO reviews (dataset, id, certificate_id, client_id, stars, comment, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [dataset, id, certificateId, clientId as string, stars, comment.value, iso, iso],
    });
  }
  const row = (await db.execute({ sql: 'SELECT id, stars, comment, created_at, updated_at FROM reviews WHERE dataset = ? AND id = ?', args: [dataset, id] })).rows[0];
  return { review: toPublic(row), summary: await getReviewAgg(db, dataset, certificateId) };
}

/** Deletes this browser's review of a certificate (if any) and returns the new totals. */
export async function deleteReview(db: Client, dataset: string, input: { certificateId: unknown; clientId: unknown }): Promise<ReviewAgg> {
  const { certificateId, clientId } = input;
  checkIds(certificateId, clientId);
  await db.execute({ sql: 'DELETE FROM reviews WHERE dataset = ? AND certificate_id = ? AND client_id = ?', args: [dataset, certificateId, clientId as string] });
  return getReviewAgg(db, dataset, certificateId);
}

// Pure ranking logic. No DOM, no database, so it can be unit tested.
//
// How well a certificate fits a stage comes only from the fixed match (keyword, AI or hand-made).
// Student stars are universal: they belong to the certificate and nudge its order in every stage
// that recommends it. Comments never affect ranking, and stars never add a certificate to a stage.
import type { ReviewAgg, SkillEntry } from './types';

export type RankConfig = { wRelevance: number; wRating: number; priorMean: number; priorWeight: number };
export const DEFAULT_RANK: RankConfig = { wRelevance: 0.7, wRating: 0.3, priorMean: 3.5, priorWeight: 3 };

export const emptyAgg = (): ReviewAgg => ({ n: 0, sum: 0, comments: 0 });

/** Adds one review to a total, ignoring star values outside 1-5. */
export function addReview(a: ReviewAgg, stars: unknown, comment?: string | null): ReviewAgg {
  if (!(typeof stars === 'number' && Number.isInteger(stars) && stars >= 1 && stars <= 5)) return a;
  return { n: a.n + 1, sum: a.sum + stars, comments: a.comments + (comment && comment.trim() ? 1 : 0) };
}

/** Totals per certificate id from individual reviews. */
export function aggregateReviews(reviews: { certificateId: string; stars: number; comment?: string | null }[] = []): Record<string, ReviewAgg> {
  const out: Record<string, ReviewAgg> = {};
  for (const r of reviews) out[r.certificateId] = addReview(out[r.certificateId] ?? emptyAgg(), r.stars, r.comment);
  return out;
}

export function reviewSummary(agg: ReviewAgg | null | undefined) {
  if (!agg || agg.n === 0) return { n: 0, avg: null as number | null, comments: agg?.comments ?? 0 };
  return { n: agg.n, avg: agg.sum / agg.n, comments: agg.comments };
}

/** Average stars pulled toward a prior so one lucky 5-star can't beat ten solid 4.8s. */
export function bayesianAverage(sum: number, n: number, { priorMean, priorWeight }: RankConfig) {
  return (priorMean * priorWeight + sum) / (priorWeight + n);
}

/** 0.7 x match strength + 0.3 x stars (scaled 0-1). With no reviews, stars sit at the prior. */
export function scoreEntry(relevance: number, agg: ReviewAgg | null | undefined, cfg: RankConfig = DEFAULT_RANK) {
  const stars = bayesianAverage(agg?.sum ?? 0, agg?.n ?? 0, cfg);
  return cfg.wRelevance * relevance + cfg.wRating * ((stars - 1) / 4);
}

export type RankFilters = { freeOnly?: boolean; maxHours?: number };
export type RankedEntry = SkillEntry & { agg: ReviewAgg | null; score: number };

/** aggs are keyed by certificate id. Unknown price/hours never pass an active filter. */
export function rankCertificates(
  entries: SkillEntry[],
  aggs: Record<string, ReviewAgg>,
  filters: RankFilters = {},
  cfg: RankConfig = DEFAULT_RANK,
): RankedEntry[] {
  return entries
    .filter(({ cert }) => {
      if (filters.freeOnly && !(cert.price && cert.price.amount === 0)) return false;
      if (filters.maxHours && !(typeof cert.hours === 'number' && cert.hours <= filters.maxHours)) return false;
      return true;
    })
    .map((e) => {
      const agg = aggs[e.cert.id] ?? null;
      return { ...e, agg, score: scoreEntry(e.relevance, agg, cfg) };
    })
    .sort((a, b) => b.score - a.score || b.relevance - a.relevance || a.cert.title.localeCompare(b.cert.title));
}

export function matchLabel(relevance: number) {
  if (relevance >= 0.85) return 'Strong match';
  if (relevance >= 0.65) return 'Good match';
  return 'Partial match';
}

export const METHOD_LABEL: Record<string, string> = {
  manual: 'Chosen by the BeePath team',
  llm: 'Suggested by AI, checked in samples',
  keyword: 'Rough keyword match',
};

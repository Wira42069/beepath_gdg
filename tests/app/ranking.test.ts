import { describe, expect, test } from 'vitest';
import { addReview, aggregateReviews, bayesianAverage, DEFAULT_RANK, emptyAgg, rankCertificates, reviewSummary, scoreEntry } from '@/lib/ranking';
import type { Certificate, SkillEntry } from '@/lib/types';

const cert = (id: string, over: Partial<Certificate> = {}): Certificate => ({
  id, title: id, code: null, issuer: null, institution: null, category: null, description: null, outcomes: null,
  creditEarning: null, creditOptions: null, providerType: 'third_party', url: null, price: { amount: 0, currency: 'IDR' }, hours: 5,
  durationText: null, level: null, sample: true, careerRelevant: null, ...over,
});
const entry = (id: string, relevance: number, over?: Partial<Certificate>): SkillEntry => ({ cert: cert(id, over), skillId: 's1', relevance, method: 'manual', reason: null });
const many = (certificateId: string, stars: number, n: number) => Array.from({ length: n }, () => ({ certificateId, stars }));

describe('ranking', () => {
  test('without reviews, order follows the match strength', () => {
    const r = rankCertificates([entry('a', 0.6), entry('b', 0.9), entry('c', 0.75)], {});
    expect(r.map((x) => x.cert.id)).toEqual(['b', 'c', 'a']);
  });

  test('score = 0.7 x match + 0.3 x stars, with stars at the prior when unreviewed', () => {
    expect(scoreEntry(1, null)).toBeCloseTo(0.7 + 0.3 * (2.5 / 4));
    expect(scoreEntry(0.5, { n: 1, sum: 5, comments: 0 })).toBeCloseTo(0.35 + 0.3 * ((bayesianAverage(5, 1, DEFAULT_RANK) - 1) / 4));
  });

  test('many good reviews can lift a slightly weaker match', () => {
    const r = rankCertificates([entry('a', 0.85), entry('b', 0.8)], aggregateReviews(many('b', 5, 10)));
    expect(r[0].cert.id).toBe('b');
  });

  test('reviews are per certificate, so they apply in every stage', () => {
    const aggs = aggregateReviews(many('b', 5, 10));
    const other = rankCertificates([{ ...entry('a', 0.85), skillId: 's2' }, { ...entry('b', 0.8), skillId: 's2' }], aggs);
    expect(other[0].cert.id).toBe('b');
  });

  test('a single 5-star review does not beat ten solid ones', () => {
    expect(bayesianAverage(48, 10, DEFAULT_RANK)).toBeGreaterThan(bayesianAverage(5, 1, DEFAULT_RANK));
  });

  test('filters drop unknown or non-matching price and hours', () => {
    const list = [entry('free', 0.5), entry('paid', 0.9, { price: { amount: 100000, currency: 'IDR' } }), entry('unknown', 0.9, { price: null, hours: null }), entry('long', 0.9, { hours: 30 })];
    expect(rankCertificates(list, {}, { freeOnly: true }).map((x) => x.cert.id)).toEqual(['long', 'free']);
    expect(rankCertificates(list, {}, { maxHours: 10 }).map((x) => x.cert.id)).toEqual(['paid', 'free']);
  });

  test('review totals count comments and ignore bad stars', () => {
    const agg = aggregateReviews([
      { certificateId: 'a', stars: 4, comment: 'Good' },
      { certificateId: 'a', stars: 2, comment: '  ' },
      { certificateId: 'a', stars: 99 },
      { certificateId: 'b', stars: 5 },
    ]);
    expect(agg.a).toEqual({ n: 2, sum: 6, comments: 1 });
    expect(reviewSummary(agg.a)).toEqual({ n: 2, avg: 3, comments: 1 });
    expect(reviewSummary(null)).toEqual({ n: 0, avg: null, comments: 0 });
    expect(addReview(emptyAgg(), 3.5)).toEqual(emptyAgg());
  });
});

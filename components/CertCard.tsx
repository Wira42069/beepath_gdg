// A certificate card. The whole card is a link to the certificate's own page.
import Link from 'next/link';
import { creditCourses, fmtDuration, fmtPrice, issuerLine } from '@/lib/format';
import { matchLabel, reviewSummary } from '@/lib/ranking';
import type { Certificate, ReviewAgg } from '@/lib/types';
import { CompletedBadge } from './CertBits';

export function snippet(text: string | null, max = 200) {
  if (!text) return null;
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max).replace(/\s\S*$/, '')}…` : flat;
}

export function StarLine({ agg, compact = false }: { agg: ReviewAgg | null; compact?: boolean }) {
  const s = reviewSummary(agg);
  if (!s.n || s.avg == null) return <span className="stars-line muted">{compact ? 'No reviews' : 'No reviews yet'}</span>;
  return (
    <span className="stars-line" aria-label={`${s.avg.toFixed(1)} out of 5 from ${s.n} rating${s.n > 1 ? 's' : ''}`}>
      <span className="star" aria-hidden="true">★</span> {s.avg.toFixed(1)} <span className="muted">({s.n} rating{s.n > 1 ? 's' : ''}{s.comments ? ` · ${s.comments} comment${s.comments > 1 ? 's' : ''}` : ''})</span>
    </span>
  );
}

type CardProps = {
  cert: Certificate;
  agg: ReviewAgg | null;
  href: string;
  relevance?: number | null;
  rank?: number;
  notRecommended?: boolean;
  variant?: 'pick' | 'list';
  extra?: React.ReactNode;
};

export function CertCard({ cert: c, agg, href, relevance, rank, notRecommended, variant = 'list', extra }: CardProps) {
  const credit = creditCourses(c).length > 0;
  const facts = [fmtDuration(c), fmtPrice(c.price), c.level].filter(Boolean) as string[];
  return (
    <li className={`ccard-item ${variant}`}>
      <Link href={href} className={`ccard ${variant}`}>
        {rank != null && <span className="rank" aria-label={`Top pick ${rank}`}>{rank}</span>}
        <span className="ccard-body">
          <span className="ccard-title">{c.title}</span>
          <span className="meta">
            {issuerLine(c)}
            {c.code && <span className="badge code">{c.code}</span>}
            {c.sample && <span className="badge sample">Sample</span>}
            {credit && <span className="badge done">Course credit possible</span>}
          </span>
          {c.description && <span className="ccard-desc">{snippet(c.description, variant === 'pick' ? 160 : 220)}</span>}
          {facts.length > 0 && <span className="facts">{facts.map((f) => <span key={f}>{f}</span>)}</span>}
          <span className="ccard-foot">
            {relevance != null && <span className="badge match">{matchLabel(relevance)}</span>}
            {notRecommended && <span className="badge muted-badge">Not recommended for this stage</span>}
            <StarLine agg={agg} compact={variant === 'pick'} />
            <CompletedBadge certId={c.id} />
            {extra}
          </span>
        </span>
      </Link>
    </li>
  );
}

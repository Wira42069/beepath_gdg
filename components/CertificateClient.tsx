'use client';
// Interactive parts of a certificate page: review totals and list (shared state), and the side
// panel with look-up actions, completion with proof, the student's own review and the stage prompt.
import { createContext, useContext, useState } from 'react';
import { linkedinUrl, monthLabel } from '@/lib/cv';
import { deleteMyReviewOnServer, openProofFile, removeCompletion } from '@/lib/completion';
import { googleUrl } from '@/lib/links';
import { reviewSummary } from '@/lib/ranking';
import { checkComment, COMMENT_MAX } from '@/lib/reviewText';
import { anonId, removeMyReview, setMyReview, setStatus, statusOf, useCompleted, useMyReviews, useProgress } from '@/lib/store';
import type { Certificate, PublicReview, ReviewAgg } from '@/lib/types';
import { ProofForm } from './ProofForm';
import { copyText, useToast } from './Toast';

/* ---------- shared review state ---------- */

type ReviewsState = {
  summary: ReviewAgg;
  reviews: PublicReview[];
  total: number;
  setSummary: (s: ReviewAgg) => void;
  upsert: (r: PublicReview) => void;
  removeById: (id: string) => void;
  loadMore: () => Promise<void>;
  loading: boolean;
};
const ReviewsContext = createContext<ReviewsState | null>(null);
const useReviews = () => {
  const ctx = useContext(ReviewsContext);
  if (!ctx) throw new Error('ReviewsProvider missing');
  return ctx;
};

export function ReviewsProvider({ certId, summary: s0, reviews: r0, total: t0, children }: {
  certId: string; summary: ReviewAgg; reviews: PublicReview[]; total: number; children: React.ReactNode;
}) {
  const [summary, setSummary] = useState(s0);
  const [reviews, setReviews] = useState(r0);
  const [total, setTotal] = useState(t0);
  const [loading, setLoading] = useState(false);
  const value: ReviewsState = {
    summary, reviews, total, loading, setSummary,
    upsert: (r) => setReviews((list) => {
      const exists = list.some((x) => x.id === r.id);
      if (!exists) setTotal((t) => t + 1);
      return [r, ...list.filter((x) => x.id !== r.id)];
    }),
    removeById: (id) => setReviews((list) => {
      if (list.some((x) => x.id === id)) setTotal((t) => Math.max(0, t - 1));
      return list.filter((x) => x.id !== id);
    }),
    loadMore: async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/reviews?certificateId=${encodeURIComponent(certId)}&offset=${reviews.length}`);
        if (!res.ok) throw new Error();
        const body = await res.json();
        setReviews((list) => [...list, ...body.reviews.filter((r: PublicReview) => !list.some((x) => x.id === r.id))]);
        setTotal(body.total);
        setSummary(body.summary);
      } finally {
        setLoading(false);
      }
    },
  };
  return <ReviewsContext.Provider value={value}>{children}</ReviewsContext.Provider>;
}

const Stars = ({ n }: { n: number }) => <span className="stars-text" aria-hidden="true">{'★'.repeat(n)}<span className="off">{'★'.repeat(5 - n)}</span></span>;

export function ReviewSummaryLine() {
  const { summary } = useReviews();
  const s = reviewSummary(summary);
  if (!s.n || s.avg == null) return <p className="cert-rating muted">No reviews yet</p>;
  return (
    <p className="cert-rating" aria-label={`${s.avg.toFixed(1)} out of 5 from ${s.n} rating${s.n > 1 ? 's' : ''}`}>
      <Stars n={Math.round(s.avg)} /> <strong>{s.avg.toFixed(1)}</strong> <span className="muted">from {s.n} rating{s.n > 1 ? 's' : ''}{s.comments ? ` · ${s.comments} comment${s.comments > 1 ? 's' : ''}` : ''}</span>
    </p>
  );
}

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

export function ReviewList({ certId }: { certId: string }) {
  const { reviews, total, loadMore, loading } = useReviews();
  const mine = useMyReviews()[certId];
  if (!reviews.length) return <p className="empty">No reviews yet. Students who complete this certificate can rate it and leave a comment.</p>;
  return (
    <>
      <ul className="reviews">
        {reviews.map((r) => (
          <li key={r.id} className={mine?.id === r.id ? 'mine' : ''}>
            <p className="review-head">
              <Stars n={r.stars} /> <span className="sr-only">{r.stars} out of 5.</span>
              <strong>{mine?.id === r.id ? 'You' : 'Student'}</strong>
              <span className="muted">· {dateFmt.format(new Date(r.updatedAt))}{r.updatedAt !== r.createdAt ? ' (edited)' : ''}</span>
            </p>
            {r.comment && <p className="review-text">{r.comment}</p>}
          </li>
        ))}
      </ul>
      {reviews.length < total && (
        <p className="more"><button type="button" className="btn ghost" onClick={() => loadMore().catch(() => {})} disabled={loading}>{loading ? 'Loading…' : `Show ${Math.min(10, total - reviews.length)} more reviews`}</button></p>
      )}
    </>
  );
}

/* ---------- side panel ---------- */

type Stage = { roleId: string; skillId: string; name: string };

export function CertActions({ cert, stage }: { cert: Certificate; stage: Stage | null }) {
  const toast = useToast();
  const completed = useCompleted()[cert.id];
  const myReview = useMyReviews()[cert.id];
  const progress = useProgress();
  const reviews = useReviews();
  const [form, setForm] = useState<'none' | 'complete' | 'replace' | 'review'>('none');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [askStage, setAskStage] = useState(false);

  const stageDone = stage ? statusOf(progress, stage.roleId, stage.skillId) === 'done' : true;

  async function remove() {
    const { summary, reviewLeft } = await removeCompletion(cert.id);
    if (summary) reviews.setSummary(summary);
    if (myReview) reviews.removeById(myReview.id);
    setConfirmRemove(false);
    setAskStage(false);
    toast(reviewLeft ? 'Removed from this device. Your review could not be deleted on the server; try again later.' : 'Completion, proof and your review removed');
  }

  return (
    <div className="side-card">
      <section aria-labelledby="h-find-it">
        <h2 id="h-find-it">Find it</h2>
        <p className="fine">The archive has no provider links, so search for it by name.</p>
        <div className="row">
          <a className="btn" href={googleUrl(cert)} target="_blank" rel="noopener noreferrer">Search on Google ↗</a>
          <button type="button" className="btn ghost" onClick={() => copyText(cert.title).then((ok) => toast(ok ? 'Name copied' : 'Could not copy'))}>Copy name</button>
          {cert.code && <button type="button" className="btn ghost" onClick={() => copyText(cert.code!).then((ok) => toast(ok ? 'Binus code copied' : 'Could not copy'))}>Copy Binus code</button>}
        </div>
      </section>

      <section aria-labelledby="h-complete" id="complete">
        <h2 id="h-complete">Your progress</h2>
        {!completed ? (
          form === 'complete' ? (
            <ProofForm
              certId={cert.id}
              certTitle={cert.title}
              skillId={stage?.skillId ?? null}
              onCancel={() => setForm('none')}
              onSaved={() => { setForm('none'); setAskStage(Boolean(stage) && !stageDone); toast('Marked as completed'); }}
            />
          ) : (
            <>
              <p className="fine">Done it? Save your certificate here to track it and to rate it.</p>
              <button type="button" className="btn" onClick={() => setForm('complete')}>Mark as completed</button>
            </>
          )
        ) : (
          <>
            <p className="done-line"><span className="badge done">Completed ✓</span> {monthLabel(completed.completedOn)}</p>
            {form === 'replace' ? (
              <ProofForm certId={cert.id} certTitle={cert.title} skillId={stage?.skillId ?? null} existing={completed}
                onCancel={() => setForm('none')} onSaved={() => { setForm('none'); toast('Proof updated'); }} />
            ) : (
              <div className="proof-line">
                {completed.proof?.kind === 'link' ? (
                  <a href={completed.proof.url} target="_blank" rel="noopener noreferrer nofollow">Your certificate link ↗</a>
                ) : completed.proof?.kind === 'file' ? (
                  <>
                    <span>{completed.proof.name}{completed.proof.sample && <span className="badge sample">Sample file</span>}</span>
                    <button type="button" className="btn-soft view" onClick={async () => { if (!(await openProofFile(cert.id))) toast('The file is no longer on this device'); }}>View</button>
                  </>
                ) : (
                  <span className="muted">No proof saved (added before proof was required)</span>
                )}
                <button type="button" className="btn-soft replace" onClick={() => setForm('replace')}>Replace</button>
                <button type="button" className="btn-soft remove" onClick={() => setConfirmRemove(true)}>Remove</button>
              </div>
            )}
            {confirmRemove && (
              <div className="confirm" role="alertdialog" aria-labelledby="rm-q">
                <p id="rm-q"><strong>Remove this completion?</strong> This deletes your proof{myReview ? ' and your review' : ''}. It can&apos;t be undone.</p>
                <div className="row">
                  <button type="button" className="btn danger" onClick={() => remove().catch(() => toast('Could not remove it. Try again.'))}>Remove</button>
                  <button type="button" className="btn ghost" onClick={() => setConfirmRemove(false)}>Keep it</button>
                </div>
              </div>
            )}

            {askStage && stage && !stageDone && (
              <div className="callout-mini" role="status">
                <p>Is <strong>{stage.name}</strong> done?</p>
                <div className="row">
                  <button type="button" className="btn" onClick={() => { setStatus(stage.roleId, stage.skillId, 'done'); setAskStage(false); toast(`${stage.name} marked as done`); }}>Mark stage done</button>
                  <button type="button" className="btn ghost" onClick={() => setAskStage(false)}>Not yet</button>
                </div>
              </div>
            )}

            <div className="my-review">
              <h3>Your review</h3>
              {form === 'review' ? (
                <ReviewForm certId={cert.id} existing={myReview} onDone={() => setForm('none')} />
              ) : myReview ? (
                <>
                  <p><Stars n={myReview.stars} /> <span className="sr-only">{myReview.stars} out of 5</span></p>
                  {myReview.comment && <p className="review-text">{myReview.comment}</p>}
                  <div className="row">
                    <button type="button" className="btn ghost" onClick={() => setForm('review')}>Edit review</button>
                    <button type="button" className="btn ghost" onClick={async () => {
                      try {
                        const summary = await deleteMyReviewOnServer(cert.id);
                        if (summary) reviews.setSummary(summary);
                        reviews.removeById(myReview.id);
                        removeMyReview(cert.id);
                        toast('Review deleted');
                      } catch (e) {
                        toast(e instanceof Error ? e.message : 'Could not delete the review');
                      }
                    }}>Delete review</button>
                  </div>
                </>
              ) : (
                <button type="button" className="btn" onClick={() => setForm('review')}>Rate this certificate</button>
              )}
            </div>

            <p className="linkedin-row"><a className="btn ghost" href={linkedinUrl(cert, completed.completedOn)} target="_blank" rel="noopener noreferrer">Add to LinkedIn ↗</a></p>
          </>
        )}
      </section>
    </div>
  );
}

function ReviewForm({ certId, existing, onDone }: { certId: string; existing?: { stars: number; comment: string | null }; onDone: () => void }) {
  const toast = useToast();
  const reviews = useReviews();
  const [stars, setStars] = useState(existing?.stars ?? 0);
  const [comment, setComment] = useState(existing?.comment ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!stars) return setError('Choose 1 to 5 stars.');
    const check = checkComment(comment);
    if (!check.ok) return setError(check.error);
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/reviews', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ certificateId: certId, clientId: anonId(), stars, comment: check.value }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setMyReview(certId, { id: body.review.id, stars: body.review.stars, comment: body.review.comment });
      reviews.upsert(body.review);
      reviews.setSummary(body.summary);
      toast('Review saved. Thank you!');
      onDone();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'The server could not be reached. Try again later.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="review-form" onSubmit={save}>
      <div>
        <span className="label-text">How good was it?</span>
        <div className="stars" role="group" aria-label="Star rating">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} type="button" aria-label={`${n} star${n > 1 ? 's' : ''}`} aria-pressed={stars === n} className={n <= stars ? 'on' : ''} onClick={() => setStars(n)}>★</button>
          ))}
        </div>
      </div>
      <label>
        <span className="label-text">Comment (optional)</span>
        <textarea value={comment} onChange={(e) => setComment(e.target.value)} maxLength={COMMENT_MAX} rows={4} placeholder="What was it like? Who is it good for?" />
        <span className="fine">{comment.length}/{COMMENT_MAX}. Anonymous and visible to other students. Don&apos;t include personal details.</span>
      </label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="row review-actions">
        <button type="submit" className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save review'}</button>
        <button type="button" className="btn ghost cancel" onClick={onDone} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}

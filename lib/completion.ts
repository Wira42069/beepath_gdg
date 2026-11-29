'use client';
// Completing and un-completing a certificate on this device, shared by the certificate page and
// My progress. Removing a completion also deletes its proof file and this browser's review.
import { deleteProofFile, getProofFile } from './proofStore';
import { anonId, getMyReviews, removeCompleted, removeMyReview } from './store';
import type { ReviewAgg } from './types';

export async function deleteMyReviewOnServer(certificateId: string): Promise<ReviewAgg | null> {
  const res = await fetch('/api/reviews', {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ certificateId, clientId: anonId() }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
  return body.summary ?? null;
}

/**
 * Deletes proof, completion and this browser's review. Local data is removed even if the server
 * can't be reached; in that case the shared review stays and `reviewLeft` is true.
 */
export async function removeCompletion(certificateId: string): Promise<{ summary: ReviewAgg | null; reviewLeft: boolean }> {
  let summary: ReviewAgg | null = null;
  let reviewLeft = false;
  if (getMyReviews()[certificateId]) {
    try {
      summary = await deleteMyReviewOnServer(certificateId);
      removeMyReview(certificateId);
    } catch {
      reviewLeft = true;
    }
  }
  await deleteProofFile(certificateId).catch(() => {});
  removeCompleted(certificateId);
  return { summary, reviewLeft };
}

/** Opens a stored proof file in a new tab. Its type comes from its checked contents. */
export async function openProofFile(certificateId: string): Promise<boolean> {
  const stored = await getProofFile(certificateId).catch(() => null);
  if (!stored) return false;
  const url = URL.createObjectURL(stored.blob);
  const win = window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return win !== undefined;
}

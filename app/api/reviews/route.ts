// Reviews of a certificate: stars (required) and an optional plain-text comment.
//   GET    /api/reviews?certificateId=..&offset=0     -> { reviews, total, summary }  (newest first, 10 at a time)
//   POST   /api/reviews { certificateId, clientId, stars, comment? } -> { review, summary }
//   DELETE /api/reviews { certificateId, clientId }                  -> { summary }
// Reviews are anonymous: responses never include the browser id that wrote them.
import { NextResponse } from 'next/server';
import { current } from '@/lib/data';
import { deleteReview, getReviewAgg, listReviews, ReviewError, saveReview } from '@/lib/repo';

/** Only the app's own pages may write. Compare with the Host the browser used (or Vercel's public host). */
function crossSite(req: Request) {
  const origin = req.headers.get('origin');
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
  if (!origin || !host) return false;
  try {
    return new URL(origin).host !== host;
  } catch {
    return true;
  }
}

function clientAddress(req: Request) {
  return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req.headers.get('x-real-ip') || null;
}

async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  if (Number(req.headers.get('content-length') ?? 0) > 4096) return null;
  try {
    const body = await req.json();
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

function fail(err: unknown, what: string) {
  if (err instanceof ReviewError) return NextResponse.json({ error: err.message }, { status: err.status });
  console.error(`${what} failed:`, err);
  return NextResponse.json({ error: `Could not ${what.toLowerCase()}` }, { status: 500 });
}

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const certificateId = params.get('certificateId') ?? '';
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(certificateId)) return NextResponse.json({ error: 'certificateId is required' }, { status: 400 });
  const offset = Math.max(0, Math.min(100_000, Number(params.get('offset')) || 0));
  try {
    const { db, dataset } = await current();
    const [{ reviews, total }, summary] = await Promise.all([listReviews(db, dataset, certificateId, offset), getReviewAgg(db, dataset, certificateId)]);
    return NextResponse.json({ reviews, total, summary });
  } catch (err) {
    return fail(err, 'Load reviews');
  }
}

export async function POST(req: Request) {
  if (crossSite(req)) return NextResponse.json({ error: 'Cross-site requests are not accepted' }, { status: 403 });
  const body = await readJson(req);
  if (!body) return NextResponse.json({ error: 'Send a small JSON object' }, { status: 400 });
  try {
    const { db, dataset } = await current();
    const result = await saveReview(db, dataset, body as never, { address: clientAddress(req) });
    return NextResponse.json(result);
  } catch (err) {
    return fail(err, 'Save the review');
  }
}

export async function DELETE(req: Request) {
  if (crossSite(req)) return NextResponse.json({ error: 'Cross-site requests are not accepted' }, { status: 403 });
  const body = await readJson(req);
  if (!body) return NextResponse.json({ error: 'Send a small JSON object' }, { status: 400 });
  try {
    const { db, dataset } = await current();
    return NextResponse.json({ summary: await deleteReview(db, dataset, { certificateId: body.certificateId, clientId: body.clientId }) });
  } catch (err) {
    return fail(err, 'Delete the review');
  }
}

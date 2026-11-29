// A certificate's own page: everything the archive says about it, which stages recommend it and why,
// how to find it, and (for students who completed it) proof and a review.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CertActions, ReviewList, ReviewsProvider, ReviewSummaryLine } from '@/components/CertificateClient';
import { BackLink } from '@/components/Nav';
import { current } from '@/lib/data';
import { creditCourses, fmtDuration, fmtPrice } from '@/lib/format';
import { stageHref } from '@/lib/links';
import { matchLabel, METHOD_LABEL } from '@/lib/ranking';
import { getCertificate, getReviewAgg, getSkillsForCerts, listReviews } from '@/lib/repo';
import { findRole, skillById } from '@/lib/roles';
import type { CreditOption } from '@/lib/types';

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  try {
    const { db, dataset } = await current();
    const cert = await getCertificate(db, dataset, (await params).id);
    return { title: cert ? `${cert.title} · BeePath` : 'BeePath' };
  } catch {
    return { title: 'BeePath' };
  }
}

type Block = { lead: string | null; items: string[] } | { lines: string[] };
const BULLET = /^([•\-*–●▪]|\d+[.)])\s+/;

/** Splits plain text into paragraphs and simple lists. A bullet alone on a line joins the next line. */
function toBlocks(text: string): Block[] {
  const tidy = text.replace(/(^|\n)[ \t]*([•–●▪*-])[ \t]*\n+/g, '$1$2 ');
  return tidy.split(/\n{2,}/)
    .map((b) => b.split('\n').map((l) => l.trim()).filter(Boolean))
    .filter((lines) => lines.length)
    .map((lines): Block => {
      const items = lines.filter((l) => BULLET.test(l));
      if (items.length >= 2 && items.length >= lines.length - 1) {
        return { lead: BULLET.test(lines[0]) ? null : lines[0], items: items.map((l) => l.replace(BULLET, '')) };
      }
      return { lines };
    });
}

function renderBlock(b: Block, i: number) {
  if ('items' in b) {
    return (
      <div key={i}>
        {b.lead && <p>{b.lead}</p>}
        <ul>{b.items.map((l, j) => <li key={j}>{l}</li>)}</ul>
      </div>
    );
  }
  return <p key={i}>{b.lines.map((l, j) => <span key={j}>{j > 0 && <br />}{l}</span>)}</p>;
}

/** Paragraphs and lists from plain text, rendered as text (never HTML). Very long text is folded. */
function Prose({ text, fold = 1200 }: { text: string; fold?: number }) {
  const blocks = toBlocks(text);
  let used = 0;
  let cut = blocks.length;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    used += 'items' in b ? b.items.join(' ').length + (b.lead?.length ?? 0) : b.lines.join(' ').length;
    if (used > fold && i > 0) { cut = i; break; }
  }
  if (text.length <= fold * 1.5 || cut >= blocks.length) return <div className="prose">{blocks.map(renderBlock)}</div>;
  return (
    <div className="prose">
      {blocks.slice(0, cut).map(renderBlock)}
      <details className="more-text">
        <summary>Show the full description</summary>
        <div className="prose">{blocks.slice(cut).map((b, i) => renderBlock(b, i + cut))}</div>
      </details>
    </div>
  );
}

function CreditSection({ options }: { options: CreditOption[] }) {
  return (
    <section aria-labelledby="h-credit">
      <h2 id="h-credit">Submitting it at Binus</h2>
      {options.length > 0 && (
        <>
          <p>It can earn credit for these courses:</p>
          <ul className="credit-list">
            {options.map((o, i) => (
              <li key={i}>
                <span className="pre">{o.courses}</span>
                {o.note && <span className="muted">{o.note}</span>}
              </li>
            ))}
          </ul>
          <p className="fine">It only counts for credit if the course is in your own curriculum. Check in the Binus certification app.</p>
        </>
      )}
      <p className="fine">To submit it, open the Binus certification app, search the archive code, and upload your certificate file or link. When the app offers it, a certificate can also be submitted as non-credit and attached to your Diploma Supplement (DPI).</p>
    </section>
  );
}

export default async function CertificatePage({ params, searchParams }: Props) {
  const { id } = await params;
  const sp = await searchParams;
  const { db, dataset } = await current();
  const cert = await getCertificate(db, dataset, id);
  if (!cert) notFound();

  const [matches, summary, firstReviews] = await Promise.all([
    getSkillsForCerts(db, dataset, [cert.id]).then((m) => m[cert.id] ?? []),
    getReviewAgg(db, dataset, cert.id),
    listReviews(db, dataset, cert.id),
  ]);
  const stageSkill = skillById.get(one(sp.stage));
  const stage = stageSkill && findRole(stageSkill.roleId)?.status === 'available'
    ? { roleId: stageSkill.roleId, skillId: stageSkill.id, name: stageSkill.name }
    : null;
  const fromMatch = stage ? matches.find((m) => m.skillId === stage.skillId) : undefined;
  const back = stage
    ? { href: stageHref(stage.roleId, stage.skillId), label: `Back to ${stage.name}` }
    : { href: '/archive', label: one(sp.from) === 'archive' ? 'Back to archive' : 'Browse the archive' };
  const shownMatches = matches
    .map((m) => ({ ...m, skill: skillById.get(m.skillId) }))
    .filter((m) => m.skill && findRole(m.skill.roleId)?.status === 'available');
  const credit = creditCourses(cert).length > 0;
  const facts = [fmtDuration(cert), fmtPrice(cert.price), cert.level].filter(Boolean) as string[];

  return (
    <div className="wrap cert-page">
      <BackLink fallback={back.href} label={back.label} />
      <ReviewsProvider certId={cert.id} summary={summary} reviews={firstReviews.reviews} total={firstReviews.total}>
        <div className="cert-layout">
          <header className="cert-head">
            <p className="kicker">
              {cert.code && <span className="badge code">{cert.code}</span>}
              {cert.sample && <span className="badge sample">Sample data</span>}
              {credit && <span className="badge done">Course credit possible</span>}
              {cert.category && <span className="badge">{cert.category}</span>}
            </p>
            <h1>{cert.title}</h1>
            <p className="cert-sub">
              {cert.issuer ?? 'Issuer not listed'}
              {cert.institution && cert.institution !== cert.issuer && <> · <span>{cert.institution}</span></>}
              {facts.map((f) => <span key={f}> · {f}</span>)}
            </p>
            <ReviewSummaryLine />
          </header>

          <aside className="cert-side" aria-label="Actions">
            <CertActions cert={cert} stage={stage} />
          </aside>

          <div className="cert-main">
            {stage && (
              fromMatch ? (
                <div className="callout-stage">
                  <p><strong>Recommended for {stage.name}</strong> · <span className="badge match">{matchLabel(fromMatch.relevance)}</span></p>
                  {fromMatch.reason && <p>{fromMatch.reason}</p>}
                  <p className="fine">{METHOD_LABEL[fromMatch.method] ?? fromMatch.method}</p>
                </div>
              ) : (
                <div className="callout-stage muted-callout"><p>Not recommended for <strong>{stage.name}</strong>. You found it by searching the whole archive.</p></div>
              )
            )}

            <section aria-labelledby="h-about">
              <h2 id="h-about">About</h2>
              {cert.description ? <Prose text={cert.description} /> : <p className="muted">The archive has no description for this certificate.</p>}
            </section>

            {cert.outcomes && (
              <section aria-labelledby="h-outcomes">
                <h2 id="h-outcomes">Learning outcomes</h2>
                <Prose text={cert.outcomes} />
              </section>
            )}

            <CreditSection options={creditCourses(cert)} />

            <section aria-labelledby="h-stages">
              <h2 id="h-stages">Recommended in</h2>
              {shownMatches.length ? (
                <ul className="match-list">
                  {shownMatches.map((m) => (
                    <li key={m.skillId} className={m.skillId === stage?.skillId ? 'current' : ''}>
                      <Link href={stageHref(m.skill!.roleId, m.skillId)}>{m.skill!.roleName} › {m.skill!.name}</Link>
                      <span className="badge match">{matchLabel(m.relevance)}</span>
                      <span className="fine">{METHOD_LABEL[m.method] ?? m.method}</span>
                      {m.reason && <p className="fine">{m.reason}</p>}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">No stage recommends this certificate yet.</p>
              )}
            </section>

            <section aria-labelledby="h-reviews" id="reviews">
              <h2 id="h-reviews">Reviews</h2>
              <ReviewList certId={cert.id} />
            </section>
          </div>
        </div>
      </ReviewsProvider>
    </div>
  );
}

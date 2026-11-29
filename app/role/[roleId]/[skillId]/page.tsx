// A stage's own page: what the skill is, free ways to learn it, the top recommended certificates,
// and a search over all of them (optionally the whole archive).
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { StageStatus } from '@/components/CertBits';
import { CertCard } from '@/components/CertCard';
import { StageSearch } from '@/components/StageSearch';
import { CONFIG } from '@/lib/config';
import { current } from '@/lib/data';
import { safeUrl } from '@/lib/format';
import { certHref, roleHref, stageHref } from '@/lib/links';
import { searchStage } from '@/lib/repo';
import { findRole } from '@/lib/roles';
import { parseStageQuery, stageQuery } from '@/lib/stageQuery';

type Props = { params: Promise<{ roleId: string; skillId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

function lookup(roleId: string, skillId: string) {
  const role = findRole(roleId);
  if (!role || role.status !== 'available') return null;
  const index = role.skills.findIndex((s) => s.id === skillId);
  return index < 0 ? null : { role, skill: role.skills[index], index };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { roleId, skillId } = await params;
  const found = lookup(roleId, skillId);
  return { title: found ? `${found.skill.name} · ${found.role.name} · BeePath` : 'BeePath' };
}

export default async function StagePage({ params, searchParams }: Props) {
  const { roleId, skillId } = await params;
  const found = lookup(roleId, skillId);
  if (!found) notFound();
  const { role, skill, index } = found;
  const sp = await searchParams;
  const values = parseStageQuery(sp);
  const limitParam = Array.isArray(sp.limit) ? sp.limit[0] : sp.limit;
  const limit = Math.min(1000, Math.max(CONFIG.STAGE_PAGE, Number(limitParam) || CONFIG.STAGE_PAGE));

  const { db, dataset, info } = await current();
  const r = await searchStage(db, dataset, skill.id, { ...values, limit }, CONFIG.RANK);
  const base = stageHref(role.id, skill.id);
  const prev = role.skills[index - 1];
  const next = role.skills[index + 1];
  const prereq = (skill.prerequisites ?? []).map((id) => role.skills.find((s) => s.id === id)).filter(Boolean);
  const resources = (skill.resources ?? []).map((x) => ({ ...x, url: safeUrl(x.url) })).filter((x) => x.url);
  const shown = r.recommended.length + r.others.length;
  const total = r.recommendedTotal + r.othersTotal;
  const from = { stage: skill.id };

  return (
    <div className="wrap stage-page">
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link className="back" href={roleHref(role.id)}>← {role.name} path</Link>
        <span className="muted">Stage {index + 1} of {role.skills.length}</span>
      </nav>

      <header className="stage-head">
        <div>
          <h1>{skill.name}</h1>
          <p className="desc">{skill.description}</p>
          {prereq.length > 0 && (
            <p className="recap">Works best after: {prereq.map((p, i) => <span key={p!.id}>{i > 0 && ', '}<Link href={stageHref(role.id, p!.id)}>{p!.name}</Link></span>)}</p>
          )}
        </div>
        <div className="stage-status">
          <span className="fine">Your progress</span>
          <StageStatus roleId={role.id} skillId={skill.id} skillName={skill.name} />
        </div>
      </header>

      {resources.length > 0 && (
        <section className="learn" aria-labelledby="h-learn">
          <h2 id="h-learn">Learn it free</h2>
          <ul className="resources inline">
            {resources.map((x) => (
              <li key={x.url}><a href={x.url!} target="_blank" rel="noopener noreferrer">{x.title}<small>{x.type || 'link'} ↗</small></a></li>
            ))}
          </ul>
        </section>
      )}

      {r.topPicks.length > 0 && (
        <section aria-labelledby="h-picks">
          <h2 id="h-picks">Top picks</h2>
          <p className="fine">The strongest matches for this stage, adjusted by student ratings.</p>
          <ol className="picks">
            {r.topPicks.map((x, i) => (
              <CertCard key={x.cert.id} variant="pick" rank={i + 1} cert={x.cert} agg={x.agg} relevance={x.relevance} href={certHref(x.cert.id, from)} />
            ))}
          </ol>
        </section>
      )}

      <section aria-labelledby="h-find" id="find">
        <h2 id="h-find">{r.topPicks.length ? 'Find a certificate' : 'Recommended certificates'}</h2>
        <StageSearch basePath={base} values={values} issuers={r.issuers} hasHours={info.hasHours} />

        {r.stageTotal === 0 && !r.searching ? (
          <div className="empty">
            <p>BeePath has no recommended certificates for this stage yet.</p>
            <p><Link href={`${base}${stageQuery({ ...values, all: true })}`}>Search the whole archive</Link> or use the free resources above.</p>
          </div>
        ) : (
          <>
            <p className="arch-count" id="stage-count" aria-live="polite">
              {r.searching
                ? `Showing ${shown} of ${total} result${total === 1 ? '' : 's'}${values.all ? ` (${r.recommendedTotal} recommended, ${r.othersTotal} elsewhere in the archive)` : ''}.`
                : r.topPicks.length
                  ? `${r.stageTotal} recommended in total. Showing the next ${shown} of ${r.recommendedTotal}.`
                  : `${r.stageTotal} recommended certificate${r.stageTotal === 1 ? '' : 's'}.`}
            </p>
            {total === 0 && (
              <div className="empty">
                <p>Nothing matches this search.</p>
                {!values.all && <p><Link href={`${base}${stageQuery({ ...values, all: true })}`}>Also search the whole archive</Link></p>}
              </div>
            )}
            {r.recommended.length > 0 && (
              <ul className="ccards" id="stage-results">
                {r.recommended.map((x) => (
                  <CertCard key={x.cert.id} cert={x.cert} agg={x.agg} relevance={x.relevance} href={certHref(x.cert.id, from)} />
                ))}
              </ul>
            )}
            {r.others.length > 0 && (
              <>
                <h3 className="others-h">Elsewhere in the archive</h3>
                <p className="fine">These are not recommended for {skill.name}, but match your search.</p>
                <ul className="ccards" id="stage-others">
                  {r.others.map((x) => <CertCard key={x.cert.id} cert={x.cert} agg={x.agg} notRecommended href={certHref(x.cert.id, from)} />)}
                </ul>
              </>
            )}
            {total > shown && (
              <p className="more">
                <Link className="btn ghost" scroll={false} href={`${base}${stageQuery(values, { limit: String(limit + CONFIG.STAGE_PAGE) })}`}>
                  Show {Math.min(CONFIG.STAGE_PAGE, total - shown)} more
                </Link>
              </p>
            )}
          </>
        )}
      </section>

      <nav className="stage-nav" aria-label="Other stages">
        {prev ? <Link className="btn ghost" href={stageHref(role.id, prev.id)}>← {prev.name}</Link> : <span />}
        {next ? <Link className="btn ghost" href={stageHref(role.id, next.id)}>{next.name} →</Link> : <span />}
      </nav>
    </div>
  );
}

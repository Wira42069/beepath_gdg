'use client';
// My progress: the paths this student picked, every completed certificate with its proof, and a
// CV draft. Everything here comes from this browser; certificate details are fetched by id.
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { openProofFile, removeCompletion } from '@/lib/completion';
import { cvText, detailsText, linkedinUrl } from '@/lib/cv';
import { issuerLine } from '@/lib/format';
import { certHref, roleHref, stageHref } from '@/lib/links';
import { migratePaths, removePath, statusOf, updateCompleted, useCompleted, useMyReviews, usePaths, useProgress } from '@/lib/store';
import type { Certificate, Role } from '@/lib/types';
import { ProofForm } from './ProofForm';
import { copyText, download, useToast } from './Toast';

type CertWithSkills = Certificate & { skills: string[] };

const flat = (text: string | null, max = 200) => {
  if (!text) return null;
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max).replace(/\s\S*$/, '')}…` : t;
};

const Trash = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 6h18" /><path d="M8 6V4h8v2" /><path d="M6 6l1 14h10l1-14" /><path d="M10 11v6M14 11v6" />
  </svg>
);

/** The three-dots menu in a certificate box: view the file, replace the proof, remove the completion. */
function CertMenu({ canView, onView, onReplace, onRemove }: { canView: boolean; onView: () => void; onReplace: () => void; onRemove: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); };
  }, [open]);
  const item = (cls: string, label: string, fn: () => void) => (
    <button type="button" role="menuitem" className={`menu-item ${cls}`} onClick={() => { setOpen(false); fn(); }}>{label}</button>
  );
  return (
    <div className="menu" ref={box}>
      <button type="button" className="menu-btn" aria-label="More actions" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="currentColor"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>
      </button>
      {open && (
        <div className="menu-list" role="menu">
          {canView && item('view', 'View', onView)}
          {item('replace', 'Replace', onReplace)}
          {item('remove', 'Remove', onRemove)}
        </div>
      )}
    </div>
  );
}

export function MyProgress({ roles }: { roles: Role[] }) {
  const toast = useToast();
  const progress = useProgress();
  const paths = usePaths();
  const completedMap = useCompleted();
  const myReviews = useMyReviews();
  const [certs, setCerts] = useState<Record<string, CertWithSkills>>({});
  const [loadError, setLoadError] = useState(false);
  const [replacing, setReplacing] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  useEffect(() => { migratePaths(); }, []);

  const ids = Object.keys(completedMap).sort();
  const idKey = ids.join(',');
  useEffect(() => {
    const missing = idKey ? idKey.split(',').filter((id) => !certs[id]) : [];
    if (!missing.length) return;
    let cancelled = false;
    fetch(`/api/certificates?ids=${encodeURIComponent(missing.join(','))}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((body: { certificates: CertWithSkills[] }) => {
        if (cancelled) return;
        setCerts((prev) => ({ ...prev, ...Object.fromEntries(body.certificates.map((c) => [c.id, c])) }));
        setLoadError(false);
      })
      .catch(() => { if (!cancelled) setLoadError(true); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idKey]);

  const completed = useMemo(
    () => Object.entries(completedMap)
      .map(([id, v]) => ({ cert: certs[id], id, ...v }))
      .filter((x) => x.cert)
      .sort((a, b) => (b.completedOn || '').localeCompare(a.completedOn || '')),
    [completedMap, certs],
  );
  const completedSkillIds = new Set(completed.flatMap((x) => x.cert.skills));
  const submitted = completed.filter((x) => x.submittedToBinus).length;

  const picked = paths.map((id) => roles.find((r) => r.id === id)).filter(Boolean) as Role[];
  const unpicked = roles.filter((r) => !paths.includes(r.id));
  const profile = picked.map((role) => ({
    role,
    rows: role.skills.map((s) => ({ s, st: statusOf(progress, role.id, s.id), viaCert: completedSkillIds.has(s.id) })),
  }));

  const cv = cvText({
    certs: completed.map((x) => ({ cert: x.cert, completedOn: x.completedOn })),
    skillGroups: profile.map(({ role, rows }) => ({ role: role.name, skills: rows.filter((r) => r.st === 'done').map((r) => r.s.name) })),
  });
  const [cvDraft, setCvDraft] = useState<string | null>(null); // null = follow the generated text
  const cvValue = cvDraft ?? cv;

  return (
    <div className="wrap me-page">
      <div className="role-head">
        <h1>My progress</h1>
        <p className="tagline">Your paths, the certificates you completed with their proof, and a CV draft built from both. Stored in this browser only.</p>
      </div>

      <section className="block" aria-labelledby="h-paths">
        <h2 id="h-paths">My paths</h2>
        {!picked.length ? (
          <div className="empty">
            <p><strong>You haven&apos;t picked a path yet.</strong> Open a role and press &quot;Add to My paths&quot;. You can follow more than one.</p>
            <ul className="chips-links">{roles.map((r) => <li key={r.id}><Link href={roleHref(r.id)}>{r.icon} {r.name}</Link></li>)}</ul>
          </div>
        ) : (
          <>
            <p className="fine">Shows only what you marked. A certificate shows you completed a course, not how well you know the skill, so BeePath does not score it.</p>
            <div className="cards">
              {profile.map(({ role, rows }) => {
                const done = rows.filter((r) => r.st === 'done'), doing = rows.filter((r) => r.st === 'doing'), todo = rows.filter((r) => r.st === 'todo');
                return (
                  <div className="card path-card" key={role.id}>
                    <div className="path-card-head">
                      <div>
                        <h3><Link className="title-link" href={roleHref(role.id)}>{role.name}</Link></h3>
                        <p><strong>{done.length} of {rows.length} stages done</strong>{doing.length ? ` · ${doing.length} in progress` : ''}</p>
                      </div>
                      <button type="button" className="icon-btn danger" aria-label="Remove from My paths" title="Remove from My paths" onClick={() => { removePath(role.id); toast(`${role.name} removed from My paths. Progress is kept.`); }}><Trash /></button>
                    </div>
                    <div className="card-cols">
                      <div>
                        <h4>Done</h4>
                        {done.length ? (
                          <ul className="chips">{done.map((r) => <li key={r.s.id}><Link href={stageHref(role.id, r.s.id)}>{r.s.name}</Link><small>{r.viaCert ? 'certificate completed' : 'self-reported'}</small></li>)}</ul>
                        ) : <p className="fine">No stages marked done yet.</p>}
                      </div>
                      {doing.length > 0 && <div><h4>In progress</h4><ul className="chips">{doing.map((r) => <li key={r.s.id}><Link href={stageHref(role.id, r.s.id)}>{r.s.name}</Link></li>)}</ul></div>}
                      {todo.length > 0 && <div><h4>Not covered yet</h4><ul className="chips muted">{todo.map((r) => <li key={r.s.id}><Link href={stageHref(role.id, r.s.id)}>{r.s.name}</Link></li>)}</ul></div>}
                    </div>
                  </div>
                );
              })}
            </div>
            {unpicked.length > 0 && (
              <div className="add-path-box">
                <button type="button" className="add-path-btn" aria-expanded={addOpen} onClick={() => setAddOpen((o) => !o)}>+ Add another path</button>
                {addOpen && <ul className="chips-links add-path-list">{unpicked.map((r) => <li key={r.id}><Link href={roleHref(r.id)}>{r.icon} {r.name}</Link></li>)}</ul>}
              </div>
            )}
          </>
        )}
      </section>

      <section className="block" aria-labelledby="h-tracker">
        <h2 id="h-tracker">My certificates</h2>
        <p className="fine">
          {completed.length} in BeePath · {submitted} marked as submitted to Binus · {completed.length - submitted} not submitted yet. The Binus status is your own tick, because BeePath cannot see the campus system.
        </p>
        <p className="fine">Proof is saved only on this device. Clearing your browser data deletes it, so keep your original files.</p>
        {loadError && <p className="empty">Could not load your certificates from the server. They are still saved in this browser; reload to try again.</p>}
        {completed.length ? (
          <ul className="tracker">
            {completed.map(({ cert: c, completedOn, submittedToBinus, proof, ...rest }) => (
              <li className="card tcert" key={c.id}>
                <div className="thead">
                  <div className="thead-main">
                    <h4><Link className="title-link" href={certHref(c.id)}>{c.title}</Link></h4>
                    <p className="meta">{issuerLine(c)} {c.sample && <span className="badge sample">Sample</span>}</p>
                    {c.code && <p className="submit-hint">Binus archive code <span className="badge code">{c.code}</span></p>}
                  </div>
                  {flat(c.description) && <p className="thead-desc">{flat(c.description)}</p>}
                  <div className="thead-side">
                    <span className={`badge${submittedToBinus ? ' done' : ''}`}>{submittedToBinus ? 'In BeePath and Binus' : 'In BeePath only'}</span>
                    <CertMenu
                      canView={proof?.kind === 'file'}
                      onView={async () => { if (!(await openProofFile(c.id))) toast('The file is no longer on this device'); }}
                      onReplace={() => setReplacing(c.id)}
                      onRemove={() => setConfirming(c.id)}
                    />
                  </div>
                </div>
                <div className="trow">
                  <label>Completed{' '}
                    <input type="month" value={completedOn || ''} onChange={(e) => { if (e.target.value) updateCompleted(c.id, { completedOn: e.target.value }); }} />
                  </label>
                  <label className="check">
                    <input type="checkbox" checked={submittedToBinus} onChange={(e) => updateCompleted(c.id, { submittedToBinus: e.target.checked })} /> I have submitted it to Binus
                  </label>
                </div>
                {replacing === c.id ? (
                  <ProofForm certId={c.id} certTitle={c.title} skillId={rest.skillId} existing={{ completedOn, submittedToBinus, proof, ...rest }}
                    onCancel={() => setReplacing(null)} onSaved={() => { setReplacing(null); toast('Proof updated'); }} />
                ) : (
                  <p className="proof-line">
                    <span className="label-text">Proof:</span>
                    {proof?.kind === 'link' ? <a href={proof.url} target="_blank" rel="noopener noreferrer nofollow">Certificate link ↗</a>
                      : proof?.kind === 'file' ? <span>{proof.name}{proof.sample && <span className="badge sample">Sample file</span>}</span>
                      : <span className="muted">none saved</span>}
                  </p>
                )}
                {confirming === c.id && (
                  <div className="confirm" role="alertdialog" aria-labelledby={`rm-${c.id}`}>
                    <p id={`rm-${c.id}`}><strong>Remove this completion?</strong> This deletes your proof{myReviews[c.id] ? ' and your review' : ''}. It can&apos;t be undone.</p>
                    <div className="row">
                      <button type="button" className="btn danger" onClick={async () => {
                        const { reviewLeft } = await removeCompletion(c.id);
                        setConfirming(null);
                        toast(reviewLeft ? 'Removed from this device. Your review could not be deleted on the server.' : 'Removed from My progress');
                      }}>Remove</button>
                      <button type="button" className="btn ghost" onClick={() => setConfirming(null)}>Keep it</button>
                    </div>
                  </div>
                )}
                <div className="cert-actions">
                  <a className="btn ghost" href={linkedinUrl(c, completedOn)} target="_blank" rel="noopener noreferrer">Add to LinkedIn ↗</a>
                  <button type="button" className="btn ghost" onClick={() => copyText(detailsText(c, completedOn)).then((ok) => toast(ok ? 'Details copied' : 'Could not copy. Select and copy it manually.'))}>Copy details</button>
                  <Link className="btn ghost" href={`${certHref(c.id)}#reviews`}>{myReviews[c.id] ? 'Your review' : 'Rate it'}</Link>
                </div>
              </li>
            ))}
          </ul>
        ) : ids.length && !loadError ? (
          <p className="empty">Loading your certificates…</p>
        ) : (
          <p className="empty">No completed certificates yet. Open a certificate and press &quot;Mark as completed&quot;, or <Link href="/archive">browse the archive</Link>.</p>
        )}
      </section>

      <section className="block" aria-labelledby="h-cv">
        <h2 id="h-cv">CV draft</h2>
        <p className="fine">Plain text built from your completed certificates and the stages you marked done in your paths. Edit it, then paste it into your own CV and add your name, education and projects.</p>
        <textarea id="cv-text" className="cv-text" rows={10} aria-label="CV draft text" placeholder="Mark certificates as completed and stages as done to fill this in." value={cvValue} onChange={(e) => setCvDraft(e.target.value)} />
        <div className="cert-actions">
          <button type="button" className="btn" onClick={() => copyText(cvValue).then((ok) => toast(ok ? 'CV text copied' : 'Could not copy. Select the text and copy it.'))}>Copy</button>
          <button type="button" className="btn ghost" onClick={() => download('beepath-cv-draft.txt', cvValue)}>Download .txt</button>
          {cvDraft != null && <button type="button" className="btn ghost" onClick={() => setCvDraft(null)}>Reset to generated text</button>}
        </div>
      </section>
    </div>
  );
}

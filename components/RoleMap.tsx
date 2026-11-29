'use client';
// A role's skill path as a full-width map. Each hexagon opens that stage's own page.
// Progress and picked paths live in localStorage.
import Link from 'next/link';
import { useEffect } from 'react';
import { stageHref } from '@/lib/links';
import { addPath, migratePaths, removePath, statusOf, usePaths, useProgress, type Status } from '@/lib/store';
import type { Role } from '@/lib/types';
import { useToast } from './Toast';

const STEP = 148, TOP = 58, W = 360, AMP = [0, 62, 92, 62, 0, -62, -92, -62];
const pos = (i: number) => ({ x: W / 2 + AMP[i % AMP.length], y: TOP + i * STEP });
const STATUS_LABEL: Record<Status, string> = { todo: 'not started', doing: 'in progress', done: 'done' };

export function RoleMap({ role, counts }: { role: Role; counts: Record<string, number> }) {
  const progress = useProgress();
  const paths = usePaths();
  const toast = useToast();
  useEffect(() => { migratePaths(); }, []);

  const skills = role.skills;
  const statuses = skills.map((s) => statusOf(progress, role.id, s.id));
  const done = statuses.filter((s) => s === 'done').length;
  const doing = statuses.filter((s) => s === 'doing').length;
  const nextIdx = statuses.findIndex((s) => s !== 'done');
  const picked = paths.includes(role.id);
  const height = TOP * 2 + (skills.length - 1) * STEP;

  const trail = skills.slice(0, -1).map((_, i) => {
    const a = pos(i), b = pos(i + 1);
    const d = `M${a.x} ${a.y} C${a.x} ${a.y + STEP * 0.55}, ${b.x} ${b.y - STEP * 0.55}, ${b.x} ${b.y}`;
    return <path key={i} className={`trail${statuses[i] === 'done' ? ' done' : ''}`} d={d} />;
  });

  return (
    <div className="wrap">
      <div className="role-head map-head">
        <Link className="back" href="/">← All roles</Link>
        <h1>{role.name}</h1>
        <p className="tagline">{role.tagline}</p>
        <div className="map-actions">
          <button
            type="button"
            className={picked ? 'btn ghost' : 'btn'}
            aria-pressed={picked}
            onClick={() => {
              if (picked) { removePath(role.id); toast('Removed from My paths. Your progress is kept.'); } else { addPath(role.id); toast('Added to My paths'); }
            }}
          >
            {picked ? '✓ In My paths' : '+ Add to My paths'}
          </button>
          {nextIdx >= 0 && <Link className="btn ghost" href={stageHref(role.id, skills[nextIdx].id)}>Next up: {skills[nextIdx].name}</Link>}
        </div>
        <div className="progress">
          <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={skills.length} aria-valuenow={done} aria-label="Stages done">
            <span style={{ width: `${(done / skills.length) * 100}%` }} />
          </div>
          <p><strong>You&apos;ve covered {done} of {skills.length} stages</strong>{doing ? ` · ${doing} in progress` : ''}{nextIdx < 0 ? ' · every stage is done' : ''}</p>
        </div>
        <p className="fine">Pick any stage to see its recommended certificates. All stages are open; the order is a suggestion.</p>
      </div>
      <div className="path map" style={{ height }}>
        <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" aria-hidden="true">{trail}</svg>
        {skills.map((s, i) => {
          const p = pos(i), st = statuses[i];
          const n = counts[s.id] ?? 0;
          const cls = ['node', st, i === nextIdx ? 'next' : ''].filter(Boolean).join(' ');
          return (
            <Link
              key={s.id}
              className={cls}
              href={stageHref(role.id, s.id)}
              style={{ left: `${(p.x / W) * 100}%`, top: p.y - 44 }}
              aria-label={`Stage ${i + 1}: ${s.name}, ${n} recommended certificate${n === 1 ? '' : 's'}, ${STATUS_LABEL[st]}`}
            >
              <span className="hex"><span>{st === 'done' ? '✓' : i + 1}</span></span>
              <span className="label">{s.name}<small>{n} certificate{n === 1 ? '' : 's'}</small></span>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

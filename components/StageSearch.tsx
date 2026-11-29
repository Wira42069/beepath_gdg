'use client';
// Search, sort and filters for a stage page. State lives in the URL, so going back to the page
// (or sharing it) keeps the search; the server does the searching.
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { stageQuery, type StageFilterValues } from '@/lib/stageQuery';

type Props = { basePath: string; values: StageFilterValues; issuers: string[]; hasHours: boolean };

export function StageSearch({ basePath, values, issuers, hasHours }: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [v, setV] = useState(values);
  const [q, setQ] = useState(values.q);
  const [issuer, setIssuer] = useState(values.issuer);
  const sent = useRef({ q: values.q, issuer: values.issuer });
  const typing = useRef(false);

  const apply = (next: StageFilterValues) => {
    setV(next);
    sent.current = { q: next.q, issuer: next.issuer };
    startTransition(() => router.replace(`${basePath}${stageQuery(next)}`, { scroll: false }));
  };

  // Typing: wait for a pause before asking the server.
  useEffect(() => {
    if (!typing.current) return;
    const t = setTimeout(() => apply({ ...v, q, issuer }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, issuer]);

  // Back/forward navigation changes the URL under us: follow it without clobbering typing.
  const urlKey = stageQuery(values);
  useEffect(() => {
    setV(values);
    if (values.q !== sent.current.q) setQ(values.q);
    if (values.issuer !== sent.current.issuer) setIssuer(values.issuer);
    sent.current = { q: values.q, issuer: values.issuer };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlKey]);

  const activeFilters = Number(Boolean(v.issuer)) + Number(v.rated) + Number(v.short);
  const clear = () => { typing.current = false; setQ(''); setIssuer(''); apply({ q: '', issuer: '', rated: false, short: false, all: false, sort: 'best' }); };

  return (
    <div className="stage-search" role="search">
      <div className="search-row">
        <label className="search-box">
          <span className="sr-only">Search certificates</span>
          <input
            type="search"
            value={q}
            onChange={(e) => { typing.current = true; setQ(e.target.value); }}
            placeholder="Search by name, issuer, topic or Binus code"
            aria-label="Search certificates"
            maxLength={100}
          />
        </label>
        <label className="sort">
          Sort{' '}
          <select aria-label="Sort results" value={v.sort} onChange={(e) => apply({ ...v, sort: e.target.value as StageFilterValues['sort'] })}>
            <option value="best">Best match</option>
            <option value="rated">Highest rated</option>
            <option value="az">A to Z</option>
          </select>
        </label>
      </div>
      <label className="toggle">
        <input type="checkbox" checked={v.all} onChange={(e) => apply({ ...v, all: e.target.checked })} />
        Also search the whole archive
      </label>
      <details className="filters-panel" open={activeFilters > 0 || undefined}>
        <summary>Filters{activeFilters ? ` (${activeFilters})` : ''}</summary>
        <div className="filters">
          <label>
            Issuer{' '}
            <input
              type="text"
              list="issuer-list"
              value={issuer}
              onChange={(e) => { typing.current = true; setIssuer(e.target.value); }}
              placeholder="Type a provider"
              aria-label="Filter by issuer"
              maxLength={100}
            />
            <datalist id="issuer-list">{issuers.slice(0, 200).map((i) => <option key={i} value={i} />)}</datalist>
          </label>
          <label><input type="checkbox" checked={v.rated} onChange={(e) => apply({ ...v, rated: e.target.checked })} /> Has reviews</label>
          {hasHours && (
            <label><input type="checkbox" checked={v.short} onChange={(e) => apply({ ...v, short: e.target.checked })} /> 10 hours or less</label>
          )}
        </div>
        {hasHours && <p className="fine">Only certificates that list their length in hours can match &quot;10 hours or less&quot;.</p>}
      </details>
      <div className="search-status">
        {(v.q || v.issuer || v.rated || v.short || v.all || v.sort !== 'best') && (
          <button type="button" className="linkish" onClick={clear}>Clear search and filters</button>
        )}
        {pending && <span className="pending" aria-live="polite">Updating…</span>}
      </div>
    </div>
  );
}

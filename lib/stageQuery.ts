// Stage page search state <-> URL query. Shared by the server page and the client search bar.
import type { StageSort } from './repo-types';

export type StageFilterValues = { q: string; issuer: string; rated: boolean; short: boolean; all: boolean; sort: StageSort };

export const EMPTY_STAGE_FILTERS: StageFilterValues = { q: '', issuer: '', rated: false, short: false, all: false, sort: 'best' };

export function stageQuery(v: StageFilterValues, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams();
  if (v.q.trim()) p.set('q', v.q.trim());
  if (v.issuer.trim()) p.set('issuer', v.issuer.trim());
  if (v.rated) p.set('rated', '1');
  if (v.short) p.set('short', '1');
  if (v.all) p.set('all', '1');
  if (v.sort !== 'best') p.set('sort', v.sort);
  for (const [k, val] of Object.entries(extra)) p.set(k, val);
  const s = p.toString();
  return s ? `?${s}` : '';
}

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';

export function parseStageQuery(sp: SP): StageFilterValues {
  const sort = one(sp.sort);
  return {
    q: one(sp.q).slice(0, 100),
    issuer: one(sp.issuer).slice(0, 100),
    rated: one(sp.rated) === '1',
    short: one(sp.short) === '1',
    all: one(sp.all) === '1',
    sort: sort === 'rated' || sort === 'az' ? sort : 'best',
  };
}

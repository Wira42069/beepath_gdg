// URLs shared by server and client components (plain functions: never export these from a
// 'use client' file, or server components can't call them).
import type { Certificate } from './types';

export const roleHref = (roleId: string) => `/role/${encodeURIComponent(roleId)}`;
export const stageHref = (roleId: string, skillId: string) => `/role/${encodeURIComponent(roleId)}/${encodeURIComponent(skillId)}`;

export function certHref(id: string, from: { stage?: string; archive?: boolean } = {}) {
  const q = from.stage ? `?stage=${encodeURIComponent(from.stage)}` : from.archive ? '?from=archive' : '';
  return `/certificate/${encodeURIComponent(id)}${q}`;
}

/** A Google search for the certificate: its exact name plus who offers it. */
export function googleUrl(c: Pick<Certificate, 'title' | 'issuer' | 'institution'>) {
  const who = c.issuer || c.institution || '';
  return `https://www.google.com/search?q=${encodeURIComponent(`"${c.title}" ${who}`.trim())}`;
}

'use client';
// Browser-only persistence: no accounts, no student data on the server except anonymous reviews.
// Picked paths, stage progress, completed certificates (and proof details) and this device's own
// reviews live in localStorage, with an in-memory fallback if storage is blocked. Proof files
// themselves are in IndexedDB (lib/proofStore.ts).
import { useSyncExternalStore } from 'react';

const PREFIX = 'beepath.v1.';
const mem = new Map<string, unknown>();
const listeners = new Set<() => void>();
const cache = new Map<string, { raw: string | null; value: unknown }>();

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    const hit = cache.get(key);
    if (hit && hit.raw === raw) return hit.value as T; // stable identity for useSyncExternalStore
    const value = raw ? (JSON.parse(raw) as T) : fallback;
    cache.set(key, { raw, value });
    return value;
  } catch {
    return mem.has(key) ? (mem.get(key) as T) : fallback;
  }
}

function has(key: string): boolean {
  try {
    return localStorage.getItem(PREFIX + key) != null;
  } catch {
    return mem.has(key);
  }
}

function write(key: string, value: unknown) {
  mem.set(key, value);
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // storage blocked: memory only
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => { if (!e.key || e.key.startsWith(PREFIX)) listener(); };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

/** A random id for this browser. Sent with reviews so editing replaces the old one; never tied to a person. */
export function anonId(): string {
  let id = read<string | null>('anonId', null);
  if (!id) {
    id = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Math.random().toString(36).slice(2)}${Date.now()}`;
    write('anonId', id);
  }
  return id;
}

// ---- Stage progress: { [roleId]: { [skillId]: 'doing' | 'done' } } ----
export type Status = 'todo' | 'doing' | 'done';
export type Progress = Record<string, Record<string, Exclude<Status, 'todo'>>>;
const EMPTY_PROGRESS: Progress = {};

export const getProgress = () => read<Progress>('progress', EMPTY_PROGRESS);
export function statusOf(progress: Progress, roleId: string, skillId: string): Status {
  return progress[roleId]?.[skillId] || 'todo';
}
/** Changing a stage's status also adds its path to "my paths". */
export function setStatus(roleId: string, skillId: string, status: Status) {
  const all = structuredClone(getProgress());
  all[roleId] = all[roleId] || {};
  if (status === 'todo') delete all[roleId][skillId];
  else all[roleId][skillId] = status;
  write('progress', all);
  if (status !== 'todo') addPath(roleId);
}

// ---- Picked paths (role ids), in the order they were picked ----
const EMPTY_PATHS: string[] = [];
export const getPaths = () => read<string[]>('paths', EMPTY_PATHS);
export function addPath(roleId: string) {
  const paths = getPaths();
  if (!paths.includes(roleId)) write('paths', [...paths, roleId]);
}
/** Hides the path from My progress. Its stage progress is kept. */
export function removePath(roleId: string) {
  write('paths', getPaths().filter((p) => p !== roleId));
}
/** Earlier versions had no picked paths: start from the roles that already have progress. */
export function migratePaths() {
  if (has('paths')) return;
  const withProgress = Object.entries(getProgress()).filter(([, skills]) => Object.keys(skills).length).map(([roleId]) => roleId);
  write('paths', withProgress);
}

// ---- Completed certificates ----
// "Submitted to Binus" is self-reported: BeePath cannot see the campus system.
export type ProofMeta =
  | { kind: 'file'; name: string; type: string; size: number; sample?: boolean }
  | { kind: 'link'; url: string };
export type CompletedEntry = {
  skillId: string | null;
  completedOn: string; // 'YYYY-MM'
  submittedToBinus: boolean;
  proof?: ProofMeta;
  ts: number;
};
export type Completed = Record<string, CompletedEntry>;
const EMPTY_COMPLETED: Completed = {};

export const getCompleted = () => read<Completed>('completed', EMPTY_COMPLETED);
export function saveCompletion(certId: string, entry: { skillId: string | null; completedOn: string; proof: ProofMeta }) {
  const all = { ...getCompleted() };
  const prev = all[certId];
  all[certId] = { ...entry, submittedToBinus: prev?.submittedToBinus ?? false, ts: prev?.ts ?? Date.now() };
  write('completed', all);
}
export function updateCompleted(certId: string, patch: Partial<CompletedEntry>) {
  const all = { ...getCompleted() };
  if (!all[certId]) return;
  all[certId] = { ...all[certId], ...patch };
  write('completed', all);
}
export function removeCompleted(certId: string) {
  const all = { ...getCompleted() };
  delete all[certId];
  write('completed', all);
}

// ---- This device's reviews: { [certId]: { id, stars, comment, ts } } ----
export type MyReview = { id: string; stars: number; comment: string | null; ts: number };
export type MyReviews = Record<string, MyReview>;
const EMPTY_REVIEWS: MyReviews = {};

export const getMyReviews = () => read<MyReviews>('reviews', EMPTY_REVIEWS);
export function setMyReview(certId: string, r: Omit<MyReview, 'ts'>) {
  write('reviews', { ...getMyReviews(), [certId]: { ...r, ts: Date.now() } });
}
export function removeMyReview(certId: string) {
  const all = { ...getMyReviews() };
  delete all[certId];
  write('reviews', all);
}

export function exportReviews(datasetId: string) {
  return {
    datasetId,
    exportedAt: new Date().toISOString(),
    reviews: Object.entries(getMyReviews()).map(([certificateId, r]) => ({ certificateId, stars: r.stars, comment: r.comment })),
  };
}

/**
 * React hook over one stored value. Renders the empty fallback on the server and during
 * hydration, then the stored value, so server HTML and the first client render always match.
 */
export function useStored<T>(get: () => T, empty: T): T {
  return useSyncExternalStore(subscribe, get, () => empty);
}
export const useProgress = () => useStored(getProgress, EMPTY_PROGRESS);
export const usePaths = () => useStored(getPaths, EMPTY_PATHS);
export const useCompleted = () => useStored(getCompleted, EMPTY_COMPLETED);
export const useMyReviews = () => useStored(getMyReviews, EMPTY_REVIEWS);

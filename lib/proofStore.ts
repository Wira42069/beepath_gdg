'use client';
// Proof files, stored only in this browser (IndexedDB). Never uploaded to the server.
// Clearing browser data deletes them, which the UI says plainly.
import { checkFile, checkPixels, MIME, needsPixelCheck, type ProofKind } from './proofRules';

const DB = 'beepath-proofs';
const STORE = 'files';

type Stored = { certId: string; blob: Blob; name: string; type: string; savedAt: number };

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('This browser cannot store files.'));
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE, { keyPath: 'certId' }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Could not open file storage.'));
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error ?? new Error('File storage failed.'));
      tx.onabort = () => reject(tx.error ?? new Error('File storage was interrupted (the device may be out of space).'));
    });
  } finally {
    db.close();
  }
}

export async function putProofFile(certId: string, blob: Blob, name: string, type: string) {
  await run('readwrite', (s) => s.put({ certId, blob, name, type, savedAt: Date.now() } satisfies Stored));
}

export async function getProofFile(certId: string): Promise<Stored | null> {
  return ((await run('readonly', (s) => s.get(certId))) as Stored | undefined) ?? null;
}

export async function deleteProofFile(certId: string) {
  await run('readwrite', (s) => s.delete(certId));
}

/** Image width and height, read by the browser (JPG and PNG only). */
async function imageSize(blob: Blob): Promise<{ width: number; height: number }> {
  if (typeof createImageBitmap === 'function') {
    const bmp = await createImageBitmap(blob);
    const size = { width: bmp.width, height: bmp.height };
    bmp.close();
    return size;
  }
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => reject(new Error('unreadable'));
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export type PreparedFile = { blob: Blob; name: string; kind: ProofKind; type: string; size: number };

/**
 * Checks a picked file against the Binus rules and returns a copy typed from its real contents
 * (not from the name or the browser's guess), ready to store.
 */
export async function prepareFile(file: File): Promise<{ ok: true; file: PreparedFile } | { ok: false; error: string }> {
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const check = checkFile(file.name, file.size, head);
  if (!check.ok) return check;
  const type = MIME[check.kind];
  const blob = new Blob([await file.arrayBuffer()], { type });
  if (needsPixelCheck(check.kind)) {
    try {
      const { width, height } = await imageSize(blob);
      const problem = checkPixels(width, height);
      if (problem) return { ok: false, error: problem };
    } catch {
      return { ok: false, error: 'That image could not be read. Export it again and retry.' };
    }
  }
  return { ok: true, file: { blob, name: check.name, kind: check.kind, type, size: blob.size } };
}

/** A clearly labelled placeholder certificate image, for testing without a real file. */
export async function makeSampleFile(title: string): Promise<PreparedFile> {
  const canvas = document.createElement('canvas');
  canvas.width = 1000;
  canvas.height = 750;
  const g = canvas.getContext('2d');
  if (!g) throw new Error('This browser cannot draw the sample file.');
  g.fillStyle = '#fff8e5';
  g.fillRect(0, 0, 1000, 750);
  g.strokeStyle = '#f2a900';
  g.lineWidth = 16;
  g.strokeRect(24, 24, 952, 702);
  g.fillStyle = '#0c2f3a';
  g.textAlign = 'center';
  g.font = 'bold 64px sans-serif';
  g.fillText('SAMPLE FILE', 500, 200);
  g.font = '30px sans-serif';
  g.fillText('Not a real certificate. For testing BeePath only.', 500, 270);
  g.font = 'bold 36px sans-serif';
  const words = title.split(/\s+/);
  let line = '';
  let y = 400;
  for (const w of words) {
    if (g.measureText(`${line} ${w}`).width > 820 && line) { g.fillText(line, 500, y); line = w; y += 50; } else line = line ? `${line} ${w}` : w;
    if (y > 560) break;
  }
  if (line && y <= 560) g.fillText(line, 500, y);
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not create the sample file.'))), 'image/png'));
  return { blob, name: 'sample-certificate.png', kind: 'png', type: 'image/png', size: blob.size };
}

export function formatSize(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

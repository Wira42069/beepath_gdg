// Rules for proof of completion, matching the Binus certification upload form: a file
// (JPG, JPEG, PNG, TIFF or PDF, up to 5 MB, images at least 700 x 700) or a link.
// Pure functions so they can be unit tested; the browser-only parts live in lib/proofStore.ts.
// Proof is never verified: it only stays on the student's device.

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MIN_IMAGE_SIDE = 700;
export const ACCEPT = '.jpg,.jpeg,.png,.tif,.tiff,.pdf';

export type ProofKind = 'pdf' | 'png' | 'jpeg' | 'tiff';

export const MIME: Record<ProofKind, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpeg: 'image/jpeg',
  tiff: 'image/tiff',
};

const EXTENSIONS: Record<string, ProofKind> = { pdf: 'pdf', png: 'png', jpg: 'jpeg', jpeg: 'jpeg', tif: 'tiff', tiff: 'tiff' };

/** What the file's first bytes say it is, regardless of its name. */
export function sniffKind(head: Uint8Array): ProofKind | null {
  const b = (i: number) => head[i];
  if (b(0) === 0x25 && b(1) === 0x50 && b(2) === 0x44 && b(3) === 0x46 && b(4) === 0x2d) return 'pdf'; // %PDF-
  if (b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47 && b(4) === 0x0d && b(5) === 0x0a && b(6) === 0x1a && b(7) === 0x0a) return 'png';
  if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return 'jpeg';
  if ((b(0) === 0x49 && b(1) === 0x49 && b(2) === 0x2a && b(3) === 0x00) || (b(0) === 0x4d && b(1) === 0x4d && b(2) === 0x00 && b(3) === 0x2a)) return 'tiff';
  return null;
}

export function kindFromName(name: string): ProofKind | null {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  return ext ? EXTENSIONS[ext] ?? null : null;
}

/** Keeps a short, harmless display name: no folders, no odd characters. */
export function sanitizeFilename(name: string): string {
  const base = String(name).split(/[\\/]/).pop() ?? '';
  const cleaned = base.normalize('NFKC').replace(/[^\w .()-]+/g, '_').replace(/\s+/g, ' ').replace(/^[.\s]+/, '').trim();
  if (!cleaned) return 'certificate';
  if (cleaned.length <= 80) return cleaned;
  const ext = /\.[a-z0-9]{1,5}$/i.exec(cleaned)?.[0] ?? '';
  return cleaned.slice(0, 80 - ext.length) + ext;
}

export type FileCheck = { ok: true; kind: ProofKind; name: string } | { ok: false; error: string };

/** Checks name, size and real type. Image size (pixels) is checked separately in the browser. */
export function checkFile(name: string, size: number, head: Uint8Array): FileCheck {
  const byName = kindFromName(name);
  if (!byName) return { ok: false, error: 'Use a JPG, JPEG, PNG, TIFF or PDF file.' };
  if (size <= 0) return { ok: false, error: 'That file is empty.' };
  if (size > MAX_FILE_BYTES) return { ok: false, error: 'Files can be up to 5 MB.' };
  const actual = sniffKind(head);
  if (!actual) return { ok: false, error: 'That file is not a real JPG, PNG, TIFF or PDF. Export it again and retry.' };
  if (actual !== byName) return { ok: false, error: `The file's name says ${byName.toUpperCase()} but its contents are ${actual.toUpperCase()}. Rename or export it again.` };
  return { ok: true, kind: actual, name: sanitizeFilename(name) };
}

export function needsPixelCheck(kind: ProofKind) {
  return kind === 'png' || kind === 'jpeg';
}

export function checkPixels(width: number, height: number): string | null {
  return width >= MIN_IMAGE_SIDE && height >= MIN_IMAGE_SIDE
    ? null
    : `Images must be at least ${MIN_IMAGE_SIDE} x ${MIN_IMAGE_SIDE} pixels (this one is ${width} x ${height}).`;
}

export type LinkCheck = { ok: true; url: string } | { ok: false; error: string };

/** Only normal web links. BeePath never opens or fetches them itself. */
export function checkLink(input: string): LinkCheck {
  const raw = String(input ?? '').trim();
  if (!raw) return { ok: false, error: 'Paste the link to your certificate.' };
  if (raw.length > 500) return { ok: false, error: 'That link is too long.' };
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { ok: false, error: 'That is not a valid link. It should start with https://' };
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, error: 'Links must start with https:// or http://' };
  if (u.username || u.password) return { ok: false, error: 'Links with a username or password are not allowed.' };
  return { ok: true, url: u.href };
}

/** "2026-11" for the month picker; rejects the future. */
export function checkMonth(ym: string, now = new Date()): string | null {
  const m = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return 'Choose the month you completed it.';
  const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  if (ym > thisMonth) return 'The completion month cannot be in the future.';
  if (Number(m[1]) < 2000) return 'Choose a month from 2000 onward.';
  return null;
}

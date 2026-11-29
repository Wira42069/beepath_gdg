// Review comment rules and proof-of-completion rules (pure functions).
import { describe, expect, test } from 'vitest';
import { checkComment, checkStars, COMMENT_MAX, normalizeComment } from '@/lib/reviewText';
import { checkFile, checkLink, checkMonth, checkPixels, kindFromName, MAX_FILE_BYTES, sanitizeFilename, sniffKind } from '@/lib/proofRules';

describe('review comments', () => {
  test('empty is fine (comments are optional)', () => {
    expect(checkComment('')).toEqual({ ok: true, value: null });
    expect(checkComment('   \n ')).toEqual({ ok: true, value: null });
    expect(checkComment(undefined)).toEqual({ ok: true, value: null });
  });

  test('plain text is kept, tidied, and markup is just text', () => {
    expect(checkComment('  Great course.\r\n\r\n\r\n\r\nTook 2 weeks. ')).toEqual({ ok: true, value: 'Great course.\n\nTook 2 weeks.' });
    expect(checkComment('<script>alert(1)</script>')).toEqual({ ok: true, value: '<script>alert(1)</script>' });
    expect(normalizeComment('a\u0000b\u202Ec')).toBe('abc');
  });

  test('too long is rejected', () => {
    expect(checkComment('x'.repeat(COMMENT_MAX)).ok).toBe(true);
    expect(checkComment('x'.repeat(COMMENT_MAX + 1)).ok).toBe(false);
  });

  test('emails, phone numbers and student ids are blocked; prices and years are not', () => {
    for (const bad of ['mail me at budi.santoso@binus.ac.id', 'WA 0812-3456-7890', 'call +62 812 3456 7890', 'my NIM 2501234567', '(021) 5345 8304 ext 1234']) {
      expect(checkComment(bad).ok, bad).toBe(false);
    }
    for (const fine of ['Costs Rp 1.500.000 and took 40 hours', 'Done in 2026, chapter 3-5 were best', 'Rated 4/5']) {
      expect(checkComment(fine).ok, fine).toBe(true);
    }
  });

  test('stars must be whole numbers 1-5', () => {
    expect([1, 3, 5].every(checkStars)).toBe(true);
    expect([0, 6, 4.5, '4', null].some((s) => checkStars(s))).toBe(false);
  });
});

const bytes = (...b: number[]) => new Uint8Array([...b, ...new Array(16).fill(0)]);
const PDF = bytes(0x25, 0x50, 0x44, 0x46, 0x2d, 0x31);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const JPG = bytes(0xff, 0xd8, 0xff, 0xe0);
const TIF = bytes(0x49, 0x49, 0x2a, 0x00);
const EXE = bytes(0x4d, 0x5a, 0x90, 0x00);

describe('proof files', () => {
  test('real type comes from the first bytes', () => {
    expect([PDF, PNG, JPG, TIF, EXE].map(sniffKind)).toEqual(['pdf', 'png', 'jpeg', 'tiff', null]);
    expect(sniffKind(bytes(0x4d, 0x4d, 0x00, 0x2a))).toBe('tiff');
    expect(kindFromName('Cert.JPEG')).toBe('jpeg');
    expect(kindFromName('cert.docx')).toBeNull();
  });

  test('accepts the Binus types up to 5 MB', () => {
    expect(checkFile('my cert.pdf', 1000, PDF)).toEqual({ ok: true, kind: 'pdf', name: 'my cert.pdf' });
    expect(checkFile('scan.jpg', 1000, JPG)).toMatchObject({ ok: true, kind: 'jpeg' });
    expect(checkFile('scan.tif', 1000, TIF)).toMatchObject({ ok: true, kind: 'tiff' });
    expect(checkFile('big.pdf', MAX_FILE_BYTES + 1, PDF)).toMatchObject({ ok: false });
    expect(checkFile('empty.pdf', 0, PDF)).toMatchObject({ ok: false });
  });

  test('rejects other types and renamed files', () => {
    expect(checkFile('cert.docx', 1000, PDF)).toMatchObject({ ok: false });
    expect(checkFile('virus.pdf', 1000, EXE)).toMatchObject({ ok: false });
    expect(checkFile('photo.png', 1000, JPG)).toMatchObject({ ok: false, error: expect.stringMatching(/says PNG but its contents are JPEG/) });
  });

  test('filenames lose folders and odd characters', () => {
    expect(sanitizeFilename('C:\\Users\\me\\Downloads\\cert<1>.pdf')).toBe('cert_1_.pdf');
    expect(sanitizeFilename('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFilename('...')).toBe('certificate');
    const long = sanitizeFilename(`${'a'.repeat(200)}.pdf`);
    expect(long.length).toBe(80);
    expect(long.endsWith('.pdf')).toBe(true);
  });

  test('images must be at least 700 x 700', () => {
    expect(checkPixels(700, 700)).toBeNull();
    expect(checkPixels(1200, 699)).toMatch(/700 x 700/);
  });
});

describe('proof links and month', () => {
  test('only http(s) links without credentials', () => {
    expect(checkLink('https://coursera.org/verify/ABC123')).toEqual({ ok: true, url: 'https://coursera.org/verify/ABC123' });
    for (const bad of ['', 'javascript:alert(1)', 'data:text/html,hi', 'ftp://x.org/a', 'not a link', 'https://user:pw@x.org/', `https://x.org/${'a'.repeat(600)}`]) {
      expect(checkLink(bad).ok, bad).toBe(false);
    }
  });

  test('completion month cannot be in the future', () => {
    const now = new Date(2026, 10, 29);
    expect(checkMonth('2026-11', now)).toBeNull();
    expect(checkMonth('2025-01', now)).toBeNull();
    expect(checkMonth('2026-12', now)).toMatch(/future/);
    expect(checkMonth('2026-13', now)).toMatch(/Choose/);
    expect(checkMonth('', now)).toMatch(/Choose/);
  });
});

// Review comment rules, shared by the browser (instant feedback) and the server (the real check).
// Comments are plain text, shown as text (never as HTML), anonymous, and up to 500 characters.

export const COMMENT_MAX = 500;

const EMAIL = /[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/i;
// A run of digits (allowing spaces, dots, dashes, brackets and a leading +) with 10 or more digits:
// phone numbers (08..., +62...) and student ids (NIM, 10 digits). "Rp 1.500.000" (7 digits) is fine.
const DIGIT_RUN = /\+?[\d(][\d\s.()-]{8,}\d/g;

export type CommentCheck = { ok: true; value: string | null } | { ok: false; error: string };

/** Trims, removes control characters, keeps at most one blank line between paragraphs. */
export function normalizeComment(text: unknown): string {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F​-‏‪-‮]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function checkComment(text: unknown): CommentCheck {
  const value = normalizeComment(text);
  if (!value) return { ok: true, value: null };
  if (value.length > COMMENT_MAX) return { ok: false, error: `Comments can be up to ${COMMENT_MAX} characters.` };
  if (EMAIL.test(value)) return { ok: false, error: 'Please remove the email address. Reviews are public, so keep personal details out.' };
  for (const m of value.match(DIGIT_RUN) ?? []) {
    if (m.replace(/\D/g, '').length >= 10) {
      return { ok: false, error: 'Please remove the phone number or student ID. Reviews are public, so keep personal details out.' };
    }
  }
  return { ok: true, value };
}

export function checkStars(stars: unknown): stars is number {
  return typeof stars === 'number' && Number.isInteger(stars) && stars >= 1 && stars <= 5;
}

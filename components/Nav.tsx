'use client';
// "Back to results" that really goes back (keeping search, filters and scroll position) when the
// student came from inside BeePath, and falls back to a sensible page when they opened a link directly.
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';

const KEY = 'beepath.nav.depth';

/** Counts in-app page changes for this tab. Rendered once in the layout. */
export function NavTracker() {
  const path = usePathname();
  const search = useSearchParams();
  useEffect(() => {
    try {
      sessionStorage.setItem(KEY, String(Number(sessionStorage.getItem(KEY) ?? 0) + 1));
    } catch {
      // storage blocked: BackLink falls back to its link
    }
  }, [path, search]);
  return null;
}

export function BackLink({ fallback, label }: { fallback: string; label: string }) {
  const router = useRouter();
  return (
    <a
      className="back"
      href={fallback}
      onClick={(e) => {
        let depth = 0;
        try { depth = Number(sessionStorage.getItem(KEY) ?? 0); } catch { /* ignore */ }
        if (depth > 1 && window.history.length > 1) {
          e.preventDefault();
          router.back();
        }
      }}
    >
      ← {label}
    </a>
  );
}

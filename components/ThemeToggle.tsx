'use client';
// Light ("sun") / dark ("midnight blue") switch. Follows the system setting until the student picks one;
// the choice is remembered in this browser. The first paint is handled by the script in app/layout.tsx.
import { useEffect, useState } from 'react';

const KEY = 'beepath.theme';
type Theme = 'light' | 'dark';

function systemTheme(): Theme {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
function apply(t: Theme) {
  document.documentElement.dataset.theme = t;
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme | null>(null); // null until mounted, so server and browser agree

  useEffect(() => {
    let saved: string | null = null;
    try { saved = localStorage.getItem(KEY); } catch { /* storage blocked */ }
    setTheme(saved === 'light' || saved === 'dark' ? saved : systemTheme());
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onSystem = () => {
      let chosen: string | null = null;
      try { chosen = localStorage.getItem(KEY); } catch { /* ignore */ }
      if (chosen === 'light' || chosen === 'dark') return; // the student's choice wins
      const t = systemTheme();
      apply(t);
      setTheme(t);
    };
    mq.addEventListener('change', onSystem);
    return () => mq.removeEventListener('change', onSystem);
  }, []);

  const dark = theme === 'dark';
  return (
    <button
      type="button"
      className="theme-toggle"
      role="switch"
      aria-checked={dark}
      aria-label="Dark mode"
      title={dark ? 'Switch to light mode (sun)' : 'Switch to dark mode (midnight blue)'}
      onClick={() => {
        const next: Theme = dark ? 'light' : 'dark';
        apply(next);
        setTheme(next);
        try { localStorage.setItem(KEY, next); } catch { /* the choice just won't persist */ }
      }}
    >
      <span className="theme-track" aria-hidden="true">
        <svg className="ico sun" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.2" fill="currentColor" /><g stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 2.5v2.4M12 19.1v2.4M2.5 12h2.4M19.1 12h2.4M5.3 5.3l1.7 1.7M17 17l1.7 1.7M5.3 18.7 7 17M17 7l1.7-1.7" /></g></svg>
        <svg className="ico moon" viewBox="0 0 24 24"><path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5a8.5 8.5 0 1 0 10.7 10.7Z" fill="currentColor" /></svg>
        <span className="theme-knob" />
      </span>
    </button>
  );
}

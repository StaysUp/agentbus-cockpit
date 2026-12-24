// The cockpit's pages, each at its own address: the cockpit at /, the apps
// at /apps, the machines at /machines, the map of every session and what it
// asked at /map, the secrets at /secrets, and the settings at /settings, each
// settings tab at its own hash (/settings#keys). A page is the path, so Back,
// reload and a bookmark all work; vite serves index.html for each. The old
// addresses /runners and /settings#machines open /machines.
import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';

export type Page = 'cockpit' | 'apps' | 'machines' | 'secrets' | 'settings' | 'map';

export const PAGE_PATHS: Record<Page, string> = {
  cockpit: '/',
  apps: '/apps',
  machines: '/machines',
  secrets: '/secrets',
  settings: '/settings',
  map: '/map',
};

// The Settings tabs, in order; each is its own address, /settings#<tab>.
export const SETTINGS_TABS = ['agents', 'limits', 'context', 'sandbox', 'advanced'] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

// tabOf is the Settings tab a hash names; none, or a name not known, is
// the first tab, Agents.
export function tabOf(hash: string): SettingsTab {
  const t = hash.replace(/^#/, '');
  return (SETTINGS_TABS as readonly string[]).includes(t) ? (t as SettingsTab) : SETTINGS_TABS[0];
}

// pageOf is the page at path; any other path is the cockpit. /runners, the
// Runners page before Machines, is Machines.
export function pageOf(path: string): Page {
  const p = path.replace(/\/+$/, '');
  if (p === '/apps') return 'apps';
  if (p === '/machines' || p === '/runners') return 'machines';
  if (p === '/secrets') return 'secrets';
  if (p === '/settings') return 'settings';
  if (p === '/map') return 'map';
  return 'cockpit';
}

// An old link, /runners or /settings#machines (Machines was a Settings tab):
// its address becomes /machines, in place. /settings#keys (Keys was a
// Settings tab) becomes /secrets.
function movedMachines(): void {
  const p = window.location.pathname.replace(/\/+$/, '');
  if (p === '/runners' || (p === '/settings' && window.location.hash === '#machines')) {
    window.history.replaceState(null, '', '/machines');
  } else if (p === '/settings' && window.location.hash === '#keys') {
    window.history.replaceState(null, '', '/secrets');
  }
}

// A page with work not yet saved holds a move away: while it has set a
// guard, the guard gets each move and makes it, or not, once the person has
// answered. One guard at a time.
type LeaveGuard = (leave: () => void) => void;
let guard: LeaveGuard | null = null;
const hashListeners = new Set<(hash: string) => void>();

export function setLeaveGuard(g: LeaveGuard | null): void {
  guard = g;
}

// Keep the current page's hash in sync with in-place tab switches so a held
// Back restores the exact tab address instead of dropping its hash.
export function replacePageHash(hash: string): void {
  for (const fn of hashListeners) fn(hash);
  if (window.location.hash !== hash) window.history.replaceState(null, '', `${window.location.pathname}${hash}`);
}

// usePage is the page on screen and a way to go to another, which adds an
// entry to the browser's history. A move the leave guard holds does not
// happen until the guard makes it; Back is undone until then.
export function usePage(): [Page, (to: Page, hash?: string) => void] {
  const [page, setPage] = useState<Page>(() => {
    movedMachines();
    return pageOf(window.location.pathname);
  });
  const shown = useRef(page);
  shown.current = page;
  const heldHash = useRef(window.location.hash);
  useEffect(() => {
    const onSetHash = (hash: string) => {
      heldHash.current = hash;
    };
    hashListeners.add(onSetHash);
    // Set while a held Back is let go: the browser goes back once more, to
    // where Back went, and that move needs no asking.
    let leaving = false;
    const onPop = () => {
      movedMachines();
      const to = pageOf(window.location.pathname);
      if (leaving) {
        leaving = false;
        heldHash.current = window.location.hash;
        setPage(to);
        return;
      }
      if (to !== shown.current && guard) {
        // The page stays: its address goes back on, as one entry after the
        // one Back went to. Leaving goes back over it, adding none.
        window.history.pushState(null, '', PAGE_PATHS[shown.current] + heldHash.current);
        guard(() => {
          leaving = true;
          window.history.back();
        });
        return;
      }
      heldHash.current = window.location.hash;
      setPage(to);
    };
    window.addEventListener('popstate', onPop);
    return () => {
      hashListeners.delete(onSetHash);
      window.removeEventListener('popstate', onPop);
    };
  }, []);
  // hash, such as '#keys', opens a Settings tab; a page already on
  // screen hears it as a hashchange.
  const go = useCallback((to: Page, hash?: string) => {
    // The old Settings tab for the machines is the Machines page.
    if (to === 'settings' && hash === '#machines') {
      to = 'machines';
      hash = undefined;
    } else if (to === 'settings' && hash === '#keys') {
      to = 'secrets';
      hash = undefined;
    }
    const move = () => {
      const path = PAGE_PATHS[to];
      const nextHash = hash ?? (to === shown.current ? window.location.hash : '');
      const url = path + (hash ?? '');
      heldHash.current = nextHash;
      if (window.location.pathname !== path || (hash !== undefined && window.location.hash !== hash)) {
        window.history.pushState(null, '', url);
        if (to === shown.current) window.dispatchEvent(new HashChangeEvent('hashchange'));
      }
      setPage(to);
    };
    if (to !== shown.current && guard) guard(move);
    else move();
  }, []);
  return [page, go];
}

// follow is a link's click as a move within the cockpit. A click with a
// modifier key, or not the main button, is left to the browser (a new tab).
export function follow(go: () => void) {
  return (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    go();
  };
}

// The cockpit's pages, each at its own address: the cockpit at /, one page per
// kind (/agents, /apps, /machines, /keys, /models, /integrations, /packages),
// the map of every session and what it asked at /map, and the settings at
// /settings, each settings tab at its own hash (/settings#limits). A page is
// the path, so Back, reload and a bookmark all work; vite serves index.html
// for each.
import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';

export const PAGE_PATHS = {
  cockpit: '/',
  agents: '/agents',
  apps: '/apps',
  machines: '/machines',
  keys: '/keys',
  models: '/models',
  integrations: '/integrations',
  packages: '/packages',
  settings: '/settings',
  map: '/map',
} as const;

export type Page = keyof typeof PAGE_PATHS;

// Where the foot nav goes: a page the source does not have is left out.
export type Nav = Partial<Record<Page, () => void>>;

// The menu's panels, in order. One that holds related kinds has a tab for each,
// and each tab keeps its own address.
export const PANELS: { label: string; tabs: [Page, string][] }[] = [
  { label: 'Cockpit', tabs: [['cockpit', 'Cockpit']] },
  { label: 'Agents', tabs: [['agents', 'Agents']] },
  { label: 'Keys', tabs: [['keys', 'API keys'], ['models', 'Models'], ['integrations', 'Integrations']] },
  { label: 'Packages', tabs: [['packages', 'Packages'], ['apps', 'Apps']] },
  { label: 'Machines', tabs: [['machines', 'Machines']] },
  { label: 'Settings', tabs: [['settings', 'Settings']] },
];
export const panelOf = (page: Page) => PANELS.find((p) => p.tabs.some(([t]) => t === page));

// The Settings tabs, in order; each is its own address, /settings#<tab>.
export const SETTINGS_TABS = ['apply', 'limits', 'context', 'sandbox', 'advanced'] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

// tabOf is the Settings tab a hash names; none, or a name not known, is
// the first tab.
export function tabOf(hash: string): SettingsTab {
  const t = hash.replace(/^#/, '');
  return (SETTINGS_TABS as readonly string[]).includes(t) ? (t as SettingsTab) : SETTINGS_TABS[0];
}

// pageOf is the page at path; any other path is the cockpit.
export function pageOf(path: string): Page {
  const p = path.replace(/\/+$/, '');
  return (Object.keys(PAGE_PATHS) as Page[]).find((k) => PAGE_PATHS[k] === p) ?? 'cockpit';
}

// A page with work not yet saved holds a move away: while it has set a
// guard, the guard gets each move and makes it, or not, once the person has
// answered. One guard at a time.
type LeaveGuard = (leave: () => void) => void;
let guard: LeaveGuard | null = null;

export function setLeaveGuard(g: LeaveGuard | null): void {
  guard = g;
}

// usePage is the page on screen and a way to go to another, which adds an
// entry to the browser's history. A move the leave guard holds does not
// happen until the guard makes it; Back is undone until then.
export function usePage(): [Page, (to: Page, hash?: string) => void] {
  const [page, setPage] = useState<Page>(() => pageOf(window.location.pathname));
  const shown = useRef(page);
  shown.current = page;
  useEffect(() => {
    // Set while a held Back is let go: the browser goes back once more, to
    // where Back went, and that move needs no asking.
    let leaving = false;
    const onPop = () => {
      const to = pageOf(window.location.pathname);
      if (leaving) {
        leaving = false;
        setPage(to);
        return;
      }
      if (to !== shown.current && guard) {
        // The page stays: its address goes back on, as one entry after the
        // one Back went to. Leaving goes back over it, adding none.
        window.history.pushState(null, '', PAGE_PATHS[shown.current]);
        guard(() => {
          leaving = true;
          window.history.back();
        });
        return;
      }
      setPage(to);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  // hash, such as '#limits', opens a Settings tab; a page already on
  // screen hears it as a hashchange.
  const go = useCallback((to: Page, hash?: string) => {
    const move = () => {
      const path = PAGE_PATHS[to];
      const url = path + (hash ?? '');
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

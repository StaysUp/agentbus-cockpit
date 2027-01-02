// The cockpit's pages, each at its own address: the cockpit at /, one page per
// kind (/agents, /automations, /tools, /machines, /keys, /models, /tokens, /integrations, /packages),
// and the map of every session and what it asked at /map. A key's own address is /keys#<its id>. A page is the
// path, so Back, reload and a bookmark all work; vite serves index.html
// for each.
import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';

export const PAGE_PATHS = {
  cockpit: '/',
  agents: '/agents',
  automations: '/automations',
  apps: '/tools',
  machines: '/machines',
  keys: '/keys',
  models: '/models',
  integrations: '/integrations',
  tokens: '/tokens',
  packages: '/packages',
  map: '/map',
} as const;

export type Page = keyof typeof PAGE_PATHS;

// A place in the menu: a page, or a sub-panel of one at its own hash.
export type Place = Page | 'packages#automations' | 'packages#tools' | 'packages#integrations';
export const hrefOf = (at: Place) => {
  const [page, hash] = at.split('#') as [Page, string?];
  return PAGE_PATHS[page] + (hash ? `#${hash}` : '');
};

// Where the foot nav and the sub-panels go: a place the source does not have
// is left out.
export type Nav = Partial<Record<Place, () => void>>;

// The menu's panels, in order. One that holds related kinds has a sub-panel for
// each, in the left column, and each keeps its own address. Machines
// holds its own. Library is what is installed; Packages is what can be.
export const PANELS: { label: string; subs: [Place, string][] }[] = [
  { label: 'Cockpit', subs: [['cockpit', 'Cockpit']] },
  { label: 'Keys', subs: [['keys', 'API keys'], ['models', 'Models'], ['tokens', 'Tokens']] },
  { label: 'Library', subs: [['agents', 'Agents'], ['automations', 'Automations'], ['apps', 'Tools'], ['integrations', 'Integrations']] },
  { label: 'Packages', subs: [['packages', 'Agents'], ['packages#automations', 'Automations'], ['packages#tools', 'Tools'], ['packages#integrations', 'Integrations']] },
  { label: 'Machines', subs: [['machines', 'Machines']] },
];
export const panelOf = (at: Place) => PANELS.find((p) => p.subs.some(([s]) => s === at));

// useHash is the address's hash, and a way to change it in place.
export function useHash(): [string, (hash: string) => void] {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const onHash = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onHash);
    window.addEventListener('popstate', onHash);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('popstate', onHash);
    };
  }, []);
  const set = (to: string) => {
    setHash(to);
    if (window.location.hash !== to) window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${to}`);
  };
  return [hash, set];
}

// pageOf is the page at path; any other path is the cockpit. /apps is where an
// old bookmark has the tools.
export function pageOf(path: string): Page {
  const p = path.replace(/\/+$/, '').replace(/^\/apps$/, PAGE_PATHS.apps);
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
  // hash, such as '#key_…', names one thing on the page; a page already on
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

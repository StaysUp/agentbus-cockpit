// @vitest-environment jsdom
// One id per machine (0.7.1): routes, replies and runner.* events name a
// machine by its con_ id, and a run_ id in a path answers 404. Each runner
// row carries the machine id as both id and machine.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LiveDataSource } from '../data/LiveDataSource';
import { RunnerInfo } from '../types';
import { factsOf, MachinesView, render, unmountAll } from './helpers';

const BASE = 'http://cockpit.test';
const now = () => new Date().toISOString();

// A runner row as GET /api/v0/runners answers it from 0.7.1.
const runner = (id: string, name: string, online: boolean): RunnerInfo => ({
  id,
  machine: id,
  name,
  role: 'runner',
  online,
  last_seen: now(),
  enrolled: now(),
  capacity: 4,
  labels: [],
  harnesses: [],
  folders: [],
});
const BOX = runner('con_0123456789abcdef', 'box', false);
const MAC = runner('con_fedcba9876543210', 'mac', true);

afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
});

describe('a runner is named by its machine id', () => {
  it('the detail shows the one id once, as Machine', async () => {
    const r = await render(<MachinesView runners={[MAC]} error={null} />);
    const side = r.container.querySelector('.pg-side')!;
    const keys = [...factsOf(side).keys()];
    expect(keys).toContain('Machine');
    expect(keys).not.toContain('Id');
    expect(side.querySelectorAll('code').length).toBe([...side.querySelectorAll('code')].filter((c) => c.textContent === MAC.id).length);
  });

  it('every runner route takes the id the list gives, con_', async () => {
    const paths: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        const u = new URL(input);
        paths.push(`${init?.method ?? 'GET'} ${u.pathname}`);
        if (u.pathname === '/api/v0/runners') return new Response(JSON.stringify({ runners: [BOX], pending: [], delegated: {}, record: null }));
        if (u.pathname.endsWith('/remove')) return new Response(null, { status: 204 });
        return new Response(JSON.stringify(BOX));
      })
    );
    const s = new LiveDataSource({ baseUrl: BASE, token: 't' });
    const got = await s.readRunners!();
    const id = got!.runners[0].id;
    await s.setTurnsAtOnce!(id, 3);
    await s.removeRunner!(id);
    expect(paths).toEqual([
      'GET /api/v0/runners',
      `PUT /api/v0/runners/${BOX.id}/turns-at-once`,
      `POST /api/v0/runners/${BOX.id}/remove`,
    ]);
  });
});

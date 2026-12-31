import { describe, expect, it } from 'vitest';
import { pairModelCalls, pairToolCalls, turnDetail } from '../data/turns';
import type { CockpitEvent } from '../types';

function event(id: string, kind: string, fields: Partial<CockpitEvent> = {}): CockpitEvent {
  return { id, kind, time: '2026-12-31T12:00:00Z', session: 's', ...fields };
}

// Count result-key reads rather than timing the test on the machine's clock.
// Every result has an id, as current AgentBus records do. Reverse the order of
// the results to exercise matching by id, not by position.
describe('pairing a long turn', () => {
  it('indexes replies and tool results once instead of searching them for every call', () => {
    const count = 512;
    let modelReads = 0;
    let toolReads = 0;
    const requests: CockpitEvent[] = [];
    const results: CockpitEvent[] = [];
    for (let n = 0; n < count; n++) {
      requests.push(event(`mr${n}`, 'model.requested', { exchange: `x${n}` }));
      requests.push(event(`tr${n}`, 'tool.requested', { tool_id: `t${n}` }));
      results.push({ ...event(`ma${n}`, 'model.responded'), get exchange() { modelReads++; return `x${n}`; } });
      results.push({ ...event(`ta${n}`, 'tool.completed'), get tool_id() { toolReads++; return `t${n}`; } });
    }
    const detail = turnDetail([...requests, ...results.reverse()]);
    expect(detail.modelCalls.map((p) => p.responded?.id)).toEqual(Array.from({ length: count }, (_, n) => `ma${n}`));
    expect(detail.toolCalls.map((p) => p.completed?.id)).toEqual(Array.from({ length: count }, (_, n) => `ta${n}`));
    expect(modelReads).toBeLessThanOrEqual(count * 3);
    expect(toolReads).toBeLessThanOrEqual(count * 3);
  });

  it('keeps duplicate ids FIFO, even when a result precedes its request, and leaves unmatched ids pending', () => {
    const first = event('a', 'model.responded', { exchange: 'x' });
    const second = event('b', 'model.responded', { exchange: 'x' });
    const model = [first, event('r1', 'model.requested', { exchange: 'x' }), event('r2', 'model.requested', { exchange: 'x' }), second, event('r3', 'model.requested', { exchange: 'x' }), event('r4', 'model.requested', { exchange: 'other' })];
    expect(pairModelCalls(model).map((p) => p.responded)).toEqual([first, second, undefined, undefined]);
    const a = event('a', 'tool.completed', { tool_id: 't' });
    const b = event('b', 'tool.completed', { tool_id: 't' });
    const calls = [event('r1', 'tool.requested', { tool_id: 't' }), event('r2', 'tool.requested', { tool_id: 't' }), event('r3', 'tool.requested', { tool_id: 't' }), event('r4', 'tool.requested', { tool_id: 'other' })];
    expect(pairToolCalls(calls, [a, ...calls, b]).map((p) => p.completed)).toEqual([a, b, undefined, undefined]);
  });

  it('keeps the next unused id-less reply after the request for old records', () => {
    const before = event('before', 'model.responded');
    const keyed = event('keyed', 'model.responded', { exchange: 'x' });
    const legacy = event('legacy', 'model.responded');
    const requests = [event('r1', 'model.requested'), event('r2', 'model.requested', { exchange: 'x' }), event('r3', 'model.requested')];
    expect(pairModelCalls([before, ...requests, keyed, legacy]).map((p) => p.responded)).toEqual([legacy, keyed, undefined]);
    const a = event('before', 'tool.completed');
    const b = event('keyed', 'tool.completed', { tool_id: 't' });
    const c = event('legacy', 'tool.completed');
    const calls = [event('r1', 'tool.requested'), event('r2', 'tool.requested', { tool_id: 't' }), event('r3', 'tool.requested')];
    expect(pairToolCalls(calls, [a, ...calls, b, c]).map((p) => p.completed)).toEqual([c, b, undefined]);
  });
});

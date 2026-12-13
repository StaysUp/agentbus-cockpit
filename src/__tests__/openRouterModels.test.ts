// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { ALL_MODELS_GROUP, filterModelRows, modelMatches, orderModels, SUGGESTED_GROUP } from '../data/openRouterModels';
import type { ModelOption } from '../types';

const flash: ModelOption = { id: 'deepseek/deepseek-v4.1-flash', label: 'DeepSeek: DeepSeek V4.1 Flash' };
const grok: ModelOption = { id: 'x-ai/grok-4.7', label: 'xAI: Grok 4.7' };
const oss: ModelOption = { id: 'openai/gpt-oss-120b', label: 'OpenAI: gpt-oss-120b' };

describe('orderModels', () => {
  const catalogue = [oss, flash, grok];

  it('puts suggested ids first, in harness order, then the rest once', () => {
    const rows = orderModels(catalogue, [flash.id, 'missing/one', flash.id, oss.id]);
    expect(rows.map((r) => r.id)).toEqual([flash.id, 'missing/one', oss.id, grok.id]);
    expect(rows.map((r) => r.group)).toEqual([SUGGESTED_GROUP, SUGGESTED_GROUP, SUGGESTED_GROUP, ALL_MODELS_GROUP]);
    expect(rows.find((r) => r.id === 'missing/one')).toEqual({
      id: 'missing/one',
      title: 'missing/one',
      detail: '',
      group: SUGGESTED_GROUP,
      search: 'missing/one',
    });
    expect(rows.find((r) => r.id === flash.id)?.title).toBe('DeepSeek: DeepSeek V4.1 Flash');
    expect(rows.find((r) => r.id === flash.id)?.detail).toBe(flash.id);
  });

  it('uses the id as the title when the catalogue has no label', () => {
    const rows = orderModels([{ id: 'plain/id' }], ['plain/id']);
    expect(rows[0]).toMatchObject({ title: 'plain/id', detail: '' });
  });
});

describe('modelMatches and filterModelRows', () => {
  it('matches id and label, and filters rows by search text', () => {
    expect(modelMatches(flash, 'DeepSeek')).toBe(true);
    expect(modelMatches(flash, 'deepseek/deepseek')).toBe(true);
    expect(modelMatches(flash, 'grok')).toBe(false);
    const rows = orderModels([flash, grok], []);
    expect(filterModelRows(rows, 'x-ai').map((r) => r.id)).toEqual([grok.id]);
    expect(filterModelRows(rows, '')).toHaveLength(2);
  });
});

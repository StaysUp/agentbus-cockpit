// Ordering and search for the OpenRouter model Combo. The catalogue itself
// comes from AgentBus (GET /api/v0/harnesses/<h>/models?access=openrouter),
// never from a browser call to openrouter.ai.

import type { ModelOption } from '../types';

export const OPENROUTER_EMPTY = 'No models returned. Type a model id.';
export const OPENROUTER_LOAD_ERROR = "OpenRouter's model list could not be loaded. Type a model id.";

export const SUGGESTED_GROUP = 'Suggested';
export const ALL_MODELS_GROUP = 'All models';

// One row the Combo shows: suggested ids first, then the rest of the list.
export interface ModelRow {
  id: string;
  title: string;
  detail: string;
  group: string;
  search: string;
}

function titleOf(m: ModelOption): string {
  const label = m.label?.trim();
  return label || m.id;
}

function searchText(m: ModelOption): string {
  return [titleOf(m), m.id, m.label ?? ''].join('\n');
}

export function modelMatches(m: ModelOption, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return searchText(m).toLowerCase().includes(q);
}

// Suggested ids stay in the harness's order, ahead of the rest of the
// catalogue. An id in both is listed once. A suggested id the catalogue
// does not have is still a row: its id, and no invented label.
export function orderModels(catalogue: readonly ModelOption[], suggested: readonly string[]): ModelRow[] {
  const byId = new Map(catalogue.map((m) => [m.id, m]));
  const seen = new Set<string>();
  const out: ModelRow[] = [];
  for (const id of suggested) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const model = byId.get(id);
    if (model) {
      const title = titleOf(model);
      out.push({ id, title, detail: title === id ? '' : id, group: SUGGESTED_GROUP, search: searchText(model) });
    } else {
      out.push({ id, title: id, detail: '', group: SUGGESTED_GROUP, search: id });
    }
  }
  for (const model of catalogue) {
    if (seen.has(model.id)) continue;
    seen.add(model.id);
    const title = titleOf(model);
    out.push({
      id: model.id,
      title,
      detail: title === model.id ? '' : model.id,
      group: ALL_MODELS_GROUP,
      search: searchText(model),
    });
  }
  return out;
}

export function filterModelRows(rows: readonly ModelRow[], query: string): ModelRow[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...rows];
  return rows.filter((r) => r.search.toLowerCase().includes(q) || r.id.toLowerCase().includes(q) || r.title.toLowerCase().includes(q));
}

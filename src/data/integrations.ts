// Integrations (/api/v0/integrations): another service agents reach through
// AgentBus, such as GitHub, with a secret AgentBus adds to each call. The
// cockpit adds one from its package (PackagesView), lists them, and removes
// one. Its token is set after, as the secret integration/<name>. The types
// are the parts of the service's replies it shows.

// tool:read, tool:send or tool:delete.
export interface IntegrationTool {
  name: string;
  kind: string;
  // Absent: the service has not listed the tool, and agents do not get it.
  inputs?: Record<string, unknown>;
}

export interface Integration {
  name: string;
  title?: string;
  // The secret's name, never its value. Absent when its service takes none.
  secret?: string;
  mcp?: { endpoint: string; tools: IntegrationTool[] };
  http?: { endpoint: string; paths: { name: string; method: string; match: string; kind: string }[] };
  // With a git form: the path its repositories are served at.
  remote?: string;
  from?: { package: string; version: number };
  added: string;
  // Whether its calls can go, and why not, in the service's words.
  ready: boolean;
  why?: string;
}

// The integration a token's save was for (PUT /api/v0/secrets, its
// integration field).
export interface SavedFor {
  name: string;
  title?: string;
  // Each host the token goes to.
  hosts?: string[];
  // Tools its server sent with a credential in them, which are not kept.
  refused?: string[];
  ready: boolean;
  why?: string;
}

export interface IntegrationsApi {
  list: () => Promise<Integration[]>;
  // From a package, by its name alone.
  add: (pkg: string) => Promise<Integration>;
  remove: (name: string) => Promise<void>;
}

// One request to the service: its JSON, or an error with the API's words and
// its status. An error with no status is a request that got no answer.
export type Ask = (method: string, path: string, body?: unknown) => Promise<unknown>;

const LIST = '/api/v0/integrations';

// Whether the service adds integrations from a package's name alone, says
// whether each is ready, and lists what a package needs (0.7.3), by its
// OpenAPI description.
export function hasIntegrations(openapi: unknown): boolean {
  const d = openapi as {
    paths?: Record<string, Record<string, unknown>>;
    components?: { schemas?: Record<string, { properties?: Record<string, unknown> }> };
  } | null;
  const props = (name: string) => d?.components?.schemas?.[name]?.properties;
  const body = props('IntegrationRequest');
  return !!(
    d?.paths?.[LIST]?.get &&
    d.paths[LIST].post &&
    d.paths[`${LIST}/{id}`]?.delete &&
    props('IntegrationView')?.ready &&
    props('PackageFacts')?.needs &&
    body?.from &&
    !body.with
  );
}

export function integrationsApi(ask: Ask): IntegrationsApi {
  return {
    list: async () => ((await ask('GET', LIST)) as { integrations?: Integration[] }).integrations ?? [],
    add: async (pkg) => (await ask('POST', LIST, { from: { package: pkg } })) as Integration,
    remove: async (name) => {
      await ask('DELETE', `${LIST}/${encodeURIComponent(name)}`);
    },
  };
}

// The tools agents get, and those the service did not list. None is missing
// before the service was asked: then it has listed none.
export function toolsOf(i: Integration): { served: IntegrationTool[]; missing: string[] } {
  const all = i.mcp?.tools ?? [];
  const served = all.filter((t) => t.inputs);
  return { served, missing: served.length ? all.filter((t) => !t.inputs).map((t) => t.name) : [] };
}

export const opensPullRequests = (i: Integration) => toolsOf(i).served.some((t) => t.name === 'create_pull_request');

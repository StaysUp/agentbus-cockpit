import { DataSource, Harness, ProviderInfo, ProviderPut } from '../types';

// The custom OpenAI-compatible providers the service keeps (GET
// /api/v0/providers): null when it keeps none (404), as an older service
// answers.
export interface ProvidersApi {
  list: () => Promise<ProviderInfo[] | null>;
  // Add or replace one by name (PUT /api/v0/providers/{name}); the routes
  // carry no ETag, so there is no version. The models are the person's own
  // ids and the secret the key, each optional. A refusal throws the API's
  // words.
  put: (name: string, f: ProviderPut) => Promise<ProviderInfo>;
  // Forget one and its key (DELETE /api/v0/providers/{name}). A refusal
  // throws the API's words.
  remove: (name: string) => Promise<void>;
  // The models the service has fetched for a provider, as suggestions for the
  // Model field. Absent when the source cannot read model lists. A refusal
  // leaves the field with no suggestions.
  models?: (name: string) => Promise<string[]>;
  // Read a provider's models straight from its own base URL (<url>/v1/models),
  // for a URL the person is typing. key, when given, is sent as a bearer token.
  // Absent when the source cannot.
  getProviderModels?: (url: string, key?: string) => Promise<string[]>;
}

// The name a provider takes, as the service checks it (credentials.NamePart):
// small letters, digits, - and _, 1 to 64 characters.
export const PROVIDER_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
// Its base URL: http or https with something after it. The service checks the
// rest of it (a host), and its refusal shows here in its own words.
export const PROVIDER_URL = /^https?:\/\/\S+$/;

// The providers API, when the source has the providers methods. The fetched
// models of a provider come from the models route of the harness that offers
// its access kind, read through the same AgentBus API as the agent form's
// model list.
export function providersApiOf(d: DataSource): ProvidersApi | undefined {
  if (!d.listProviders || !d.putProvider || !d.removeProvider) return undefined;
  const models =
    d.getHarnesses && d.getModels
      ? async (name: string) => {
          const hs = await d.getHarnesses!();
          const h = hs.find((x) => (x.access ?? []).some((a) => a.kind === name && !a.disabled));
          if (!h) return [];
          const list = await d.getModels!(h.name, name);
          return list.models.map((m) => m.id);
        }
      : undefined;
  return {
    list: () => d.listProviders!(),
    put: (name, f) => d.putProvider!(name, f),
    remove: (name) => d.removeProvider!(name),
    ...(models ? { models } : {}),
    ...(d.getProviderModels ? { getProviderModels: d.getProviderModels } : {}),
  };
}

// withProviders adds each custom provider as an access option on the OpenCode
// harness that does not already offer that kind, so an agent can pick it and
// may name any model id.
export function withProviders(hs: Harness[], providers: ProviderInfo[] | null): Harness[] {
  if (!providers?.length) return hs;
  return hs.map((h) => {
    if (h.name !== 'opencode') return h;
    const existing = h.access ?? [];
    const existingKinds = new Set(existing.map((a) => a.kind));
    const custom = providers
      .filter((p) => !existingKinds.has(p.name))
      .map((p) => ({
        kind: p.name,
        label: p.label,
        models: p.models ?? [],
        any_model: true,
        disabled: false,
      }));
    return custom.length ? { ...h, access: [...existing, ...custom] } : h;
  });
}

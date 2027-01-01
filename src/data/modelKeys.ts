// The vendors whose model keys AgentBus keeps, each as the secret
// model/<vendor>: its label, and the harness whose agents on an API key use it.
export const MODEL_KEYS: Record<string, { label: string; placeholder: string; harness?: string }> = {
  anthropic: { label: 'Anthropic API key', placeholder: 'sk-ant-…', harness: 'claude' },
  openai: { label: 'OpenAI API key', placeholder: 'sk-…', harness: 'codex' },
  gemini: { label: 'Gemini API key', placeholder: 'AIza…', harness: 'agy' },
  openrouter: { label: 'OpenRouter key', placeholder: 'sk-or-…' },
  xai: { label: 'xAI API key', placeholder: 'xai-…', harness: 'opencode' },
};

// modelSecret is the secret a model key is kept as.
export const modelSecret = (vendor: string) => `model/${vendor}`;

// modelKeyLabel is a vendor's key by its name on screen.
export const modelKeyLabel = (vendor: string) => MODEL_KEYS[vendor]?.label ?? `${vendor} API key`;

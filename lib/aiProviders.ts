export interface ProviderOption {
  id: string;
  name: string;
  placeholder: string;
  /** Local servers that don't need an API key. */
  keyless?: boolean;
  defaultBaseUrl?: string;
  models: string[];
}

export const PROVIDERS: ProviderOption[] = [
  {
    id: "openai",
    name: "OpenAI",
    placeholder: "sk-...",
    models: ["gpt-4.1", "gpt-4.1-mini", "gpt-4o", "gpt-4o-mini", "o3-mini"],
  },
  {
    id: "anthropic",
    name: "Anthropic",
    placeholder: "sk-ant-...",
    models: ["claude-sonnet-4-5", "claude-opus-4-5", "claude-haiku-4-5"],
  },
  {
    id: "groq",
    name: "Groq",
    placeholder: "gsk_...",
    models: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant", "qwen/qwen3-32b"],
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    placeholder: "sk-or-...",
    models: [
      "openai/gpt-4o",
      "openai/gpt-4o-mini",
      "anthropic/claude-sonnet-4.5",
      "google/gemini-2.5-pro",
      "google/gemini-2.5-flash",
      "deepseek/deepseek-chat-v3-0324",
      "meta-llama/llama-3.3-70b-instruct",
    ],
  },
  {
    id: "gemini",
    name: "Gemini",
    placeholder: "AIza...",
    models: ["gemini-2.5-pro", "gemini-2.5-flash", "gemini-2.0-flash"],
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    placeholder: "sk-...",
    models: ["deepseek-chat", "deepseek-reasoner"],
  },
  {
    id: "ollama",
    name: "Ollama (local)",
    placeholder: "Not required",
    keyless: true,
    defaultBaseUrl: "http://localhost:11434",
    models: ["llama3.1", "qwen2.5", "mistral"],
  },
];

export function getProvider(id: string): ProviderOption | undefined {
  return PROVIDERS.find((p) => p.id === id);
}

export function getProviderName(id: string): string {
  return getProvider(id)?.name ?? id;
}

export function isKeylessProvider(id: string): boolean {
  return getProvider(id)?.keyless ?? ["ollama", "lmstudio"].includes(id);
}

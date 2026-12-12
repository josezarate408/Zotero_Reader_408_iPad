/**
 * The AI services Annotator can use for Explain, Define and Quiz me, and how
 * a request to each is built and its reply read. No imports, so unit tests
 * can load it directly.
 */

export type ProviderId =
  | "deepseek"
  | "openai"
  | "anthropic"
  | "gemini"
  | "openrouter"
  | "custom";

export type Provider = {
  id: ProviderId;
  /** Short name used in messages ("DeepSeek rejected the API key"). */
  name: string;
  /** Name in the settings menu. */
  label: string;
  /** Request address; empty for a custom server (the user gives it). */
  endpoint: string;
  /** Suggested model, filled in until the user types another. */
  defaultModel: string;
  /** "openai": the chat-completions format most services share. */
  format: "openai" | "anthropic";
  /** A server on the user's own computer may need no key. */
  keyOptional?: boolean;
  /** Whether to ask for a JSON-only reply (the prompts ask for JSON anyway). */
  jsonMode: boolean;
};

export const PROVIDERS: Provider[] = [
  {
    id: "deepseek",
    name: "DeepSeek",
    label: "DeepSeek",
    endpoint: "https://api.deepseek.com/chat/completions",
    defaultModel: "deepseek-flash",
    format: "openai",
    jsonMode: true,
  },
  {
    id: "openai",
    name: "OpenAI",
    label: "OpenAI (ChatGPT models)",
    endpoint: "https://api.openai.com/v1/chat/completions",
    defaultModel: "gpt-5-mini",
    format: "openai",
    jsonMode: true,
  },
  {
    id: "anthropic",
    name: "Claude",
    label: "Claude (Anthropic)",
    endpoint: "https://api.anthropic.com/v1/messages",
    defaultModel: "claude-opus-5-5",
    format: "anthropic",
    jsonMode: false,
  },
  {
    id: "gemini",
    name: "Gemini",
    label: "Google Gemini",
    endpoint:
      "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    defaultModel: "gemini-2.5-flash",
    format: "openai",
    jsonMode: true,
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    label: "OpenRouter (many models, one key)",
    endpoint: "https://openrouter.ai/api/v1/chat/completions",
    defaultModel: "deepseek/deepseek-chat",
    format: "openai",
    jsonMode: true,
  },
  {
    id: "custom",
    name: "the AI server",
    label: "Custom server (Ollama, LM Studio…)",
    endpoint: "",
    defaultModel: "",
    format: "openai",
    keyOptional: true,
    jsonMode: false,
  },
];

export const DEFAULT_PROVIDER: ProviderId = "deepseek";

export function providerById(id: unknown): Provider {
  return (
    PROVIDERS.find((p) => p.id === id) ??
    PROVIDERS.find((p) => p.id === DEFAULT_PROVIDER)!
  );
}

/**
 * The full request address for a custom server, from what the user typed:
 * "http://localhost:11434/v1" becomes ".../v1/chat/completions". Empty when
 * it is not an http(s) address.
 */
export function customEndpoint(address: string): string {
  const value = address.trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^\s/]+/i.test(value)) return "";
  return /\/chat\/completions$/i.test(value)
    ? value
    : `${value}/chat/completions`;
}

/**
 * Readable text for any failure. Errors thrown inside Zotero's own code
 * (the password manager, for example) come from another window and are not
 * `instanceof Error` here, so their message is read directly.
 */
export function errorText(
  error: unknown,
  fallback = "Something went wrong.",
): string {
  const message =
    typeof error === "string"
      ? error
      : (error as { message?: unknown })?.message;
  return typeof message === "string" && message.trim()
    ? message.trim()
    : fallback;
}

export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

/** Extra room for models that think before answering: their hidden
 * reasoning counts against the same limit as the answer. */
const THINKING_ROOM = 4000;

/** Claude models that take an effort level and a server-side fallback. */
const claudeEffort = (model: string) =>
  /^claude-(opus|sonnet|haiku|fable|mythos)-5/.test(model) ||
  /^claude-opus-4-[5-8]/.test(model);
const claudeFallback = (model: string) =>
  /^claude-(fable-5|opus-5-5|sonnet-5-5)/.test(model);

export function buildRequest(options: {
  provider: Provider;
  endpoint: string;
  model: string;
  apiKey: string;
  messages: ChatMessage[];
  json?: boolean;
  maxTokens: number;
}): { url: string; headers: Record<string, string>; body: unknown } {
  const { provider, model, apiKey, messages, maxTokens } = options;
  const json = !!options.json && provider.jsonMode;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (provider.format === "anthropic") {
    headers["x-api-key"] = apiKey;
    headers["anthropic-version"] = "2023-06-01";
    // This app calls Claude straight from the browser with the reader's own key.
    headers["anthropic-dangerous-direct-browser-access"] = "true";
    const fallback = claudeFallback(model);
    if (fallback) headers["anthropic-beta"] = "server-side-fallback-2026-07-01";
    const system = messages
      .filter((m) => m.role === "system")
      .map((m) => m.content)
      .join("\n\n");
    return {
      url: options.endpoint,
      headers,
      body: {
        model,
        max_tokens: maxTokens + THINKING_ROOM,
        ...(system ? { system } : {}),
        messages: messages
          .filter((m) => m.role !== "system")
          .map((m) => ({ role: m.role, content: m.content })),
        // Short, direct answers: the least thinking the model allows.
        ...(claudeEffort(model) ? { output_config: { effort: "low" } } : {}),
        ...(fallback ? { fallbacks: "default" } : {}),
      },
    };
  }
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const base = {
    model,
    messages,
    stream: false,
    ...(json ? { response_format: { type: "json_object" } } : {}),
  };
  switch (provider.id) {
    case "deepseek":
      return {
        url: options.endpoint,
        headers,
        body: {
          ...base,
          temperature: 0.4,
          max_tokens: maxTokens,
          // deepseek-flash "thinks" by default and can spend the whole limit
          // on hidden reasoning; Annotator asks for direct answers.
          thinking: { type: "disabled" },
        },
      };
    case "openai":
      // Newer OpenAI models reason first and take only the default
      // temperature, so none is sent and the limit has room to spare.
      return {
        url: options.endpoint,
        headers,
        body: { ...base, max_completion_tokens: maxTokens + THINKING_ROOM },
      };
    case "gemini":
      return {
        url: options.endpoint,
        headers,
        body: {
          ...base,
          temperature: 0.4,
          max_tokens: maxTokens + THINKING_ROOM,
        },
      };
    default:
      return {
        url: options.endpoint,
        headers,
        body: { ...base, temperature: 0.4, max_tokens: maxTokens },
      };
  }
}

/** The answer text in a reply, and whether it was cut off or declined. */
export function readReply(
  provider: Provider,
  data: unknown,
): { text: string; cutOff: boolean; refused: boolean } {
  const reply = (data ?? {}) as Record<string, any>;
  if (provider.format === "anthropic") {
    const blocks = Array.isArray(reply.content) ? reply.content : [];
    return {
      text: blocks
        .filter((b: any) => b?.type === "text" && typeof b.text === "string")
        .map((b: any) => b.text)
        .join(""),
      cutOff: reply.stop_reason === "max_tokens",
      refused: reply.stop_reason === "refusal",
    };
  }
  const choice = Array.isArray(reply.choices) ? reply.choices[0] : undefined;
  const content = choice?.message?.content;
  return {
    text: typeof content === "string" ? content : "",
    cutOff: choice?.finish_reason === "length",
    refused: choice?.finish_reason === "content_filter",
  };
}

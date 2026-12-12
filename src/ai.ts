/**
 * The AI service for Explain, Define and Quiz me: the provider, model and
 * key chosen in Settings, called straight from the browser.
 */
import { buildRequest, readReply, type ChatMessage } from "./shared/providers";
import { aiKey, aiModel, aiProvider } from "./store";

export type { ChatMessage };

export class AIError extends Error {}

export function aiReady(): boolean {
  const provider = aiProvider();
  return !!provider.endpoint && !!aiModel() && !!aiKey(provider.id);
}

function statusMessage(status: number, name: string): string {
  if (status === 401 || status === 403)
    return `${name} rejected the API key. Check it in Settings.`;
  if (status === 402)
    return `Your ${name} balance is too low. Top up your ${name} account.`;
  if (status === 404)
    return `${name} does not know that model. Check the model name in Settings.`;
  if (status === 429)
    return `${name} is busy or your usage limit was reached. Try again shortly.`;
  if (status >= 500) return `${name} had a server problem. Try again shortly.`;
  return `${name} answered with an error (${status}).`;
}

export async function chat(
  messages: ChatMessage[],
  options: { json?: boolean; maxTokens: number; signal?: AbortSignal },
): Promise<string> {
  const provider = aiProvider();
  const apiKey = aiKey(provider.id);
  const model = aiModel(provider);
  if (!apiKey)
    throw new AIError(`Add your ${provider.name} API key in Settings first.`);
  const { url, headers, body } = buildRequest({
    provider,
    endpoint: provider.endpoint,
    model,
    apiKey,
    messages,
    json: options.json,
    maxTokens: options.maxTokens,
  });
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: options.signal,
    });
  } catch (error) {
    if ((error as Error)?.name === "AbortError")
      throw new AIError("Request cancelled.");
    throw new AIError(
      `Could not reach ${provider.name}. Check your internet connection. If it keeps failing, ${provider.name} may not accept requests from a web page; try another AI provider in Settings.`,
    );
  }
  if (!response.ok)
    throw new AIError(statusMessage(response.status, provider.name));
  const reply = readReply(provider, await response.json());
  if (reply.refused) throw new AIError(`${provider.name} declined to answer.`);
  if (!reply.text.trim())
    throw new AIError(
      reply.cutOff
        ? "The answer was cut off before it finished. Try again."
        : `${provider.name} returned an empty answer. Try again.`,
    );
  return reply.text;
}

export function parseJSONObject(text: string): Record<string, unknown> {
  const trimmed = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/, "");
  const start = trimmed.indexOf("{"),
    end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      const value = JSON.parse(trimmed.slice(start, end + 1));
      if (value && typeof value === "object" && !Array.isArray(value))
        return value as Record<string, unknown>;
    } catch {
      /* Reported below. */
    }
  }
  throw new AIError(
    "The AI returned an answer in an unexpected format. Try again.",
  );
}

/** A quick request to check the provider, model and key work. */
export async function testAI(): Promise<void> {
  await chat(
    [
      { role: "system", content: "Reply with the single word: ok" },
      { role: "user", content: "Say ok." },
    ],
    { maxTokens: 20 },
  );
}

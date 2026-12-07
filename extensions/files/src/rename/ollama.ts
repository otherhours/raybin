export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export type OllamaChatOptions = {
  host: string;
  model: string;
  messages: ChatMessage[];
  /** Request structured JSON from the model when supported. */
  format?: "json";
  timeoutMs?: number;
  fetchFn?: typeof fetch;
};

export type OllamaChatResult = {
  content: string;
  model: string;
};

/**
 * Call a local Ollama chat endpoint (`POST /api/chat`, non-streaming).
 * Defaults to http://127.0.0.1:11434 — no cloud keys required.
 */
export async function ollamaChat(
  options: OllamaChatOptions,
): Promise<OllamaChatResult> {
  const {
    host,
    model,
    messages,
    format,
    timeoutMs = 120_000,
    fetchFn = globalThis.fetch,
  } = options;

  if (typeof fetchFn !== "function") {
    throw new Error("fetch is not available; use Node 18+ or inject fetchFn");
  }

  const base = host.replace(/\/+$/, "");
  const url = `${base}/api/chat`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchFn(url, {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages,
        stream: false,
        ...(format ? { format } : {}),
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new Error(
        `Ollama ${response.status} from ${url}: ${body.slice(0, 200) || response.statusText}`,
      );
    }

    const data = (await response.json()) as {
      message?: { content?: string };
      model?: string;
      error?: string;
    };

    if (data.error) {
      throw new Error(`Ollama error: ${data.error}`);
    }

    const content = data.message?.content?.trim() ?? "";
    if (!content) {
      throw new Error("Ollama returned an empty response");
    }

    return { content, model: data.model ?? model };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error(`Ollama request timed out after ${timeoutMs}ms (${url})`);
    }
    if (err instanceof TypeError) {
      throw new Error(
        `Cannot reach Ollama at ${base}. Is it running? (ollama serve)`,
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// Minimale Ollama-client: statuscontrole en chat (rapporten vanaf fase 4, chat in fase 6).
// Roep chat() altijd aan via de AI-wachtrij (één AI-taak tegelijk).

export function createOllamaClient({ baseUrl, model, visionModel, numCtx = null, fetchImpl = fetch }) {
  const url = (p) => new URL(p, baseUrl).href;
  let cached = { at: 0, value: null };

  async function getJson(path, timeoutMs = 3000) {
    const res = await fetchImpl(url(path), { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`Ollama ${path}: HTTP ${res.status}`);
    return res.json();
  }

  /** Status met korte cache, zodat /health Ollama niet bij elke aanvraag belast. */
  async function status({ maxAgeMs = 30_000 } = {}) {
    if (cached.value && Date.now() - cached.at < maxAgeMs) return cached.value;
    let value;
    try {
      const [version, tags, ps] = await Promise.all([
        getJson('/api/version'),
        getJson('/api/tags').catch(() => ({ models: [] })),
        getJson('/api/ps').catch(() => ({ models: [] })),
      ]);
      const installed = (tags.models ?? []).map((m) => m.name);
      value = {
        up: true,
        version: version.version,
        model,
        visionModel,
        modelInstalled: installed.some((n) => n === model || n === `${model}:latest`),
        visionModelInstalled: installed.some((n) => n === visionModel || n === `${visionModel}:latest`),
        installed,
        loaded: (ps.models ?? []).map((m) => ({ name: m.name, sizeBytes: m.size, vramBytes: m.size_vram, expiresAt: m.expires_at })),
      };
    } catch (err) {
      value = { up: false, model, visionModel, error: err.message };
    }
    cached = { at: Date.now(), value };
    return value;
  }

  /**
   * Eén chat-antwoord (geen streaming).
   * @param {{ messages: {role:string, content:string}[], format?: object|'json', temperature?: number, maxTokens?: number, signal?: AbortSignal }} p
   * @returns {Promise<{ content: string, durationMs: number, model: string }>}
   */
  async function chat({ messages, format, temperature = 0.2, maxTokens = 600, signal, model: m = model }) {
    const started = Date.now();
    const res = await fetchImpl(url('/api/chat'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: m, messages, stream: false, format, options: { temperature, num_predict: maxTokens, ...(numCtx ? { num_ctx: numCtx } : {}) } }),
      signal,
    });
    if (!res.ok) {
      const body = (await res.text().catch(() => '')).slice(0, 200);
      throw new Error(`Ollama /api/chat: HTTP ${res.status}${body ? ` — ${body}` : ''}`);
    }
    const data = await res.json();
    const content = data?.message?.content;
    if (typeof content !== 'string') throw new Error('Ollama gaf geen tekst terug.');
    return { content, durationMs: Date.now() - started, model: m };
  }

  return { status, chat, model, visionModel };
}

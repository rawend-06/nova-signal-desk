// Minimale Ollama-client. Fase 0: enkel statuscontrole (bereikbaar? welke modellen geladen?).
// Rapporten en chat volgen in fase 4/6 — altijd via de AI-wachtrij.

export function createOllamaClient({ baseUrl, model, visionModel, fetchImpl = fetch }) {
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

  return { status };
}

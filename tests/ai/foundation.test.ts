import test from "node:test";
import assert from "node:assert/strict";
import {
  createEnvToggleStore,
  createLlmProviderFromEnv,
  createMemoryToggleStore,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_TIMEOUT_MS,
  DisabledLlmProvider,
  GeminiLlmProvider,
  GroqLlmProvider,
  loadAiConfig,
  MAX_PROMPT_CHARS,
  MAX_TIMEOUT_MS,
  MIN_TIMEOUT_MS,
  sanitizeModelName,
} from "../../lib/ai/index";

test("loadAiConfig defaults to fail-closed when no API keys are provided", () => {
  const cfg = loadAiConfig({});
  assert.equal(cfg.provider, "none");
  assert.equal(cfg.apiKey, null);
  assert.equal(cfg.timeoutMs, DEFAULT_TIMEOUT_MS);
});

test("loadAiConfig sanitizes unsafe model names and clamps timeouts", () => {
  const cfg = loadAiConfig({
    GEMINI_API_KEY: "test-gemini-value",
    GEMINI_MODEL: "../evil?key=leak",
    AI_TIMEOUT_MS: "999999",
  });
  assert.equal(cfg.provider, "gemini");
  assert.equal(cfg.model, DEFAULT_GEMINI_MODEL);
  assert.equal(cfg.timeoutMs, MAX_TIMEOUT_MS);

  const lowTimeout = loadAiConfig({ AI_TIMEOUT_MS: "10" });
  assert.equal(lowTimeout.timeoutMs, MIN_TIMEOUT_MS);
  assert.equal(sanitizeModelName("gemini-2.5-flash"), "gemini-2.5-flash");
  assert.equal(sanitizeModelName("bad/model"), null);
});

test("toggle stores default to false and respect global kill-switch", async () => {
  const emptyStore = createEnvToggleStore({});
  assert.equal(await emptyStore.isEnabled("A01"), false);
  assert.equal(await emptyStore.isEnabled("A02"), false);

  const envStore = createEnvToggleStore({
    AI_A01_ENABLED: "true",
    AI_A04_ENABLED: "1",
  });
  assert.equal(await envStore.isEnabled("A01"), true);
  assert.equal(await envStore.isEnabled("A02"), false);
  assert.equal(await envStore.isEnabled("A04"), true);

  const killedStore = createEnvToggleStore({
    AI_ALL_ENABLED: "false",
    AI_A01_ENABLED: "true",
  });
  assert.equal(await killedStore.isEnabled("A01"), false);

  const memStore = createMemoryToggleStore({ A03: true });
  assert.equal(await memStore.isEnabled("A03"), true);
  assert.equal(await memStore.isEnabled("A01"), false);
});

test("DisabledLlmProvider returns ai_disabled when env has no key", async () => {
  const provider = createLlmProviderFromEnv({});
  assert.ok(provider instanceof DisabledLlmProvider);
  assert.equal(provider.isAvailable(), false);
  const res = await provider.generate({
    systemPrompt: "sys",
    userPrompt: "halo",
  });
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.code, "ai_disabled");
});

test("GeminiLlmProvider sends API key strictly in header and parses text", async () => {
  let seenUrl = "";
  let seenHeaderKey: string | null = null;

  const fakeFetch: typeof fetch = async (input, init) => {
    seenUrl = String(input);
    const headers = new Headers(init?.headers);
    seenHeaderKey = headers.get("x-goog-api-key");
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: "Jawaban bersitasi." }] } }],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  const provider = new GeminiLlmProvider({
    apiKey: "dummy-header-token",
    model: "gemini-2.5-flash-lite",
    timeoutMs: 5000,
    fetchImpl: fakeFetch,
  });

  const res = await provider.generate({
    systemPrompt: "Jawab berdasarkan SOP.",
    userPrompt: "Apa saja syaratnya?",
  });

  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.text, "Jawaban bersitasi.");
  assert.ok(seenUrl.startsWith("https://generativelanguage.googleapis.com/"));
  assert.equal(seenUrl.includes("dummy-header-token"), false);
  assert.equal(seenUrl.includes("key="), false);
  assert.equal(seenHeaderKey, "dummy-header-token");
});

test("GroqLlmProvider handles rate limits, timeouts, and oversized input safely", async () => {
  const rateLimitFetch: typeof fetch = async () =>
    new Response("too many requests", { status: 429 });

  const provider = new GroqLlmProvider({
    apiKey: "dummy-groq-token",
    model: "llama-3.1-8b-instant",
    timeoutMs: 5000,
    fetchImpl: rateLimitFetch,
  });

  const oversized = await provider.generate({
    systemPrompt: "sys",
    userPrompt: "a".repeat(MAX_PROMPT_CHARS + 1),
  });
  assert.equal(oversized.ok, false);
  if (!oversized.ok) assert.equal(oversized.code, "invalid_input");

  const limited = await provider.generate({
    systemPrompt: "sys",
    userPrompt: "uji rate limit",
  });
  assert.equal(limited.ok, false);
  if (!limited.ok) assert.equal(limited.code, "rate_limited");

  const timeoutFetch: typeof fetch = async () => {
    const err = new Error("timed out");
    err.name = "TimeoutError";
    throw err;
  };
  const slowProvider = new GroqLlmProvider({
    apiKey: "dummy-groq-token",
    model: "llama-3.1-8b-instant",
    timeoutMs: 1000,
    fetchImpl: timeoutFetch,
  });
  const timedOut = await slowProvider.generate({
    systemPrompt: "sys",
    userPrompt: "uji timeout",
  });
  assert.equal(timedOut.ok, false);
  if (!timedOut.ok) {
    assert.equal(timedOut.code, "timeout");
    assert.equal(timedOut.timedOut, true);
  }
});

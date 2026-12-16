/**
 * Client LLM plug-and-play untuk Runutera (Free Tier: Gemini API & Groq).
 *
 * Prinsip keamanan yang ditegakkan:
 * - Hanya menghubungi endpoint HTTPS hardcoded (anti-SSRF).
 * - Kredensial dikirim lewat HTTP Header (`x-goog-api-key` / `Authorization`),
 *   TIDAK PERNAH ditaruh di parameter URL.
 * - Timeout ketat via `AbortSignal.timeout` dan validasi panjang masukan.
 * - Pesan error generik dan tidak pernah mencatat API key maupun isi prompt.
 */

import {
  loadAiConfig,
  MAX_OUTPUT_TOKENS_LIMIT,
  MAX_PROMPT_CHARS,
  sanitizeModelName,
  type AiRuntimeConfig,
  type EnvRecord,
} from "./config";
import type {
  LlmGenerateRequest,
  LlmGenerateResult,
  LlmProvider,
  LlmProviderKind,
} from "./types";

const GEMINI_API_ORIGIN = "https://generativelanguage.googleapis.com";
const GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions";

type FetchFn = typeof fetch;

function validateRequest(req: LlmGenerateRequest): string | null {
  if (
    typeof req.systemPrompt !== "string" ||
    typeof req.userPrompt !== "string"
  ) {
    return "Prompt harus berupa teks.";
  }
  const totalLen = req.systemPrompt.length + req.userPrompt.length;
  if (totalLen === 0) {
    return "Prompt tidak boleh kosong.";
  }
  if (totalLen > MAX_PROMPT_CHARS) {
    return "Ukuran prompt melebihi batas aman.";
  }
  return null;
}

function clampTokens(raw: number | undefined): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 512;
  return Math.min(MAX_OUTPUT_TOKENS_LIMIT, Math.max(64, Math.floor(raw)));
}

function clampTemperature(raw: number | undefined): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 0.1;
  return Math.min(1, Math.max(0, raw));
}

function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === "AbortError" || err.name === "TimeoutError")
  );
}

function combineSignals(timeoutMs: number, external?: AbortSignal): AbortSignal {
  const local = AbortSignal.timeout(timeoutMs);
  return external ? AbortSignal.any([local, external]) : local;
}

/** Provider pasif saat layanan AI dimatikan atau API key belum dikonfigurasi. */
export class DisabledLlmProvider implements LlmProvider {
  readonly kind: LlmProviderKind = "none";
  readonly model = "disabled";

  isAvailable(): boolean {
    return false;
  }

  async generate(request: LlmGenerateRequest): Promise<LlmGenerateResult> {
    void request;
    return {
      ok: false,
      code: "ai_disabled",
      message: "Layanan LLM sedang tidak aktif.",
      provider: "none",
    };
  }
}

/**
 * Provider Gemini API Free Tier (Google AI Studio).
 * Menggunakan header `x-goog-api-key` agar kunci tidak pernah muncul di URL/log.
 */
export class GeminiLlmProvider implements LlmProvider {
  readonly kind: LlmProviderKind = "gemini";
  readonly model: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: FetchFn;

  constructor(options: {
    apiKey: string;
    model: string;
    timeoutMs: number;
    fetchImpl?: FetchFn;
  }) {
    const safeModel = sanitizeModelName(options.model);
    if (!safeModel) {
      throw new Error("Nama model Gemini tidak valid.");
    }
    if (!options.apiKey.trim()) {
      throw new Error("API key Gemini wajib tersedia.");
    }
    this.model = safeModel;
    this.apiKey = options.apiKey.trim();
    this.timeoutMs = options.timeoutMs;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  isAvailable(): boolean {
    return true;
  }

  async generate(request: LlmGenerateRequest): Promise<LlmGenerateResult> {
    const validationErr = validateRequest(request);
    if (validationErr) {
      return {
        ok: false,
        code: "invalid_input",
        message: validationErr,
        provider: this.kind,
      };
    }

    if (request.signal?.aborted) {
      return {
        ok: false,
        code: "timeout",
        message: "Permintaan layanan LLM dibatalkan atau melewati batas waktu.",
        provider: this.kind,
        timedOut: true,
      };
    }

    const endpoint = `${GEMINI_API_ORIGIN}/v1beta/models/${encodeURIComponent(this.model)}:generateContent`;
    if (request.signal?.aborted) {
      return {
        ok: false,
        code: "timeout",
        message: "Permintaan layanan LLM dibatalkan atau melewati batas waktu.",
        provider: this.kind,
        timedOut: true,
      };
    }

    const body = {
      systemInstruction: {
        parts: [{ text: request.systemPrompt }],
      },
      contents: [
        {
          role: "user",
          parts: [{ text: request.userPrompt }],
        },
      ],
      generationConfig: {
        temperature: clampTemperature(request.temperature),
        maxOutputTokens: clampTokens(request.maxOutputTokens),
        ...(request.jsonMode
          ? { responseMimeType: "application/json" }
          : {}),
      },
    };

    try {
      const response = await this.fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": this.apiKey,
        },
        body: JSON.stringify(body),
        signal: combineSignals(this.timeoutMs, request.signal),
      });

      if (response.status === 429) {
        return {
          ok: false,
          code: "rate_limited",
          message: "Batas permintaan layanan LLM tercapai.",
          provider: this.kind,
        };
      }
      if (!response.ok) {
        return {
          ok: false,
          code: "upstream_http_error",
          message: `Layanan LLM mengembalikan status HTTP ${response.status}.`,
          provider: this.kind,
        };
      }

      const payload = (await response.json()) as {
        candidates?: {
          content?: { parts?: { text?: string }[] };
        }[];
      };
      const text = payload.candidates?.[0]?.content?.parts
        ?.map((p) => (typeof p.text === "string" ? p.text : ""))
        .join("")
        .trim();

      if (!text) {
        return {
          ok: false,
          code: "invalid_response",
          message: "Respons layanan LLM kosong atau tidak sesuai format.",
          provider: this.kind,
        };
      }

      return { ok: true, text, provider: this.kind, model: this.model };
    } catch (err) {
      if (isAbortError(err)) {
        return {
          ok: false,
          code: "timeout",
          message: "Permintaan layanan LLM melewati batas waktu.",
          provider: this.kind,
          timedOut: true,
        };
      }
      return {
        ok: false,
        code: "network_error",
        message: "Gagal menghubungi layanan LLM.",
        provider: this.kind,
      };
    }
  }
}

/** Provider Groq (OpenAI-compatible Free Tier) sebagai alternatif cadangan. */
export class GroqLlmProvider implements LlmProvider {
  readonly kind: LlmProviderKind = "groq";
  readonly model: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: FetchFn;

  constructor(options: {
    apiKey: string;
    model: string;
    timeoutMs: number;
    fetchImpl?: FetchFn;
  }) {
    const safeModel = sanitizeModelName(options.model);
    if (!safeModel) {
      throw new Error("Nama model Groq tidak valid.");
    }
    if (!options.apiKey.trim()) {
      throw new Error("API key Groq wajib tersedia.");
    }
    this.model = safeModel;
    this.apiKey = options.apiKey.trim();
    this.timeoutMs = options.timeoutMs;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  isAvailable(): boolean {
    return true;
  }

  async generate(request: LlmGenerateRequest): Promise<LlmGenerateResult> {
    const validationErr = validateRequest(request);
    if (validationErr) {
      return {
        ok: false,
        code: "invalid_input",
        message: validationErr,
        provider: this.kind,
      };
    }

    if (request.signal?.aborted) {
      return {
        ok: false,
        code: "timeout",
        message: "Permintaan layanan LLM dibatalkan atau melewati batas waktu.",
        provider: this.kind,
        timedOut: true,
      };
    }

    const body = {
      model: this.model,
      temperature: clampTemperature(request.temperature),
      max_tokens: clampTokens(request.maxOutputTokens),
      ...(request.jsonMode ? { response_format: { type: "json_object" } } : {}),
      messages: [
        { role: "system", content: request.systemPrompt },
        { role: "user", content: request.userPrompt },
      ],
    };

    try {
      const response = await this.fetchImpl(GROQ_CHAT_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: combineSignals(this.timeoutMs, request.signal),
      });

      if (response.status === 429) {
        return {
          ok: false,
          code: "rate_limited",
          message: "Batas permintaan layanan LLM tercapai.",
          provider: this.kind,
        };
      }
      if (!response.ok) {
        return {
          ok: false,
          code: "upstream_http_error",
          message: `Layanan LLM mengembalikan status HTTP ${response.status}.`,
          provider: this.kind,
        };
      }

      const payload = (await response.json()) as {
        choices?: { message?: { content?: string } }[];
      };
      const text = payload.choices?.[0]?.message?.content?.trim();

      if (!text) {
        return {
          ok: false,
          code: "invalid_response",
          message: "Respons layanan LLM kosong atau tidak sesuai format.",
          provider: this.kind,
        };
      }

      return { ok: true, text, provider: this.kind, model: this.model };
    } catch (err) {
      if (isAbortError(err)) {
        return {
          ok: false,
          code: "timeout",
          message: "Permintaan layanan LLM melewati batas waktu.",
          provider: this.kind,
          timedOut: true,
        };
      }
      return {
        ok: false,
        code: "network_error",
        message: "Gagal menghubungi layanan LLM.",
        provider: this.kind,
      };
    }
  }
}

/** Membuat provider LLM dari konfigurasi tervalidasi (selalu fail-closed). */
export function createLlmProvider(
  config: AiRuntimeConfig,
  fetchImpl?: FetchFn,
): LlmProvider {
  if (config.provider === "gemini" && config.apiKey) {
    return new GeminiLlmProvider({
      apiKey: config.apiKey,
      model: config.model,
      timeoutMs: config.timeoutMs,
      fetchImpl,
    });
  }
  if (config.provider === "groq" && config.apiKey) {
    return new GroqLlmProvider({
      apiKey: config.apiKey,
      model: config.model,
      timeoutMs: config.timeoutMs,
      fetchImpl,
    });
  }
  return new DisabledLlmProvider();
}

/** Factory praktis membaca langsung dari environment variable server. */
export function createLlmProviderFromEnv(
  env: EnvRecord = process.env,
  fetchImpl?: FetchFn,
): LlmProvider {
  return createLlmProvider(loadAiConfig(env), fetchImpl);
}

/** Provider tiruan deterministik untuk unit test tanpa jaringan. */
export function createMockLlmProvider(
  handler: (request: LlmGenerateRequest) => Promise<LlmGenerateResult> | LlmGenerateResult,
  model = "mock-llm",
): LlmProvider {
  return {
    kind: "gemini",
    model,
    isAvailable: () => true,
    async generate(request: LlmGenerateRequest): Promise<LlmGenerateResult> {
      const validationErr = validateRequest(request);
      if (validationErr) {
        return {
          ok: false,
          code: "invalid_input",
          message: validationErr,
          provider: "gemini",
        };
      }
      if (request.signal?.aborted) {
        return {
          ok: false,
          code: "timeout",
          message: "Permintaan layanan LLM dibatalkan atau melewati batas waktu.",
          provider: "gemini",
          timedOut: true,
        };
      }
      return handler(request);
    },
  };
}

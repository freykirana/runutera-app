/**
 * Konfigurasi runtime modul AI Runutera (server-side only).
 *
 * Keamanan:
 * - Tidak pernah menyimpan API key hardcoded atau fallback secret literal.
 * - Validasi ketat provider, nama model (anti-path-traversal/injection), dan batas timeout.
 * - Default fail-closed (`provider: "none"`) bila env API key tidak tersedia.
 */

import type {
  AiModuleCode,
  AiModuleToggleStore,
  LlmProviderKind,
} from "./types";

const ALLOWED_PROVIDERS: ReadonlySet<LlmProviderKind> = new Set([
  "gemini",
  "groq",
  "none",
]);

/** Hanya huruf, angka, titik, garis bawah, dan tanda hubung (mencegah manipulasi path URL). */
const SAFE_MODEL_NAME = /^[a-zA-Z0-9._-]{2,64}$/;

export const DEFAULT_GEMINI_MODEL = "gemini-3.1-flash-lite";
export const DEFAULT_GROQ_MODEL = "llama-3.1-8b-instant";
export const DEFAULT_TIMEOUT_MS = 12_000;
export const MIN_TIMEOUT_MS = 1_000;
export const MAX_TIMEOUT_MS = 30_000;
export const MAX_PROMPT_CHARS = 24_000;
export const MAX_OUTPUT_TOKENS_LIMIT = 2_048;

export interface AiRuntimeConfig {
  provider: LlmProviderKind;
  model: string;
  /** API key hanya dari environment variable; `null` berarti mode LLM tidak aktif. */
  apiKey: string | null;
  timeoutMs: number;
}

export type EnvRecord = Readonly<Record<string, string | undefined>>;

function clampInteger(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function parseProvider(raw: string | undefined): LlmProviderKind {
  const normalized = raw?.trim().toLowerCase();
  if (
    normalized &&
    ALLOWED_PROVIDERS.has(normalized as LlmProviderKind)
  ) {
    return normalized as LlmProviderKind;
  }
  return "none";
}

/**
 * Validasi nama model agar aman ditempatkan pada path endpoint provider.
 * Mengembalikan `null` bila mengandung karakter berbahaya.
 */
export function sanitizeModelName(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  return SAFE_MODEL_NAME.test(trimmed) ? trimmed : null;
}

/**
 * Membaca konfigurasi LLM dari environment variable secara aman (fail-closed).
 * - Jika `AI_PROVIDER` tidak diset, otomatis mendeteksi `GEMINI_API_KEY` lalu `GROQ_API_KEY`.
 * - Jika tidak ada API key yang valid, `provider` jatuh ke `"none"`.
 */
export function loadAiConfig(env: EnvRecord = process.env): AiRuntimeConfig {
  const timeoutMs = clampInteger(
    env.AI_TIMEOUT_MS,
    DEFAULT_TIMEOUT_MS,
    MIN_TIMEOUT_MS,
    MAX_TIMEOUT_MS,
  );

  const explicitProvider = parseProvider(env.AI_PROVIDER);
  const geminiKey = env.GEMINI_API_KEY?.trim() || null;
  const groqKey = env.GROQ_API_KEY?.trim() || null;
  const genericKey = env.AI_API_KEY?.trim() || null;

  let resolvedProvider: LlmProviderKind = explicitProvider;
  if (!env.AI_PROVIDER) {
    if (geminiKey) resolvedProvider = "gemini";
    else if (groqKey) resolvedProvider = "groq";
    else resolvedProvider = "none";
  }

  if (resolvedProvider === "gemini") {
    const apiKey = geminiKey ?? genericKey;
    if (!apiKey) {
      return { provider: "none", model: "disabled", apiKey: null, timeoutMs };
    }
    const model =
      sanitizeModelName(env.AI_MODEL ?? env.GEMINI_MODEL) ??
      DEFAULT_GEMINI_MODEL;
    return { provider: "gemini", model, apiKey, timeoutMs };
  }

  if (resolvedProvider === "groq") {
    const apiKey = groqKey ?? genericKey;
    if (!apiKey) {
      return { provider: "none", model: "disabled", apiKey: null, timeoutMs };
    }
    const model =
      sanitizeModelName(env.AI_MODEL ?? env.GROQ_MODEL) ?? DEFAULT_GROQ_MODEL;
    return { provider: "groq", model, apiKey, timeoutMs };
  }

  return { provider: "none", model: "disabled", apiKey: null, timeoutMs };
}

/**
 * Store toggle berbasis environment variable (`AI_A01_ENABLED=true`, dst.)
 * untuk pengujian mandiri sebelum tersambung ke tabel Prisma `AiModule`.
 * Default setiap modul adalah `false` (fail-closed) selaras dengan `prisma/schema.prisma`.
 */
export function createEnvToggleStore(
  env: EnvRecord = process.env,
): AiModuleToggleStore {
  return {
    async isEnabled(module: AiModuleCode): Promise<boolean> {
      const globalRaw = env.AI_ALL_ENABLED?.trim().toLowerCase();
      if (globalRaw === "false" || globalRaw === "0") return false;

      const specificKey = `AI_${module}_ENABLED`;
      const specificRaw = env[specificKey]?.trim().toLowerCase();
      if (specificRaw === "true" || specificRaw === "1") return true;
      if (specificRaw === "false" || specificRaw === "0") return false;

      return globalRaw === "true" || globalRaw === "1";
    },
  };
}

/** Store toggle in-memory untuk unit test deterministik. */
export function createMemoryToggleStore(
  initial: Partial<Record<AiModuleCode, boolean>> = {},
): AiModuleToggleStore {
  const state: Record<AiModuleCode, boolean> = {
    A01: Boolean(initial.A01),
    A02: Boolean(initial.A02),
    A03: Boolean(initial.A03),
    A04: Boolean(initial.A04),
  };
  return {
    async isEnabled(module: AiModuleCode): Promise<boolean> {
      return state[module];
    },
  };
}

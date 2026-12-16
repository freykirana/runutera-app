/**
 * A04 — Detektor Duplikasi Kasus.
 *
 * Sepenuhnya deterministik dan lokal (0 token LLM, tidak ada data pribadi keluar server).
 * Menyarankan pasangan pengajuan yang mirip dalam lingkup unit petugas beserta alasan.
 * Petugas yang memutuskan "berkaitan"/"berbeda"; saran tidak pernah memblokir pemohon.
 *
 * Privasi: alasan yang dihasilkan tidak memuat NIK/No. HP mentah.
 */

import type {
  AiModuleToggleStore,
  AiOutcome,
  BackendStage,
  DuplicateCandidateCase,
  DuplicateScanInput,
  DuplicateSignalCode,
  DuplicateSuggestion,
} from "./types";

export const DEFAULT_SAME_PERIOD_DAYS = 14;
export const MIN_SUGGESTION_SCORE = 50;
export const MAX_SUGGESTIONS = 20;
export const MAX_CANDIDATES = 5_000;
const MAX_WINDOW_DAYS = 365;
const MS_PER_DAY = 86_400_000;

// ---------------------------------------------------------------------------
// Normalisasi
// ---------------------------------------------------------------------------

/** NIK valid = tepat 16 digit setelah membuang pemisah. Selain itu `null`. */
export function normalizeNik(raw: string | undefined): string | null {
  if (typeof raw !== "string") return null;
  const digits = raw.replace(/\D/g, "");
  return digits.length === 16 ? digits : null;
}

/** Normalisasi No. HP Indonesia ke bentuk `08xxxxxxxxx` (menerima +62 / 62 / pemisah). */
export function normalizePhone(raw: string | undefined): string | null {
  if (typeof raw !== "string") return null;
  let digits = raw.replace(/\D/g, "");
  if (digits.startsWith("62")) digits = "0" + digits.slice(2);
  if (!digits.startsWith("08")) return null;
  return digits.length >= 10 && digits.length <= 14 ? digits : null;
}

function normalizeText(raw: string | undefined): string {
  if (typeof raw !== "string") return "";
  return raw
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ") // buang tanda "(rekaan)" dan sejenisnya
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function bigrams(s: string): Map<string, number> {
  const map = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2);
    map.set(g, (map.get(g) ?? 0) + 1);
  }
  return map;
}

/** Koefisien Dice atas bigram karakter (0..1). Urutan kata diabaikan. */
export function textSimilarity(a: string | undefined, b: string | undefined): number {
  const sortTokens = (s: string) => s.split(" ").filter(Boolean).sort().join(" ");
  const x = sortTokens(normalizeText(a));
  const y = sortTokens(normalizeText(b));
  if (!x || !y) return 0;
  if (x === y) return 1;
  const bx = bigrams(x);
  const by = bigrams(y);
  let overlap = 0;
  for (const [g, c] of bx) overlap += Math.min(c, by.get(g) ?? 0);
  const total = Math.max(0, x.length - 1) + Math.max(0, y.length - 1);
  return total === 0 ? 0 : (2 * overlap) / total;
}

function parseTime(iso: string): number {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : Number.NaN;
}

function clampWindow(days: number | undefined): number {
  if (typeof days !== "number" || !Number.isFinite(days)) return DEFAULT_SAME_PERIOD_DAYS;
  return Math.min(MAX_WINDOW_DAYS, Math.max(1, Math.floor(days)));
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

// ---------------------------------------------------------------------------
// Penilaian pasangan
// ---------------------------------------------------------------------------

const POINTS = {
  nik: 50,
  noHp: 25,
  nama: 20,
  alamat: 10,
  pemilik: 5,
  periodeDekat: 10,
} as const;

const REASON_TEXT: Record<DuplicateSignalCode, string> = {
  nik_sama: "NIK identik",
  no_hp_sama: "nomor HP identik setelah dinormalisasi",
  nama_mirip: "nama pemohon sangat mirip",
  alamat_mirip: "alamat sangat mirip",
  pemilik_sama: "diajukan oleh akun yang sama",
  layanan_sama: "layanan dan wilayah sama",
  periode_dekat: "diajukan dalam periode berdekatan",
  periode_berbeda: "diajukan pada periode berbeda",
};

function scorePair(
  a: DuplicateCandidateCase,
  b: DuplicateCandidateCase,
  windowDays: number,
): DuplicateSuggestion | null {
  const signals: DuplicateSignalCode[] = ["layanan_sama"];
  let score = 0;

  const nikA = normalizeNik(a.formData.nik);
  const nikB = normalizeNik(b.formData.nik);
  if (nikA && nikA === nikB) {
    signals.push("nik_sama");
    score += POINTS.nik;
  }

  const hpA = normalizePhone(a.formData.noHp);
  const hpB = normalizePhone(b.formData.noHp);
  if (hpA && hpA === hpB) {
    signals.push("no_hp_sama");
    score += POINTS.noHp;
  }

  if (textSimilarity(a.formData.nama, b.formData.nama) >= 0.85) {
    signals.push("nama_mirip");
    score += POINTS.nama;
  }
  if (textSimilarity(a.formData.alamat, b.formData.alamat) >= 0.85) {
    signals.push("alamat_mirip");
    score += POINTS.alamat;
  }
  if (a.ownerId === b.ownerId) {
    signals.push("pemilik_sama");
    score += POINTS.pemilik;
  }

  const ta = parseTime(a.createdAt);
  const tb = parseTime(b.createdAt);
  let periodeBerbeda = false;
  if (Number.isFinite(ta) && Number.isFinite(tb)) {
    if (Math.abs(ta - tb) <= windowDays * MS_PER_DAY) {
      signals.push("periode_dekat");
      score += POINTS.periodeDekat;
    } else {
      signals.push("periode_berbeda");
      periodeBerbeda = true;
    }
  }

  if (score < MIN_SUGGESTION_SCORE) return null;

  const [first, second] = a.id < b.id ? [a, b] : [b, a];
  const evidence = signals.filter((s) => s !== "layanan_sama").map((s) => REASON_TEXT[s]);
  let reason = `Kemungkinan pengajuan ganda: ${evidence.join("; ")}.`;
  if (periodeBerbeda) {
    reason +=
      " Periode pengajuan berbeda, sehingga bisa jadi permohonan terpisah; mohon dinilai petugas.";
  }

  return {
    caseAId: first.id,
    caseBId: second.id,
    receiptA: first.receipt,
    receiptB: second.receipt,
    skorKemiripan: Math.min(100, score),
    sinyal: signals,
    reason,
    periodeBerbeda,
    memblokirPemohon: false,
  };
}

/**
 * Inti deteksi (sinkron, murni). Hanya membandingkan kasus pada unit yang sama
 * dengan petugas, layanan/wilayah yang sama, dan melewati pasangan yang sudah diputuskan.
 * Melempar `RangeError` bila kasus target berada di luar lingkup unit petugas.
 */
export function detectDuplicates(input: DuplicateScanInput): DuplicateSuggestion[] {
  const unit = input.staffUnitCode?.trim();
  const target = input.targetCase;
  if (!unit || target.unitCode !== unit) {
    throw new RangeError("Kasus di luar lingkup unit petugas.");
  }
  const windowDays = clampWindow(input.samePeriodWindowDays);
  const decided = new Set((input.decidedPairs ?? []).map((p) => pairKey(p.caseAId, p.caseBId)));

  const seen = new Set<string>();
  const suggestions: DuplicateSuggestion[] = [];
  for (const other of input.candidateCases.slice(0, MAX_CANDIDATES)) {
    if (other.id === target.id || seen.has(other.id)) continue;
    seen.add(other.id);
    if (other.unitCode !== unit) continue; // tidak pernah membocorkan unit lain
    if (other.serviceCode !== target.serviceCode || other.regionCode !== target.regionCode) continue;
    if (decided.has(pairKey(target.id, other.id))) continue;
    const s = scorePair(target, other, windowDays);
    if (s) suggestions.push(s);
  }

  suggestions.sort(
    (x, y) => y.skorKemiripan - x.skorKemiripan || x.caseBId.localeCompare(y.caseBId),
  );
  return suggestions.slice(0, MAX_SUGGESTIONS);
}

// ---------------------------------------------------------------------------
// Mode manual (AI mati) & pembungkus sakelar
// ---------------------------------------------------------------------------

export interface QueueItem {
  id: string;
  receipt: string;
  stage: BackendStage;
  createdAt: string;
}

export interface ManualSearchFallback {
  mode: "pencarian_manual";
  pesan: string;
}

const MANUAL_MESSAGE =
  "Saran duplikasi AI tidak aktif. Gunakan kolom pencarian manual pada antrean unit Anda.";

/**
 * Pencarian manual di antrean unit petugas (fallback saat A04 mati).
 * Cocok pada nomor resi, nama, atau 4+ digit NIK/No. HP. Hasil tanpa data pribadi.
 */
export function searchQueueManually(
  staffUnitCode: string,
  query: string,
  cases: DuplicateCandidateCase[],
): QueueItem[] {
  const q = normalizeText(query);
  const digits = query.replace(/\D/g, "");
  if (!q && digits.length < 4) return [];
  const rawQuery = query.trim().toLowerCase();

  return cases
    .filter((c) => c.unitCode === staffUnitCode)
    .filter((c) => {
      if (rawQuery && c.receipt.toLowerCase().includes(rawQuery)) return true;
      if (q && normalizeText(c.formData.nama).includes(q)) return true;
      if (digits.length >= 4) {
        const nik = c.formData.nik?.replace(/\D/g, "") ?? "";
        const hp = normalizePhone(c.formData.noHp) ?? "";
        return nik.includes(digits) || hp.includes(digits);
      }
      return false;
    })
    .map((c) => ({ id: c.id, receipt: c.receipt, stage: c.stage, createdAt: c.createdAt }));
}

/**
 * Titik masuk modul: menghormati sakelar `AiModule` (A04) dan tidak pernah
 * melempar galat ke alur inti — kegagalan menjadi `gagal` + fallback manual.
 */
export async function runDuplicateScan(
  input: DuplicateScanInput,
  toggles: AiModuleToggleStore,
): Promise<AiOutcome<DuplicateSuggestion[], ManualSearchFallback>> {
  const fallback: ManualSearchFallback = { mode: "pencarian_manual", pesan: MANUAL_MESSAGE };
  try {
    if (!(await toggles.isEnabled("A04"))) {
      return { status: "mati", alasan: "Modul A04 dimatikan.", fallback };
    }
    if (input.targetCase.unitCode !== input.staffUnitCode?.trim()) {
      return {
        status: "ditahan",
        alasan: "Kasus berada di luar lingkup unit petugas.",
        kode: "di_luar_lingkup_unit",
      };
    }
    return { status: "siap", mode: "ai", data: detectDuplicates(input) };
  } catch {
    // Pesan generik; jangan mencatat isi kasus.
    return { status: "gagal", alasan: "Deteksi duplikasi gagal.", kode: "a04_error", fallback };
  }
}

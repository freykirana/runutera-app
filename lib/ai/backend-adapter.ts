/**
 * Adapter 4 fungsi murni (`a01`, `a02`, `a03`, `a04`) untuk integrasi Tahap 8
 * sesuai dokumen "Serah terima backend ke tim AI" (Bagian 3).
 *
 * Prinsip:
 * - Tidak menyentuh Prisma/database (backend mengatur sakelar `AiModule`, `ai_job`,
 *   `after()`, batas waktu, percobaan ulang, dan penyimpanan).
 * - Menghormati `AbortSignal` pada seluruh fungsi.
 * - Tidak pernah mengembalikan atau mengirim NIK/No. HP mentah ke layanan eksternal.
 */

import { DEFAULT_SEMARANG_SOP_CORPUS, runTanyaSop, type SopCorpus } from "./a01-tanyasop";
import { redactImageBytes, type ImageOcrDiagnostics } from "./a02-image";
import { hasPdfMagic, MAX_PDF_BYTES, redactPdfBytesAsync } from "./a02-pdf";
import { KIND_LABEL, runPreCheck } from "./a02-precheck";
import { redactText } from "./a02-redact";
import { runSmartEscalation } from "./a03-eskalasi";
import { detectDuplicates } from "./a04-duplikasi";
import { createMemoryToggleStore } from "./config";
import { createLlmProviderFromEnv } from "./llm";
import type {
  ActorRole,
  BackendStage,
  DuplicateCandidateCase,
  EscalationInput,
  LlmProvider,
  OfficialConfirmationChannel,
} from "./types";

const ALWAYS_ON_TOGGLES = createMemoryToggleStore({
  A01: true,
  A02: true,
  A03: true,
  A04: true,
});

const MAX_FOLLOW_UP_CHARS = 2_000;
const JPEG_MAGIC = [0xff, 0xd8, 0xff] as const;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

const VALID_STAGES: ReadonlySet<string> = new Set([
  "DIAJUKAN",
  "PEMERIKSAAN",
  "PERLU_PERBAIKAN",
  "DITERUSKAN",
  "HASIL_TERKONFIRMASI",
  "DITUTUP_BERALASAN",
]);

const VALID_ROLES: ReadonlySet<string> = new Set([
  "warga",
  "pendamping",
  "petugas",
  "publik",
  "sistem",
]);

function formatImageHoldSuggestion(reason: string, diag?: ImageOcrDiagnostics): string {
  if (!diag) {
    return `${reason} Salinan tidak dibuat (0 bagian ditutup; 1 bagian tidak terverifikasi). Petugas memeriksa berkas asli dan menyiapkan salinan aman secara manual.`;
  }
  const kindLabel = KIND_LABEL[diag.detectedKind];
  const confPart =
    typeof diag.ocrConfidence === "number" ? `, keyakinan OCR ${diag.ocrConfidence}%` : "";
  const { nik, noHp } = diag.tentativeRedacted;
  const closedNote =
    nik + noHp === 0
      ? `tidak ada bagian yang ditutup: 0 NIK dan 0 nomor HP disamarkan; ${diag.unverifiedCount} bagian tidak terverifikasi${confPart}`
      : `0 bagian ditutup karena salinan ditahan; terbaca sementara ${nik} NIK dan ${noHp} nomor HP namun ${diag.unverifiedCount} bagian tidak terverifikasi${confPart}`;

  return `Jenis berkas terdeteksi: ${kindLabel}. Salinan tidak dibuat (${closedNote}). ${reason} Petugas memeriksa berkas asli dan menyiapkan salinan aman secara manual.`;
}

function makeAbortError(message = "Operasi AI dibatalkan atau melewati batas waktu."): Error {
  const err = new Error(message);
  err.name = "AbortError";
  return err;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw makeAbortError();
  }
}

function hasMagic(bytes: Uint8Array, magic: readonly number[]): boolean {
  return bytes.byteLength >= magic.length && magic.every((b, i) => bytes[i] === b);
}

// ---------------------------------------------------------------------------
// Kontrak Bagian 3 (Serah terima backend ke tim AI)
// ---------------------------------------------------------------------------

export interface A01AdapterInput {
  question: string;
  serviceCode: string;
  regionCode: string;
  /** Opsional (default: `"2026-1"`). */
  sopVersion?: string;
  signal: AbortSignal;
}

export interface A01AdapterOutput {
  /** `null` bila pertanyaan di luar SOP, sumber bertentangan, atau aktivasi tak bisa dipastikan. */
  answer: string | null;
  sources: { title: string; url: string; section: string }[];
  reason: string | null;
  /** Catatan perbedaan rincian antar dokumen resmi (bila ada). */
  note?: string | null;
  /** Kanal konfirmasi resmi (terisi saat perlu konfirmasi). */
  channels?: OfficialConfirmationChannel[];
}

export interface A02AdapterInput {
  bytes: Uint8Array;
  mimeType: string;
  requirements: string[];
  signal: AbortSignal;
}

export interface A02AdapterOutput {
  documentType: string | null;
  suggestion: string;
  /** `null` = penyamaran gagal/tidak yakin -> salinan tetap ditahan (manual petugas). */
  redacted: { bytes: Uint8Array; mimeType: string } | null;
}

/** Hook opsional untuk OCR gambar/scan (akan disambungkan setelah paket OCR disetujui). */
export type ImageRedactorHook = (
  input: A02AdapterInput,
) => Promise<A02AdapterOutput>;

export interface A03AdapterEvent {
  occurredAt: Date;
  actorRole: string;
  stage: string;
  reasonCode: string;
  destinationCode: string | null;
}

export interface A03AdapterInput {
  stage: string;
  overdueMinutes: number;
  destination: string;
  /** Opsional (non-PII): nomor resi kasus agar narasi eskalasi lebih spesifik. */
  receipt?: string;
  /** Opsional: label aturan tenggat yang terlampaui. */
  deadlineLabel?: string;
  /** Opsional: target menit tenggat dari aturan aktif; `undefined` bila tidak ada tenggat aktif. */
  targetMinutes?: number;
  /** Opsional: waktu mulai tenggat aktif; `undefined` bila tidak ada tenggat aktif. */
  deadlineStartedAt?: Date;
  /** Opsional: kode layanan kasus (diambil dari data kasus). */
  serviceCode?: string;
  /** Opsional: kode wilayah kasus (diambil dari data kasus). */
  regionCode?: string;
  /** Opsional: kode unit pemeriksa kasus (diambil dari data kasus). */
  unitCode?: string;
  events: A03AdapterEvent[];
  signal: AbortSignal;
}

export interface A03AdapterOutput {
  /** Teks permintaan tindak lanjut bebas PII, maks. 2.000 karakter. */
  followUp: string;
}

export interface BackendCaseForm {
  caseId: string;
  submittedAt: Date;
  formData: Record<string, unknown>;
  /** Opsional: ID pemilik kasus untuk memperkuat deteksi duplikasi. */
  ownerId?: string;
}

export interface A04AdapterInput {
  target: BackendCaseForm;
  candidates: BackendCaseForm[];
  signal: AbortSignal;
}

export type A04AdapterOutput = { caseId: string; reason: string }[];

export interface BackendAiHandlerDeps {
  llm?: LlmProvider;
  corpora?: readonly SopCorpus[];
  imageRedactor?: ImageRedactorHook;
}

export interface BackendAiHandlers {
  a01(input: A01AdapterInput): Promise<A01AdapterOutput>;
  a02(input: A02AdapterInput): Promise<A02AdapterOutput>;
  a03(input: A03AdapterInput): Promise<A03AdapterOutput>;
  a04(input: A04AdapterInput): Promise<A04AdapterOutput>;
}

// ---------------------------------------------------------------------------
// Helper pemetaan form & durasi
// ---------------------------------------------------------------------------

function strField(obj: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return undefined;
}

function toCandidateCase(form: BackendCaseForm, index: number): DuplicateCandidateCase {
  const data =
    form.formData && typeof form.formData === "object" && !Array.isArray(form.formData)
      ? form.formData
      : {};
  const createdAt =
    form.submittedAt instanceof Date && Number.isFinite(form.submittedAt.getTime())
      ? form.submittedAt.toISOString()
      : new Date(0).toISOString();

  return {
    id: form.caseId,
    receipt: form.caseId,
    ownerId: form.ownerId?.trim() || `anon-${index}-${form.caseId}`,
    serviceCode: "SCOPED_SERVICE",
    regionCode: "SCOPED_REGION",
    unitCode: "SCOPED_UNIT",
    stage: "DIAJUKAN",
    createdAt,
    formData: {
      nama: strField(data, ["nama", "name", "namaLengkap"]),
      nik: strField(data, ["nik", "NIK"]),
      noHp: strField(data, ["noHp", "no_hp", "hp", "telepon", "phone"]),
      alamat: strField(data, ["alamat", "address"]),
      keperluan: strField(data, ["keperluan", "layanan", "purpose"]),
    },
  };
}

function clampFollowUp(text: string): string {
  const clean = redactText(text).teksTersensor.trim();
  if (clean.length <= MAX_FOLLOW_UP_CHARS) return clean;
  return `${clean.slice(0, MAX_FOLLOW_UP_CHARS - 3).trimEnd()}...`;
}

// ---------------------------------------------------------------------------
// Factory handler terinjeksi (dipakai unit test & produksi)
// ---------------------------------------------------------------------------

/** Buat keempat fungsi murni `a01`–`a04` dengan injeksi dependensi opsional. */
export function createBackendAiHandlers(deps: BackendAiHandlerDeps = {}): BackendAiHandlers {
  const getLlm = (): LlmProvider => deps.llm ?? createLlmProviderFromEnv();

  async function a01(input: A01AdapterInput): Promise<A01AdapterOutput> {
    throwIfAborted(input.signal);

    const outcome = await runTanyaSop(
      {
        pertanyaan: input.question,
        serviceCode: input.serviceCode,
        regionCode: input.regionCode,
        sopVersion: input.sopVersion ?? DEFAULT_SEMARANG_SOP_CORPUS.version,
      },
      {
        toggles: ALWAYS_ON_TOGGLES,
        llm: getLlm(),
        corpora: deps.corpora,
        signal: input.signal,
        fallbackToExtractiveOnLlmError: true,
      },
    );

    throwIfAborted(input.signal);

    if (outcome.status === "siap") {
      const { data } = outcome;
      const sources = data.sumber.map((s) => ({
        title: s.judul,
        url: s.tautan,
        section: s.rujukan,
      }));
      if (data.resolusi === "terjawab") {
        return {
          answer: data.jawaban,
          sources,
          reason: null,
          note: data.catatanPerbedaan ?? null,
          channels: data.kanalKonfirmasi,
        };
      }
      return {
        answer: null,
        sources,
        reason: data.alasanKeterbatasan ?? data.jawaban,
        note: data.catatanPerbedaan ?? null,
        channels: data.kanalKonfirmasi,
      };
    }

    if (outcome.status === "gagal" && outcome.timedOut) {
      throw makeAbortError(outcome.alasan);
    }

    return {
      answer: null,
      sources: [],
      reason: outcome.alasan,
      note: null,
      channels: outcome.status === "gagal" ? outcome.fallback?.kanalKonfirmasi : undefined,
    };
  }

  async function a02(input: A02AdapterInput): Promise<A02AdapterOutput> {
    throwIfAborted(input.signal);

    if (!(input.bytes instanceof Uint8Array) || input.bytes.byteLength === 0) {
      return {
        documentType: null,
        suggestion: "Berkas kosong atau tidak valid; salinan ditahan untuk pemeriksaan manual petugas.",
        redacted: null,
      };
    }
    if (input.bytes.byteLength > MAX_PDF_BYTES) {
      return {
        documentType: null,
        suggestion: "Ukuran berkas melebihi batas 4 MB; salinan ditahan untuk pemeriksaan manual petugas.",
        redacted: null,
      };
    }

    const mime = typeof input.mimeType === "string" ? input.mimeType.trim().toLowerCase() : "";

    if (mime === "application/pdf") {
      if (!hasPdfMagic(input.bytes)) {
        return {
          documentType: null,
          suggestion: "Isi berkas tidak cocok dengan format PDF; salinan ditahan.",
          redacted: null,
        };
      }

      const pdfRes = await redactPdfBytesAsync(input.bytes, input.signal);
      throwIfAborted(input.signal);

      if (!pdfRes.ok) {
        return {
          documentType: null,
          suggestion: `${pdfRes.reason} Salinan ditahan agar petugas memeriksa berkas asli dan menyiapkan salinan aman secara manual.`,
          redacted: null,
        };
      }

      const preCheck = await runPreCheck(
        {
          fileId: "backend-a02",
          filename: "",
          mimeType: "application/pdf",
          sizeBytes: input.bytes.byteLength,
          requiredDocuments: Array.isArray(input.requirements) ? input.requirements : [],
          extractedText: pdfRes.extractedText,
        },
        ALWAYS_ON_TOGGLES,
      );

      if (preCheck.status !== "siap") {
        return {
          documentType: null,
          suggestion: `${preCheck.alasan} Salinan ditahan untuk pemeriksaan manual petugas.`,
          redacted: null,
        };
      }

      const jenis = preCheck.data.saran.jenisTerdeteksi;
      return {
        documentType: jenis === "tidak-dikenali" ? null : jenis,
        suggestion: preCheck.data.saran.temuan.join(" "),
        redacted: {
          bytes: pdfRes.redactedBytes,
          mimeType: "application/pdf",
        },
      };
    }

    if (mime === "image/jpeg" || mime === "image/png") {
      const validMagic =
        mime === "image/jpeg"
          ? hasMagic(input.bytes, JPEG_MAGIC)
          : hasMagic(input.bytes, PNG_MAGIC);
      if (!validMagic) {
        return {
          documentType: null,
          suggestion: "Isi berkas tidak cocok dengan tipe gambar; salinan ditahan.",
          redacted: null,
        };
      }
      if (deps.imageRedactor) {
        return deps.imageRedactor(input);
      }

      const imgRes = await redactImageBytes(input.bytes, mime, input.signal);
      throwIfAborted(input.signal);

      if (!imgRes.ok) {
        const detected = imgRes.diagnostics?.detectedKind;
        return {
          documentType: detected && detected !== "tidak-dikenali" ? detected : null,
          suggestion: formatImageHoldSuggestion(imgRes.reason, imgRes.diagnostics),
          redacted: null,
        };
      }

      const preCheck = await runPreCheck(
        {
          fileId: "backend-a02-image",
          filename: "",
          mimeType: imgRes.outputMimeType,
          sizeBytes: input.bytes.byteLength,
          requiredDocuments: Array.isArray(input.requirements) ? input.requirements : [],
          extractedText: imgRes.extractedText,
          unverifiedCount: imgRes.unverifiedCount,
          ocrConfidence: imgRes.ocrConfidence,
        },
        ALWAYS_ON_TOGGLES,
      );

      if (preCheck.status !== "siap") {
        return {
          documentType: null,
          suggestion: `${preCheck.alasan} Salinan ditahan untuk pemeriksaan manual petugas.`,
          redacted: null,
        };
      }

      const jenis = preCheck.data.saran.jenisTerdeteksi;
      return {
        documentType: jenis === "tidak-dikenali" ? null : jenis,
        suggestion: preCheck.data.saran.temuan.join(" "),
        redacted: {
          bytes: imgRes.redactedBytes,
          mimeType: imgRes.outputMimeType,
        },
      };
    }

    return {
      documentType: null,
      suggestion: "Jenis berkas tidak didukung untuk pre-check otomatis; salinan ditahan.",
      redacted: null,
    };
  }

  async function a03(input: A03AdapterInput): Promise<A03AdapterOutput> {
    throwIfAborted(input.signal);

    if (!VALID_STAGES.has(input.stage)) {
      throw new Error("Tahap kasus tidak valid untuk A03.");
    }
    if (!Number.isFinite(input.overdueMinutes) || input.overdueMinutes <= 0) {
      throw new Error("Nilai keterlambatan tidak valid untuk A03.");
    }
    if (!Array.isArray(input.events) || input.events.length === 0) {
      throw new Error("Daftar peristiwa terverifikasi tidak boleh kosong untuk A03.");
    }

    const stage = input.stage as BackendStage;
    const sortedEvents = [...input.events].sort(
      (x, y) => x.occurredAt.getTime() - y.occurredAt.getTime(),
    );
    const lastAt = sortedEvents[sortedEvents.length - 1].occurredAt;

    const targetMinutes =
      typeof input.targetMinutes === "number" &&
      Number.isFinite(input.targetMinutes) &&
      input.targetMinutes > 0
        ? Math.round(input.targetMinutes)
        : undefined;

    const deadlineStartedAt =
      input.deadlineStartedAt instanceof Date &&
      Number.isFinite(input.deadlineStartedAt.getTime())
        ? input.deadlineStartedAt.toISOString()
        : undefined;

    // Jika tidak ada tenggat aktif (`targetMinutes` & `deadlineStartedAt` keduanya undefined),
    // kosongkan label tenggat agar tidak menebak fakta tenggat yang sudah tidak aktif.
    const deadlineLabel =
      targetMinutes === undefined && deadlineStartedAt === undefined
        ? undefined
        : input.deadlineLabel?.trim() || undefined;

    const escalationInput: EscalationInput = {
      caseId: input.receipt?.trim() || "case-a03",
      receipt: input.receipt?.trim() || undefined,
      serviceCode: input.serviceCode?.trim() || undefined,
      regionCode: input.regionCode?.trim() || undefined,
      unitCode: input.unitCode?.trim() || undefined,
      deadlineId: `a03-${stage}-${lastAt.getTime()}`,
      stage,
      deadlineStartedAt,
      deadlineLabel,
      targetMinutes,
      overdueMinutes: Math.max(1, Math.round(input.overdueMinutes)),
      detectedAt: lastAt.toISOString(),
      tujuanInstansi: input.destination.trim() || "Unit pemeriksa berwenang",
      verification: {
        status: "utuh",
        reason: null,
        coveredSeq: sortedEvents.length,
      },
      events: sortedEvents.map((e, idx) => ({
        seq: idx + 1,
        occurredAt: e.occurredAt.toISOString(),
        actorRole: (VALID_ROLES.has(e.actorRole) ? e.actorRole : "sistem") as ActorRole,
        stage: (VALID_STAGES.has(e.stage) ? e.stage : stage) as BackendStage,
        reasonCode: e.reasonCode,
        destinationCode: e.destinationCode,
        verified: true,
      })),
    };

    const outcome = await runSmartEscalation(escalationInput, {
      toggles: ALWAYS_ON_TOGGLES,
      llm: getLlm(),
      signal: input.signal,
      fallbackToTemplateOnLlmError: true,
    });

    throwIfAborted(input.signal);

    if (outcome.status === "siap") {
      const combined = `${outcome.data.ringkasanNarasi} ${outcome.data.permintaanTindakLanjut}`;
      return { followUp: clampFollowUp(combined) };
    }

    throw new Error(outcome.alasan);
  }

  async function a04(input: A04AdapterInput): Promise<A04AdapterOutput> {
    throwIfAborted(input.signal);

    if (!input.target?.caseId) {
      throw new Error("Target kasus wajib diisi untuk A04.");
    }
    const candidates = Array.isArray(input.candidates) ? input.candidates : [];
    if (candidates.length === 0) return [];

    const targetCase = toCandidateCase(input.target, 0);
    const candidateCases = candidates.map((c, idx) => toCandidateCase(c, idx + 1));

    const suggestions = detectDuplicates({
      staffUnitCode: "SCOPED_UNIT",
      targetCase,
      candidateCases,
    });

    throwIfAborted(input.signal);

    return suggestions.map((s) => ({
      caseId: s.caseAId === input.target.caseId ? s.caseBId : s.caseAId,
      reason: s.reason,
    }));
  }

  return { a01, a02, a03, a04 };
}

const defaultHandlers = createBackendAiHandlers();

/** Fungsi murni default `a01` (TanyaSOP) untuk dipanggil backend. */
export const a01 = defaultHandlers.a01;
/** Fungsi murni default `a02` (Pre-Check & Sensor Privasi) untuk dipanggil backend. */
export const a02 = defaultHandlers.a02;
/** Fungsi murni default `a03` (Smart Escalation) untuk dipanggil backend. */
export const a03 = defaultHandlers.a03;
/** Fungsi murni default `a04` (Detektor Duplikasi) untuk dipanggil backend. */
export const a04 = defaultHandlers.a04;

/**
 * A03 — Smart Escalation (Keterlambatan SLA -> Draf Tindak Lanjut Terverifikasi).
 *
 * Prinsip keamanan & domain yang ditegakkan:
 * 1. Fail-closed pada keutuhan riwayat: bila `verification.status !== "utuh"`
 *    (rusak atau belum diverifikasi), proses DITAHAN menunggu pemeriksaan petugas
 *    — berlaku baik saat AI hidup maupun saat AI mati.
 * 2. Idempoten per `deadlineId`: pemeriksaan tenggat berulang pada instans tahap
 *    yang sama hanya menghasilkan 1 draf.
 * 3. Bebas PII (defense-in-depth): hanya merangkum `CaseEvent` terverifikasi dan
 *    menyaring seluruh teks melalui sensor privasi A02 (`redactText`) sebelum
 *    disimpan maupun dikirim ke LLM eksternal.
 * 4. Human-in-the-loop: petugas meninjau, dapat mengoreksi, lalu menyetujui draf
 *    sebelum PDF boleh digunakan; status `"dikirim"` wajib menyertakan bukti pengiriman.
 * 5. Fallback AI mati: menyusun `EscalationDraftContent` siap PDF langsung dari
 *    templat baku + riwayat terverifikasi (0 token LLM).
 */

import { redactText } from "./a02-redact";
import type {
  ActorRole,
  AiModuleToggleStore,
  AiOutcome,
  BackendStage,
  EscalationDraftContent,
  EscalationDraftStatus,
  EscalationInput,
  EscalationTransitionCheck,
  LlmProvider,
  VerifiedCaseEventInput,
} from "./types";

const MAX_EDIT_FIELD_CHARS = 2_000;
const WIB_OFFSET_MS = 7 * 60 * 60 * 1_000;
const BULAN_ID = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "Mei",
  "Jun",
  "Jul",
  "Agu",
  "Sep",
  "Okt",
  "Nov",
  "Des",
] as const;

const STAGE_LABELS: Readonly<Record<BackendStage, string>> = {
  DIAJUKAN: "Diajukan",
  PEMERIKSAAN: "Pemeriksaan",
  PERLU_PERBAIKAN: "Perlu Perbaikan",
  DITERUSKAN: "Diteruskan",
  HASIL_TERKONFIRMASI: "Hasil Terkonfirmasi",
  DITUTUP_BERALASAN: "Ditutup Beralasan",
};

const ROLE_LABELS: Readonly<Record<ActorRole, string>> = {
  warga: "Warga",
  pendamping: "Pendamping",
  petugas: "Petugas",
  publik: "Publik",
  sistem: "Sistem",
};

const SERVICE_LABELS: Readonly<Record<string, string>> = {
  REAKTIVASI_PBI_JKN: "Reaktivasi PBI JKN",
};

const REGION_LABELS: Readonly<Record<string, string>> = {
  "3374": "Kota Semarang (3374)",
};

const UNIT_LABELS: Readonly<Record<string, string>> = {
  DINSOS_SMG: "Dinas Sosial Kota Semarang",
};

const REASON_LABELS: Readonly<Record<string, string>> = {
  DITERIMA_APLIKASI: "Pengajuan diterima di aplikasi dan nomor resi diterbitkan",
  PENGAJUAN_BARU: "Pengajuan baru diterima dan nomor resi diterbitkan",
  MULAI_PEMERIKSAAN: "Petugas memulai pemeriksaan kelengkapan berkas",
  BERKAS_LENGKAP: "Petugas menyatakan berkas lengkap dan tenggat pemeriksaan dimulai",
  BERKAS_KURANG: "Petugas meminta perbaikan atau pelengkapan berkas",
  PERBAIKAN_DIKIRIM: "Perbaikan berkas diterima untuk diperiksa kembali",
  DITERUSKAN_INSTANSI: "Berkas diteruskan ke instansi tujuan untuk tindak lanjut",
  DITERUSKAN_KE_INSTANSI: "Berkas diteruskan ke instansi tujuan untuk tindak lanjut",
  TENGGAT_TERLAMPAUI: "Tenggat waktu (SLA) tahap aktif terlampaui",
  JEDA_SELESAI: "Jeda tenggat diakhiri dan perhitungan waktu dilanjutkan",
  JEDA_LAINNYA: "Jeda tenggat dimulai oleh petugas",
  ESKALASI_DISETUJUI: "Draf eskalasi keterlambatan disetujui petugas",
  ESKALASI_DIKIRIM: "Draf eskalasi keterlambatan telah dikirim dengan bukti pengiriman",
  HASIL_AKTIF: "Hasil terkonfirmasi aktif berdasarkan bukti resmi",
  KEPESERTAAN_AKTIF: "Hasil terkonfirmasi kepesertaan aktif berdasarkan bukti resmi",
  DITUTUP_TIDAK_LAYAK: "Kasus ditutup beralasan berdasarkan hasil verifikasi",
  DITUTUP_ADMINISTRATIF: "Kasus ditutup secara administratif",
  LAINNYA: "Pembaruan status atau catatan tindak lanjut oleh petugas",
};

const VALID_STAGES: ReadonlySet<string> = new Set(Object.keys(STAGE_LABELS));

/** Rekaman draf eskalasi lengkap (selaras dengan model `EscalationDraft` di Prisma). */
export interface EscalationDraftRecord {
  deadlineId: string;
  caseId: string;
  receipt: string;
  status: EscalationDraftStatus;
  content: EscalationDraftContent;
  createdAt: string;
  updatedAt: string;
  reviewedById?: string;
  approvedAt?: string;
  sentEvidenceId?: string;
  sentAt?: string;
}

/** Adapter penyimpanan draf agar idempotensi per `deadlineId` terjaga (Prisma / in-memory). */
export interface EscalationDraftStore {
  getByDeadlineId(deadlineId: string): Promise<EscalationDraftRecord | null>;
  saveIfAbsent(record: EscalationDraftRecord): Promise<{
    created: boolean;
    record: EscalationDraftRecord;
  }>;
  update(record: EscalationDraftRecord): Promise<EscalationDraftRecord>;
}

export interface SmartEscalationOptions {
  toggles: AiModuleToggleStore;
  llm?: LlmProvider;
  /** Penyimpanan draf untuk menjamin idempotensi 1 draf per `deadlineId`. */
  draftStore?: EscalationDraftStore;
  /**
   * Jika `true` (default), kegagalan/timeout LLM otomatis turun ke templat baku
   * (`status: "siap", mode: "fallback"`). Jika `false`, mengembalikan `status: "gagal"`
   * lengkap dengan `fallback` draf templat.
   */
  fallbackToTemplateOnLlmError?: boolean;
  /** Sinyal pembatalan/batas waktu dari antrean `ai_job` backend. */
  signal?: AbortSignal;
}

export interface EscalationRevisionPatch {
  ringkasanNarasi?: string;
  permintaanTindakLanjut?: string;
  tujuanInstansi?: string;
  reviewedById: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Penyimpanan in-memory untuk pengujian & simulasi idempotensi
// ---------------------------------------------------------------------------

/** Buat store draf eskalasi in-memory dengan kunci unik `deadlineId`. */
export function createMemoryEscalationDraftStore(): EscalationDraftStore {
  const map = new Map<string, EscalationDraftRecord>();
  const clone = (r: EscalationDraftRecord): EscalationDraftRecord => ({
    ...r,
    content: {
      ...r.content,
      kronologiTerverifikasi: r.content.kronologiTerverifikasi.map((k) => ({ ...k })),
    },
  });

  return {
    async getByDeadlineId(deadlineId: string): Promise<EscalationDraftRecord | null> {
      const found = map.get(deadlineId);
      return found ? clone(found) : null;
    },
    async saveIfAbsent(record: EscalationDraftRecord) {
      const existing = map.get(record.deadlineId);
      if (existing) {
        return { created: false, record: clone(existing) };
      }
      const saved = clone(record);
      map.set(record.deadlineId, saved);
      return { created: true, record: clone(saved) };
    },
    async update(record: EscalationDraftRecord) {
      const saved = clone(record);
      map.set(record.deadlineId, saved);
      return clone(saved);
    },
  };
}

// ---------------------------------------------------------------------------
// Pemformatan waktu WIB, label domain, dan penyaringan PII
// ---------------------------------------------------------------------------

/** Format stempel ISO 8601 ke format WIB deterministik (UTC+7, tidak bergantung lokal OS). */
export function formatWib(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "Waktu tidak valid";
  const wib = new Date(ms + WIB_OFFSET_MS);
  const dd = String(wib.getUTCDate()).padStart(2, "0");
  const mon = BULAN_ID[wib.getUTCMonth()] ?? "Jan";
  const yyyy = wib.getUTCFullYear();
  const hh = String(wib.getUTCHours()).padStart(2, "0");
  const mm = String(wib.getUTCMinutes()).padStart(2, "0");
  return `${dd} ${mon} ${yyyy}, ${hh}:${mm} WIB`;
}

function formatDurationMinutes(minutes: number): string {
  const rounded = Math.max(0, Math.round(minutes));
  if (rounded < 60) return `${rounded} menit`;
  const hours = Math.floor(rounded / 60);
  const rem = rounded % 60;
  return rem === 0 ? `${hours} jam` : `${hours} jam ${rem} menit`;
}

function describeReasonCode(reasonCode: string, destinationCode?: string | null): string {
  const clean = reasonCode.trim().toUpperCase();
  const dest = destinationCode?.trim() ?? "";
  const destText = dest && dest.toUpperCase() !== "LAINNYA" ? dest : "";
  if (REASON_LABELS[clean]) {
    if (clean === "DITERUSKAN_INSTANSI" || clean === "DITERUSKAN_KE_INSTANSI") {
      return destText
        ? `${REASON_LABELS[clean]} (${destText})`
        : REASON_LABELS[clean];
    }
    return REASON_LABELS[clean];
  }
  if (clean.startsWith("JEDA_") && clean.length > 5) {
    const detail = clean.slice(5).replace(/_/g, " ").toLowerCase();
    return `Jeda tenggat dimulai (${detail})`;
  }
  const readable = clean.replace(/_/g, " ").toLowerCase();
  return destText
    ? `Pembaruan status (${readable}) menuju ${destText}`
    : `Pembaruan status (${readable})`;
}

function sanitizeClean(text: string): { ok: true; text: string } | { ok: false } {
  const res = redactText(text);
  if (!res.terverifikasiBersih) return { ok: false };
  return { ok: true, text: res.teksTersensor };
}

function selectVerifiedEvents(
  events: readonly VerifiedCaseEventInput[],
  coveredSeq: number,
): VerifiedCaseEventInput[] {
  return [...events]
    .filter((e) => e.verified && Number.isInteger(e.seq) && e.seq > 0 && e.seq <= coveredSeq)
    .sort((a, b) => a.seq - b.seq);
}

// ---------------------------------------------------------------------------
// Penyusunan templat deterministik (fallback AI mati & dasar draf PDF)
// ---------------------------------------------------------------------------

/** Susun `EscalationDraftContent` deterministik & bebas PII dari riwayat terverifikasi. */
export function buildTemplateEscalationDraft(
  input: EscalationInput,
): { ok: true; content: EscalationDraftContent } | { ok: false; reason: string } {
  const verifiedEvents = selectVerifiedEvents(input.events, input.verification.coveredSeq);
  if (verifiedEvents.length === 0) {
    return { ok: false, reason: "Tidak ditemukan peristiwa terverifikasi yang tercakup checkpoint." };
  }

  const labelTahap = STAGE_LABELS[input.stage];
  const rawReceipt = input.receipt?.trim() ?? "";
  const rawService = input.serviceCode?.trim() ?? "";
  const rawRegion = input.regionCode?.trim() ?? "";
  const rawUnit = input.unitCode?.trim() ?? "";
  const layanan = rawService ? (SERVICE_LABELS[rawService] ?? rawService) : "";
  const wilayah = rawRegion ? (REGION_LABELS[rawRegion] ?? rawRegion) : "";
  const unitPemeriksa = rawUnit ? (UNIT_LABELS[rawUnit] ?? rawUnit) : "";
  const waktuMulai = input.deadlineStartedAt?.trim() ? formatWib(input.deadlineStartedAt) : "";
  const waktuDeteksi = formatWib(input.detectedAt);
  const lewatMenit = Math.max(1, Math.round(input.overdueMinutes));
  const targetText =
    typeof input.targetMinutes === "number" &&
    Number.isFinite(input.targetMinutes) &&
    input.targetMinutes > 0
      ? formatDurationMinutes(input.targetMinutes)
      : "";
  const lewatText = formatDurationMinutes(lewatMenit);

  const safeTujuanRaw = sanitizeClean(input.tujuanInstansi.trim());
  const rawLabelTenggat = input.deadlineLabel?.trim() ?? "";
  const safeLabelTenggat = rawLabelTenggat
    ? sanitizeClean(rawLabelTenggat)
    : { ok: true as const, text: "" };
  if (!safeTujuanRaw.ok || !safeLabelTenggat.ok) {
    return { ok: false, reason: "Penyamaran privasi pada metadata eskalasi gagal diverifikasi." };
  }
  const safeTujuan = {
    ok: true as const,
    text:
      safeTujuanRaw.text.toUpperCase() === "LAINNYA"
        ? "instansi tujuan terkait"
        : safeTujuanRaw.text,
  };

  // Jangan mendobel durasi jika `deadlineLabel` sudah memuat durasi (mis. "15 menit jam kantor")
  // dan jangan mengisi target jika `targetMinutes` bernilai undefined.
  const labelSudahAdaDurasi = /\b\d+\s*(?:menit|jam)\b/i.test(safeLabelTenggat.text);
  const resolvedLabelTenggat = safeLabelTenggat.text
    ? targetText && !labelSudahAdaDurasi
      ? `${safeLabelTenggat.text} (${targetText})`
      : safeLabelTenggat.text
    : targetText;

  const kronologi: EscalationDraftContent["kronologiTerverifikasi"] = [];
  for (const ev of verifiedEvents) {
    const rawUraian = describeReasonCode(ev.reasonCode, ev.destinationCode);
    const safeUraian = sanitizeClean(rawUraian);
    const safeCode = sanitizeClean(ev.reasonCode.trim());
    if (!safeUraian.ok || !safeCode.ok) {
      return { ok: false, reason: "Penyamaran privasi pada uraian peristiwa gagal diverifikasi." };
    }
    kronologi.push({
      seq: ev.seq,
      waktuWib: formatWib(ev.occurredAt),
      peranPelaku: ev.actorRole,
      tahap: ev.stage,
      kodeAlasan: safeCode.text,
      uraian: safeUraian.text,
      terverifikasi: true,
    });
  }

  const subjekKasus = rawReceipt ? `Kasus dengan nomor resi ${rawReceipt}` : "Kasus ini";
  const infoLayananWilayah =
    layanan && wilayah
      ? ` untuk layanan ${layanan} (${wilayah})`
      : layanan
        ? ` untuk layanan ${layanan}`
        : wilayah
          ? ` (${wilayah})`
          : "";

  const kalimatTenggat = resolvedLabelTenggat
    ? waktuMulai
      ? `Tenggat "${resolvedLabelTenggat}" dimulai pada ${waktuMulai} dan terdeteksi melewati batas waktu sebesar ${lewatText} pada ${waktuDeteksi}.`
      : `Tenggat "${resolvedLabelTenggat}" terdeteksi melewati batas waktu sebesar ${lewatText} pada ${waktuDeteksi}.`
    : waktuMulai
      ? `Tahap ini dimulai pada ${waktuMulai} dan terdeteksi melewati batas waktu sebesar ${lewatText} pada ${waktuDeteksi}.`
      : `Keterlambatan tercatat sebesar ${lewatText} pada ${waktuDeteksi}.`;

  const rawNarasi = [
    `${subjekKasus}${infoLayananWilayah} mengalami keterlambatan pada tahap ${labelTahap}.`,
    kalimatTenggat,
    `Seluruh ${kronologi.length} peristiwa riwayat hingga urutan #${input.verification.coveredSeq} telah terverifikasi utuh pada rantai hash tanpa memuat identitas pribadi pemohon.`,
  ].join(" ");

  const acuanResi = rawReceipt ? `resi ${rawReceipt}` : "kasus ini";
  const rawPermintaan = `Mohon tindak lanjut percepatan pemeriksaan dan kepastian status untuk ${acuanResi} pada tahap ${labelTahap} oleh ${safeTujuan.text} sesuai standar pelayanan yang berlaku, serta pencatatan bukti tindak lanjut pada sistem Runutera.`;

  const safeNarasi = sanitizeClean(rawNarasi);
  const safePermintaan = sanitizeClean(rawPermintaan);
  if (!safeNarasi.ok || !safePermintaan.ok) {
    return { ok: false, reason: "Penyamaran privasi pada ringkasan draf gagal diverifikasi." };
  }

  return {
    ok: true,
    content: {
      versiTemplat: "v1",
      idempotencyKey: input.deadlineId,
      modePenyusunan: "templat_fallback",
      nomorResi: rawReceipt,
      layanan,
      wilayah,
      unitPemeriksa,
      tahapTertunda: input.stage,
      labelTahapTertunda: labelTahap,
      tujuanInstansi: safeTujuan.text,
      waktuMulaiTenggatWib: waktuMulai,
      waktuTerdeteksiWib: waktuDeteksi,
      lewatMenit,
      labelTenggat: resolvedLabelTenggat,
      kronologiTerverifikasi: kronologi,
      ringkasanNarasi: safeNarasi.text,
      permintaanTindakLanjut: safePermintaan.text,
      catatanPersetujuan:
        "Draf ini disusun otomatis dari riwayat terverifikasi (bebas identitas pribadi) dan WAJIB ditinjau serta disetujui petugas sebelum PDF digunakan atau dikirim.",
    },
  };
}

// ---------------------------------------------------------------------------
// Sintesis narasi formal via LLM Free Tier (opsional, grounded, bebas PII)
// ---------------------------------------------------------------------------

const ESCALATION_SYSTEM_PROMPT = [
  "Anda adalah asisten Smart Escalation Runutera yang menyusun narasi draf surat tindak lanjut keterlambatan layanan publik.",
  "Aturan ketat:",
  "1. Gunakan HANYA fakta dari <fakta_terverifikasi> (tahap tertunda, waktu WIB, keterlambatan, dan urutan kronologi yang tersedia).",
  "2. DILARANG menambahkan nama warga, NIK, nomor HP, alamat pribadi, nomor resi, target tenggat, atau waktu mulai tenggat bila tidak tertulis di <fakta_terverifikasi>.",
  "3. Gunakan bahasa Indonesia formal, objektif, ringkas, dan tidak menuduh.",
  '4. Keluaran WAJIB berupa JSON murni tanpa teks lain: {"ringkasanNarasi": string, "permintaanTindakLanjut": string}.',
].join("\n");

function buildEscalationPrompt(template: EscalationDraftContent): string {
  const timeline = template.kronologiTerverifikasi
    .map(
      (k) =>
        `- #${k.seq} | ${k.waktuWib} | ${ROLE_LABELS[k.peranPelaku]} | ${STAGE_LABELS[k.tahap]} | ${k.uraian}`,
    )
    .join("\n");

  const lines = ["<fakta_terverifikasi>"];
  if (template.nomorResi) lines.push(`Nomor Resi: ${template.nomorResi}`);
  if (template.layanan) lines.push(`Layanan: ${template.layanan}`);
  if (template.wilayah) lines.push(`Wilayah: ${template.wilayah}`);
  if (template.unitPemeriksa) lines.push(`Unit Pemeriksa: ${template.unitPemeriksa}`);
  lines.push(`Tujuan Instansi: ${template.tujuanInstansi}`);
  lines.push(`Tahap Tertunda: ${template.labelTahapTertunda}`);
  if (template.labelTenggat) lines.push(`Aturan Tenggat: ${template.labelTenggat}`);
  if (template.waktuMulaiTenggatWib) {
    lines.push(`Mulai Tenggat: ${template.waktuMulaiTenggatWib}`);
  }
  lines.push(
    `Terdeteksi Lewat: ${template.waktuTerdeteksiWib} (lewat ${formatDurationMinutes(template.lewatMenit)})`,
  );
  lines.push("Kronologi Terverifikasi:", timeline, "</fakta_terverifikasi>");
  return lines.join("\n");
}

function parseEscalationLlmJson(
  raw: string,
): { ringkasanNarasi: string; permintaanTindakLanjut: string } | null {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const ringkasanNarasi =
      typeof parsed.ringkasanNarasi === "string" ? parsed.ringkasanNarasi.trim() : "";
    const permintaanTindakLanjut =
      typeof parsed.permintaanTindakLanjut === "string"
        ? parsed.permintaanTindakLanjut.trim()
        : "";
    if (!ringkasanNarasi || !permintaanTindakLanjut) return null;
    if (
      ringkasanNarasi.length > MAX_EDIT_FIELD_CHARS ||
      permintaanTindakLanjut.length > MAX_EDIT_FIELD_CHARS
    ) {
      return null;
    }
    return { ringkasanNarasi, permintaanTindakLanjut };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Entry point utama A03 Smart Escalation
// ---------------------------------------------------------------------------

function validateInput(input: EscalationInput): string | null {
  if (!input || typeof input !== "object") return "Masukan eskalasi tidak valid.";
  if (typeof input.caseId !== "string" || !input.caseId.trim()) return "ID kasus wajib diisi.";
  if (input.receipt !== undefined && typeof input.receipt !== "string") {
    return "Nomor resi harus berupa teks.";
  }
  if (typeof input.deadlineId !== "string" || !input.deadlineId.trim()) {
    return "ID tenggat (deadlineId) wajib diisi.";
  }
  if (!VALID_STAGES.has(input.stage)) return "Tahap kasus tidak valid.";
  if (typeof input.tujuanInstansi !== "string" || !input.tujuanInstansi.trim()) {
    return "Tujuan instansi eskalasi wajib diisi.";
  }
  if (!Number.isFinite(input.overdueMinutes) || input.overdueMinutes <= 0) {
    return "Keterlambatan harus lebih dari 0 menit.";
  }
  if (
    input.targetMinutes !== undefined &&
    (!Number.isFinite(input.targetMinutes) || input.targetMinutes <= 0)
  ) {
    return "Target menit tenggat tidak valid.";
  }
  if (
    input.deadlineStartedAt !== undefined &&
    input.deadlineStartedAt !== "" &&
    !Number.isFinite(Date.parse(input.deadlineStartedAt))
  ) {
    return "Format waktu mulai tenggat tidak valid.";
  }
  if (!Number.isFinite(Date.parse(input.detectedAt))) {
    return "Format waktu deteksi tidak valid.";
  }
  if (!Array.isArray(input.events)) return "Daftar peristiwa kasus tidak valid.";
  return null;
}

export async function runSmartEscalation(
  input: EscalationInput,
  options: SmartEscalationOptions,
): Promise<AiOutcome<EscalationDraftContent, EscalationDraftContent>> {
  try {
    const inputErr = validateInput(input);
    if (inputErr) {
      return { status: "gagal", kode: "invalid_input", alasan: inputErr };
    }

    // 1) Fail-closed verifikasi keutuhan riwayat (berlaku bahkan saat A03 mati!)
    if (!input.verification || input.verification.status !== "utuh") {
      const rusak = input.verification?.status === "rusak";
      const detail = input.verification?.reason ? ` (${input.verification.reason})` : "";
      return {
        status: "ditahan",
        kode: rusak ? "verifikasi_riwayat_rusak" : "riwayat_belum_diverifikasi",
        alasan: rusak
          ? `Verifikasi keutuhan riwayat gagal${detail}. Proses eskalasi ditahan menunggu pemeriksaan petugas.`
          : "Keutuhan riwayat belum diverifikasi. Proses eskalasi ditahan menunggu pemeriksaan petugas.",
      };
    }

    // 2) Cek sakelar modul A03 & idempotensi per deadlineId
    const a03Enabled = await options.toggles.isEnabled("A03");
    if (options.draftStore) {
      const existing = await options.draftStore.getByDeadlineId(input.deadlineId);
      if (existing) {
        if (!a03Enabled) {
          return {
            status: "mati",
            alasan:
              "Modul A03 (Smart Escalation) dimatikan; menggunakan draf templat terverifikasi yang sudah tersimpan.",
            fallback: existing.content,
          };
        }
        return {
          status: "siap",
          mode: existing.content.modePenyusunan === "ai" ? "ai" : "fallback",
          data: existing.content,
        };
      }
    }

    // 3) Susun draf templat terverifikasi terlebih dahulu (wajib bersih PII & punya peristiwa terverifikasi)
    const templateRes = buildTemplateEscalationDraft(input);
    if (!templateRes.ok) {
      return {
        status: "ditahan",
        kode: "riwayat_tidak_memenuhi",
        alasan: `${templateRes.reason} Proses eskalasi ditahan menunggu pemeriksaan petugas.`,
      };
    }
    const templateContent = templateRes.content;

    const persistDraft = async (content: EscalationDraftContent): Promise<EscalationDraftContent> => {
      if (!options.draftStore) return content;
      const saved = await options.draftStore.saveIfAbsent({
        deadlineId: input.deadlineId,
        caseId: input.caseId,
        receipt: input.receipt?.trim() ?? "",
        status: "draf",
        content,
        createdAt: input.detectedAt,
        updatedAt: input.detectedAt,
      });
      return saved.record.content;
    };

    // 4) Saat A03 mati, formulir PDF memakai templat dari riwayat terverifikasi
    if (!a03Enabled) {
      const storedFallback = await persistDraft(templateContent);
      return {
        status: "mati",
        alasan:
          "Modul A03 (Smart Escalation) dimatikan; draf PDF diisi otomatis menggunakan templat baku dari riwayat terverifikasi.",
        fallback: storedFallback,
      };
    }

    // 5) Jika LLM tidak tersedia, gunakan templat terverifikasi (0 token)
    if (!options.llm || !options.llm.isAvailable()) {
      const stored = await persistDraft(templateContent);
      return { status: "siap", mode: "fallback", data: stored };
    }

    // 6) Rangkai narasi formal lewat LLM Free Tier (prompt bebas PII)
    const llmRes = await options.llm.generate({
      systemPrompt: ESCALATION_SYSTEM_PROMPT,
      userPrompt: buildEscalationPrompt(templateContent),
      maxOutputTokens: 512,
      temperature: 0.1,
      jsonMode: true,
      signal: options.signal,
    });

    if (!llmRes.ok) {
      const degrade = options.fallbackToTemplateOnLlmError ?? true;
      const storedFallback = await persistDraft(templateContent);
      if (degrade) {
        return { status: "siap", mode: "fallback", data: storedFallback };
      }
      return {
        status: "gagal",
        kode: llmRes.code,
        alasan: llmRes.message,
        timedOut: llmRes.timedOut,
        fallback: storedFallback,
      };
    }

    const parsed = parseEscalationLlmJson(llmRes.text);
    if (!parsed) {
      const stored = await persistDraft(templateContent);
      return { status: "siap", mode: "fallback", data: stored };
    }

    // 7) Defense-in-depth: pastikan keluaran LLM tidak mengandung PII sebelum disimpan
    const cleanNarasi = sanitizeClean(parsed.ringkasanNarasi);
    const cleanPermintaan = sanitizeClean(parsed.permintaanTindakLanjut);
    if (!cleanNarasi.ok || !cleanPermintaan.ok) {
      const stored = await persistDraft(templateContent);
      return { status: "siap", mode: "fallback", data: stored };
    }

    const aiContent: EscalationDraftContent = {
      ...templateContent,
      modePenyusunan: "ai",
      ringkasanNarasi: cleanNarasi.text,
      permintaanTindakLanjut: cleanPermintaan.text,
    };

    const stored = await persistDraft(aiContent);
    return {
      status: "siap",
      mode: stored.modePenyusunan === "ai" ? "ai" : "fallback",
      data: stored,
    };
  } catch {
    return {
      status: "gagal",
      kode: "a03_error",
      alasan: "Gagal menyusun draf eskalasi; silakan tinjau riwayat kasus secara manual.",
    };
  }
}

// ---------------------------------------------------------------------------
// Alur tinjauan petugas, koreksi, persetujuan, bukti pengiriman, & templat teks PDF
// ---------------------------------------------------------------------------

/** PDF draf tindak lanjut hanya boleh dipakai/diunduh resmi setelah disetujui petugas. */
export function canUseEscalationPdf(status: EscalationDraftStatus): boolean {
  return status === "disetujui" || status === "dikirim";
}

/** Validasi aturan transisi status draf eskalasi (`draf` -> `disetujui` -> `dikirim`). */
export function checkEscalationTransition(
  currentStatus: EscalationDraftStatus,
  targetStatus: EscalationDraftStatus,
  ctx: { reviewedById?: string | null; sentEvidenceId?: string | null } = {},
): EscalationTransitionCheck {
  if (currentStatus === targetStatus) {
    return { bolehTransisi: false, alasan: "Status draf sudah berada pada tahap tersebut." };
  }
  if (currentStatus === "draf" && targetStatus === "disetujui") {
    if (!ctx.reviewedById?.trim()) {
      return {
        bolehTransisi: false,
        alasan: "Persetujuan draf wajib mencantumkan identitas petugas peninjau.",
      };
    }
    return { bolehTransisi: true };
  }
  if (currentStatus === "draf" && targetStatus === "dikirim") {
    return {
      bolehTransisi: false,
      alasan: "Draf wajib ditinjau dan disetujui petugas terlebih dahulu sebelum dikirim.",
    };
  }
  if (currentStatus === "disetujui" && targetStatus === "dikirim") {
    if (!ctx.sentEvidenceId?.trim()) {
      return {
        bolehTransisi: false,
        alasan: "Status 'Dikirim' wajib menyertakan bukti pengiriman (sentEvidenceId).",
      };
    }
    return { bolehTransisi: true };
  }
  return {
    bolehTransisi: false,
    alasan: `Transisi status dari '${currentStatus}' ke '${targetStatus}' tidak diizinkan.`,
  };
}

/** Petugas mengoreksi isi draf (hanya saat status masih `draf`, tetap tersaring PII). */
export function reviseEscalationDraft(
  record: EscalationDraftRecord,
  patch: EscalationRevisionPatch,
): { ok: true; record: EscalationDraftRecord } | { ok: false; alasan: string } {
  if (record.status !== "draf") {
    return {
      ok: false,
      alasan: "Hanya draf berstatus 'draf' yang dapat dikoreksi sebelum persetujuan.",
    };
  }
  if (!patch.reviewedById?.trim()) {
    return { ok: false, alasan: "Identitas petugas pengoreksi wajib diisi." };
  }

  const nextContent: EscalationDraftContent = {
    ...record.content,
    kronologiTerverifikasi: record.content.kronologiTerverifikasi.map((k) => ({ ...k })),
  };

  for (const key of ["ringkasanNarasi", "permintaanTindakLanjut", "tujuanInstansi"] as const) {
    const raw = patch[key];
    if (raw === undefined) continue;
    if (typeof raw !== "string" || !raw.trim() || raw.length > MAX_EDIT_FIELD_CHARS) {
      return { ok: false, alasan: `Isian koreksi '${key}' tidak valid.` };
    }
    const clean = sanitizeClean(raw.trim());
    if (!clean.ok) {
      return {
        ok: false,
        alasan: "Koreksi ditolak karena penyamaran privasi tidak terverifikasi bersih.",
      };
    }
    nextContent[key] = clean.text;
  }

  return {
    ok: true,
    record: {
      ...record,
      content: nextContent,
      reviewedById: patch.reviewedById.trim(),
      updatedAt: patch.updatedAt,
    },
  };
}

/** Petugas menyetujui draf agar PDF siap digunakan. */
export function approveEscalationDraft(
  record: EscalationDraftRecord,
  params: { reviewedById: string; approvedAt: string },
): { ok: true; record: EscalationDraftRecord } | { ok: false; alasan: string } {
  const check = checkEscalationTransition(record.status, "disetujui", {
    reviewedById: params.reviewedById,
  });
  if (!check.bolehTransisi) {
    return { ok: false, alasan: check.alasan ?? "Transisi persetujuan ditolak." };
  }
  return {
    ok: true,
    record: {
      ...record,
      status: "disetujui",
      reviewedById: params.reviewedById.trim(),
      approvedAt: params.approvedAt,
      updatedAt: params.approvedAt,
    },
  };
}

/** Tandai draf sebagai `dikirim` (wajib sudah `disetujui` dan memiliki bukti pengiriman). */
export function markEscalationSent(
  record: EscalationDraftRecord,
  params: { sentEvidenceId: string; sentAt: string },
): { ok: true; record: EscalationDraftRecord } | { ok: false; alasan: string } {
  const check = checkEscalationTransition(record.status, "dikirim", {
    sentEvidenceId: params.sentEvidenceId,
  });
  if (!check.bolehTransisi) {
    return { ok: false, alasan: check.alasan ?? "Transisi pengiriman ditolak." };
  }
  return {
    ok: true,
    record: {
      ...record,
      status: "dikirim",
      sentEvidenceId: params.sentEvidenceId.trim(),
      sentAt: params.sentAt,
      updatedAt: params.sentAt,
    },
  };
}

/**
 * Render struktur teks baku dari `EscalationDraftContent` (siap dicetak ke PDF
 * via `@react-pdf/renderer` di Cicilan 6 maupun pratinjau layar petugas).
 */
export function renderEscalationDocumentText(
  content: EscalationDraftContent,
  status: EscalationDraftStatus,
): string {
  const banner = canUseEscalationPdf(status)
    ? "SURAT PERMINTAAN TINDAK LANJUT KETERLAMBATAN LAYANAN"
    : "[DRAF — BELUM DISETUJUI PETUGAS, BELUM DAPAT DIGUNAKAN SEBAGAI PDF RESMI]";

  const timelineLines = content.kronologiTerverifikasi.map(
    (k) =>
      `  ${k.seq}. [${k.waktuWib}] (${ROLE_LABELS[k.peranPelaku]} — ${STAGE_LABELS[k.tahap]}) ${k.uraian}`,
  );

  const metaLines: string[] = [banner];
  if (content.nomorResi) metaLines.push(`Nomor Resi       : ${content.nomorResi}`);
  if (content.layanan) metaLines.push(`Layanan          : ${content.layanan}`);
  if (content.wilayah) metaLines.push(`Wilayah          : ${content.wilayah}`);
  if (content.unitPemeriksa) metaLines.push(`Unit Pemeriksa   : ${content.unitPemeriksa}`);
  metaLines.push(`Tujuan Instansi  : ${content.tujuanInstansi}`);
  metaLines.push(`Tahap Tertunda   : ${content.labelTahapTertunda}`);
  if (content.labelTenggat) metaLines.push(`Aturan Tenggat   : ${content.labelTenggat}`);
  if (content.waktuMulaiTenggatWib) {
    metaLines.push(`Mulai Tenggat    : ${content.waktuMulaiTenggatWib}`);
  }
  metaLines.push(
    `Terdeteksi Lewat : ${content.waktuTerdeteksiWib} (+${formatDurationMinutes(content.lewatMenit)})`,
  );

  return [
    ...metaLines,
    "",
    "URUTAN KRONOLOGI TERVERIFIKASI (BEBAS IDENTITAS PRIBADI):",
    ...timelineLines,
    "",
    "RINGKASAN:",
    content.ringkasanNarasi,
    "",
    "PERMINTAAN TINDAK LANJUT:",
    content.permintaanTindakLanjut,
    "",
    "CATATAN PERSETUJUAN:",
    content.catatanPersetujuan,
  ].join("\n");
}

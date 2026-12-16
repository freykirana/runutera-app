/**
 * Kontrak data modul AI Runutera (A01–A04).
 *
 * Diselaraskan dengan:
 * - `prisma/schema.prisma` pada branch `origin/backend` (Tahap 1–5)
 * - Istilah resmi di `CONTEXT.md` dan spesifikasi di `docs/AI_PLAN.md`
 *
 * Semua modul AI bersifat human-in-the-loop (asisten), berjalan di sisi server,
 * dan wajib memiliki jalur manual/fallback saat modul mati atau gagal.
 */

// ---------------------------------------------------------------------------
// Identitas modul, status job, dan tahapan backend
// ---------------------------------------------------------------------------

/** Kode empat modul asisten AI sesuai tabel `AiModule` & `scripts/ai.ts`. */
export type AiModuleCode = "A01" | "A02" | "A03" | "A04";

/** Modul AI yang diproses lewat antrean `AiJob` (`ai_job`) di backend. */
export type AiJobModuleCode = "A02" | "A03" | "A04";

/** Status job pada tabel `AiJob` di `origin/backend`. */
export type AiJobStatus =
  | "antre"
  | "berjalan"
  | "selesai"
  | "gagal"
  | "timed_out";

/** Enum `Stage` pada `prisma/schema.prisma` di `origin/backend`. */
export type BackendStage =
  | "DIAJUKAN"
  | "PEMERIKSAAN"
  | "PERLU_PERBAIKAN"
  | "DITERUSKAN"
  | "HASIL_TERKONFIRMASI"
  | "DITUTUP_BERALASAN";

/** Peran pengguna sesuai `CONTEXT.md` dan `origin/backend`. */
export type ActorRole = "warga" | "pendamping" | "petugas" | "publik" | "sistem";

/**
 * Hasil standar eksekusi modul AI.
 * - `siap`     : keluaran tersedia (baik dari AI maupun fallback terstruktur).
 * - `mati`     : sakelar `AiModule.enabled = false`; pemanggil menampilkan mode manual.
 * - `ditahan`  : fail-closed (mis. sensor privasi A02 gagal atau verifikasi A03 rusak).
 * - `gagal`    : error/timeout tak terduga; fitur inti tetap berjalan lewat fallback.
 */
export type AiOutcome<T, TFallback = T> =
  | { status: "siap"; mode: "ai" | "fallback"; data: T }
  | { status: "mati"; alasan: string; fallback: TFallback }
  | { status: "ditahan"; alasan: string; kode: string }
  | {
      status: "gagal";
      alasan: string;
      kode: string;
      timedOut?: boolean;
      fallback?: TFallback;
    };

/** Adapter minimal untuk membaca sakelar `AiModule` (Prisma atau in-memory). */
export interface AiModuleToggleStore {
  isEnabled(module: AiModuleCode): Promise<boolean>;
}

// ---------------------------------------------------------------------------
// Provider LLM (Plug-and-play Free Tier + Mock/Disabled)
// ---------------------------------------------------------------------------

export type LlmProviderKind = "gemini" | "groq" | "none";

export interface LlmGenerateRequest {
  /** Instruksi sistem yang membatasi perilaku asisten (tanpa PII/rahasia). */
  systemPrompt: string;
  /** Prompt pengguna atau konteks terstruktur yang sudah dibersihkan. */
  userPrompt: string;
  /** Batas maksimum token keluaran (default aman: 512). */
  maxOutputTokens?: number;
  /** Suhu sampling (default rendah: 0.1 untuk jawaban faktual/konsisten). */
  temperature?: number;
  /** Minta respons JSON murni bila didukung provider. */
  jsonMode?: boolean;
  /** Sinyal pembatalan/batas waktu eksternal (mis. dari antrean `ai_job` backend). */
  signal?: AbortSignal;
}

export type LlmErrorCode =
  | "ai_disabled"
  | "invalid_input"
  | "timeout"
  | "rate_limited"
  | "upstream_http_error"
  | "invalid_response"
  | "network_error";

export type LlmGenerateResult =
  | {
      ok: true;
      text: string;
      provider: LlmProviderKind;
      model: string;
    }
  | {
      ok: false;
      code: LlmErrorCode;
      message: string;
      provider: LlmProviderKind;
      timedOut?: boolean;
    };

export interface LlmProvider {
  readonly kind: LlmProviderKind;
  readonly model: string;
  isAvailable(): boolean;
  generate(request: LlmGenerateRequest): Promise<LlmGenerateResult>;
}

// ---------------------------------------------------------------------------
// A01 — TanyaSOP (RAG Bersitasi)
// ---------------------------------------------------------------------------

/** Satu potongan (chunk) dokumen SOP resmi yang terindeks lokal. */
export interface SopChunk {
  id: string;
  serviceCode: string;
  regionCode: string;
  version: string;
  /** Judul dokumen resmi (mis. "Panduan PPID Kota Semarang — Reaktivasi PBI JKN"). */
  documentTitle: string;
  /** Bagian/pasal/halaman spesifik untuk sitasi (mis. "Bagian Syarat Dokumen, hal. 1"). */
  sectionRef: string;
  /** Tautan rujukan dokumen resmi. */
  url: string;
  /** Isi teks potongan dokumen SOP. */
  content: string;
  /** Kata kunci tambahan untuk memperkuat retrieval lokal. */
  keywords?: string[];
  /** Penanda topik sensitif (mis. ketidakpastian waktu aktivasi instansi). */
  topic?: "syarat" | "alur" | "tenggat" | "aktivasi" | "kanal" | "umum";
  /** Peringatan wajib tampil bila potongan ini dipakai (mis. perlu konfirmasi lapangan). */
  verificationNote?: string;
}

export interface OfficialConfirmationChannel {
  nama: string;
  keterangan: string;
  tautan?: string;
}

export interface TanyaSopInput {
  pertanyaan: string;
  serviceCode: string;
  regionCode: string;
  /** Versi SOP aktif (mengacu `SopVersion.version`, mis. "2026-1"). */
  sopVersion: string;
}

export interface SopCitation {
  chunkId: string;
  judul: string;
  rujukan: string;
  versi: string;
  tautan: string;
}

export type TanyaSopResolution =
  | "terjawab"
  | "tidak_ada_di_sop"
  | "konflik_sumber"
  | "tidak_dapat_dipastikan";

export interface TanyaSopAnswer {
  resolusi: TanyaSopResolution;
  jawaban: string;
  sumber: SopCitation[];
  /** Wajib terisi bila resolusi bukan `terjawab`. */
  alasanKeterbatasan?: string;
  /** Catatan bila beberapa sumber resmi menyebut hal berbeda (mis. daftar berkas). */
  catatanPerbedaan?: string;
  kanalKonfirmasi?: OfficialConfirmationChannel[];
}

/** Fallback non-AI saat A01 mati (selaras dengan `GET /api/panduan`). */
export interface TanyaSopFallback {
  sopVersion: string;
  url: string;
  requirements: string[];
  faqStatis: { pertanyaan: string; ringkasan: string; rujukan: string }[];
  kanalKonfirmasi: OfficialConfirmationChannel[];
}

// ---------------------------------------------------------------------------
// A02 — Pre-Check Berkas & Sensor Privasi
// ---------------------------------------------------------------------------

/** Status salinan berkas pada `FileAttachment.copyStatus` di `origin/backend`. */
export type FileCopyStatus = "ditahan" | "diperiksa" | "dibagikan";

export type RedactedEntityType = "nik" | "no_hp";

export interface RedactionMatch {
  jenis: RedactedEntityType;
  /** Posisi awal pada teks masukan (indeks karakter). */
  start: number;
  /** Posisi akhir eksklusif pada teks masukan. */
  end: number;
  /** Bentuk pengganti tersensor (tidak pernah menyimpan nilai asli mentah). */
  pengganti: string;
}

export interface TextRedactionResult {
  teksTersensor: string;
  jumlahDisensor: {
    nik: number;
    noHp: number;
  };
  matches: RedactionMatch[];
  /** True bila pemindaian ulang tidak lagi menemukan pola NIK/No. HP bocor. */
  terverifikasiBersih: boolean;
}

export type DetectedDocumentKind =
  | "kartu-keluarga"
  | "surat-keterangan-fktp"
  | "tidak-dikenali";

/** Kotak lokasi teks dari OCR untuk keperluan redaksi piksel gambar/PDF. */
export interface OcrTokenBox {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  page?: number;
}

export interface PreCheckInput {
  fileId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  /** Daftar syarat dari `SopVersion.requirements`. */
  requiredDocuments: string[];
  /** Teks hasil OCR/ekstraksi (jika sudah diekstrak). */
  extractedText?: string;
  /** Kotak token OCR (untuk menyamarkan area piksel gambar/PDF). */
  ocrTokens?: OcrTokenBox[];
  /** Catatan bebas warga (`CaseDetail.note`) yang juga wajib disaring. */
  freeTextNote?: string | null;
  /** Metadata file mentah (akan dihapus pada salinan aman). */
  metadataKeysDetected?: string[];
  /** Jumlah bagian/kata hasil OCR yang berkeyakinan rendah atau tidak terverifikasi. */
  unverifiedCount?: number;
  /** Skor keyakinan rata-rata OCR halaman (0..100) bila berasal dari gambar. */
  ocrConfidence?: number;
  /** Simulasi/indikasi kegagalan OCR atau penyamaran -> wajib fail-closed. */
  extractionError?: string;
}

export interface PreCheckSuggestion {
  jenisTerdeteksi: DetectedDocumentKind;
  keyakinan: "tinggi" | "sedang" | "rendah";
  saranLengkap: boolean;
  temuan: string[];
  /** Saran selalu membutuhkan penilaian petugas (human-in-the-loop). */
  perluPenilaianPetugas: true;
}

export interface PreCheckOutput {
  fileId: string;
  /** Status salinan sesuai `FileAttachment.copyStatus`. */
  copyStatus: FileCopyStatus;
  saran: PreCheckSuggestion;
  teksSalinanTersensor: string | null;
  catatanTersensor: string | null;
  kotakRedaksi: OcrTokenBox[];
  metadataDihapus: boolean;
  ringkasanSensor: {
    nikDisensor: number;
    noHpDisensor: number;
    tidakTerverifikasi?: number;
  };
  /** Terisi bila `copyStatus === "ditahan"` agar petugas memeriksa berkas asli manual. */
  alasanDitahan?: string;
}

// ---------------------------------------------------------------------------
// A03 — Smart Escalation
// ---------------------------------------------------------------------------

/** Status draf eskalasi sesuai `EscalationDraft.status` di `origin/backend`. */
export type EscalationDraftStatus = "draf" | "disetujui" | "dikirim";

/** Status verifikasi riwayat sesuai `VerificationResult.status` di `origin/backend`. */
export type HistoryVerificationStatus = "utuh" | "rusak" | "belum_diverifikasi";

/** Potongan peristiwa dari `CaseEvent` (append-only, bebas PII). */
export interface VerifiedCaseEventInput {
  seq: number;
  occurredAt: string; // ISO 8601
  actorRole: ActorRole;
  stage: BackendStage;
  reasonCode: string;
  destinationCode?: string | null;
  evidenceSha256?: string | null;
  verified: boolean;
}

export interface EscalationInput {
  caseId: string;
  receipt?: string;
  serviceCode?: string;
  regionCode?: string;
  unitCode?: string;
  /** Kunci unik `StageDeadline.id` agar idempoten: 1 draf per kejadian keterlambatan. */
  deadlineId: string;
  stage: BackendStage;
  /** Kosong bila tidak ada tenggat aktif (tidak boleh ditebak dari peristiwa pertama). */
  deadlineStartedAt?: string; // ISO 8601
  deadlineLabel?: string;
  /** Kosong bila tidak ada tenggat aktif (tidak boleh diisi dari `overdueMinutes`). */
  targetMinutes?: number;
  overdueMinutes: number;
  detectedAt: string; // ISO 8601 (dari `simNow`)
  tujuanInstansi: string;
  verification: {
    status: HistoryVerificationStatus;
    reason?: string | null;
    coveredSeq: number;
  };
  events: VerifiedCaseEventInput[];
}

/**
 * Struktur JSON yang disimpan pada `EscalationDraft.content` di PostgreSQL
 * dan dipakai untuk merender draf PDF tindak lanjut.
 */
export interface EscalationDraftContent {
  versiTemplat: "v1";
  /** Kunci idempoten: `deadlineId`. */
  idempotencyKey: string;
  modePenyusunan: "ai" | "templat_fallback";
  nomorResi: string;
  layanan: string;
  wilayah: string;
  unitPemeriksa: string;
  tahapTertunda: BackendStage;
  labelTahapTertunda: string;
  tujuanInstansi: string;
  waktuMulaiTenggatWib: string;
  waktuTerdeteksiWib: string;
  lewatMenit: number;
  labelTenggat: string;
  /** Urutan kronologi terverifikasi dan dijamin bersih dari PII. */
  kronologiTerverifikasi: {
    seq: number;
    waktuWib: string;
    peranPelaku: ActorRole;
    tahap: BackendStage;
    kodeAlasan: string;
    uraian: string;
    terverifikasi: boolean;
  }[];
  ringkasanNarasi: string;
  permintaanTindakLanjut: string;
  catatanPersetujuan: string;
}

export interface EscalationTransitionCheck {
  bolehTransisi: boolean;
  alasan?: string;
}

// ---------------------------------------------------------------------------
// A04 — Detektor Duplikasi Kasus
// ---------------------------------------------------------------------------

/** Keputusan petugas pada `DuplicatePair.decision` di `origin/backend`. */
export type DuplicateDecision = "berkaitan" | "berbeda";

/** Data kasus yang sudah dibatasi pada lingkup akses `unitCode` petugas. */
export interface DuplicateCandidateCase {
  id: string;
  receipt: string;
  ownerId: string;
  serviceCode: string;
  regionCode: string;
  unitCode: string;
  stage: BackendStage;
  createdAt: string; // ISO 8601
  formData: {
    nama?: string;
    nik?: string;
    noHp?: string;
    alamat?: string;
    keperluan?: string;
  };
}

export interface DuplicateScanInput {
  /** Unit penugasan petugas yang sedang memeriksa (`StaffUnit.unitCode`). */
  staffUnitCode: string;
  /** Kasus yang baru masuk atau sedang diperiksa. */
  targetCase: DuplicateCandidateCase;
  /** Daftar kasus lain dari antrean untuk dibandingkan. */
  candidateCases: DuplicateCandidateCase[];
  /** Ambang hari agar dua pengajuan dianggap masih satu periode kejadian (default: 14 hari). */
  samePeriodWindowDays?: number;
  /** Pasangan yang sudah diputuskan petugas (`DuplicatePair`) agar tidak disarankan ulang. */
  decidedPairs?: { caseAId: string; caseBId: string }[];
}

export type DuplicateSignalCode =
  | "nik_sama"
  | "no_hp_sama"
  | "nama_mirip"
  | "alamat_mirip"
  | "pemilik_sama"
  | "layanan_sama"
  | "periode_dekat"
  | "periode_berbeda";

export interface DuplicateSuggestion {
  /** Selalu terurut kanonik (`caseAId < caseBId`) selaras `@@unique([caseAId, caseBId])`. */
  caseAId: string;
  caseBId: string;
  receiptA: string;
  receiptB: string;
  skorKemiripan: number; // 0..100
  sinyal: DuplicateSignalCode[];
  /** Penjelasan manusiawi untuk ditinjau petugas (tanpa membocorkan NIK/No. HP mentah). */
  reason: string;
  periodeBerbeda: boolean;
  /** Penegasan aturan domain: saran tidak pernah memblokir resi/layanan pemohon. */
  memblokirPemohon: false;
}

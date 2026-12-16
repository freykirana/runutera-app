/**
 * A02 (bagian 2) — Pre-Check Berkas & alur salinan aman (fail-closed).
 *
 * Saran kelengkapan bersifat bantuan: petugas yang menilai (`perluPenilaianPetugas: true`).
 * AI tidak pernah menetapkan `copyStatus = "dibagikan"`; paling jauh `"diperiksa"`
 * sampai petugas meninjau salinan. Setiap kegagalan membaca/menyamarkan → salinan DITAHAN.
 * Berkas asli tidak diubah dan hanya boleh dibuka petugas berizin (di luar modul ini).
 */

import {
  joinOcrText,
  normalizeForScan,
  redactOcrTokens,
  redactText,
} from "./a02-redact";
import type {
  AiModuleToggleStore,
  AiOutcome,
  DetectedDocumentKind,
  PreCheckInput,
  PreCheckOutput,
  PreCheckSuggestion,
  TextRedactionResult,
} from "./types";

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const ALLOWED_MIME_TYPES: ReadonlySet<string> = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "text/plain",
]);
const MAX_NOTE_CHARS = 8_000;

export interface ManualChecklistFallback {
  mode: "checklist_manual";
  copyStatus: "ditahan";
  checklist: string[];
  pesan: string;
}

// ---------------------------------------------------------------------------
// Klasifikasi berkas (aturan sederhana)
// ---------------------------------------------------------------------------

const KK_HINTS = ["kartu keluarga", "no kk", "nomor kk", "kepala keluarga", "susunan keluarga"];
const FKTP_HINTS = [
  "surat keterangan",
  "puskesmas",
  "klinik",
  "dokter",
  "fasilitas kesehatan",
  "fktp",
  "rekam medis",
];

const plain = (s: string) =>
  normalizeForScan(s).toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();

function hits(haystack: string, hints: string[]): number {
  return hints.filter((h) => haystack.includes(h)).length;
}

export function classifyDocument(
  text: string,
  filename = "",
): { jenis: DetectedDocumentKind; keyakinan: "tinggi" | "sedang" | "rendah" } {
  const body = plain(text);
  const name = plain(filename);
  const kk = hits(body, KK_HINTS) * 2 + hits(name, KK_HINTS);
  const fktp = hits(body, FKTP_HINTS) * 2 + hits(name, FKTP_HINTS);
  const best = Math.max(kk, fktp);
  if (best === 0 || kk === fktp) return { jenis: "tidak-dikenali", keyakinan: "rendah" };
  const jenis: DetectedDocumentKind = kk > fktp ? "kartu-keluarga" : "surat-keterangan-fktp";
  return { jenis, keyakinan: best >= 4 ? "tinggi" : best >= 2 ? "sedang" : "rendah" };
}

/** Petakan butir syarat SOP (teks bebas) ke jenis berkas yang dikenali. */
export function requirementKind(requirement: string): DetectedDocumentKind {
  const r = plain(requirement);
  if (r.includes("kartu keluarga")) return "kartu-keluarga";
  if (r.includes("surat keterangan")) return "surat-keterangan-fktp";
  return "tidak-dikenali";
}

export const KIND_LABEL: Record<DetectedDocumentKind, string> = {
  "kartu-keluarga": "Kartu Keluarga",
  "surat-keterangan-fktp": "Surat keterangan fasilitas kesehatan tingkat pertama",
  "tidak-dikenali": "tidak dikenali",
};

export interface DocumentCompletenessAudit {
  ok: boolean;
  jenis: DetectedDocumentKind;
  keyakinan: "tinggi" | "sedang" | "rendah";
  missingCount: number;
  alasan: string | null;
}

function estimateTextKkMemberRows(normalized: string): number {
  const genderRows = (
    normalized.match(/\b(?:perempuan|perempu\w{1,3}|laki[-\s]?laki|laki[-\s]?lak\w?)\b/gi) ?? []
  ).length;

  // Hitung peran hubungan dalam tabel (abaikan label header "Nama Kepala Keluarga")
  const withoutHeaderKk = normalized.replace(/\bnama\s+kepala\s+keluarga\b/gi, " ");
  const relationRows = (
    withoutHeaderKk.match(
      /\b(?:kepala\s+keluarga|istri|suami|anak|menantu|cucu|orang\s+tua|mertua|famili\s+lain)\b/gi,
    ) ?? []
  ).length;

  // Hitung tanggal lahir dd-mm-yyyy pada baris tabel (abaikan baris tanda tangan "Kota ..., dd-mm-yyyy")
  let birthDateRows = 0;
  for (const line of normalized.split(/\r?\n/)) {
    if (/\b(?:kota|kabupaten)\s+[a-z]+\s*[,.]/i.test(line)) continue;
    const dates = line.match(/\b\d{2}[-./]\d{2}[-./](?:19|20)\d{2}\b/g);
    if (dates) birthDateRows += dates.length;
  }

  // Cek nomor urut baris anggota di awal baris (mis. baris 1 dan baris 3 terbaca sementara baris 2 pudar)
  let maxSequentialRow = 0;
  const rowNums = new Set<number>();
  for (const m of normalized.matchAll(/(?:^|\n)\s*([1-9]|1[0-5])\s+[a-z]{2,}/gi)) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 15) rowNums.add(n);
  }
  if (rowNums.has(1)) {
    maxSequentialRow = Math.max(...rowNums);
  }

  return Math.max(1, genderRows, relationRows, birthDateRows, maxSequentialRow);
}

/**
 * Periksa kelengkapan struktur data sensitif pada berkas yang terdeteksi:
 * - Kartu Keluarga wajib memuat minimal 1 NIK anggota keluarga (selain `No. KK` bila ada header
 *   `No. KK`), dan bila tabel anggota keluarga terdeteksi (baik dari teks maupun dari jumlah baris
 *   visual tabel `expectedVisualMemberRows`), jumlah nomor 16 digit yang tersensor tidak boleh
 *   kurang dari `No. KK + jumlah baris anggota`.
 * - Berkas apa pun yang memuat label eksplisit `NIK` atau `No. HP` wajib memiliki minimal 1
 *   nilai yang berhasil disamarkan agar tidak meloloskan angka buram yang gagal cocok pola.
 */
export function auditDocumentCompleteness(
  text: string,
  redaction: TextRedactionResult,
  filename = "",
  expectedVisualMemberRows?: number,
): DocumentCompletenessAudit {
  const normalized = normalizeForScan(text);
  const { jenis, keyakinan } = classifyDocument(normalized, filename);

  let missingNik = 0;
  let missingHp = 0;
  const reasons: string[] = [];

  if (jenis === "kartu-keluarga") {
    const hasNoKkHeader = /\b(?:n[o0]|m[io0]|nomor)\.?\s*kk\b/i.test(normalized);
    const textMemberRows = estimateTextKkMemberRows(normalized);
    const visualRows =
      typeof expectedVisualMemberRows === "number" && Number.isFinite(expectedVisualMemberRows)
        ? Math.max(0, Math.trunc(expectedVisualMemberRows))
        : 0;
    const expectedMemberNiks = Math.max(1, textMemberRows, visualRows);
    const expectedTotal16Digits = (hasNoKkHeader ? 1 : 0) + expectedMemberNiks;
    const actual16Digits = redaction.jumlahDisensor.nik;

    if (actual16Digits < expectedTotal16Digits) {
      missingNik = expectedTotal16Digits - actual16Digits;
      if (hasNoKkHeader && actual16Digits <= 1) {
        reasons.push("Kartu Keluarga terdeteksi tetapi NIK anggota keluarga pada tabel tidak ditemukan.");
      } else if (actual16Digits === 0) {
        reasons.push("Kartu Keluarga terdeteksi tetapi NIK anggota keluarga tidak ditemukan.");
      } else {
        const foundMembers = Math.max(0, actual16Digits - (hasNoKkHeader ? 1 : 0));
        reasons.push(
          `Kartu Keluarga terdeteksi tetapi baru ${foundMembers} dari minimal ${expectedMemberNiks} NIK anggota keluarga yang terbaca utuh.`,
        );
      }
    }
  } else if (/\bnik\b/i.test(normalized) && redaction.jumlahDisensor.nik === 0) {
    missingNik = 1;
    reasons.push("Label NIK terdeteksi pada berkas tetapi nomor NIK tidak terbaca utuh.");
  }

  if (
    /\b(?:no\.?\s*hp|nomor\s*hp|handphone|no\.?\s*wa|whatsapp)\b/i.test(normalized) &&
    redaction.jumlahDisensor.noHp === 0
  ) {
    missingHp = 1;
    reasons.push("Label nomor HP terdeteksi pada berkas tetapi nomor tidak terbaca utuh.");
  }

  const missingCount = missingNik + missingHp;
  return {
    ok: missingCount === 0,
    jenis,
    keyakinan,
    missingCount,
    alasan: reasons.length > 0 ? reasons.join(" ") : null,
  };
}

/** Kelengkapan satu kasus: butir syarat SOP yang belum punya berkas terdeteksi. */
export function checkSetCompleteness(
  requiredDocuments: string[],
  detectedKinds: DetectedDocumentKind[],
): { lengkap: boolean; belumAda: string[] } {
  const have = new Set(detectedKinds);
  const belumAda = requiredDocuments.filter((req) => {
    const kind = requirementKind(req);
    return kind === "tidak-dikenali" ? true : !have.has(kind);
  });
  return { lengkap: belumAda.length === 0, belumAda };
}

// ---------------------------------------------------------------------------
// Alur utama
// ---------------------------------------------------------------------------

function hold(alasan: string, kode: string): AiOutcome<PreCheckOutput, ManualChecklistFallback> {
  return { status: "ditahan", alasan, kode };
}

export async function runPreCheck(
  input: PreCheckInput,
  toggles: AiModuleToggleStore,
): Promise<AiOutcome<PreCheckOutput, ManualChecklistFallback>> {
  try {
    if (!(await toggles.isEnabled("A02"))) {
      return {
        status: "mati",
        alasan: "Modul A02 dimatikan; salinan ditahan.",
        fallback: {
          mode: "checklist_manual",
          copyStatus: "ditahan",
          checklist: [...input.requiredDocuments],
          pesan:
            "Pre-check AI tidak aktif. Salinan ditahan; petugas berizin memakai checklist manual dan membuka berkas asli secara sengaja.",
        },
      };
    }

    if (!ALLOWED_MIME_TYPES.has(input.mimeType)) {
      return hold("Jenis berkas tidak didukung; salinan ditahan.", "tipe_tidak_didukung");
    }
    if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0 || input.sizeBytes > MAX_FILE_BYTES) {
      return hold("Ukuran berkas di luar batas; salinan ditahan.", "ukuran_tidak_valid");
    }
    if (input.extractionError) {
      return hold("Pembacaan berkas gagal; salinan ditahan.", "ekstraksi_gagal");
    }

    const tokens = input.ocrTokens ?? [];
    const baseText =
      typeof input.extractedText === "string" && input.extractedText.trim()
        ? input.extractedText
        : joinOcrText(tokens);
    if (!baseText.trim()) {
      return hold("Tidak ada teks terbaca untuk diverifikasi; salinan ditahan.", "tidak_ada_teks");
    }

    const redaction = redactText(baseText);
    if (!redaction.terverifikasiBersih) {
      return hold("Penyamaran data pribadi belum terverifikasi; salinan ditahan.", "sensor_gagal");
    }

    const completeness = auditDocumentCompleteness(baseText, redaction, input.filename);
    if (!completeness.ok) {
      const totalUnverified = Math.max(
        completeness.missingCount,
        Math.trunc(input.unverifiedCount ?? 0) + completeness.missingCount,
      );
      return hold(
        `${completeness.alasan} (${totalUnverified} bagian tidak terverifikasi); salinan tidak dibuat.`,
        "data_sensitif_tidak_lengkap",
      );
    }

    let catatanTersensor: string | null = null;
    let noteCounts = { nik: 0, noHp: 0 };
    if (typeof input.freeTextNote === "string" && input.freeTextNote.length > 0) {
      if (input.freeTextNote.length > MAX_NOTE_CHARS) {
        return hold("Catatan terlalu panjang; salinan ditahan.", "catatan_tidak_valid");
      }
      const note = redactText(input.freeTextNote);
      if (!note.terverifikasiBersih) {
        return hold("Penyamaran catatan belum terverifikasi; salinan ditahan.", "sensor_gagal");
      }
      catatanTersensor = note.teksTersensor;
      noteCounts = note.jumlahDisensor;
    }

    const kotakRedaksi = redactOcrTokens(tokens);

    const { jenis, keyakinan } = completeness;
    const requiredKinds = input.requiredDocuments.map(requirementKind);
    const cocokSyarat = jenis !== "tidak-dikenali" && requiredKinds.includes(jenis);
    const nik = redaction.jumlahDisensor.nik + noteCounts.nik;
    const hp = redaction.jumlahDisensor.noHp + noteCounts.noHp;
    const tidakTerverifikasi = Math.max(0, Math.trunc(input.unverifiedCount ?? 0));
    const ocrInfo =
      typeof input.ocrConfidence === "number" && Number.isFinite(input.ocrConfidence)
        ? ` (keyakinan OCR ${Math.round(input.ocrConfidence)}%)`
        : "";

    const temuan = [`Jenis berkas terdeteksi: ${KIND_LABEL[jenis]}.`];
    temuan.push(
      cocokSyarat
        ? "Sesuai salah satu syarat pada SOP."
        : "Tidak cocok dengan syarat pada SOP; mohon periksa manual.",
    );
    if (nik + hp > 0) {
      temuan.push(
        `${nik} NIK dan ${hp} nomor HP disamarkan pada salinan; ${tidakTerverifikasi} bagian tidak terverifikasi${ocrInfo}.`,
      );
    } else {
      temuan.push(
        `0 NIK dan 0 nomor HP disamarkan (tidak ada bagian yang ditutup pada salinan); ${tidakTerverifikasi} bagian tidak terverifikasi${ocrInfo}.`,
      );
    }
    temuan.push("Saran ini perlu dinilai petugas.");

    const saran: PreCheckSuggestion = {
      jenisTerdeteksi: jenis,
      keyakinan,
      saranLengkap: cocokSyarat && keyakinan !== "rendah",
      temuan,
      perluPenilaianPetugas: true,
    };

    return {
      status: "siap",
      mode: "ai",
      data: {
        fileId: input.fileId,
        copyStatus: "diperiksa",
        saran,
        teksSalinanTersensor: redaction.teksTersensor,
        catatanTersensor,
        kotakRedaksi,
        metadataDihapus: true,
        ringkasanSensor: { nikDisensor: nik, noHpDisensor: hp, tidakTerverifikasi },
      },
    };
  } catch {
    // Fail-closed: pesan generik, tanpa isi berkas.
    return hold("Pemeriksaan gagal; salinan ditahan.", "a02_error");
  }
}

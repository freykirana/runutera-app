import type { CSSProperties } from "react";
import type { PillTone } from "./Pill";

// Label tampilan untuk kode dari backend (README desain bagian 5)
export const TAHAP: Record<string, string> = {
  DIAJUKAN: "Diajukan", PEMERIKSAAN: "Pemeriksaan", PERLU_PERBAIKAN: "Perlu perbaikan",
  DITERUSKAN: "Diteruskan", HASIL_TERKONFIRMASI: "Hasil terkonfirmasi", DITUTUP_BERALASAN: "Ditutup beralasan",
};
// shortcut: backend hanya mengirim kode layanan dan tujuan; namanya ditulis di sini sampai ada API daftar layanan
const LAYANAN: Record<string, string> = { REAKTIVASI_PBI_JKN: "Reaktivasi PBI JKN" };
// Kode tujuan yang dikenal backend (lib/escalation.ts), urutan dan nama dari papan PetugasAksi
export const TUJUAN: Record<string, string> = { BPJS_KESEHATAN: "BPJS Kesehatan", DINSOS_SMG: "Dinsos Kota Semarang", DUKCAPIL_SMG: "Dukcapil Kota Semarang" };

// Kode alasan adalah kode saran (pola huruf besar), jadi yang tidak dikenal ditampilkan sebagai kalimat: BERKAS_KURANG -> "Berkas kurang"
export const kodeKeTeks = (k: string) => k.charAt(0) + k.slice(1).toLowerCase().replaceAll("_", " ");
export const namaLayanan = (k: string) => LAYANAN[k] ?? kodeKeTeks(k);
export const namaTujuan = (k: string) => TUJUAN[k] ?? kodeKeTeks(k);

// Lencana tahap (sama dengan lencana kartu status warga)
export const LENCANA_TAHAP: Record<string, PillTone> = {
  DIAJUKAN: "netral", PEMERIKSAAN: "info", PERLU_PERBAIKAN: "peringatan", DITERUSKAN: "info", HASIL_TERKONFIRMASI: "sukses", DITUTUP_BERALASAN: "aksen",
};

export type StatusTenggat = "berjalan" | "lewat" | "dijeda" | "menunggu_konfirmasi" | "menunggu_informasi" | "selesai";
export const LENCANA_TENGGAT: Record<StatusTenggat, [PillTone, string]> = {
  berjalan: ["sukses", "Berjalan"],
  lewat: ["galat", "Lewat target"],
  dijeda: ["peringatan", "Dijeda"],
  menunggu_konfirmasi: ["info", "Menunggu konfirmasi petugas"],
  menunggu_informasi: ["netral", "Menunggu informasi"],
  selesai: ["netral", "Selesai"], // tahap akhir; label "Selesai" atau "Ditutup" dari backend
};

// Bentuk GET /api/cases/{receipt} yang dipakai halaman warga (docs/kontrak-api.md)
export type Peristiwa = { seq: number; occurredAt: string; actorRole: string; stage: string; reasonCode: string; destinationCode: string | null; verified: boolean };
export type Berkas = { id: string; kind: "asli" | "salinan" | "bukti"; sourceId: string | null; filename: string; mimeType: string; size: number; copyStatus: string | null; replacedAt: string | null; canOpen: boolean };
export type Kasus = {
  receipt: string; stage: string; createdAt: string; outcome: "AKTIF" | null;
  deadline: { label: string; status: StatusTenggat; dueAt?: string; remainingMinutes?: number | null; overdueMinutes?: number | null; pauses?: { reason: string; pausedAt: string; resumedAt: string | null }[] };
  formData?: Record<string, unknown>; note?: string | null; files: Berkas[]; events: Peristiwa[];
  verification: { status: "utuh" | "rusak" | "belum_diverifikasi"; reason: string | null; verifiedAt: string | null; coveredSeq: number };
  // petugas saja
  escalations?: Eskalasi[]; aiJobs?: PekerjaanAi[]; duplicates?: Duplikat[];
};
export type Eskalasi = { id: string; status: "draf" | "disetujui" | "dikirim"; content: string | null; createdAt: string; approvedAt: string | null };
export type PekerjaanAi = { id: string; module: string; subjectId: string; status: string; willRetry: boolean; result: Record<string, unknown> | null; manualPath: string | null };
export type Duplikat = { id: string; receipt: string; reason: string; decision: "berkaitan" | "berbeda" | null; decidedAt: string | null };
export type Izin = { grantId: string; email: string; expiresAt: string; revokedAt: string | null; status: "aktif" | "dicabut" | "kedaluwarsa" };

// Tombol pil dari papan warga (padding 24, beda dengan kelas .btn yang 26)
export const PIL: CSSProperties = {
  display: "inline-flex", alignItems: "center", gap: 10, height: 48, padding: "0 24px", boxSizing: "border-box", borderRadius: 999,
  fontWeight: 600, fontSize: 15, textDecoration: "none", border: "1.5px solid #142B49", background: "#142B49", color: "#fff", whiteSpace: "nowrap",
};
export const PIL2: CSSProperties = { ...PIL, background: "transparent", color: "#142B49" };
// Untuk <button>: papan memakai <a>, jadi gaya bawaan tombol dinetralkan
export const TOMBOL: CSSProperties = { fontFamily: "inherit", cursor: "pointer" };

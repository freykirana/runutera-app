import { parseReceipt } from "./receipt";

// Menyamarkan NIK dan nomor HP di teks bebas sebelum ditampilkan: 9 angka atau lebih, walau dipisah spasi,
// tanda baca, atau karakter tak terlihat. Sengaja berlebihan (nomor KK, nomor surat panjang ikut tersamar).
// shortcut: angka yang ditulis dengan huruf ("nol delapan", O untuk 0) tidak tertangkap; aturan akhir disepakati dengan AI.
const LONG_NUMBER = /\p{Nd}(?:[^\p{L}\p{Nd}]{0,3}\p{Nd}){8,}/gu;

// NFKC menyatukan bentuk lebar-penuh; \p{Cf} = karakter tak terlihat (lebar-nol, tanda arah, soft hyphen) yang bisa diselipkan
// sebanyak apa pun di antara angka. Usulan tim AI, docs/AI_BALASAN_BACKEND.md bagian 2.4.
export const maskText = (text: string) => text.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(LONG_NUMBER, "[disamarkan]");

// Teks bebas yang menuju LLM: selain angka panjang, samarkan juga email, nomor tanda terima, dan ID sistem. Sengaja berlebihan.
// shortcut: tidak menangkap "budi (at) contoh", huruf mirip dari aksara lain, dan resi tanpa "RN" yang salah ketik atau tanpa angka;
// perluas jika bentuk itu muncul di pertanyaan warga. Nama dan alamat tidak disaring.
const GAP = String.raw`[^\p{L}\p{N}]{0,5}`;
const EMAIL = /[^\s@]+\s{0,3}@\s{0,3}[\p{L}\p{N}._-]+(?:\s{1,3}\.\s{0,3}[\p{L}\p{N}._-]+)*/gu;
const UUID = new RegExp(`[0-9a-f]{8}(?:${GAP}[0-9a-f]{4}){3}${GAP}[0-9a-f]{12}`, "giu");
const RECEIPT = new RegExp(String.raw`(?<![\p{L}\p{N}])R${GAP}N(?:${GAP}[0-9A-Z]){11}`, "giu"); // tanpa cek digit: salah ketik ikut tersamar
const BARE_RECEIPT = new RegExp(String.raw`(?<![\p{L}\p{N}])[0-9A-Z]{4}${GAP}[0-9A-Z]{4}${GAP}[0-9A-Z]{3}(?![\p{L}\p{N}])`, "giu");
const SYSTEM_ID = /(?=[a-z]*\d)[a-z0-9]{16,}|[a-z0-9]{28,}/gi; // cuid (25), ID pengguna (32), hash (64); kata biasa terpanjang sekitar 25 huruf

export function maskForLlm(text: string) {
  const masked = text.normalize("NFKC").replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, "")
    .replace(EMAIL, "[disamarkan]").replace(SYSTEM_ID, "[disamarkan]").replace(UUID, "[disamarkan]").replace(RECEIPT, "[disamarkan]")
    // "pendaftaran" juga 11 huruf: tanpa "RN" harus memuat angka dan lolos cek digit
    .replace(BARE_RECEIPT, (s) => (/\d/.test(s) && parseReceipt(s.replace(/[^\p{L}\p{N}]/gu, "")) ? "[disamarkan]" : s));
  return maskText(masked);
}

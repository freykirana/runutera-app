/**
 * A02 (bagian 1) — Mesin sensor privasi NIK & No. HP.
 *
 * Deterministik dan lokal: tidak ada teks yang dikirim ke LLM/pihak ketiga.
 * Prinsip: lebih baik menyamarkan berlebihan daripada membocorkan (fail-safe),
 * lalu memverifikasi ulang hasilnya; bila masih ada pola yang lolos, pemanggil
 * wajib menahan salinan (`terverifikasiBersih = false`).
 *
 * Catatan: posisi pada `RedactionMatch` merujuk ke teks yang sudah dinormalisasi
 * (NFKC + membuang karakter lebar-nol), bukan teks mentah.
 */

import type { OcrTokenBox, RedactionMatch, TextRedactionResult } from "./types";

export const MAX_REDACT_INPUT_CHARS = 200_000;
export const REDACTED_NIK = "[NIK DISAMARKAN]";
export const REDACTED_HP = "[NO HP DISAMARKAN]";

const ZERO_WIDTH = /[\u200B-\u200D\u2060\uFEFF\u00AD]/g;
const SEP = "[ \\t.\\-]";

// RegExp dibuat dari string agar tidak bergantung pada target kompilasi (lookbehind).
const NIK_EXACT = `(?<!\\d)\\d(?:${SEP}?\\d){15}(?!\\d)`; // tepat 16 digit
const DIGIT_BLOB = `(?<!\\d)\\d(?:${SEP}?\\d){15,}(?!\\d)`; // >= 16 digit: disamarkan konservatif
const PHONE = `(?<!\\d)(?:\\+?62|0)${SEP}?8\\d(?:${SEP}?\\d){7,11}(?!\\d)`;

type Kind = "nik" | "no_hp";
interface Span {
  start: number;
  end: number;
  jenis: Kind;
}

/** NFKC (angka lebar-penuh → ASCII) dan buang karakter tak terlihat. */
export function normalizeForScan(text: string): string {
  return text.normalize("NFKC").replace(ZERO_WIDTH, "");
}

function collect(pattern: string, jenis: Kind, work: { v: string }): Span[] {
  const spans: Span[] = [];
  for (const m of work.v.matchAll(new RegExp(pattern, "g"))) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    spans.push({ start, end, jenis });
  }
  // Tutup area yang sudah cocok agar tidak dihitung dua kali oleh pola berikutnya.
  for (const s of spans) {
    work.v = work.v.slice(0, s.start) + "\u0000".repeat(s.end - s.start) + work.v.slice(s.end);
  }
  return spans;
}

function findSpans(normalized: string): Span[] {
  const work = { v: normalized };
  return [
    ...collect(NIK_EXACT, "nik", work),
    ...collect(DIGIT_BLOB, "nik", work),
    ...collect(PHONE, "no_hp", work),
  ].sort((a, b) => a.start - b.start);
}

const digitsOf = (s: string) => s.replace(/\D/g, "");

/** Samarkan NIK dan No. HP pada teks, lalu verifikasi ulang hasilnya. */
export function redactText(text: string): TextRedactionResult {
  if (typeof text !== "string") throw new TypeError("Teks harus berupa string.");
  if (text.length > MAX_REDACT_INPUT_CHARS) throw new RangeError("Teks terlalu panjang.");

  const normalized = normalizeForScan(text);
  const spans = findSpans(normalized);

  let out = "";
  let cursor = 0;
  const matches: RedactionMatch[] = [];
  const secrets: string[] = [];
  let nik = 0;
  let noHp = 0;
  for (const s of spans) {
    const pengganti = s.jenis === "nik" ? REDACTED_NIK : REDACTED_HP;
    out += normalized.slice(cursor, s.start) + pengganti;
    cursor = s.end;
    matches.push({ jenis: s.jenis, start: s.start, end: s.end, pengganti });
    secrets.push(digitsOf(normalized.slice(s.start, s.end)));
    if (s.jenis === "nik") nik++;
    else noHp++;
  }
  out += normalized.slice(cursor);

  // Verifikasi: tidak ada pola tersisa dan tidak ada digit rahasia asli di hasil.
  const outDigits = digitsOf(out);
  const clean =
    findSpans(out).length === 0 && secrets.every((d) => d.length === 0 || !outDigits.includes(d));

  return {
    teksTersensor: out,
    jumlahDisensor: { nik, noHp },
    matches,
    terverifikasiBersih: clean,
  };
}

/** True bila teks mengandung pola NIK/No. HP (dipakai untuk pemeriksaan cepat). */
export function containsSensitive(text: string): boolean {
  return findSpans(normalizeForScan(text)).length > 0;
}

/**
 * Kembalikan himpunan indeks token OCR yang bersinggungan dengan pola NIK/No. HP
 * pada gabungan teks berurutan (menangkap angka yang terpecah di beberapa token).
 */
export function findRedactedTokenIndices(
  tokens: readonly Pick<OcrTokenBox, "text">[],
): Set<number> {
  const ranges: { start: number; end: number }[] = [];
  let joined = "";
  for (const t of tokens) {
    const text = normalizeForScan(String(t.text ?? ""));
    const start = joined.length;
    joined += text;
    ranges.push({ start, end: joined.length });
    joined += " ";
  }
  if (joined.length > MAX_REDACT_INPUT_CHARS) throw new RangeError("Teks OCR terlalu panjang.");

  const spans = findSpans(joined);
  const matched = new Set<number>();
  tokens.forEach((_, i) => {
    const r = ranges[i];
    if (spans.some((s) => s.start < r.end && s.end > r.start)) {
      matched.add(i);
    }
  });
  return matched;
}

/**
 * Tentukan kotak OCR yang harus ditutup. Pencocokan dilakukan pada gabungan teks
 * berurutan agar angka yang terpecah di beberapa token tetap tertangkap.
 * Teks pada kotak yang dikembalikan DIKOSONGKAN agar tidak membawa nilai asli.
 */
export function redactOcrTokens(tokens: OcrTokenBox[]): OcrTokenBox[] {
  const matched = findRedactedTokenIndices(tokens);
  const boxes: OcrTokenBox[] = [];
  tokens.forEach((t, i) => {
    if (matched.has(i)) {
      boxes.push({ text: "", x: t.x, y: t.y, width: t.width, height: t.height, page: t.page });
    }
  });
  return boxes;
}

/** Teks gabungan token OCR (urutan masukan) untuk keperluan analisis. */
export function joinOcrText(tokens: OcrTokenBox[]): string {
  return tokens.map((t) => String(t.text ?? "")).join(" ");
}

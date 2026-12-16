/**
 * A02 (bagian 3) — Ekstraktor & penyusun salinan PDF teks murni (0 dependensi eksternal).
 *
 * Dirancang fail-closed untuk berkas PDF berbasis teks (termasuk PDF contoh pada
 * `prisma/seed.ts` serta PDF teks terkompresi FlateDecode):
 * - Memeriksa ukuran (maks. 4 MB selaras `lib/files.ts`) dan magic bytes `%PDF-`.
 * - Menolak PDF terenkripsi (`/Encrypt`) atau PDF yang mengandung gambar tersemat
 *   (`/Subtype /Image`) agar tidak menerbitkan salinan tidak lengkap tanpa OCR.
 * - Mencegah decompression bomb dengan batas `maxOutputLength` pada `zlib.inflateSync`.
 * - Membangun salinan PDF baru dari nol TANPA `/Info`, TANPA `/Metadata` XMP,
 *   dan TANPA stream asli, lalu memverifikasi ulang bahwa NIK/No. HP tidak lagi
 *   muncul baik pada teks ekstrak maupun byte mentah salinan.
 */

import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";
import { extractFormFields, extractText, inspectPages } from "unpdf";
import {
  containsSensitive,
  MAX_REDACT_INPUT_CHARS,
  redactText,
} from "./a02-redact";
import type { TextRedactionResult } from "./types";

export const MAX_PDF_BYTES = 4 * 1024 * 1024;
const MAX_INFLATED_STREAM_BYTES = 2 * 1024 * 1024;
const MAX_LINES_PER_PAGE = 34;
const MAX_CHARS_PER_LINE = 80;

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // %PDF-

export function hasPdfMagic(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PDF_MAGIC.length) return false;
  return PDF_MAGIC.every((b, i) => bytes[i] === b);
}

/** Decode string literal PDF `(...)` termasuk escape `\n`, `\r`, `\t`, `\(`, `\)`, `\\`, dan oktal. */
function decodePdfLiteral(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const next = raw[++i];
    if (next === undefined) break;
    if (next === "\r") {
      if (raw[i + 1] === "\n") i++;
      continue;
    }
    if (next === "\n") continue;
    if (next === "n") out += "\n";
    else if (next === "r") out += "\r";
    else if (next === "t") out += "\t";
    else if (next === "b") out += "\b";
    else if (next === "f") out += "\f";
    else if (next >= "0" && next <= "7") {
      let oct = next;
      for (let k = 0; k < 2 && i + 1 < raw.length; k++) {
        const d = raw[i + 1];
        if (d >= "0" && d <= "7") {
          oct += d;
          i++;
        } else {
          break;
        }
      }
      out += String.fromCharCode(parseInt(oct, 8) & 0xff);
    } else {
      out += next;
    }
  }
  return out;
}

/** Decode string heksadesimal PDF `<...>` (ASCII atau UTF-16BE dengan BOM FEFF). */
function decodePdfHex(hex: string): string {
  const clean = hex.replace(/\s+/g, "");
  if (!clean || /[^0-9a-fA-F]/.test(clean)) return "";
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
  const bytes = new Uint8Array(padded.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(padded.slice(i * 2, i * 2 + 2), 16);
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = "";
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    }
    return out;
  }
  return Buffer.from(bytes).toString("latin1");
}

/** Baca satu string literal PDF mulai dari indeks `(`; kembalikan teks & indeks penutup `)`. */
function readLiteralAt(src: string, openIdx: number): { text: string; endIdx: number } | null {
  let depth = 0;
  let i = openIdx;
  let raw = "";
  for (; i < src.length; i++) {
    const ch = src[i];
    if (ch === "\\") {
      if (i + 1 < src.length) {
        raw += ch + src[i + 1];
        i++;
      }
      continue;
    }
    if (ch === "(") {
      if (depth > 0) raw += ch;
      depth++;
    } else if (ch === ")") {
      depth--;
      if (depth === 0) return { text: decodePdfLiteral(raw), endIdx: i };
      raw += ch;
    } else if (depth > 0) {
      raw += ch;
    }
  }
  return null;
}

/** Ekstrak baris teks dari stream konten PDF (operator `Tj`, `TJ`, `'`, `"`, `T*`, `Td`, `TD`, `Tm`). */
function extractTextFromContentStream(streamText: string): string[] {
  const lines: string[] = [];
  let current = "";
  const flush = () => {
    const trimmed = current.replace(/\s+/g, " ").trim();
    if (trimmed) lines.push(trimmed);
    current = "";
  };

  let inText = false;
  let i = 0;
  const n = streamText.length;

  while (i < n) {
    const ch = streamText[i];

    // Lewati komentar PDF `% ...`
    if (ch === "%") {
      const nl = streamText.indexOf("\n", i);
      i = nl === -1 ? n : nl + 1;
      continue;
    }

    if (!inText) {
      if (
        ch === "B" &&
        streamText[i + 1] === "T" &&
        (i === 0 || /[\s\])>]/.test(streamText[i - 1])) &&
        (i + 2 >= n || /[\s/[(<]/.test(streamText[i + 2]))
      ) {
        inText = true;
        i += 2;
        continue;
      }
      i++;
      continue;
    }

    // Cek akhir blok teks `ET`
    if (
      ch === "E" &&
      streamText[i + 1] === "T" &&
      (i === 0 || /[\s\])>]/.test(streamText[i - 1])) &&
      (i + 2 >= n || /[\s/[(<]/.test(streamText[i + 2]))
    ) {
      flush();
      inText = false;
      i += 2;
      continue;
    }

    // String literal `(...)` diikuti operator `Tj`, `'`, atau `"`
    if (ch === "(") {
      const lit = readLiteralAt(streamText, i);
      if (!lit) break;
      i = lit.endIdx + 1;
      let j = i;
      while (j < n && /\s/.test(streamText[j])) j++;
      if (streamText.slice(j, j + 2) === "Tj") {
        current += lit.text;
        i = j + 2;
      } else if (streamText[j] === "'" || streamText[j] === '"') {
        flush();
        current += lit.text;
        i = j + 1;
      }
      continue;
    }

    // String heksadesimal `<...>` (bukan kamus `<<`) diikuti `Tj`
    if (ch === "<" && streamText[i + 1] !== "<") {
      const close = streamText.indexOf(">", i + 1);
      if (close === -1) break;
      const decoded = decodePdfHex(streamText.slice(i + 1, close));
      i = close + 1;
      let j = i;
      while (j < n && /\s/.test(streamText[j])) j++;
      if (streamText.slice(j, j + 2) === "Tj") {
        current += decoded;
        i = j + 2;
      }
      continue;
    }

    // Array teks `[ (...) -120 (...) ] TJ`
    if (ch === "[") {
      let j = i + 1;
      let piece = "";
      let closed = false;
      while (j < n) {
        if (streamText[j] === "(") {
          const lit = readLiteralAt(streamText, j);
          if (!lit) break;
          piece += lit.text;
          j = lit.endIdx + 1;
        } else if (streamText[j] === "<" && streamText[j + 1] !== "<") {
          const close = streamText.indexOf(">", j + 1);
          if (close === -1) break;
          piece += decodePdfHex(streamText.slice(j + 1, close));
          j = close + 1;
        } else if (streamText[j] === "]") {
          closed = true;
          j++;
          break;
        } else {
          // Kerning negatif besar biasanya merepresentasikan spasi antarkata
          const numMatch = streamText.slice(j).match(/^-?\d+(?:\.\d+)?/);
          if (numMatch) {
            if (Number(numMatch[0]) <= -120 && !piece.endsWith(" ")) piece += " ";
            j += numMatch[0].length;
          } else {
            j++;
          }
        }
      }
      if (closed) {
        let k = j;
        while (k < n && /\s/.test(streamText[k])) k++;
        if (streamText.slice(k, k + 2) === "TJ") {
          current += piece;
          i = k + 2;
          continue;
        }
      }
      i = j;
      continue;
    }

    // Operator pemindah baris `T*`, `Td`, `TD`, `Tm`
    if (
      ch === "T" &&
      (streamText[i + 1] === "*" ||
        streamText[i + 1] === "d" ||
        streamText[i + 1] === "D" ||
        streamText[i + 1] === "m") &&
      (i === 0 || /\s/.test(streamText[i - 1])) &&
      (i + 2 >= n || /[\s/[(<]/.test(streamText[i + 2]))
    ) {
      flush();
      i += 2;
      continue;
    }

    i++;
  }

  flush();
  return lines;
}

export type PdfExtractResult =
  | { ok: true; text: string; lines: string[] }
  | { ok: false; reason: string };

/** Ekstrak teks dari PDF berbasis teks (plain atau FlateDecode) secara fail-closed. */
export function extractPdfText(bytes: Uint8Array): PdfExtractResult {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
    return { ok: false, reason: "Berkas PDF kosong." };
  }
  if (bytes.byteLength > MAX_PDF_BYTES) {
    return { ok: false, reason: "Ukuran berkas PDF melebihi batas 4 MB." };
  }
  if (!hasPdfMagic(bytes)) {
    return { ok: false, reason: "Isi berkas bukan PDF yang sah." };
  }

  const rawLatin1 = Buffer.from(bytes).toString("latin1");

  if (/\/Encrypt\b/.test(rawLatin1)) {
    return { ok: false, reason: "PDF terenkripsi atau dilindungi kata sandi." };
  }
  if (/\/Subtype\s*\/Image\b/.test(rawLatin1)) {
    return {
      ok: false,
      reason: "PDF mengandung gambar tersemat yang memerlukan OCR gambar.",
    };
  }

  const allLines: string[] = [];
  let cursor = 0;

  while (cursor < rawLatin1.length) {
    const streamIdx = rawLatin1.indexOf("stream", cursor);
    if (streamIdx === -1) break;

    // Pastikan keyword `stream` berdiri sendiri (bukan `endstream`)
    if (streamIdx > 0 && /[A-Za-z0-9]/.test(rawLatin1[streamIdx - 1])) {
      cursor = streamIdx + 6;
      continue;
    }

    let dataStart = streamIdx + 6;
    if (rawLatin1[dataStart] === "\r" && rawLatin1[dataStart + 1] === "\n") {
      dataStart += 2;
    } else if (rawLatin1[dataStart] === "\n") {
      dataStart += 1;
    } else {
      cursor = streamIdx + 6;
      continue;
    }

    const endIdx = rawLatin1.indexOf("endstream", dataStart);
    if (endIdx === -1) break;

    let dataEnd = endIdx;
    if (dataEnd > dataStart && rawLatin1[dataEnd - 1] === "\n") dataEnd--;
    if (dataEnd > dataStart && rawLatin1[dataEnd - 1] === "\r") dataEnd--;

    // Ambil kamus objek sebelum `stream` untuk mengecek `/Filter`
    const dictStart = rawLatin1.lastIndexOf("<<", streamIdx);
    const dict = dictStart !== -1 ? rawLatin1.slice(dictStart, streamIdx) : "";
    const hasFilter = /\/Filter\b/.test(dict);
    const isFlate = /\/FlateDecode\b/.test(dict);

    const streamBytes = bytes.subarray(dataStart, dataEnd);
    let contentText: string | null = null;

    if (!hasFilter) {
      contentText = Buffer.from(streamBytes).toString("latin1");
    } else if (isFlate && !/\/(?:DCTDecode|JPXDecode|CCITTFaxDecode|JBIG2Decode|ASCII85Decode|LZWDecode)\b/.test(dict)) {
      try {
        const inflated = inflateSync(streamBytes, { maxOutputLength: MAX_INFLATED_STREAM_BYTES });
        contentText = inflated.toString("latin1");
      } catch {
        return { ok: false, reason: "Gagal mendekompresi isi PDF (rusak atau melebihi batas)." };
      }
    }

    if (contentText && contentText.includes("BT")) {
      const extracted = extractTextFromContentStream(contentText);
      allLines.push(...extracted);
    }

    cursor = endIdx + 9;
  }

  const text = allLines.join("\n").trim();
  if (!text || text.length > MAX_REDACT_INPUT_CHARS || !/[A-Za-z0-9]/.test(text)) {
    return {
      ok: false,
      reason: "Tidak ada teks terbaca pada PDF (kemungkinan hasil pindaian gambar atau pengodean tidak didukung).",
    };
  }

  return { ok: true, text, lines: allLines };
}

// ---------------------------------------------------------------------------
// Penyusun salinan PDF bersih (tanpa metadata & tanpa stream asli)
// ---------------------------------------------------------------------------

function toPdfAscii(line: string): string {
  return line
    .normalize("NFKC")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function wrapLines(rawLines: readonly string[]): string[] {
  const wrapped: string[] = [];
  for (const raw of rawLines) {
    const clean = toPdfAscii(raw);
    if (!clean) continue;
    if (clean.length <= MAX_CHARS_PER_LINE) {
      wrapped.push(clean);
      continue;
    }
    const words = clean.split(" ");
    let cur = "";
    for (const w of words) {
      if (!cur) {
        cur = w;
      } else if (cur.length + 1 + w.length <= MAX_CHARS_PER_LINE) {
        cur += ` ${w}`;
      } else {
        wrapped.push(cur);
        cur = w;
      }
    }
    if (cur) wrapped.push(cur);
  }
  return wrapped;
}

function escapePdfString(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

/**
 * Bangun PDF-1.4 baru yang valid dari baris teks tersensor.
 * Sengaja TIDAK menulis kamus `/Info` maupun `/Metadata` (nol metadata bocor).
 */
export function buildCleanRedactedPdf(redactedLines: readonly string[]): Uint8Array {
  const headerLines = [
    "SALINAN TERSENSOR - RUNUTERA",
    "Data pribadi (NIK dan nomor HP) telah disamarkan; metadata berkas dihapus.",
    "------------------------------------------------------------------------",
  ];
  const bodyLines = wrapLines(redactedLines);
  const allLines = [...headerLines, ...bodyLines];

  const pages: string[][] = [];
  for (let i = 0; i < allLines.length; i += MAX_LINES_PER_PAGE) {
    pages.push(allLines.slice(i, i + MAX_LINES_PER_PAGE));
  }
  if (pages.length === 0) pages.push(headerLines);

  // Objek 1: Catalog, Objek 2: Pages, Objek 3: Font Helvetica
  // Tiap halaman memakai 2 objek: Page (4 + 2*p) dan Content stream (5 + 2*p)
  const pageObjNums = pages.map((_, idx) => 4 + idx * 2);
  const objects: string[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pageObjNums.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];

  pages.forEach((pageLines, idx) => {
    const contentObjNum = 5 + idx * 2;
    const ops = pageLines.map((l) => `(${escapePdfString(l)}) Tj T*`).join(" ");
    const stream = `BT /F1 11 Tf 50 785 Td 18 TL ${ops} ET`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${contentObjNum} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
    );
    objects.push(`<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`);
  });

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    pdf += `${String(off).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return new Uint8Array(Buffer.from(pdf, "latin1"));
}

export type PdfRedactionOutput =
  | {
      ok: true;
      extractedText: string;
      redaction: TextRedactionResult;
      redactedBytes: Uint8Array;
    }
  | { ok: false; reason: string };

/**
 * Alur end-to-end PDF: ekstrak -> sensor NIK/HP -> bangun ulang PDF tanpa metadata ->
 * verifikasi ulang isi ekstrak, byte mentah, dan perbedaan SHA-256 terhadap berkas asli.
 */
export function redactPdfBytes(originalBytes: Uint8Array): PdfRedactionOutput {
  const extracted = extractPdfText(originalBytes);
  if (!extracted.ok) return extracted;

  const redaction = redactText(extracted.text);
  if (!redaction.terverifikasiBersih) {
    return { ok: false, reason: "Verifikasi penyamaran NIK/No. HP gagal." };
  }

  const redactedLines = redaction.teksTersensor.split(/\r?\n/);
  const redactedBytes = buildCleanRedactedPdf(redactedLines);

  // Pastikan ukuran salinan juga aman dan hash berbeda dari berkas asli (aturan `lib/files.ts`)
  if (redactedBytes.byteLength === 0 || redactedBytes.byteLength > MAX_PDF_BYTES) {
    return { ok: false, reason: "Ukuran salinan PDF melebihi batas aman." };
  }
  const origHash = createHash("sha256").update(originalBytes).digest("hex");
  const copyHash = createHash("sha256").update(redactedBytes).digest("hex");
  if (origHash === copyHash) {
    return { ok: false, reason: "Salinan PDF identik dengan berkas asli; ditahan." };
  }

  // Verifikasi ulang lapisan teks pada salinan PDF yang baru dibangun
  const reextracted = extractPdfText(redactedBytes);
  if (!reextracted.ok || containsSensitive(reextracted.text)) {
    return { ok: false, reason: "Pemindaian ulang salinan PDF masih mendeteksi data sensitif." };
  }

  // Verifikasi tambahan pada byte mentah PDF salinan
  const rawCopyStr = Buffer.from(redactedBytes).toString("latin1");
  if (containsSensitive(rawCopyStr)) {
    return { ok: false, reason: "Byte mentah salinan PDF masih mengandung pola data sensitif." };
  }

  return {
    ok: true,
    extractedText: extracted.text,
    redaction,
    redactedBytes,
  };
}

/**
 * Versi asinkron lengkap untuk PDF:
 * 1. Jalur cepat sinkron untuk PDF polos / FlateDecode sederhana (< 1 ms).
 * 2. Fallback `unpdf` untuk PDF digital modern (`/ObjStm`, CIDFont, `@react-pdf/renderer`,
 *    AcroForm) sambil tetap fail-closed pada PDF terenkripsi atau PDF bergambar/pindaian.
 */
export async function redactPdfBytesAsync(
  originalBytes: Uint8Array,
  signal?: AbortSignal,
): Promise<PdfRedactionOutput> {
  if (signal?.aborted) {
    const err = new Error("Pemrosesan PDF dibatalkan atau melewati batas waktu.");
    err.name = "AbortError";
    throw err;
  }

  if (!(originalBytes instanceof Uint8Array) || originalBytes.byteLength === 0) {
    return { ok: false, reason: "Berkas PDF kosong." };
  }
  if (originalBytes.byteLength > MAX_PDF_BYTES) {
    return { ok: false, reason: "Ukuran berkas PDF melebihi batas 4 MB." };
  }
  if (!hasPdfMagic(originalBytes)) {
    return { ok: false, reason: "Isi berkas bukan PDF yang sah." };
  }

  const rawLatin1 = Buffer.from(originalBytes).toString("latin1");
  if (/\/Encrypt\b/.test(rawLatin1)) {
    return { ok: false, reason: "PDF terenkripsi atau dilindungi kata sandi." };
  }
  if (/\/Subtype\s*\/Image\b/.test(rawLatin1)) {
    return {
      ok: false,
      reason: "PDF mengandung gambar tersemat yang memerlukan OCR gambar.",
    };
  }

  // 1) Jalur cepat sinkron (PDF seed & PDF teks standar)
  const fast = redactPdfBytes(originalBytes);
  if (fast.ok) return fast;

  // 2) Fallback `unpdf` untuk PDF digital modern (ObjStm / CIDFont / AcroForm)
  try {
    const inspected = await inspectPages(new Uint8Array(originalBytes));
    if (signal?.aborted) {
      const err = new Error("Pemrosesan PDF dibatalkan atau melewati batas waktu.");
      err.name = "AbortError";
      throw err;
    }
    if (inspected.pages.some((p) => p.imageCount > 0)) {
      return {
        ok: false,
        reason: "PDF mengandung gambar tersemat atau hasil pindaian; salinan ditahan.",
      };
    }

    const extracted = await extractText(new Uint8Array(originalBytes), { mergePages: true });
    const fields = await extractFormFields(new Uint8Array(originalBytes)).catch(() => []);
    const fieldLines = fields
      .filter((f) => typeof f.value === "string" && f.value.trim())
      .map((f) => `${f.name}: ${f.value}`);

    const combinedText = [extracted.text.trim(), ...fieldLines].filter(Boolean).join("\n").trim();
    if (!combinedText || combinedText.length > MAX_REDACT_INPUT_CHARS || !/[A-Za-z0-9]/.test(combinedText)) {
      return {
        ok: false,
        reason: "Tidak ada teks terbaca pada PDF (kemungkinan hasil pindaian gambar).",
      };
    }

    const redaction = redactText(combinedText);
    if (!redaction.terverifikasiBersih) {
      return { ok: false, reason: "Verifikasi penyamaran NIK/No. HP gagal." };
    }

    const redactedBytes = buildCleanRedactedPdf(redaction.teksTersensor.split(/\r?\n/));
    if (redactedBytes.byteLength === 0 || redactedBytes.byteLength > MAX_PDF_BYTES) {
      return { ok: false, reason: "Ukuran salinan PDF melebihi batas aman." };
    }

    const origHash = createHash("sha256").update(originalBytes).digest("hex");
    const copyHash = createHash("sha256").update(redactedBytes).digest("hex");
    if (origHash === copyHash) {
      return { ok: false, reason: "Salinan PDF identik dengan berkas asli; ditahan." };
    }

    const reextracted = extractPdfText(redactedBytes);
    const rawCopyStr = Buffer.from(redactedBytes).toString("latin1");
    if (!reextracted.ok || containsSensitive(reextracted.text) || containsSensitive(rawCopyStr)) {
      return { ok: false, reason: "Pemindaian ulang salinan PDF masih mendeteksi data sensitif." };
    }

    return {
      ok: true,
      extractedText: combinedText,
      redaction,
      redactedBytes,
    };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") throw err;
    return { ok: false, reason: "Gagal membaca isi PDF secara aman; salinan ditahan." };
  }
}

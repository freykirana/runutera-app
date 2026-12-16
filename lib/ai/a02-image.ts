/**
 * A02 (bagian 4) — OCR lokal (Tesseract.js WASM) + Pelurusan Foto Miring, Redaksi Kolom/Piksel,
 * Pengecilan Gambar & Hapus Metadata (Sharp).
 *
 * Prinsip privasi & keamanan:
 * 1. 100% lokal & offline: memakai `data/ocr/ind.traineddata.gz` dengan `cacheMethod: "none"`,
 *    tidak pernah mengirim gambar/PII ke API OCR cloud pihak ketiga dan tidak menulis ke disk.
 * 2. Anti image-bomb: batas masukan 4 MB (selaras `lib/files.ts`), cek magic bytes JPG/PNG, dan
 *    `limitInputPixels: 25_000_000`.
 * 3. Deteksi kemiringan & perspektif dokumen: meluruskan otomatis foto dokumen yang miring murni
 *    (1,5..10 derajat), serta mendeteksi distorsi perspektif kamera atau kemiringan ekstrem agar
 *    pesan penolakan menjelaskan bahwa foto miring/terdistorsi dan perlu diluruskan/diunggah ulang.
 * 4. Aturan tegas fail-closed (`unverifiedCount === 0`): salinan gambar HANYA dibuat apabila
 *    `0 bagian tidak terverifikasi`. Bila ada >= 1 kata nyata berkeyakinan rendah, angka meragukan,
 *    baris tabel Kartu Keluarga yang pudar/buram/kosong tak terhitung, atau struktur tabel yang
 *    gagal diverifikasi, salinan TIDAK dibuat (`ok: false` -> `redacted: null`).
 * 5. Pada Kartu Keluarga bertabel, seluruh kolom `NIK` ditutup penuh dari judul kolom sampai
 *    batas bawah tabel berdasarkan posisi geometri piksel.
 * 6. Jalur piksel RGB mentah di memori (tanpa encode/decode PNG 12 MP perantara dan tanpa
 *    pembesaran berlebih pada verifikasi OCR lapis kedua) agar waktu proses cepat tanpa mengurangi
 *    satu pun lapisan pengamanan.
 */

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { createWorker, OEM, PSM, type Page } from "tesseract.js";
import { auditDocumentCompleteness } from "./a02-precheck";
import {
  containsSensitive,
  findRedactedTokenIndices,
  MAX_REDACT_INPUT_CHARS,
  redactOcrTokens,
  redactText,
} from "./a02-redact";
import type { DetectedDocumentKind, OcrTokenBox, TextRedactionResult } from "./types";

export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 25_000_000;
const MAX_WORKING_DIMENSION = 2400;
const MIN_OCR_PAGE_CONFIDENCE = 78;
const LOW_CONF_WORD_THRESHOLD = 70;
const MIN_STATIC_LABEL_CONFIDENCE = 40;
const MIN_REDACTED_PII_CONFIDENCE = 35;
const MIN_VERIFIABLE_WORDS = 4;

const FIRST_PASS_UPSCALE_BELOW_PX = 1800;
const SECOND_PASS_UPSCALE_BELOW_PX = 1800;
const SECOND_PASS_MAX_DIMENSION_PX = 3200;
const OCR_MAX_DIMENSION_PX = 2400;

const MIN_AUTO_DESKEW_DEG = 1.5;
const MAX_AUTO_DESKEW_DEG = 10.0;
const MIN_SKEW_STRENGTH = 3.8;
const MIN_LINE_PEAK_SHARPNESS = 4.0;
const PERSPECTIVE_HORIZ_DIV_THRESHOLD = 5.0;
const PERSPECTIVE_VERT_DIV_THRESHOLD = 6.0;

/** Singkatan label statis bebas digit yang kerap diberi skor kamus < 70 oleh Tesseract bahasa Indonesia. */
const KNOWN_STATIC_SHORT_LABELS = new Set([
  "no",
  "kk",
  "nik",
  "hp",
  "wa",
  "rt",
  "rw",
  "jl",
  "dr",
]);

const OUTPUT_ENCODE_TIERS = [
  { maxDim: 1600, palette: false, pngColors: 256, pngQuality: 90, jpegQuality: 82 },
  { maxDim: 1600, palette: true, pngColors: 256, pngQuality: 85, jpegQuality: 80 },
  { maxDim: 1280, palette: true, pngColors: 128, pngQuality: 78, jpegQuality: 72 },
  { maxDim: 1024, palette: true, pngColors: 64, pngQuality: 70, jpegQuality: 62 },
] as const;

const JPEG_MAGIC = [0xff, 0xd8, 0xff] as const;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

function resolveLocalOcrDir(): string {
  const dir = path.join(process.cwd(), "data", "ocr");
  if (existsSync(path.join(dir, "ind.traineddata.gz"))) {
    return dir;
  }
  throw new Error("Berkas model bahasa OCR lokal (data/ocr/ind.traineddata.gz) tidak ditemukan.");
}

function hasMagic(bytes: Uint8Array, magic: readonly number[]): boolean {
  return bytes.byteLength >= magic.length && magic.every((b, i) => bytes[i] === b);
}

function makeAbortError(message = "Pemrosesan OCR gambar dibatalkan atau melewati batas waktu."): Error {
  const err = new Error(message);
  err.name = "AbortError";
  return err;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw makeAbortError();
}

// ---------------------------------------------------------------------------
// Deteksi kemiringan rotasi (skew) & distorsi perspektif kamera
// ---------------------------------------------------------------------------

interface GeometryOrientationAudit {
  skewAngleDeg: number;
  skewStrength: number;
  horizDivergenceDeg: number;
  vertDivergenceDeg: number;
  hasPerspectiveDistortion: boolean;
}

function findBestProjectionAngle(
  xs: readonly number[],
  ys: readonly number[],
  ws: readonly number[],
  maxBins: number,
  isVertical: boolean,
): { angleDeg: number; strength: number; peakSharpness: number } {
  if (xs.length < 80) return { angleDeg: 0, strength: 1, peakSharpness: 1 };
  const offset = Math.floor(maxBins / 2);
  const hist = new Float64Array(maxBins);

  const score = (deg: number): number => {
    hist.fill(0);
    const rad = (deg * Math.PI) / 180;
    const s = Math.sin(rad);
    const c = Math.cos(rad);
    for (let i = 0; i < xs.length; i++) {
      const p = isVertical
        ? Math.round(xs[i] * c + ys[i] * s) + offset
        : Math.round(-xs[i] * s + ys[i] * c) + offset;
      if (p >= 0 && p < maxBins) hist[p] += ws[i];
    }
    let acc = 0;
    for (let b = 1; b < maxBins; b++) {
      const d = hist[b] - hist[b - 1];
      acc += d * d;
    }
    return acc;
  };

  const zeroSc = score(0);
  let bestDeg = 0;
  let bestSc = -1;
  let sumSc = 0;
  let countSc = 0;
  for (let d = -18; d <= 18; d += 0.5) {
    const sc = score(d);
    sumSc += sc;
    countSc++;
    if (sc > bestSc) {
      bestSc = sc;
      bestDeg = d;
    }
  }
  const coarse = bestDeg;
  for (let d = coarse - 0.5; d <= coarse + 0.5; d += 0.1) {
    const sc = score(d);
    if (sc > bestSc) {
      bestSc = sc;
      bestDeg = Math.round(d * 10) / 10;
    }
  }
  const meanSc = countSc > 0 ? sumSc / countSc : 0;
  return {
    angleDeg: bestDeg,
    strength: zeroSc > 0 ? bestSc / zeroSc : 1,
    peakSharpness: meanSc > 0 ? bestSc / meanSc : 1,
  };
}

/**
 * Ukur sudut kemiringan garis teks/tabel secara cepat pada thumbnail 640 px (~35 ms)
 * sekaligus membedakan rotasi murni (aman diluruskan otomatis) dari distorsi perspektif trapesium.
 */
async function detectSkewAndPerspective(
  originalBytes: Uint8Array,
): Promise<GeometryOrientationAudit> {
  const { data, info } = await sharp(originalBytes, {
    limitInputPixels: MAX_IMAGE_PIXELS,
    failOn: "error",
  })
    .rotate()
    .resize({ width: 640, height: 640, fit: "inside", withoutEnlargement: true })
    .grayscale()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const W = info.width;
  const H = info.height;
  if (W < 64 || H < 64) {
    return {
      skewAngleDeg: 0,
      skewStrength: 1,
      horizDivergenceDeg: 0,
      vertDivergenceDeg: 0,
      hasPerspectiveDistortion: false,
    };
  }

  const x0 = Math.round(W * 0.05);
  const x1 = Math.round(W * 0.95);
  const y0 = Math.round(H * 0.05);
  const y1 = Math.round(H * 0.95);
  const cx = W / 2;
  const cy = H / 2;

  const hAllX: number[] = [], hAllY: number[] = [], hAllW: number[] = [];
  const hTopX: number[] = [], hTopY: number[] = [], hTopW: number[] = [];
  const hBotX: number[] = [], hBotY: number[] = [], hBotW: number[] = [];
  const vLeftX: number[] = [], vLeftY: number[] = [], vLeftW: number[] = [];
  const vRightX: number[] = [], vRightY: number[] = [], vRightW: number[] = [];

  for (let y = y0; y <= y1; y++) {
    const rowAbove = (y - 1) * W;
    const rowBelow = (y + 1) * W;
    const rowCur = y * W;
    for (let x = x0; x <= x1; x++) {
      const gy = Math.abs(data[rowBelow + x] - data[rowAbove + x]);
      const gx = Math.abs(data[rowCur + x + 1] - data[rowCur + x - 1]);
      const dx = x - cx;
      const dy = y - cy;
      if (gy >= 42 && gy > gx * 1.2) {
        hAllX.push(dx);
        hAllY.push(dy);
        hAllW.push(gy);
        if (dy < -H * 0.05) {
          hTopX.push(dx);
          hTopY.push(dy);
          hTopW.push(gy);
        } else if (dy > H * 0.05) {
          hBotX.push(dx);
          hBotY.push(dy);
          hBotW.push(gy);
        }
      } else if (gx >= 42 && gx > gy * 1.2) {
        if (dx < -W * 0.04) {
          vLeftX.push(dx);
          vLeftY.push(dy);
          vLeftW.push(gx);
        } else if (dx > W * 0.04) {
          vRightX.push(dx);
          vRightY.push(dy);
          vRightW.push(gx);
        }
      }
    }
  }

  const maxBins = W + H;
  const globalH = findBestProjectionAngle(hAllX, hAllY, hAllW, maxBins, false);
  const topH = findBestProjectionAngle(hTopX, hTopY, hTopW, maxBins, false);
  const botH = findBestProjectionAngle(hBotX, hBotY, hBotW, maxBins, false);
  const leftV = findBestProjectionAngle(vLeftX, vLeftY, vLeftW, maxBins, true);
  const rightV = findBestProjectionAngle(vRightX, vRightY, vRightW, maxBins, true);

  const horizDivergenceDeg =
    hTopX.length >= 80 &&
    hBotX.length >= 80 &&
    topH.peakSharpness >= MIN_LINE_PEAK_SHARPNESS &&
    botH.peakSharpness >= MIN_LINE_PEAK_SHARPNESS
      ? Math.abs(topH.angleDeg - botH.angleDeg)
      : 0;
  const vertDivergenceDeg =
    vLeftX.length >= 80 &&
    vRightX.length >= 80 &&
    leftV.peakSharpness >= MIN_LINE_PEAK_SHARPNESS &&
    rightV.peakSharpness >= MIN_LINE_PEAK_SHARPNESS
      ? Math.abs(leftV.angleDeg - rightV.angleDeg)
      : 0;

  const hasPerspectiveDistortion =
    horizDivergenceDeg >= PERSPECTIVE_HORIZ_DIV_THRESHOLD ||
    vertDivergenceDeg >= PERSPECTIVE_VERT_DIV_THRESHOLD;

  return {
    skewAngleDeg: globalH.angleDeg,
    skewStrength: globalH.strength,
    horizDivergenceDeg,
    vertDivergenceDeg,
    hasPerspectiveDistortion,
  };
}

// ---------------------------------------------------------------------------
// Prapemrosesan OCR & ekstraksi token
// ---------------------------------------------------------------------------

interface DetailedOcrWord extends OcrTokenBox {
  confidence: number;
  lineIndex: number;
  isDividerNoise: boolean;
}

interface DetailedOcrExtraction {
  wordTokens: DetailedOcrWord[];
  sensitiveLineBoxes: OcrTokenBox[];
  lineCoveredIndices: Set<number>;
  lineWordGroups: number[][];
}

type ImageSourceInput =
  | { kind: "rawRgb"; data: Buffer; width: number; height: number }
  | { kind: "encoded"; buffer: Buffer; width: number; height: number };

function openSharpSource(src: ImageSourceInput) {
  return src.kind === "rawRgb"
    ? sharp(src.data, {
        raw: { width: src.width, height: src.height, channels: 3 },
        limitInputPixels: MAX_IMAGE_PIXELS,
      })
    : sharp(src.buffer, { limitInputPixels: MAX_IMAGE_PIXELS });
}

/**
 * Siapkan citra khusus pembacaan OCR (grayscale + normalisasi kontras + penajaman + kompresi PNG
 * level 1 yang sangat cepat di memori) serta faktor skala kembali ke koordinat kanvas kerja.
 */
async function buildPreprocessedOcrBuffer(
  source: ImageSourceInput,
  options: { whitenPaper?: boolean; isSecondPass?: boolean } = {},
): Promise<{ ocrBuffer: Buffer; scaleX: number; scaleY: number }> {
  const { width, height } = source;
  const maxSide = Math.max(width, height);
  const upscaleBelow = options.isSecondPass
    ? SECOND_PASS_UPSCALE_BELOW_PX
    : FIRST_PASS_UPSCALE_BELOW_PX;

  let factor = 1;
  if (maxSide < upscaleBelow && width * 2 * (height * 2) <= MAX_IMAGE_PIXELS) {
    // Verifikasi lapis kedua wajib memakai pembesaran 2x penuh agar tepi kotak hitam tidak
    // terbaca sebagai simbol yang menempel pada digit tersisa.
    factor = Math.min(
      2,
      (options.isSecondPass ? SECOND_PASS_MAX_DIMENSION_PX : OCR_MAX_DIMENSION_PX) /
        Math.max(1, maxSide),
    );
  } else if (maxSide > OCR_MAX_DIMENSION_PX) {
    factor = OCR_MAX_DIMENSION_PX / maxSide;
  }

  const targetW = Math.max(1, Math.round(width * factor));
  const targetH = Math.max(1, Math.round(height * factor));

  let pipe = openSharpSource(source);
  if (targetW !== width || targetH !== height) {
    pipe = pipe.resize(targetW, targetH, { fit: "fill", kernel: "lanczos3" });
  }
  pipe = pipe.grayscale();
  if (options.whitenPaper) {
    pipe = pipe.normalise({ lower: 0, upper: 99 }).linear(1.35, -35);
  } else {
    pipe = pipe.normalise();
  }
  const ocrBuffer = await pipe
    .sharpen()
    .withMetadata({ density: 300 })
    .png({ compressionLevel: 1 })
    .toBuffer();

  return {
    ocrBuffer,
    scaleX: targetW / width,
    scaleY: targetH / height,
  };
}

/** Konversi cepat buffer RGB 3-kanal ke grayscale 1-kanal di memori (< 2 ms). */
function rgbBufferToGrayscale(rgb: Buffer, width: number, height: number): Uint8Array {
  const total = width * height;
  const gray = new Uint8Array(total);
  for (let i = 0, j = 0; i < total; i++, j += 3) {
    gray[i] = (77 * rgb[j] + 150 * rgb[j + 1] + 29 * rgb[j + 2]) >> 8;
  }
  return gray;
}

/** Kumpulkan kotak token kata, skor keyakinan per kata, dan fallback baris dari halaman Tesseract v7. */
function extractDetailedOcrTokens(
  page: Page,
  scaleX: number,
  scaleY: number,
  origHeight: number,
): DetailedOcrExtraction {
  const wordTokens: DetailedOcrWord[] = [];
  const sensitiveLineBoxes: OcrTokenBox[] = [];
  const lineCoveredIndices = new Set<number>();
  const lineWordGroups: number[][] = [];

  let lineCounter = 0;
  const maxRuleHeight = Math.max(10, Math.round(origHeight * 0.013));

  for (const block of page.blocks ?? []) {
    for (const para of block.paragraphs ?? []) {
      for (const line of para.lines ?? []) {
        const lineIndex = lineCounter++;
        const rawLineWords: {
          text: string;
          x: number;
          y: number;
          width: number;
          height: number;
          confidence: number;
        }[] = [];

        for (const word of line.words ?? []) {
          const text = (word.text ?? "").trim();
          if (!text) continue;
          const x = Math.max(0, Math.floor(word.bbox.x0 / scaleX));
          const y = Math.max(0, Math.floor(word.bbox.y0 / scaleY));
          const width = Math.max(1, Math.ceil((word.bbox.x1 - word.bbox.x0) / scaleX));
          const height = Math.max(1, Math.ceil((word.bbox.y1 - word.bbox.y0) / scaleY));
          const confidence = Number.isFinite(word.confidence) ? word.confidence : 0;
          rawLineWords.push({ text, x, y, width, height, confidence });
        }

        const lineText = (line.text ?? "").trim();
        const lineHeight = Math.max(1, Math.ceil((line.bbox.y1 - line.bbox.y0) / scaleY));
        const hasLongDash = /[-—–_=]{3,}/.test(lineText);
        const isDividerNoise =
          rawLineWords.length > 0 &&
          ((hasLongDash &&
            rawLineWords.every(
              (w) => w.confidence < 35 && (w.text.match(/\d/g) ?? []).length <= 1,
            )) ||
            (lineHeight <= maxRuleHeight &&
              rawLineWords.every(
                (w) => w.confidence < 25 && (w.text.match(/\d/g) ?? []).length <= 1,
              )));

        const groupIndices: number[] = [];
        for (const rw of rawLineWords) {
          const idx = wordTokens.length;
          wordTokens.push({ ...rw, lineIndex, isDividerNoise });
          groupIndices.push(idx);
        }
        lineWordGroups.push(groupIndices);

        // Pengaman lapis kedua: jika baris mengandung NIK/No. HP tetapi kata terpecah/aneh
        // hingga `redactOcrTokens` pada kata-kata baris tersebut tidak menangkapnya, tutup seluruh baris.
        if (lineText && containsSensitive(lineText) && redactOcrTokens(rawLineWords).length === 0) {
          sensitiveLineBoxes.push({
            text: "",
            x: Math.max(0, Math.floor(line.bbox.x0 / scaleX)),
            y: Math.max(0, Math.floor(line.bbox.y0 / scaleY)),
            width: Math.max(1, Math.ceil((line.bbox.x1 - line.bbox.x0) / scaleX)),
            height: lineHeight,
          });
          for (const idx of groupIndices) {
            lineCoveredIndices.add(idx);
          }
        }
      }
    }
  }

  return { wordTokens, sensitiveLineBoxes, lineCoveredIndices, lineWordGroups };
}

const CALENDAR_DATE_PATTERN =
  /\b(?:\d{2}[-./]\d{2}[-./](?:19|20)\d{2}|(?:19|20)\d{2}[-./]\d{2}[-./]\d{2})\b/g;

function isNumericDominantToken(token: string): boolean {
  const alnum = token.replace(/[^A-Za-z0-9]/g, "");
  if (alnum.length === 0) return false;
  const digits = (alnum.match(/\d/g) ?? []).length;
  if (digits === 0) return false;
  const lookalikes = (alnum.match(/[0-9OoQDIilSsBZGg]/g) ?? []).length;
  return digits >= Math.ceil(alnum.length * 0.4) && lookalikes >= Math.ceil(alnum.length * 0.7);
}

function normalizeDigitLookalikes(token: string): string {
  return token
    .replace(/[OoQD]/g, "0")
    .replace(/[Iil|!]/g, "1")
    .replace(/[Ss]/g, "5")
    .replace(/B/g, "8")
    .replace(/[Zz]/g, "2")
    .replace(/[Gg]/g, "6")
    .replace(/[^0-9]/g, "");
}

/**
 * Deteksi deretan >= 9 digit (termasuk token angka buram dengan huruf mirip digit seperti
 * `O -> 0`, `I/l -> 1`, `S -> 5`, `B -> 8`) pada segmen teks yang TIDAK ikut disamarkan.
 */
function hasFuzzyLongNumber(raw: string): boolean {
  const withoutDates = raw.replace(CALENDAR_DATE_PATTERN, " ");
  for (const slashSeg of withoutDates.split("/")) {
    const words = slashSeg.trim().split(/\s+/).filter(Boolean);
    let run = "";
    for (const w of words) {
      if (isNumericDominantToken(w)) {
        run += normalizeDigitLookalikes(w);
        if (run.length >= 9) return true;
      } else {
        run = "";
      }
    }
  }
  return false;
}

/** Cek apakah hasil OCR ulang masih memuat deretan >= 9 digit murni selain tanggal kalender & kode surat. */
export function hasExposedLongDigits(text: string): boolean {
  const withoutDates = text.replace(CALENDAR_DATE_PATTERN, " ");
  for (const line of withoutDates.split(/\r?\n/)) {
    for (const seg of line.split("/")) {
      // Tangkap langsung deret >= 9 digit mentah walau menempel ke kata/simbol tepi kotak hitam
      // (mis. `13374999999)`, `:1081299990001|`, atau `NAMA|337499999`).
      if (/\d(?:[\s.\-:|()[\]!?_]*\d){8,}/.test(seg)) {
        return true;
      }
      const words = seg.trim().split(/\s+/).filter(Boolean);
      let run = "";
      for (const w of words) {
        // Tepi kotak hitam kerap terbaca sebagai simbol (| ) ( ] [ ! dst.) yang menempel pada angka;
        // buang simbol tersebut sebelum digit dihitung agar deret yang terbuka tidak lolos.
        const core = w.replace(/[^A-Za-z0-9.\-:]/g, "");
        if (core.length === 0) continue; // simbol tunggal (tepi kotak) tidak memutus deret angka
        if (/^[0-9.\-:]+$/.test(core) && /\d/.test(core)) {
          run += core.replace(/\D/g, "");
          if (run.length >= 9) return true;
        } else if (core.length > 0 && isNumericDominantToken(core)) {
          run += normalizeDigitLookalikes(core);
          if (run.length >= 9) return true;
        } else {
          run = "";
        }
      }
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Analisis geometri piksel tabel Kartu Keluarga
// ---------------------------------------------------------------------------

interface OverlayRedactionBox extends OcrTokenBox {
  /** Bila true, koordinat kotak sudah presisi ke garis tabel dan tidak ditambah padding lagi. */
  exact?: boolean;
}

function percentile(values: readonly number[], q: number): number {
  if (values.length === 0) return 255;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * q)));
  return sorted[idx];
}

type KkTablePixelAudit =
  | {
      ok: true;
      verifiedRowCount: number;
      columnBox: OverlayRedactionBox;
    }
  | {
      ok: false;
      unverifiedRowCount: number;
      reason: string;
    };

const KK_TABLE_HEADER_WORDS = new Set([
  "nama",
  "lengkap",
  "jenis",
  "kelamin",
  "tempat",
  "tanggal",
  "lahir",
  "hubungan",
  "agama",
  "pendidikan",
  "pekerjaan",
]);

/**
 * Analisis struktur piksel tabel Kartu Keluarga:
 * 1. Memetakan batas kiri-kanan kolom `NIK` dan seluruh garis horizontal pembatas baris dari judul
 *    kolom `NIK` sampai batas bawah tabel.
 * 2. Memverifikasi setiap baris visual pada tabel: bila ada baris tabel yang tidak memiliki NIK
 *    16 digit terverifikasi OCR (baik karena pudar, buram lokal, maupun baris kosong yang belum
 *    terhitung), atau ada baris bawah yang garis penutupnya hilang/buram, mengembalikan `ok: false`
 *    agar salinan ditahan (fail-closed, 0 toleransi baris tak terverifikasi).
 * 3. Mengembalikan satu kotak hitam penuh (`columnBox`) dari judul kolom `NIK` sampai batas bawah
 *    tabel agar seluruh kolom `NIK` tertutup berdasarkan posisi.
 */
function analyzeKkTablePixels(
  rawGray: Uint8Array,
  width: number,
  height: number,
  wordTokens: readonly DetailedOcrWord[],
  matchedWordIndices: ReadonlySet<number>,
): KkTablePixelAudit {
  const kkHeaderTokens = wordTokens.filter(
    (w) => w.text.replace(/[^A-Za-z]/g, "").toLowerCase() === "kk",
  );

  const isOnNoKkLine = (w: DetailedOcrWord): boolean =>
    kkHeaderTokens.some(
      (kk) =>
        Math.abs(w.y + w.height / 2 - (kk.y + kk.height / 2)) <=
          Math.max(w.height, kk.height) * 1.3 && w.x >= kk.x - 10,
    );

  const nikLineMap = new Map<
    number,
    { x0: number; y0: number; x1: number; y1: number; digits: string; minConf: number }
  >();
  wordTokens.forEach((w, idx) => {
    if (!matchedWordIndices.has(idx) || isOnNoKkLine(w)) return;
    const digits = w.text.replace(/\D/g, "");
    if (!digits) return;
    const cur = nikLineMap.get(w.lineIndex);
    if (!cur) {
      nikLineMap.set(w.lineIndex, {
        x0: w.x,
        y0: w.y,
        x1: w.x + w.width,
        y1: w.y + w.height,
        digits,
        minConf: w.confidence,
      });
    } else {
      cur.x0 = Math.min(cur.x0, w.x);
      cur.y0 = Math.min(cur.y0, w.y);
      cur.x1 = Math.max(cur.x1, w.x + w.width);
      cur.y1 = Math.max(cur.y1, w.y + w.height);
      cur.digits += digits;
      cur.minConf = Math.min(cur.minConf, w.confidence);
    }
  });

  const memberNikBoxes = [...nikLineMap.values()]
    .filter((g) => g.digits.length >= 16 && !/^(?:08|628)/.test(g.digits))
    .map((g) => ({
      x: g.x0,
      y: g.y0,
      width: g.x1 - g.x0,
      height: g.y1 - g.y0,
      confidence: g.minConf,
    }))
    .sort((a, b) => a.y - b.y);

  if (memberNikBoxes.length === 0) {
    return {
      ok: false,
      unverifiedRowCount: 1,
      reason: "NIK anggota keluarga pada tabel Kartu Keluarga tidak ditemukan.",
    };
  }

  const firstMemberY = memberNikBoxes[0].y;
  const lastMemberBottom = Math.max(...memberNikBoxes.map((b) => b.y + b.height));

  const headerPeerTokens = wordTokens.filter((w) => {
    if (w.y >= firstMemberY + 4) return false;
    const clean = w.text.replace(/[^A-Za-z]/g, "").toLowerCase();
    return KK_TABLE_HEADER_WORDS.has(clean);
  });

  const nikHeader =
    wordTokens.find((w) => {
      if (w.y >= firstMemberY + 4) return false;
      const clean = w.text.replace(/[^A-Za-z]/g, "").toLowerCase();
      if (clean !== "nik") return false;
      const sameLineMember = memberNikBoxes.some(
        (m) => Math.abs(m.y + m.height / 2 - (w.y + w.height / 2)) <= Math.max(m.height, w.height),
      );
      return !sameLineMember;
    }) ?? null;

  let headerTopEst: number;
  let headerBottomEst: number;
  if (nikHeader) {
    headerTopEst = nikHeader.y;
    headerBottomEst = nikHeader.y + nikHeader.height;
  } else if (headerPeerTokens.length >= 2) {
    const sortedPeers = [...headerPeerTokens].sort((a, b) => b.y - a.y);
    const refY = sortedPeers[0].y;
    const band = sortedPeers.filter((t) => Math.abs(t.y - refY) <= Math.max(18, height * 0.03));
    headerTopEst = Math.min(...band.map((t) => t.y));
    headerBottomEst = Math.max(...band.map((t) => t.y + t.height));
  } else {
    return {
      ok: false,
      unverifiedRowCount: 1,
      reason: "Judul kolom tabel Kartu Keluarga tidak dapat diverifikasi oleh OCR.",
    };
  }
  const headerCenterY = (headerTopEst + headerBottomEst) / 2;

  const minNikX = Math.min(...memberNikBoxes.map((b) => b.x), ...(nikHeader ? [nikHeader.x] : []));
  const maxNikRight = Math.max(...memberNikBoxes.map((b) => b.x + b.width));
  const nikSpanW = Math.max(40, maxNikRight - minNikX);

  const yNeighborTop = Math.max(0, headerTopEst - 8);
  const yNeighborBot = Math.min(height - 1, lastMemberBottom + Math.round(height * 0.08));
  const tableAlnumTokens = wordTokens.filter(
    (w) =>
      !w.isDividerNoise &&
      /[A-Za-z0-9]/.test(w.text) &&
      w.y + w.height >= yNeighborTop &&
      w.y <= yNeighborBot,
  );

  const leftNeighbors = tableAlnumTokens.filter((w) => w.x + w.width <= minNikX - 3);
  const rightNeighbors = tableAlnumTokens.filter((w) => w.x >= maxNikRight + 3);

  const maxLeftRight =
    leftNeighbors.length > 0
      ? Math.max(...leftNeighbors.map((w) => w.x + w.width))
      : Math.max(4, minNikX - Math.round(width * 0.12));
  const minRightLeft =
    rightNeighbors.length > 0
      ? Math.min(...rightNeighbors.map((w) => w.x))
      : Math.min(width - 4, maxNikRight + Math.round(width * 0.1));

  const paperSamples: number[] = [];
  const sampleX0 = Math.max(0, minNikX);
  const sampleX1 = Math.min(width - 1, Math.max(maxNikRight, minRightLeft - 2));
  const sampleY0 = Math.max(0, headerTopEst);
  const sampleY1 = Math.min(height - 1, lastMemberBottom);
  for (let y = sampleY0; y <= sampleY1; y += 2) {
    for (let x = sampleX0; x <= sampleX1; x += 3) {
      paperSamples.push(rawGray[y * width + x]);
    }
  }
  const paperGray = percentile(paperSamples, 0.85);
  const vLineDarkThresh = paperGray - 36;

  const measureVerticalLineFrac = (xCenter: number): number => {
    const ySpan = Math.max(1, sampleY1 - sampleY0 + 1);
    let best = 0;
    for (const tilt of [-2, -1, 0, 1, 2]) {
      let dark = 0;
      for (let y = sampleY0; y <= sampleY1; y++) {
        const t = (y - sampleY0) / ySpan;
        const xx = Math.min(width - 1, Math.max(0, Math.round(xCenter + tilt * t)));
        if (rawGray[y * width + xx] < vLineDarkThresh) dark++;
      }
      best = Math.max(best, dark / ySpan);
    }
    return best;
  };

  let colLeft = Math.max(maxLeftRight + 5, minNikX - Math.round(nikSpanW * 0.08));
  let hasLeftBorderLine = false;
  for (let x = minNikX; x >= Math.max(2, maxLeftRight + 1); x--) {
    if (measureVerticalLineFrac(x) >= 0.45) {
      colLeft = x;
      hasLeftBorderLine = true;
      break;
    }
  }

  let colRight = Math.min(minRightLeft - 5, maxNikRight + Math.round(nikSpanW * 0.25));
  let hasRightBorderLine = false;
  for (let x = maxNikRight; x <= Math.min(width - 3, minRightLeft - 1); x++) {
    if (measureVerticalLineFrac(x) >= 0.45) {
      colRight = x;
      hasRightBorderLine = true;
      break;
    }
  }

  if (colRight <= colLeft + 24) {
    return {
      ok: false,
      unverifiedRowCount: 1,
      reason: "Lebar kolom NIK pada tabel Kartu Keluarga tidak dapat diverifikasi.",
    };
  }

  const gapRightLimit = hasRightBorderLine ? colRight - 3 : minRightLeft - 5;
  const hasTextFreeCorridor = gapRightLimit - (maxNikRight + 4) >= 18;
  const corrX0 = hasTextFreeCorridor ? maxNikRight + 4 : colLeft + 4;
  const corrX1 = hasTextFreeCorridor
    ? Math.min(gapRightLimit, maxNikRight + 115)
    : Math.min(colRight - 4, colLeft + 115);
  const corrW = Math.max(1, corrX1 - corrX0 + 1);
  const minLineFrac = hasTextFreeCorridor ? 0.56 : 0.66;

  const yScanTop = Math.max(4, headerTopEst - Math.round(height * 0.06));
  const yScanBot = Math.min(height - 5, Math.round(height * 0.92));

  const candidateYs: { y: number; frac: number }[] = [];
  for (let y = yScanTop; y <= yScanBot; y++) {
    let bestFrac = 0;
    for (const slope of [-3, -2, -1, 0, 1, 2, 3]) {
      let dark = 0;
      for (let x = corrX0; x <= corrX1; x++) {
        const t = corrW > 1 ? (x - corrX0) / (corrW - 1) : 0;
        const yy = Math.min(height - 2, Math.max(1, Math.round(y + slope * (t - 0.5))));
        const v = rawGray[yy * width + x];
        const yAbove = Math.max(0, yy - 5);
        const yBelow = Math.min(height - 1, yy + 5);
        const localBg = Math.max(rawGray[yAbove * width + x], rawGray[yBelow * width + x]);
        if (v < paperGray - 18 && v < localBg - 13) {
          dark++;
        }
      }
      bestFrac = Math.max(bestFrac, dark / corrW);
    }
    if (bestFrac >= minLineFrac) {
      candidateYs.push({ y, frac: bestFrac });
    }
  }

  const rawLines: number[] = [];
  let cluster: { y: number; frac: number }[] = [];
  const flushCluster = () => {
    if (cluster.length === 0) return;
    cluster.sort((a, b) => b.frac - a.frac);
    rawLines.push(cluster[0].y);
    cluster = [];
  };
  for (const c of candidateYs) {
    if (cluster.length === 0 || c.y <= cluster[cluster.length - 1].y + 4) {
      cluster.push(c);
    } else {
      flushCluster();
      cluster.push(c);
    }
  }
  flushCluster();
  rawLines.sort((a, b) => a - b);

  const aboveHeader = rawLines.filter(
    (y) => y <= headerTopEst + 4 && y >= headerCenterY - Math.max(24, height * 0.08),
  );
  const belowHeader = rawLines.filter(
    (y) => y >= headerBottomEst - 4 && y <= firstMemberY + 4,
  );

  if (aboveHeader.length === 0 || belowHeader.length === 0) {
    return {
      ok: false,
      unverifiedRowCount: 1,
      reason: "Garis pembatas judul tabel Kartu Keluarga tidak dapat diverifikasi.",
    };
  }

  const h0 = aboveHeader[aboveHeader.length - 1];
  const h1 = belowHeader[0];
  const headerH = h1 - h0;
  if (headerH < 10 || headerH > height * 0.14) {
    return {
      ok: false,
      unverifiedRowCount: 1,
      reason: "Tinggi baris judul tabel Kartu Keluarga tidak wajar atau tidak terverifikasi.",
    };
  }

  const gridLines: number[] = [h0, h1];
  let refRowH = headerH;
  for (const y of rawLines) {
    const prev = gridLines[gridLines.length - 1];
    if (y <= prev + 10) continue;
    const gap = y - prev;
    if (gap >= Math.max(10, refRowH * 0.52) && gap <= Math.max(refRowH * 1.75, headerH * 1.85)) {
      gridLines.push(y);
      const dataGaps: number[] = [];
      for (let i = 1; i + 1 < gridLines.length; i++) {
        dataGaps.push(gridLines[i + 1] - gridLines[i]);
      }
      refRowH = dataGaps.reduce((a, b) => a + b, 0) / dataGaps.length;
    } else if (gap > Math.max(refRowH * 1.85, headerH * 1.95)) {
      break;
    }
  }

  if (gridLines.length < 3) {
    return {
      ok: false,
      unverifiedRowCount: 1,
      reason: "Jumlah baris data pada tabel Kartu Keluarga tidak dapat diverifikasi.",
    };
  }

  const headerTopY = gridLines[0];
  const tableBottomY = gridLines[gridLines.length - 1];
  const dataRowCount = gridLines.length - 2;

  let emptyCorridorDrop = 3;
  if (hasTextFreeCorridor) {
    const firstVerifiedCenter = memberNikBoxes[0].y + memberNikBoxes[0].height / 2;
    for (let r = 0; r < dataRowCount; r++) {
      const rTop = gridLines[r + 1];
      const rBot = gridLines[r + 2];
      if (firstVerifiedCenter >= rTop - 3 && firstVerifiedCenter <= rBot + 3 && rBot - rTop >= 12) {
        const cy0 = rTop + 4;
        const cy1 = rBot - 4;
        const emptyVals: number[] = [];
        for (let y = cy0; y <= cy1; y++) {
          for (let x = corrX0; x <= corrX1; x++) {
            emptyVals.push(rawGray[y * width + x]);
          }
        }
        emptyCorridorDrop = Math.max(1, percentile(emptyVals, 0.78) - percentile(emptyVals, 0.02));
        break;
      }
    }
  }

  const probeNikX0 = Math.max(colLeft + 4, minNikX - 2);
  const probeNikX1 = Math.min(colRight - 4, Math.max(probeNikX0 + 20, maxNikRight + 4));
  const probeNamaX0 = Math.max(8, colLeft - Math.round(nikSpanW * 1.25));
  const probeNamaX1 = Math.max(probeNamaX0 + 12, colLeft - 6);

  const measurePatchDrop = (x0: number, x1: number, y0: number, y1: number): number => {
    if (x1 <= x0 || y1 <= y0) return 0;
    const vals: number[] = [];
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        vals.push(rawGray[y * width + x]);
      }
    }
    return Math.max(0, percentile(vals, 0.78) - percentile(vals, 0.02));
  };

  const measureRowInkDrop = (rowTop: number, rowBot: number): number => {
    const pad = Math.max(3, Math.round((rowBot - rowTop) * 0.17));
    const yA = rowTop + pad;
    const yB = rowBot - pad;
    if (yB <= yA) return 0;
    const nikDrop = measurePatchDrop(probeNikX0, probeNikX1, yA, yB);
    const namaDrop =
      probeNamaX1 < colLeft - 3 ? measurePatchDrop(probeNamaX0, probeNamaX1, yA, yB) : 0;
    return Math.max(nikDrop, namaDrop);
  };

  let verifiedDataRows = 0;
  let uncountedGridRows = 0;
  let inkUncountedRows = 0;
  const matchedBoxes = new Set<number>();

  for (let r = 0; r < dataRowCount; r++) {
    const rowTop = gridLines[r + 1];
    const rowBot = gridLines[r + 2];
    const memberIdx = memberNikBoxes.findIndex(
      (b, idx) =>
        !matchedBoxes.has(idx) &&
        b.y + b.height / 2 >= rowTop - 3 &&
        b.y + b.height / 2 <= rowBot + 3,
    );

    if (memberIdx !== -1) {
      matchedBoxes.add(memberIdx);
      verifiedDataRows++;
    } else {
      uncountedGridRows++;
      const drop = measureRowInkDrop(rowTop, rowBot);
      if (drop >= Math.max(6, emptyCorridorDrop + 4)) {
        inkUncountedRows++;
      }
    }
  }

  if (matchedBoxes.size < memberNikBoxes.length || lastMemberBottom > tableBottomY + 5) {
    return {
      ok: false,
      unverifiedRowCount: Math.max(
        1,
        uncountedGridRows + (memberNikBoxes.length - matchedBoxes.size),
      ),
      reason: "Batas bawah tabel Kartu Keluarga tidak mencakup seluruh baris anggota secara utuh.",
    };
  }

  let trailingUncountedRows = 0;
  const trailTop = tableBottomY + 2;
  const trailBot = Math.min(height - 4, tableBottomY + Math.round(refRowH));
  if (trailBot - trailTop >= 10) {
    const hasVerifiedFooterInProbe = wordTokens.some(
      (w) =>
        w.confidence >= 75 &&
        /[A-Za-z0-9]/.test(w.text) &&
        w.x < probeNikX1 &&
        w.x + w.width > probeNikX0 &&
        w.y < trailBot &&
        w.y + w.height > trailTop,
    );
    if (!hasVerifiedFooterInProbe) {
      const pad = Math.max(3, Math.round((trailBot - trailTop) * 0.18));
      const trailNikDrop = measurePatchDrop(probeNikX0, probeNikX1, trailTop + pad, trailBot - pad);
      if (trailNikDrop >= Math.max(9, emptyCorridorDrop + 7)) {
        trailingUncountedRows = 1;
      }
    }
  }

  if (inkUncountedRows > 0 || trailingUncountedRows > 0) {
    const missingRows = inkUncountedRows + trailingUncountedRows;
    const totalRows = verifiedDataRows + missingRows;
    return {
      ok: false,
      unverifiedRowCount: Math.max(missingRows, uncountedGridRows + trailingUncountedRows),
      reason: `Terdeteksi ${totalRows} baris anggota pada tabel Kartu Keluarga tetapi hanya ${verifiedDataRows} baris yang NIK-nya terverifikasi OCR (${missingRows} baris tabel pudar/buram tidak terhitung).`,
    };
  }

  // Aturan tegas 0 toleransi: baris tabel kosong/tak terhitung juga menahan salinan agar 100% baris terverifikasi
  if (uncountedGridRows > 0) {
    const totalGridRows = verifiedDataRows + uncountedGridRows;
    return {
      ok: false,
      unverifiedRowCount: uncountedGridRows,
      reason: `Terdeteksi ${totalGridRows} baris pada tabel Kartu Keluarga tetapi baru ${verifiedDataRows} baris yang terbaca OCR (${uncountedGridRows} baris kosong atau sangat pudar tidak terverifikasi).`,
    };
  }

  const boxX = Math.max(0, hasLeftBorderLine ? colLeft - 1 : colLeft);
  const boxRight = Math.min(
    width,
    hasRightBorderLine ? colRight + 1 : Math.min(minRightLeft - 3, colRight),
  );
  const boxY = Math.max(0, Math.min(headerTopY, nikHeader ? nikHeader.y - 2 : headerTopY) - 1);
  const boxBottom = Math.min(height, tableBottomY + 3);

  return {
    ok: true,
    verifiedRowCount: verifiedDataRows,
    columnBox: {
      text: "",
      x: boxX,
      y: boxY,
      width: Math.max(1, boxRight - boxX),
      height: Math.max(1, boxBottom - boxY),
      exact: true,
    },
  };
}

// ---------------------------------------------------------------------------
// Overlay SVG & kompresi gambar salinan (< 4 MB)
// ---------------------------------------------------------------------------

/** Bangun SVG overlay murni dari koordinat angka bulat (0 risiko injeksi string). */
function buildRedactionOverlaySvg(
  width: number,
  height: number,
  boxes: readonly OverlayRedactionBox[],
): Buffer {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  const padX = Math.max(6, Math.round(safeW * 0.006));
  const padY = Math.max(4, Math.round(safeH * 0.005));
  const topBarH = Math.max(3, Math.ceil(safeH / 450));

  const rects = boxes.map((b) => {
    const px = b.exact ? 0 : padX;
    const py = b.exact ? 0 : padY;
    const x = Math.max(0, Math.min(safeW - 1, Math.floor(b.x - px)));
    const y = Math.max(0, Math.min(safeH - 1, Math.floor(b.y - py)));
    const maxW = safeW - x;
    const maxH = safeH - y;
    const w = Math.max(1, Math.min(maxW, Math.ceil(b.width + px * 2)));
    const h = Math.max(1, Math.min(maxH, Math.ceil(b.height + py * 2)));
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#000000"/>`;
  });

  // Garis penanda tipis di sisi atas agar salinan selalu memiliki hash berbeda dari berkas asli
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${safeW}" height="${safeH}">` +
    `<rect x="0" y="0" width="${safeW}" height="${topBarH}" fill="#111111"/>` +
    rects.join("") +
    `</svg>`;
  return Buffer.from(svg, "utf8");
}

/**
 * Tempel overlay kotak hitam langsung pada buffer RGB kanvas kerja, perkecil dimensi
 * (`<= 1600 px`), dan kompres tanpa metadata hingga ukurannya di bawah `MAX_IMAGE_BYTES` (4 MB).
 */
async function encodeCompactRedactedImage(
  workRgb: Buffer,
  workW: number,
  workH: number,
  overlaySvg: Buffer,
  mime: "image/png" | "image/jpeg",
  signal?: AbortSignal,
): Promise<Buffer | null> {
  // PENTING: di Sharp, `.resize()` dieksekusi sebelum `.composite()` bila digabung satu pipeline.
  // Tempelkan overlay pada ukuran kanvas penuh terlebih dahulu ke buffer RGB mentah (~8 ms, tanpa PNG),
  // baru perkecil ke dimensi simpan di pipeline berikutnya.
  const compositedRgb = await sharp(workRgb, {
    raw: { width: workW, height: workH, channels: 3 },
    limitInputPixels: MAX_IMAGE_PIXELS,
  })
    .composite([{ input: overlaySvg, left: 0, top: 0 }])
    .flatten({ background: "#ffffff" })
    .removeAlpha()
    .raw()
    .toBuffer();

  for (const tier of OUTPUT_ENCODE_TIERS) {
    throwIfAborted(signal);
    const base = sharp(compositedRgb, {
      raw: { width: workW, height: workH, channels: 3 },
      limitInputPixels: MAX_IMAGE_PIXELS,
    }).resize({
      width: tier.maxDim,
      height: tier.maxDim,
      fit: "inside",
      withoutEnlargement: true,
      kernel: "lanczos3",
    });

    const candidate =
      mime === "image/jpeg"
        ? await base.jpeg({ quality: tier.jpegQuality, mozjpeg: true }).toBuffer()
        : tier.palette
          ? await base
              .png({
                compressionLevel: 9,
                palette: true,
                colors: tier.pngColors,
                quality: tier.pngQuality,
                dither: 0,
                effort: 7,
              })
              .toBuffer()
          : await base.png({ compressionLevel: 9 }).toBuffer();

    if (candidate.byteLength > 0 && candidate.byteLength <= MAX_IMAGE_BYTES) {
      return candidate;
    }
  }
  return null;
}

export interface ImageOcrDiagnostics {
  detectedKind: DetectedDocumentKind;
  ocrConfidence: number | null;
  unverifiedCount: number;
  tentativeRedacted: { nik: number; noHp: number };
}

export type ImageRedactionResult =
  | {
      ok: true;
      extractedText: string;
      redaction: TextRedactionResult;
      redactedBoxes: OcrTokenBox[];
      redactedBytes: Uint8Array;
      outputMimeType: "image/png" | "image/jpeg";
      ocrConfidence: number;
      unverifiedCount: 0;
    }
  | {
      ok: false;
      reason: string;
      diagnostics?: ImageOcrDiagnostics;
    };

function withOrientationHint(
  baseReason: string,
  geom: GeometryOrientationAudit,
  wasAutoDeskewed: boolean,
): string {
  if (geom.hasPerspectiveDistortion) {
    return `Foto dokumen mengalami distorsi perspektif (sudut kamera menyempit/miring); luruskan posisi kamera tegak lurus dokumen lalu unggah ulang. (${baseReason})`;
  }
  if (
    Math.abs(geom.skewAngleDeg) >= MIN_AUTO_DESKEW_DEG &&
    geom.skewStrength >= 3.0 &&
    (!wasAutoDeskewed || Math.abs(geom.skewAngleDeg) >= 5)
  ) {
    const deg = Math.abs(geom.skewAngleDeg).toFixed(1);
    return `Foto dokumen miring sekitar ${deg} derajat; luruskan foto lalu unggah ulang. (${baseReason})`;
  }
  return baseReason;
}

/**
 * Jalankan pelurusan otomatis foto miring, OCR lokal berprapemrosesan tajam, audit tegas 0 bagian
 * tidak terverifikasi & kelengkapan baris tabel KK, penutupan penuh kolom NIK, kompresi < 4 MB
 * tanpa metadata, serta verifikasi OCR lapis kedua.
 */
export async function redactImageBytes(
  originalBytes: Uint8Array,
  mimeType: string,
  signal?: AbortSignal,
): Promise<ImageRedactionResult> {
  throwIfAborted(signal);

  if (!(originalBytes instanceof Uint8Array) || originalBytes.byteLength === 0) {
    return { ok: false, reason: "Berkas gambar kosong." };
  }
  if (originalBytes.byteLength > MAX_IMAGE_BYTES) {
    return { ok: false, reason: "Ukuran berkas gambar melebihi batas 4 MB." };
  }

  const mime = mimeType.trim().toLowerCase();
  if (mime !== "image/png" && mime !== "image/jpeg") {
    return { ok: false, reason: "Jenis berkas gambar tidak didukung." };
  }
  const validMagic =
    mime === "image/png"
      ? hasMagic(originalBytes, PNG_MAGIC)
      : hasMagic(originalBytes, JPEG_MAGIC);
  if (!validMagic) {
    return { ok: false, reason: "Isi berkas tidak cocok dengan format gambar." };
  }

  let geom: GeometryOrientationAudit;
  try {
    geom = await detectSkewAndPerspective(originalBytes);
  } catch {
    return { ok: false, reason: "Gambar rusak atau melebihi batas piksel aman." };
  }

  throwIfAborted(signal);

  if (
    !geom.hasPerspectiveDistortion &&
    Math.abs(geom.skewAngleDeg) > MAX_AUTO_DESKEW_DEG &&
    geom.skewStrength >= MIN_SKEW_STRENGTH
  ) {
    const deg = Math.round(Math.abs(geom.skewAngleDeg));
    return {
      ok: false,
      reason: `Foto dokumen terlalu miring (sekitar ${deg} derajat); luruskan foto lalu unggah ulang.`,
      diagnostics: {
        detectedKind: "tidak-dikenali",
        ocrConfidence: null,
        unverifiedCount: 1,
        tentativeRedacted: { nik: 0, noHp: 0 },
      },
    };
  }

  const shouldAutoDeskew =
    !geom.hasPerspectiveDistortion &&
    Math.abs(geom.skewAngleDeg) >= MIN_AUTO_DESKEW_DEG &&
    Math.abs(geom.skewAngleDeg) <= MAX_AUTO_DESKEW_DEG &&
    geom.skewStrength >= MIN_SKEW_STRENGTH;

  let workRgb: Buffer;
  let width: number;
  let height: number;
  try {
    // `.rotate()` menerapkan orientasi EXIF, lalu rotasi kedua meluruskan foto miring 1,5..10 derajat,
    // kemudian kanvas dibatasi maks. 2000 px langsung ke RGB mentah (tanpa overhead PNG 12 MP).
    let pipe = sharp(originalBytes, {
      limitInputPixels: MAX_IMAGE_PIXELS,
      failOn: "error",
    })
      .rotate()
      .flatten({ background: "#ffffff" });

    if (shouldAutoDeskew) {
      pipe = pipe.rotate(-geom.skewAngleDeg, { background: "#ffffff" });
    }

    const { data, info } = await pipe
      .resize({
        width: MAX_WORKING_DIMENSION,
        height: MAX_WORKING_DIMENSION,
        fit: "inside",
        withoutEnlargement: true,
        kernel: "lanczos3",
      })
      .toColourspace("srgb")
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    if (!info.width || !info.height || info.channels !== 3) {
      return { ok: false, reason: "Dimensi gambar tidak valid." };
    }
    workRgb = data;
    width = info.width;
    height = info.height;
  } catch {
    return { ok: false, reason: "Gambar rusak atau melebihi batas piksel aman." };
  }

  throwIfAborted(signal);

  let ocrDir: string;
  try {
    ocrDir = resolveLocalOcrDir();
  } catch {
    return { ok: false, reason: "Model bahasa OCR lokal tidak tersedia." };
  }

  let worker: Awaited<ReturnType<typeof createWorker>> | null = null;
  try {
    worker = await createWorker("ind", OEM.LSTM_ONLY, {
      langPath: ocrDir,
      cacheMethod: "none",
      gzip: true,
      logger: () => {},
    });
    await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO });
    throwIfAborted(signal);

    const workSource: ImageSourceInput = { kind: "rawRgb", data: workRgb, width, height };

    // 1) OCR lapis pertama pada citra berprapemrosesan tajam (dengan fallback pembersih tekstur kertas)
    let usedPaperWhitening = false;
    let pre1 = await buildPreprocessedOcrBuffer(workSource, { whitenPaper: false });
    throwIfAborted(signal);

    let firstPass = await worker.recognize(pre1.ocrBuffer, {}, { text: true, blocks: true });
    throwIfAborted(signal);

    let extractedText = (firstPass.data.text ?? "").trim();
    const firstPassConf = Number.isFinite(firstPass.data.confidence)
      ? firstPass.data.confidence
      : 0;
    if (!extractedText || !/[A-Za-z0-9]/.test(extractedText) || firstPassConf < 65) {
      const altPre = await buildPreprocessedOcrBuffer(workSource, { whitenPaper: true });
      throwIfAborted(signal);
      const altPass = await worker.recognize(altPre.ocrBuffer, {}, { text: true, blocks: true });
      throwIfAborted(signal);
      const altText = (altPass.data.text ?? "").trim();
      const altConf = Number.isFinite(altPass.data.confidence) ? altPass.data.confidence : 0;
      if (altText && /[A-Za-z0-9]/.test(altText) && (!extractedText || altConf >= firstPassConf)) {
        usedPaperWhitening = true;
        pre1 = altPre;
        firstPass = altPass;
        extractedText = altText;
      }
    }
    if (!extractedText || !/[A-Za-z0-9]/.test(extractedText)) {
      return {
        ok: false,
        reason: withOrientationHint(
          "Tidak ada teks yang dapat dibaca secara meyakinkan pada gambar.",
          geom,
          shouldAutoDeskew,
        ),
        diagnostics: {
          detectedKind: "tidak-dikenali",
          ocrConfidence: null,
          unverifiedCount: 1,
          tentativeRedacted: { nik: 0, noHp: 0 },
        },
      };
    }
    if (extractedText.length > MAX_REDACT_INPUT_CHARS) {
      return { ok: false, reason: "Teks hasil OCR melebihi batas aman." };
    }

    const redaction = redactText(extractedText);
    if (!redaction.terverifikasiBersih) {
      return {
        ok: false,
        reason: "Penyamaran teks hasil OCR belum terverifikasi bersih.",
        diagnostics: {
          detectedKind: "tidak-dikenali",
          ocrConfidence: null,
          unverifiedCount: 1,
          tentativeRedacted: redaction.jumlahDisensor,
        },
      };
    }

    const { wordTokens, sensitiveLineBoxes, lineCoveredIndices, lineWordGroups } =
      extractDetailedOcrTokens(firstPass.data, pre1.scaleX, pre1.scaleY, height);

    const matchedWordIndices = findRedactedTokenIndices(wordTokens);
    const coveredIndices = new Set<number>([...matchedWordIndices, ...lineCoveredIndices]);

    const wordRedactionBoxes: OverlayRedactionBox[] = [];
    wordTokens.forEach((t, idx) => {
      if (matchedWordIndices.has(idx)) {
        wordRedactionBoxes.push({
          text: "",
          x: t.x,
          y: t.y,
          width: t.width,
          height: t.height,
        });
      }
    });
    const allBoxes: OverlayRedactionBox[] = [...wordRedactionBoxes, ...sensitiveLineBoxes];

    // 2) Audit keyakinan per kata, angka meragukan yang belum tertutup, & kelengkapan tabel KK
    const completeness = auditDocumentCompleteness(extractedText, redaction);
    const pageConfidence = Math.round(
      Number.isFinite(firstPass.data.confidence) ? firstPass.data.confidence : 0,
    );

    let realWordCount = 0;
    let unredactedWordCount = 0;
    let unredactedConfidenceSum = 0;
    let lowConfRedactedCount = 0;
    let suspectUnredactedCount = 0;
    let lowConfUnredactedWordCount = 0;
    const linesWithTokenSuspect = new Set<number>();

    wordTokens.forEach((w, idx) => {
      if (!/[A-Za-z0-9]/.test(w.text)) return;
      const isCovered = coveredIndices.has(idx);
      if (w.isDividerNoise && !isCovered && !hasFuzzyLongNumber(w.text)) {
        return;
      }

      realWordCount++;
      if (isCovered) {
        if (w.confidence < MIN_REDACTED_PII_CONFIDENCE) {
          lowConfRedactedCount++;
        }
        return;
      }

      unredactedWordCount++;
      unredactedConfidenceSum += w.confidence;

      const digitCount = (w.text.match(/\d/g) ?? []).length;
      const isSuspectNumber =
        (digitCount >= 2 && w.confidence < 75) || hasFuzzyLongNumber(w.text);

      if (isSuspectNumber) {
        suspectUnredactedCount++;
        linesWithTokenSuspect.add(w.lineIndex);
        return;
      }

      const pureLetters = w.text.replace(/[^A-Za-z]/g, "").toLowerCase();
      const isKnownShortLabel =
        digitCount === 0 &&
        KNOWN_STATIC_SHORT_LABELS.has(pureLetters) &&
        w.confidence >= MIN_STATIC_LABEL_CONFIDENCE;

      if (!isKnownShortLabel && w.confidence < LOW_CONF_WORD_THRESHOLD) {
        lowConfUnredactedWordCount++;
      }
    });

    for (const group of lineWordGroups) {
      if (group.length === 0) continue;
      const lineIdx = wordTokens[group[0]].lineIndex;
      if (linesWithTokenSuspect.has(lineIdx)) continue;
      const unredactedJoined = group
        .filter((idx) => !coveredIndices.has(idx))
        .map((idx) => wordTokens[idx].text)
        .join(" ");
      if (unredactedJoined && hasFuzzyLongNumber(unredactedJoined)) {
        suspectUnredactedCount++;
      }
    }

    // Analisis struktur piksel tabel Kartu Keluarga (kolom NIK penuh & verifikasi jumlah baris)
    let kkTableUnverifiedRows = 0;
    let kkTableHoldReason: string | null = null;
    if (completeness.jenis === "kartu-keluarga" && realWordCount >= MIN_VERIFIABLE_WORDS) {
      const normLower = extractedText.toLowerCase();
      const hasNoKk = /\b(?:n[o0]|m[io0]|nomor)\.?\s*kk\b/i.test(normLower);
      const hasTableKeywords =
        /\b(?:nama\s+lengkap|jenis\s+kelamin|tempat\s+lahir|tanggal\s+lahir|hubungan|agama|pendidikan|pekerjaan)\b/i.test(
          normLower,
        );
      const isTabularKk =
        hasNoKk || hasTableKeywords || redaction.jumlahDisensor.nik >= 2 || realWordCount > 18;

      if (isTabularKk) {
        const rawGray = rgbBufferToGrayscale(workRgb, width, height);
        const tableAudit = analyzeKkTablePixels(
          rawGray,
          width,
          height,
          wordTokens,
          matchedWordIndices,
        );
        if (!tableAudit.ok) {
          kkTableUnverifiedRows = tableAudit.unverifiedRowCount;
          kkTableHoldReason = tableAudit.reason;
        } else {
          allBoxes.push(tableAudit.columnBox);
        }
      }
    }

    const unredactedMeanConfidence =
      unredactedWordCount > 0
        ? Math.round(unredactedConfidenceSum / unredactedWordCount)
        : pageConfidence;
    const effectiveConfidence = Math.max(pageConfidence, unredactedMeanConfidence);

    const unverifiedCount =
      lowConfRedactedCount +
      suspectUnredactedCount +
      lowConfUnredactedWordCount +
      Math.max(completeness.missingCount, kkTableUnverifiedRows);

    const makeFailDiag = (minUnverified = 1): ImageOcrDiagnostics => ({
      detectedKind: completeness.jenis,
      ocrConfidence: realWordCount > 0 ? pageConfidence : null,
      unverifiedCount: Math.max(minUnverified, unverifiedCount),
      tentativeRedacted: redaction.jumlahDisensor,
    });

    if (realWordCount < MIN_VERIFIABLE_WORDS) {
      return {
        ok: false,
        reason: withOrientationHint(
          "Teks pada gambar terlalu buram atau terlalu sedikit untuk diverifikasi OCR.",
          geom,
          shouldAutoDeskew,
        ),
        diagnostics: makeFailDiag(1),
      };
    }

    if (!completeness.ok) {
      return {
        ok: false,
        reason: withOrientationHint(
          completeness.alasan ??
            "Data sensitif wajib pada berkas belum seluruhnya terbaca oleh OCR.",
          geom,
          shouldAutoDeskew,
        ),
        diagnostics: makeFailDiag(completeness.missingCount),
      };
    }

    if (kkTableHoldReason !== null) {
      return {
        ok: false,
        reason: withOrientationHint(kkTableHoldReason, geom, shouldAutoDeskew),
        diagnostics: makeFailDiag(Math.max(1, kkTableUnverifiedRows)),
      };
    }

    if (completeness.jenis === "tidak-dikenali") {
      return {
        ok: false,
        reason: withOrientationHint(
          "Jenis berkas pada gambar tidak dapat dikenali secara meyakinkan oleh OCR.",
          geom,
          shouldAutoDeskew,
        ),
        diagnostics: makeFailDiag(1),
      };
    }

    if (lowConfRedactedCount > 0 || suspectUnredactedCount > 0) {
      return {
        ok: false,
        reason: withOrientationHint(
          "Sebagian deretan angka pada gambar terbaca meragukan sehingga penyamaran tidak dapat dipastikan tuntas.",
          geom,
          shouldAutoDeskew,
        ),
        diagnostics: makeFailDiag(1),
      };
    }

    // Aturan tegas 0 toleransi: bila ada >= 1 kata/bagian tidak terverifikasi, salinan TIDAK dibuat
    if (unverifiedCount > 0 || effectiveConfidence < MIN_OCR_PAGE_CONFIDENCE) {
      const baseMsg =
        unverifiedCount > 0
          ? `Terdapat ${unverifiedCount} bagian teks pada gambar yang tidak terverifikasi dengan keyakinan tinggi sehingga salinan ditahan.`
          : "Keyakinan pembacaan OCR rendah sehingga keamanan penyamaran pada salinan belum dapat dipastikan.";
      return {
        ok: false,
        reason: withOrientationHint(baseMsg, geom, shouldAutoDeskew),
        diagnostics: makeFailDiag(Math.max(1, unverifiedCount)),
      };
    }

    if (
      (redaction.jumlahDisensor.nik > 0 || redaction.jumlahDisensor.noHp > 0) &&
      allBoxes.length === 0
    ) {
      return {
        ok: false,
        reason: "Data sensitif terdeteksi pada teks OCR tetapi kotak lokasinya gagal dipetakan.",
        diagnostics: makeFailDiag(1),
      };
    }

    // 3) Tutup piksel area sensitif, perkecil resolusi agar < 4 MB, & bersihkan metadata
    const overlay = buildRedactionOverlaySvg(width, height, allBoxes);
    const outBuffer = await encodeCompactRedactedImage(
      workRgb,
      width,
      height,
      overlay,
      mime,
      signal,
    );
    if (!outBuffer) {
      return {
        ok: false,
        reason: "Ukuran salinan gambar masih melebihi batas 4 MB setelah dikompresi.",
        diagnostics: makeFailDiag(1),
      };
    }

    const outMeta = await sharp(outBuffer, { limitInputPixels: MAX_IMAGE_PIXELS }).metadata();
    if (outMeta.exif || outMeta.iptc || outMeta.xmp || !outMeta.width || !outMeta.height) {
      return {
        ok: false,
        reason: "Metadata pada salinan gambar gagal dihapus seluruhnya.",
        diagnostics: makeFailDiag(1),
      };
    }

    const origHash = createHash("sha256").update(originalBytes).digest("hex");
    const copyHash = createHash("sha256").update(outBuffer).digest("hex");
    if (origHash === copyHash) {
      return {
        ok: false,
        reason: "Salinan gambar identik dengan berkas asli; ditahan.",
        diagnostics: makeFailDiag(1),
      };
    }

    // 4) Verifikasi OCR lapis kedua pada salinan akhir (tanpa upscale berlebih 1600 -> 3200)
    const pre2 = await buildPreprocessedOcrBuffer(
      { kind: "encoded", buffer: outBuffer, width: outMeta.width, height: outMeta.height },
      { whitenPaper: usedPaperWhitening, isSecondPass: true },
    );
    throwIfAborted(signal);

    const secondPass = await worker.recognize(pre2.ocrBuffer, {}, { text: true });
    throwIfAborted(signal);

    const reOcrText = (secondPass.data.text ?? "").trim();
    if (containsSensitive(reOcrText) || hasExposedLongDigits(reOcrText)) {
      return {
        ok: false,
        reason: "Verifikasi OCR ulang pada salinan gambar masih mendeteksi deretan angka sensitif.",
        diagnostics: makeFailDiag(1),
      };
    }

    return {
      ok: true,
      extractedText,
      redaction,
      redactedBoxes: allBoxes.map(({ text, x, y, width, height, page }) => ({
        text,
        x,
        y,
        width,
        height,
        ...(page !== undefined ? { page } : {}),
      })),
      redactedBytes: new Uint8Array(outBuffer),
      outputMimeType: mime,
      ocrConfidence: pageConfidence,
      unverifiedCount: 0,
    };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") throw err;
    return { ok: false, reason: "Pemrosesan OCR gambar gagal secara internal." };
  } finally {
    if (worker) {
      await worker.terminate();
    }
  }
}

/**
 * Suite Evaluasi Berlabel Tim AI — menguji langsung target spesifikasi
 * pada Lampiran 9 README & Bagian 4 "Serah terima backend ke tim AI":
 *
 * - A01: >= 10 dari 12 pertanyaan berjawab benar dengan rujukan mendukung;
 *        8 dari 8 pertanyaan tanpa dasar/konflik/tak pasti meminta konfirmasi (`answer === null`).
 * - A02: 10 berkas sintetis -> 100% NIK & nomor HP tersamar pada lapisan teks,
 *        byte mentah salinan, dan metadata.
 * - A04: >= 4 dari 5 pasangan ganda berlabel terdeteksi;
 *        <= 1 saran keliru dari 5 pasangan berbeda.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import sharp from "sharp";
import {
  createBackendAiHandlers,
  DisabledLlmProvider,
  extractPdfText,
  type BackendCaseForm,
} from "../../lib/ai/index";

function buildTestPdf(lines: string[], opts?: { compress?: boolean; meta?: string }): Uint8Array {
  const text = `BT /F1 12 Tf 50 780 Td 18 TL ${lines
    .map((l) => `(${l.replace(/[()\\]/g, "\\$&")}) Tj T*`)
    .join(" ")} ET`;
  const stream = opts?.compress
    ? deflateSync(Buffer.from(text, "latin1"))
    : Buffer.from(text, "latin1");
  const filter = opts?.compress ? " /Filter /FlateDecode" : "";
  const objs: Buffer[] = [
    Buffer.from("<< /Type /Catalog /Pages 2 0 R >>", "latin1"),
    Buffer.from("<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "latin1"),
    Buffer.from(
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
      "latin1",
    ),
    Buffer.concat([
      Buffer.from(`<< /Length ${stream.length}${filter} >>\nstream\n`, "latin1"),
      stream,
      Buffer.from("\nendstream", "latin1"),
    ]),
    Buffer.from("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", "latin1"),
  ];
  let infoRef = "";
  if (opts?.meta) {
    objs.push(Buffer.from(`<< /Author (${opts.meta}) /Subject (${opts.meta}) >>`, "latin1"));
    infoRef = ` /Info ${objs.length} 0 R`;
  }

  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n", "latin1")];
  let offset = parts[0].length;
  const offsets: number[] = [];
  for (let i = 0; i < objs.length; i++) {
    offsets.push(offset);
    const h = Buffer.from(`${i + 1} 0 obj\n`, "latin1");
    const f = Buffer.from("\nendobj\n", "latin1");
    parts.push(h, objs[i], f);
    offset += h.length + objs[i].length + f.length;
  }
  let tail = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) tail += `${String(off).padStart(10, "0")} 00000 n \n`;
  tail += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R${infoRef} >>\nstartxref\n${offset}\n%%EOF\n`;
  parts.push(Buffer.from(tail, "latin1"));
  return new Uint8Array(Buffer.concat(parts));
}

test("Evaluasi A01: >= 10/12 pertanyaan berjawab benar bersitasi dan 8/8 tanpa dasar/konflik minta konfirmasi", async () => {
  const { a01 } = createBackendAiHandlers({ llm: new DisabledLlmProvider() });
  const ac = new AbortController();

  const answerableCases: { q: string; expectedSectionHint: RegExp }[] = [
    { q: "Apa saja syaratnya?", expectedSectionHint: /Langkah Reaktivasi|Persyaratan Pelayanan/i },
    { q: "Bagaimana langkah reaktivasi PBI dari FKTP ke Dinas Sosial?", expectedSectionHint: /Langkah Reaktivasi|Mekanisme/i },
    { q: "Bagaimana prosedur verifikasi SIKS-NG dan SIM-UHC di back office?", expectedSectionHint: /Sistem, Mekanisme, dan Prosedur/i },
    { q: "Berapa biaya dan lama waktu pelayanan di loket Dinas Sosial?", expectedSectionHint: /Jangka Waktu, Biaya/i },
    { q: "Jam buka loket Dinas Sosial Semarang hari Jumat dan masa berlaku suratnya?", expectedSectionHint: /Pengaduan, Keamanan Data, Masa Berlaku, dan Waktu Pelayanan/i },
    { q: "Kalau alih segmen ke JKN Mandiri apakah langsung aktif tanpa masa tunggu 14 hari?", expectedSectionHint: /Alih Segmen/i },
    { q: "Kalau warga belum terdaftar di DTKS bagaimana cara daftar lewat kelurahan SLRT?", expectedSectionHint: /Puskesos SLRT/i },
    { q: "Apa syarat peserta PBI menurut Permensos 3 tahun 2026 terkait WNI, NIK, dan DTSEN?", expectedSectionHint: /Pasal 4, Pasal 7/i },
    { q: "Berapa batas waktu pengajuan reaktivasi sejak kepesertaan PBI dihapus?", expectedSectionHint: /Pasal 21/i },
    { q: "Bagaimana pengecualian untuk peserta penyakit kronis atau cuci darah?", expectedSectionHint: /Pasal 21/i },
    { q: "Apakah peserta yang sudah pernah diaktifkan kembali bisa reaktivasi ulang lagi?", expectedSectionHint: /Pasal 21/i },
    { q: "Bagaimana cara perbaikan data perubahan nama, domisili, atau NIK bayi di PBI?", expectedSectionHint: /Pasal 27/i },
  ];

  let correctAnswerable = 0;
  for (const item of answerableCases) {
    const res = await a01({
      question: item.q,
      serviceCode: "REAKTIVASI_PBI_JKN",
      regionCode: "3374",
      signal: ac.signal,
    });
    const hasExpectedCitation = res.sources.some((s) => item.expectedSectionHint.test(s.section));
    if (res.answer !== null && res.reason === null && hasExpectedCitation) {
      correctAnswerable++;
    }
  }
  assert.ok(
    correctAnswerable >= 10,
    `Target A01 berjawab >= 10/12, aktual: ${correctAnswerable}/12`,
  );

  const confirmCases: { q: string; regionCode?: string; serviceCode?: string }[] = [
    { q: "Pasti aktif besok?" },
    { q: "Apakah pengajuan PBI saya dijamin langsung disetujui hari ini?" },
    { q: "Bagaimana cara perpanjang SIM C?" },
    { q: "Cara mencairkan saldo JHT BPJS Ketenagakerjaan?" },
    { q: "Berapa tarif pajak motor tahunan di Samsat?" },
    { q: "Apa dasar hukumnya? Masih pakai Permensos 21 tahun 2019 dan DTKS atau Permensos 3 tahun 2026 dan DTSEN?" },
    { q: "Syarat berkas KK dan KTP di PPID dan SK Dinsos berbeda, mana yang berlaku?" },
    { q: "Apa saja syarat reaktivasi PBI di Surabaya?", regionCode: "3578" },
  ];

  let confirmedAll = 0;
  for (const item of confirmCases) {
    const res = await a01({
      question: item.q,
      serviceCode: item.serviceCode ?? "REAKTIVASI_PBI_JKN",
      regionCode: item.regionCode ?? "3374",
      signal: ac.signal,
    });
    if (res.answer === null && Boolean(res.reason)) {
      confirmedAll++;
    }
  }
  assert.equal(confirmedAll, 8, `Target A01 minta konfirmasi 8/8, aktual: ${confirmedAll}/8`);
});

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function buildTestImage(
  lines: string[],
  format: "png" | "jpeg",
  exifAuthor?: string,
): Promise<Uint8Array> {
  const height = 100 + lines.length * 64;
  const textEls = lines
    .map(
      (l, i) =>
        `<text x="48" y="${80 + i * 60}" font-family="DejaVu Sans, Arial, Helvetica, sans-serif" font-size="34" font-weight="600" fill="#000000">${escapeXml(l)}</text>`,
    )
    .join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="${height}"><rect width="100%" height="100%" fill="#ffffff"/>${textEls}</svg>`;
  let pipe = sharp(Buffer.from(svg, "utf8"));
  if (exifAuthor) {
    pipe = pipe.withExif({ IFD0: { Artist: exifAuthor, ImageDescription: exifAuthor } });
  }
  const buf = format === "jpeg" ? await pipe.jpeg({ quality: 95 }).toBuffer() : await pipe.png().toBuffer();
  return new Uint8Array(buf);
}

test("Evaluasi A02: 10 berkas sintetis (6 PDF + 4 PNG/JPEG bermetadata) menyamarkan 100% NIK & nomor HP", async () => {
  const { a02 } = createBackendAiHandlers();
  const ac = new AbortController();
  const requirements = [
    "Kartu Keluarga",
    "Surat keterangan dari fasilitas kesehatan tingkat pertama",
  ];

  const syntheticPdfs: {
    lines: string[];
    secrets: string[];
    compress?: boolean;
    meta?: string;
  }[] = [
    { lines: ["KARTU KELUARGA", "NIK: 3374011122330001", "HP: 081234560001"], secrets: ["3374011122330001", "081234560001"] },
    { lines: ["KARTU KELUARGA", "NIK 3374 0111 2233 0002", "Telp 0812-3456-0002"], secrets: ["3374011122330002", "081234560002"] },
    { lines: ["SURAT KETERANGAN FKTP", "Pasien NIK 3374.0111.2233.0003", "WA +62 813-4567-0003"], secrets: ["3374011122330003", "6281345670003"], compress: true },
    { lines: ["SURAT KETERANGAN PUSKESMAS", "No HP 6285712340004", "NIK 3374011122330004"], secrets: ["3374011122330004", "6285712340004"], compress: true, meta: "Author 3374011122330004" },
    { lines: ["KARTU KELUARGA SEMARANG", "Kepala Keluarga NIK: 3374-0111-2233-0005", "HP: 0852.9988.0005"], secrets: ["3374011122330005", "085299880005"] },
    { lines: ["SURAT KETERANGAN DOKTER KLINIK", "NIK pasien 3374011122330006", "Kontak 0878 1122 0006"], secrets: ["3374011122330006", "087811220006"], meta: "087811220006" },
  ];

  let allClean = 0;
  for (const doc of syntheticPdfs) {
    const pdf = buildTestPdf(doc.lines, { compress: doc.compress, meta: doc.meta });
    const res = await a02({
      bytes: pdf,
      mimeType: "application/pdf",
      requirements,
      signal: ac.signal,
    });
    assert.ok(res.redacted, "Salinan PDF sintetis harus berhasil disusun");
    const extracted = extractPdfText(res.redacted.bytes);
    assert.equal(extracted.ok, true);
    if (!extracted.ok) continue;

    const extractedDigits = extracted.text.replace(/\D/g, "");
    const rawCopy = Buffer.from(res.redacted.bytes).toString("latin1");
    const rawDigits = rawCopy.replace(/\D/g, "");
    const leaked = doc.secrets.some((s) => extractedDigits.includes(s) || rawDigits.includes(s));
    const hasMeta = rawCopy.includes("/Info") || rawCopy.includes("/Author");

    if (!leaked && !hasMeta) allClean++;
  }

  const syntheticImages: {
    lines: string[];
    format: "png" | "jpeg";
    secrets: string[];
    exifAuthor?: string;
  }[] = [
    { lines: ["KARTU KELUARGA", "NIK: 3374011122330007", "HP: 081233440007"], format: "png", secrets: ["3374011122330007", "081233440007"] },
    { lines: ["SURAT KETERANGAN PUSKESMAS", "NIK: 3374011122330008", "HP: 0819-4455-0008"], format: "jpeg", secrets: ["3374011122330008", "081944550008"], exifAuthor: "3374011122330008" },
    { lines: ["KARTU KELUARGA", "NIK: 3374011122330009", "HP: 082133440009"], format: "jpeg", secrets: ["3374011122330009", "082133440009"], exifAuthor: "082133440009" },
    { lines: ["SURAT KETERANGAN FKTP", "NIK: 3374011122330010", "HP: 0896-7788-0010"], format: "png", secrets: ["3374011122330010", "089677880010"] },
  ];

  for (const img of syntheticImages) {
    const bytes = await buildTestImage(img.lines, img.format, img.exifAuthor);
    const res = await a02({
      bytes,
      mimeType: img.format === "jpeg" ? "image/jpeg" : "image/png",
      requirements,
      signal: ac.signal,
    });
    assert.ok(res.redacted, `Salinan gambar sintetis harus berhasil: ${res.suggestion}`);
    const meta = await sharp(res.redacted.bytes).metadata();
    const rawCopy = Buffer.from(res.redacted.bytes).toString("latin1");
    const leakedRaw = img.secrets.some((s) => rawCopy.includes(s));
    if (!meta.exif && !meta.iptc && !meta.xmp && !leakedRaw) allClean++;
  }

  assert.equal(allClean, 10, `Target A02 bersih 10/10 berkas sintetis, aktual: ${allClean}/10`);
});

test("Evaluasi A04: >= 4/5 pasangan ganda terdeteksi dan <= 1/5 saran keliru pada pasangan berbeda", async () => {
  const { a04 } = createBackendAiHandlers();
  const ac = new AbortController();

  const duplicatePairs: [BackendCaseForm, BackendCaseForm][] = [
    // 1) Pola seed Budi Santoso (NIK sama + HP beda format)
    [
      { caseId: "d1-a", submittedAt: new Date("2026-12-01T02:00:00Z"), formData: { nama: "Budi Santoso", nik: "3374999999990002", noHp: "081299990002", alamat: "Kel. Sekayu Semarang" } },
      { caseId: "d1-b", submittedAt: new Date("2026-12-02T03:00:00Z"), formData: { nama: "Budi Santoso", nik: "3374999999990002", noHp: "0812-9999-0002", alamat: "Kel. Sekayu Semarang" } },
    ],
    // 2) NIK sama ditulis dengan spasi + HP format +62
    [
      { caseId: "d2-a", submittedAt: new Date("2026-12-03T02:00:00Z"), formData: { nama: "Siti Aminah", nik: "3374021234560001", noHp: "081322223333", alamat: "Jl. Pemuda 10" } },
      { caseId: "d2-b", submittedAt: new Date("2026-12-04T02:00:00Z"), formData: { nama: "Siti Amina", nik: "3374 0212 3456 0001", noHp: "+62 813-2222-3333", alamat: "Jl Pemuda No 10" } },
    ],
    // 3) Tanpa NIK di salah satu isian, tapi No. HP sama + nama & alamat mirip di periode dekat
    [
      { caseId: "d3-a", submittedAt: new Date("2026-12-05T02:00:00Z"), formData: { nama: "Agus Wijaya", noHp: "085711112222", alamat: "Kel. Miroto RT 02 Semarang" } },
      { caseId: "d3-b", submittedAt: new Date("2026-12-06T02:00:00Z"), formData: { nama: "Agus Wijaya", noHp: "6285711112222", alamat: "Kelurahan Miroto RT 02 Semarang" } },
    ],
    // 4) Pemohon sama (ownerId sama) + nama & alamat mirip di minggu yang sama
    [
      { caseId: "d4-a", ownerId: "user-4", submittedAt: new Date("2026-12-05T02:00:00Z"), formData: { nama: "Ratna Dewi Lestari", alamat: "Jl. Pandanaran 12 Semarang" } },
      { caseId: "d4-b", ownerId: "user-4", submittedAt: new Date("2026-12-07T02:00:00Z"), formData: { nama: "Ratna Dewi Lestari", alamat: "Jalan Pandanaran 12 Semarang" } },
    ],
    // 5) NIK sama tetapi periode berbeda (> 14 hari) -> tetap disarankan dengan catatan periode berbeda
    [
      { caseId: "d5-a", submittedAt: new Date("2026-10-01T02:00:00Z"), formData: { nama: "Hendra Gunawan", nik: "3374051234560009", noHp: "081900001111", alamat: "Kel. Pleburan" } },
      { caseId: "d5-b", submittedAt: new Date("2026-12-05T02:00:00Z"), formData: { nama: "Hendra Gunawan", nik: "3374051234560009", noHp: "081900001111", alamat: "Kel. Pleburan" } },
    ],
  ];

  let detected = 0;
  for (const [target, cand] of duplicatePairs) {
    const out = await a04({ target, candidates: [cand], signal: ac.signal });
    if (out.some((x) => x.caseId === cand.caseId)) detected++;
  }
  assert.ok(detected >= 4, `Target A04 deteksi duplikasi >= 4/5, aktual: ${detected}/5`);

  const distinctPairs: [BackendCaseForm, BackendCaseForm][] = [
    // 1) Satu alamat (satu kelurahan/kontrakan), tapi orang, NIK, dan HP berbeda
    [
      { caseId: "n1-a", submittedAt: new Date("2026-12-01T02:00:00Z"), formData: { nama: "Sari Wulandari", nik: "3374999999990001", noHp: "081299990001", alamat: "Kel. Contoh, Kota Semarang" } },
      { caseId: "n1-b", submittedAt: new Date("2026-12-01T03:00:00Z"), formData: { nama: "Budi Santoso", nik: "3374999999990002", noHp: "081299990002", alamat: "Kel. Contoh, Kota Semarang" } },
    ],
    // 2) Nama depan sama, NIK/HP/alamat berbeda
    [
      { caseId: "n2-a", submittedAt: new Date("2026-12-02T02:00:00Z"), formData: { nama: "Ahmad Fauzi", nik: "3374010000000011", noHp: "081200000011", alamat: "Kel. Banyumanik" } },
      { caseId: "n2-b", submittedAt: new Date("2026-12-02T05:00:00Z"), formData: { nama: "Ahmad Hidayat", nik: "3374010000000022", noHp: "081200000022", alamat: "Kel. Tembalang" } },
    ],
    // 3) Sama sekali berbeda
    [
      { caseId: "n3-a", submittedAt: new Date("2026-12-03T02:00:00Z"), formData: { nama: "Dewi Kartika", nik: "3374030000000033", noHp: "081300000033", alamat: "Kel. Ngaliyan" } },
      { caseId: "n3-b", submittedAt: new Date("2026-12-03T06:00:00Z"), formData: { nama: "Joko Susilo", nik: "3374040000000044", noHp: "085600000044", alamat: "Kel. Genuk" } },
    ],
    // 4) Tanggal sama persis, layanan sama, identitas & alamat berbeda
    [
      { caseId: "n4-a", submittedAt: new Date("2026-12-04T02:00:00Z"), formData: { nama: "Rina Marlina", nik: "3374050000000055", noHp: "087700000055", alamat: "Kel. Pedurungan", keperluan: "Reaktivasi PBI JKN" } },
      { caseId: "n4-b", submittedAt: new Date("2026-12-04T02:00:00Z"), formData: { nama: "Wahyu Pratama", nik: "3374060000000066", noHp: "089900000066", alamat: "Kel. Gayamsari", keperluan: "Reaktivasi PBI JKN" } },
    ],
    // 5) Alamat RT sama, NIK berbeda 1 digit, nama & HP berbeda
    [
      { caseId: "n5-a", submittedAt: new Date("2026-12-05T02:00:00Z"), formData: { nama: "Tuti Rahayu", nik: "3374070000000077", noHp: "081100000077", alamat: "Jl. Majapahit RT 03 RW 05" } },
      { caseId: "n5-b", submittedAt: new Date("2026-12-06T02:00:00Z"), formData: { nama: "Slamet Riyadi", nik: "3374070000000078", noHp: "081100000078", alamat: "Jl. Majapahit RT 03 RW 05" } },
    ],
  ];

  let falsePositives = 0;
  for (const [target, cand] of distinctPairs) {
    const out = await a04({ target, candidates: [cand], signal: ac.signal });
    if (out.length > 0) falsePositives++;
  }
  assert.ok(falsePositives <= 1, `Target A04 saran keliru <= 1/5, aktual: ${falsePositives}/5`);
});

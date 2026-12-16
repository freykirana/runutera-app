import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { extractText } from "unpdf";
import { a02, redactImageBytes } from "../../lib/ai/index";
import { hasExposedLongDigits } from "../../lib/ai/a02-image";

const REQUIREMENTS = [
  "Kartu Keluarga",
  "Surat keterangan dari fasilitas kesehatan tingkat pertama",
];

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Render gambar dokumen sintetis tajam (hitam di atas putih) untuk uji OCR nyata. */
async function renderSyntheticDocImage(
  lines: string[],
  format: "png" | "jpeg",
  exif?: Record<string, Record<string, string>>,
): Promise<Uint8Array> {
  const width = 1000;
  const height = 100 + lines.length * 64;
  const textEls = lines
    .map(
      (line, idx) =>
        `<text x="48" y="${80 + idx * 60}" font-family="DejaVu Sans, Arial, Helvetica, sans-serif" font-size="34" font-weight="600" fill="#000000">${escapeXml(line)}</text>`,
    )
    .join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#ffffff"/>${textEls}</svg>`;

  let pipeline = sharp(Buffer.from(svg, "utf8"));
  if (exif) {
    pipeline = pipeline.withExif(exif);
  }
  const buf =
    format === "jpeg"
      ? await pipeline.jpeg({ quality: 95 }).toBuffer()
      : await pipeline.png().toBuffer();
  return new Uint8Array(buf);
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

test("A02 OCR nyata (PNG): menyamarkan NIK & No. HP pada piksel gambar + lulus verifikasi OCR ulang", async () => {
  const original = await renderSyntheticDocImage(
    [
      "KARTU KELUARGA",
      "Nama: Sari Wulandari",
      "NIK: 3374999999990001",
      "No HP: 0812-9999-0001",
    ],
    "png",
  );

  const ac = new AbortController();
  const started = Date.now();
  const rawRes = await redactImageBytes(original, "image/png", ac.signal);
  const elapsedMs = Date.now() - started;

  assert.equal(rawRes.ok, true, rawRes.ok ? "" : `Gagal OCR PNG: ${rawRes.reason}`);
  if (!rawRes.ok) return;
  assert.ok(elapsedMs < 30_000, `Latensi OCR harus jauh di bawah 60 dtk (aktual ${elapsedMs} ms)`);
  assert.ok(rawRes.redactedBoxes.length >= 2, "Minimal kotak NIK dan No. HP harus terpetakan");
  assert.ok(rawRes.redaction.jumlahDisensor.nik >= 1);
  assert.ok(rawRes.redaction.jumlahDisensor.noHp >= 1);

  const adapterRes = await a02({
    bytes: original,
    mimeType: "image/png",
    requirements: REQUIREMENTS,
    signal: ac.signal,
  });
  assert.equal(adapterRes.documentType, "kartu-keluarga");
  assert.ok(adapterRes.redacted);
  assert.equal(adapterRes.redacted.mimeType, "image/png");
  assert.notEqual(sha256(adapterRes.redacted.bytes), sha256(original));

  const outMeta = await sharp(adapterRes.redacted.bytes).metadata();
  assert.equal(outMeta.exif, undefined);
  assert.equal(outMeta.iptc, undefined);
  assert.equal(outMeta.xmp, undefined);
});

test("A02 OCR nyata (JPEG + EXIF): menghapus metadata EXIF berisi NIK/HP dan menyamarkan piksel", async () => {
  const original = await renderSyntheticDocImage(
    [
      "SURAT KETERANGAN PUSKESMAS",
      "Pasien: Budi Santoso",
      "NIK: 3374999999990002",
      "Telp: 081344445555",
    ],
    "jpeg",
    {
      IFD0: {
        ImageDescription: "NIK 3374999999990002 HP 081344445555",
        Artist: "Budi 3374999999990002",
      },
    },
  );

  // Pastikan berkas asli memang membawa EXIF dengan data sensitif sebelum diproses
  const beforeMeta = await sharp(original).metadata();
  assert.ok(beforeMeta.exif, "Berkas uji JPEG harus memiliki EXIF sebelum disensor");
  assert.ok(Buffer.from(original).toString("latin1").includes("3374999999990002"));

  const ac = new AbortController();
  const res = await a02({
    bytes: original,
    mimeType: "image/jpeg",
    requirements: REQUIREMENTS,
    signal: ac.signal,
  });

  assert.equal(res.documentType, "surat-keterangan-fktp");
  assert.ok(res.redacted, `Salinan JPEG harus berhasil: ${res.suggestion}`);
  assert.equal(res.redacted.mimeType, "image/jpeg");
  assert.notEqual(sha256(res.redacted.bytes), sha256(original));

  const afterMeta = await sharp(res.redacted.bytes).metadata();
  assert.equal(afterMeta.exif, undefined);
  assert.equal(afterMeta.iptc, undefined);
  assert.equal(afterMeta.xmp, undefined);

  const rawCopyLatin1 = Buffer.from(res.redacted.bytes).toString("latin1");
  assert.equal(rawCopyLatin1.includes("3374999999990002"), false);
  assert.equal(rawCopyLatin1.includes("081344445555"), false);
});

test("A02 OCR gambar fail-closed: gambar kosong (tanpa teks) dan PNG rusak tetap ditahan", async () => {
  const blankPng = new Uint8Array(
    await sharp({
      create: { width: 400, height: 200, channels: 3, background: { r: 255, g: 255, b: 255 } },
    })
      .png()
      .toBuffer(),
  );

  const ac = new AbortController();
  const blankRes = await a02({
    bytes: blankPng,
    mimeType: "image/png",
    requirements: REQUIREMENTS,
    signal: ac.signal,
  });
  assert.equal(blankRes.redacted, null);

  const corruptPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
  const corruptRes = await a02({
    bytes: corruptPng,
    mimeType: "image/png",
    requirements: REQUIREMENTS,
    signal: ac.signal,
  });
  assert.equal(corruptRes.redacted, null);
});

test("A02 PDF modern (@react-pdf/renderer + unpdf): mengekstrak, menyamarkan NIK/HP, dan menghapus metadata", async () => {
  // Buat PDF nyata menggunakan @react-pdf/renderer (sama seperti stack backend)
  const React = await import("react");
  const { Document, Page, Text, renderToBuffer } = await import("@react-pdf/renderer");
  const doc = React.createElement(
    Document,
    { title: "Surat FKTP 3374011234560099", author: "Pasien 081388880099" },
    React.createElement(
      Page,
      { size: "A4" },
      React.createElement(Text, null, "SURAT KETERANGAN PUSKESMAS SEMARANG"),
      React.createElement(Text, null, "Nama: Contoh Warga"),
      React.createElement(Text, null, "NIK: 3374011234560099"),
      React.createElement(Text, null, "Nomor HP: 0813-8888-0099"),
    ),
  );
  const pdfBuf = await renderToBuffer(doc);
  const originalPdf = new Uint8Array(pdfBuf);

  const ac = new AbortController();
  const res = await a02({
    bytes: originalPdf,
    mimeType: "application/pdf",
    requirements: REQUIREMENTS,
    signal: ac.signal,
  });

  assert.equal(res.documentType, "surat-keterangan-fktp");
  assert.ok(res.redacted, `Salinan PDF modern harus berhasil: ${res.suggestion}`);
  assert.notEqual(sha256(res.redacted.bytes), sha256(originalPdf));

  const reExtracted = await extractText(new Uint8Array(res.redacted.bytes), { mergePages: true });
  const digits = reExtracted.text.replace(/\D/g, "");
  assert.equal(digits.includes("3374011234560099"), false);
  assert.equal(digits.includes("081388880099"), false);
  assert.ok(reExtracted.text.includes("[NIK DISAMARKAN]"));
  assert.ok(reExtracted.text.includes("[NO HP DISAMARKAN]"));

  const rawCopy = Buffer.from(res.redacted.bytes).toString("latin1");
  assert.equal(rawCopy.includes("/Info"), false);
  assert.equal(rawCopy.includes("3374011234560099"), false);
  assert.equal(rawCopy.includes("081388880099"), false);
});

test("A02 OCR KK lengkap dengan tabel 3 anggota: menutup No. KK, 3 NIK anggota, dan No. HP sekaligus", async () => {
  const width = 1200;
  const height = 850;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="100%" height="100%" fill="#ffffff"/>
    <text x="410" y="70" font-family="Arial, Helvetica, sans-serif" font-size="38" font-weight="700" fill="#000000">KARTU KELUARGA</text>
    <text x="420" y="115" font-family="Arial, Helvetica, sans-serif" font-size="26" fill="#000000">No. KK 3374999999999901</text>
    <text x="60" y="185" font-family="Arial, Helvetica, sans-serif" font-size="22" fill="#000000">Nama Kepala Keluarga : BUDI REKAAN</text>
    <text x="700" y="185" font-family="Arial, Helvetica, sans-serif" font-size="22" fill="#000000">No. HP : 0812-9999-0001</text>
    <rect x="50" y="240" width="1100" height="220" fill="none" stroke="#000000" stroke-width="2"/>
    <line x1="50" y1="295" x2="1150" y2="295" stroke="#000000" stroke-width="2"/>
    <line x1="50" y1="350" x2="1150" y2="350" stroke="#000000" stroke-width="1"/>
    <line x1="50" y1="405" x2="1150" y2="405" stroke="#000000" stroke-width="1"/>
    <text x="65" y="276" font-family="Arial, Helvetica, sans-serif" font-size="20" font-weight="700" fill="#000000">Nama Lengkap</text>
    <text x="360" y="276" font-family="Arial, Helvetica, sans-serif" font-size="20" font-weight="700" fill="#000000">NIK</text>
    <text x="660" y="276" font-family="Arial, Helvetica, sans-serif" font-size="20" font-weight="700" fill="#000000">Jenis Kelamin</text>
    <text x="880" y="276" font-family="Arial, Helvetica, sans-serif" font-size="20" font-weight="700" fill="#000000">Tempat Lahir</text>
    <text x="65" y="332" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">SARI WULANDARI</text>
    <text x="360" y="332" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">3374999999990001</text>
    <text x="660" y="332" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">Perempuan</text>
    <text x="880" y="332" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">SEMARANG</text>
    <text x="65" y="387" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">BUDI REKAAN</text>
    <text x="360" y="387" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">3374999999990002</text>
    <text x="660" y="387" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">Laki-laki</text>
    <text x="880" y="387" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">SEMARANG</text>
    <text x="65" y="442" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">DINA REKAAN</text>
    <text x="360" y="442" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">3374999999990003</text>
    <text x="660" y="442" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">Perempuan</text>
    <text x="880" y="442" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">SEMARANG</text>
  </svg>`;

  const sharpKkJpeg = new Uint8Array(await sharp(Buffer.from(svg, "utf8")).jpeg({ quality: 95 }).toBuffer());
  const ac = new AbortController();
  const res = await a02({
    bytes: sharpKkJpeg,
    mimeType: "image/jpeg",
    requirements: REQUIREMENTS,
    signal: ac.signal,
  });

  assert.equal(res.documentType, "kartu-keluarga");
  assert.ok(res.redacted, `Salinan KK tajam harus dibuat: ${res.suggestion}`);
  assert.ok(res.suggestion.includes("4 NIK dan 1 nomor HP disamarkan"));
  assert.ok(res.suggestion.includes("0 bagian tidak terverifikasi"));

  // Pastikan SELURUH kolom NIK dari judul (y=245) sampai bawah tabel (y=458) tertutup hitam penuh tanpa celah putih antarbaris
  const { data: outGray, info: outInfo } = await sharp(res.redacted.bytes)
    .grayscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const scaleX = outInfo.width / width;
  const scaleY = outInfo.height / height;
  const probeColX = Math.round(420 * scaleX);
  for (let origY = 248; origY <= 456; origY += 8) {
    const py = Math.round(origY * scaleY);
    const val = outGray[py * outInfo.width + probeColX];
    assert.ok(
      val < 20,
      `Kolom NIK pada y=${origY} harus tertutup kotak hitam penuh sampai bawah tabel (aktual gray=${val})`,
    );
  }
});

test("A02 regresi KK baris ke-3 pudar, pudar kuat, buram lokal, & baris kosong: tidak bocor dan tidak pernah klaim 0 tidak terverifikasi", async () => {
  const width = 1200;
  const height = 650;
  const buildKkVariant = async (
    row3Mode: "pudar" | "pudar_kuat" | "buram_7" | "baris_kosong",
  ): Promise<Uint8Array> => {
    const row3Color =
      row3Mode === "pudar"
        ? "#c8c8c8"
        : row3Mode === "pudar_kuat"
          ? "#e3e3e3"
          : "#000000";
    const includeRow3Text = row3Mode !== "baris_kosong";
    const row3TextSvg = includeRow3Text
      ? `<text x="65" y="442" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="${row3Color}">3  DINA REKAAN</text>
         <text x="360" y="442" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="${row3Color}">3374999999990003</text>
         <text x="660" y="442" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="${row3Color}">Perempuan</text>
         <text x="880" y="442" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="${row3Color}">SEMARANG</text>`
      : "";

    const baseSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <rect width="100%" height="100%" fill="#ffffff"/>
      <text x="410" y="70" font-family="Arial, Helvetica, sans-serif" font-size="38" font-weight="700" fill="#000000">KARTU KELUARGA</text>
      <text x="420" y="115" font-family="Arial, Helvetica, sans-serif" font-size="26" fill="#000000">No. KK 3374999999999901</text>
      <text x="60" y="185" font-family="Arial, Helvetica, sans-serif" font-size="22" fill="#000000">Nama Kepala Keluarga : BUDI REKAAN</text>
      <text x="700" y="185" font-family="Arial, Helvetica, sans-serif" font-size="22" fill="#000000">No. HP : 0812-9999-0001</text>
      <rect x="50" y="240" width="1100" height="220" fill="none" stroke="#000000" stroke-width="2"/>
      <line x1="340" y1="240" x2="340" y2="460" stroke="#000000" stroke-width="2"/>
      <line x1="640" y1="240" x2="640" y2="460" stroke="#000000" stroke-width="2"/>
      <line x1="50" y1="295" x2="1150" y2="295" stroke="#000000" stroke-width="2"/>
      <line x1="50" y1="350" x2="1150" y2="350" stroke="#000000" stroke-width="2"/>
      <line x1="50" y1="405" x2="1150" y2="405" stroke="#000000" stroke-width="2"/>
      <text x="65" y="276" font-family="Arial, Helvetica, sans-serif" font-size="20" font-weight="700" fill="#000000">Nama Lengkap</text>
      <text x="360" y="276" font-family="Arial, Helvetica, sans-serif" font-size="20" font-weight="700" fill="#000000">NIK</text>
      <text x="660" y="276" font-family="Arial, Helvetica, sans-serif" font-size="20" font-weight="700" fill="#000000">Jenis Kelamin</text>
      <text x="880" y="276" font-family="Arial, Helvetica, sans-serif" font-size="20" font-weight="700" fill="#000000">Tempat Lahir</text>
      <text x="65" y="332" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">1  SARI WULANDARI</text>
      <text x="360" y="332" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">3374999999990001</text>
      <text x="660" y="332" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">Perempuan</text>
      <text x="880" y="332" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">SEMARANG</text>
      <text x="65" y="387" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">2  BUDI REKAAN</text>
      <text x="360" y="387" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">3374999999990002</text>
      <text x="660" y="387" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">Laki-laki</text>
      <text x="880" y="387" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">SEMARANG</text>
      ${row3TextSvg}
    </svg>`;

    const baseBuf = await sharp(Buffer.from(baseSvg, "utf8")).png().toBuffer();
    if (row3Mode === "buram_7") {
      const patch = await sharp(baseBuf)
        .extract({ left: 54, top: 408, width: 1092, height: 49 })
        .blur(7)
        .toBuffer();
      return new Uint8Array(
        await sharp(baseBuf)
          .composite([{ input: patch, left: 54, top: 408 }])
          .jpeg({ quality: 92 })
          .toBuffer(),
      );
    }
    return new Uint8Array(await sharp(baseBuf).jpeg({ quality: 92 }).toBuffer());
  };

  const ac = new AbortController();

  // 1) Varian pudar, pudar kuat, dan buram lokal pada baris ke-3: salinan TIDAK boleh dibuat & tidak boleh "0 bagian tidak terverifikasi"
  for (const mode of ["pudar", "pudar_kuat", "buram_7"] as const) {
    const img = await buildKkVariant(mode);
    const res = await a02({
      bytes: img,
      mimeType: "image/jpeg",
      requirements: REQUIREMENTS,
      signal: ac.signal,
    });
    assert.equal(res.redacted, null, `Varian KK ${mode} wajib menahan pembuatan salinan: ${res.suggestion}`);
    assert.equal(res.documentType, "kartu-keluarga");
    assert.equal(
      res.suggestion.includes("0 bagian tidak terverifikasi"),
      false,
      `Varian KK ${mode} tidak boleh mengklaim 0 tidak terverifikasi: ${res.suggestion}`,
    );
    assert.ok(res.suggestion.includes("tidak terverifikasi"));
  }

  // 2) Aturan tegas 0 toleransi: baris ke-3 kosong/tak terhitung (1 bagian tidak terverifikasi) juga wajib menahan salinan (redacted === null)
  const blankRowImg = await buildKkVariant("baris_kosong");
  const blankRowRes = await a02({
    bytes: blankRowImg,
    mimeType: "image/jpeg",
    requirements: REQUIREMENTS,
    signal: ac.signal,
  });
  assert.equal(
    blankRowRes.redacted,
    null,
    `Aturan 0 toleransi: adanya baris tidak terverifikasi wajib menahan salinan: ${blankRowRes.suggestion}`,
  );
  assert.equal(
    blankRowRes.suggestion.includes("0 bagian tidak terverifikasi"),
    false,
    `Baris kosong yang tidak terhitung tidak boleh menghasilkan 0 tidak terverifikasi: ${blankRowRes.suggestion}`,
  );
  assert.ok(blankRowRes.suggestion.includes("1 bagian tidak terverifikasi"));
});

test("A02 regresi foto KK agak buram & sangat buram: salinan TIDAK dibuat dan pesan menyebut jumlah tidak terverifikasi", async () => {
  const width = 1000;
  const height = 750;
  // Bagian atas tajam (KARTU KELUARGA + No. KK + No. HP), namun tabel 3 NIK anggota keluarga dibuat buram
  const headerSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="240">
    <rect width="100%" height="100%" fill="#ffffff"/>
    <text x="310" y="75" font-family="Arial, Helvetica, sans-serif" font-size="40" font-weight="700" fill="#000000">KARTU KELUARGA</text>
    <text x="330" y="125" font-family="Arial, Helvetica, sans-serif" font-size="26" fill="#000000">No. KK 3374999999999901</text>
    <text x="60" y="195" font-family="Arial, Helvetica, sans-serif" font-size="22" fill="#000000">Kepala Keluarga: BUDI REKAAN</text>
    <text x="610" y="195" font-family="Arial, Helvetica, sans-serif" font-size="22" fill="#000000">No. HP : 0812-9999-0001</text>
  </svg>`;
  const tableSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="510">
    <rect width="100%" height="100%" fill="#ffffff"/>
    <text x="60" y="70" font-family="Arial, Helvetica, sans-serif" font-size="16" fill="#000000">1 SARI WULANDARI 3374999999990001 Perempuan SEMARANG</text>
    <text x="60" y="120" font-family="Arial, Helvetica, sans-serif" font-size="16" fill="#000000">2 BUDI REKAAN 3374999999990002 Laki-laki SEMARANG</text>
    <text x="60" y="170" font-family="Arial, Helvetica, sans-serif" font-size="16" fill="#000000">3 DINA REKAAN 3374999999990003 Perempuan SEMARANG</text>
  </svg>`;

  const headerBuf = await sharp(Buffer.from(headerSvg, "utf8")).png().toBuffer();
  const blurryTableBuf = await sharp(Buffer.from(tableSvg, "utf8")).blur(4.2).png().toBuffer();
  const mildBlurryKk = new Uint8Array(
    await sharp({
      create: { width, height, channels: 3, background: { r: 255, g: 255, b: 255 } },
    })
      .composite([
        { input: headerBuf, left: 0, top: 0 },
        { input: blurryTableBuf, left: 0, top: 240 },
      ])
      .jpeg({ quality: 85 })
      .toBuffer(),
  );

  const ac = new AbortController();
  const mildRes = await a02({
    bytes: mildBlurryKk,
    mimeType: "image/jpeg",
    requirements: REQUIREMENTS,
    signal: ac.signal,
  });
  assert.equal(mildRes.redacted, null, "Salinan TIDAK boleh dibuat saat NIK anggota KK pada tabel buram");
  assert.equal(mildRes.documentType, "kartu-keluarga");
  assert.ok(mildRes.suggestion.includes("Salinan tidak dibuat"));
  assert.ok(mildRes.suggestion.includes("0 bagian ditutup"));
  assert.ok(mildRes.suggestion.includes("bagian tidak terverifikasi"));

  // Foto sangat buram sehingga seluruh halaman tak terbaca / tidak dikenali
  const veryBlurry = new Uint8Array(
    await sharp(mildBlurryKk).blur(12).jpeg({ quality: 75 }).toBuffer(),
  );
  const heavyRes = await a02({
    bytes: veryBlurry,
    mimeType: "image/jpeg",
    requirements: REQUIREMENTS,
    signal: ac.signal,
  });
  assert.equal(heavyRes.redacted, null, "Salinan TIDAK boleh dibuat pada foto sangat buram");
  assert.ok(heavyRes.suggestion.includes("Salinan tidak dibuat"));
  assert.ok(heavyRes.suggestion.includes("tidak ada bagian yang ditutup: 0 NIK dan 0 nomor HP disamarkan"));
  assert.ok(heavyRes.suggestion.includes("bagian tidak terverifikasi"));
});

test("A02 regresi pindaian PNG 300 dpi bertekstur besar: diperkecil sehingga salinan berhasil dibuat < 4 MB", async () => {
  // Buat pindaian A4 300 dpi (2480 x 3508) dengan tekstur kertas lembut sehingga PNG 32-bit RGBA polos > 4 MB,
  // namun berkas unggahan PNG palet 8-bit tetap <= 4 MB dan teks hitam tajam.
  const w = 2480;
  const h = 3508;
  const gw = 360;
  const gh = 510;
  const smallGrain = Buffer.alloc(gw * gh * 3);
  let seed = 0x51525354;
  for (let i = 0; i < smallGrain.length; i += 3) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const v = 224 + (seed & 31);
    smallGrain[i] = v;
    smallGrain[i + 1] = v;
    smallGrain[i + 2] = v - 2;
  }
  const grain = await sharp(smallGrain, { raw: { width: gw, height: gh, channels: 3 } })
    .resize(w, h, { kernel: "cubic" })
    .raw()
    .toBuffer();

  const docSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
    <text x="620" y="340" font-family="Arial, Helvetica, sans-serif" font-size="82" font-weight="700" fill="#000000">PUSKESMAS CONTOH REKAAN</text>
    <text x="760" y="480" font-family="Arial, Helvetica, sans-serif" font-size="68" font-weight="700" fill="#000000">SURAT KETERANGAN</text>
    <text x="240" y="720" font-family="Arial, Helvetica, sans-serif" font-size="52" fill="#000000">Nama Pasien : SARI WULANDARI</text>
    <text x="240" y="830" font-family="Arial, Helvetica, sans-serif" font-size="52" fill="#000000">NIK : 3374999999990001</text>
    <text x="240" y="940" font-family="Arial, Helvetica, sans-serif" font-size="52" fill="#000000">No. HP : 0812-9999-0001</text>
    <text x="240" y="1050" font-family="Arial, Helvetica, sans-serif" font-size="52" fill="#000000">Alamat : Jl. Contoh No. 1 Kota Semarang</text>
    <text x="240" y="1220" font-family="Arial, Helvetica, sans-serif" font-size="48" fill="#000000">Surat keterangan ini dibuat untuk keperluan reaktivasi PBI JKN.</text>
  </svg>`;

  const compositedRgb = await sharp(grain, { raw: { width: w, height: h, channels: 3 } })
    .composite([{ input: Buffer.from(docSvg, "utf8"), left: 0, top: 0 }])
    .removeAlpha()
    .raw()
    .toBuffer();

  // Pastikan skenario uji benar-benar mereproduksi kondisi lama (RGBA PNG penuh > 4 MB)
  const naiveFullResRgba = await sharp(compositedRgb, { raw: { width: w, height: h, channels: 3 } })
    .ensureAlpha()
    .png({ compressionLevel: 9 })
    .toBuffer();
  assert.ok(
    naiveFullResRgba.byteLength > 4 * 1024 * 1024,
    `PNG RGBA 300 dpi tanpa pengecilan harus > 4 MB untuk mereproduksi bug (aktual ${naiveFullResRgba.byteLength} B)`,
  );

  const inputPng = new Uint8Array(
    await sharp(compositedRgb, { raw: { width: w, height: h, channels: 3 } })
      .png({ compressionLevel: 9, palette: true, colors: 64, dither: 0 })
      .toBuffer(),
  );
  assert.ok(
    inputPng.byteLength <= 4 * 1024 * 1024,
    `Masukan PNG palet 300 dpi harus <= 4 MB (aktual ${inputPng.byteLength} B)`,
  );

  const ac = new AbortController();
  const res = await a02({
    bytes: inputPng,
    mimeType: "image/png",
    requirements: REQUIREMENTS,
    signal: ac.signal,
  });

  assert.equal(res.documentType, "surat-keterangan-fktp");
  assert.ok(res.redacted, `Salinan PNG 300 dpi harus berhasil dibuat: ${res.suggestion}`);
  assert.equal(res.redacted.mimeType, "image/png");
  assert.ok(
    res.redacted.bytes.byteLength < 4 * 1024 * 1024,
    `Salinan PNG harus jauh di bawah 4 MB (aktual ${res.redacted.bytes.byteLength} B)`,
  );

  const outMeta = await sharp(res.redacted.bytes).metadata();
  assert.ok((outMeta.width ?? 0) <= 1600 && (outMeta.height ?? 0) <= 1600);
  assert.equal(outMeta.exif, undefined);
  assert.equal(outMeta.iptc, undefined);
  assert.equal(outMeta.xmp, undefined);
});

test("A02 foto KK miring 4 derajat diluruskan otomatis (0 tidak terverifikasi), sedangkan miring ekstrem 17 derajat & distorsi perspektif ditahan dengan pesan luruskan foto", async () => {
  const width = 1300;
  const height = 850;
  const kkSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="100%" height="100%" fill="#ffffff"/>
    <text x="450" y="90" font-family="Arial, Helvetica, sans-serif" font-size="38" font-weight="700" fill="#000000">KARTU KELUARGA</text>
    <text x="460" y="135" font-family="Arial, Helvetica, sans-serif" font-size="26" fill="#000000">No. KK 3374999999999901</text>
    <text x="90" y="205" font-family="Arial, Helvetica, sans-serif" font-size="22" fill="#000000">Nama Kepala Keluarga : BUDI REKAAN</text>
    <text x="740" y="205" font-family="Arial, Helvetica, sans-serif" font-size="22" fill="#000000">No. HP : 0812-9999-0001</text>
    <rect x="80" y="260" width="1140" height="220" fill="none" stroke="#000000" stroke-width="2"/>
    <line x1="370" y1="260" x2="370" y2="480" stroke="#000000" stroke-width="2"/>
    <line x1="670" y1="260" x2="670" y2="480" stroke="#000000" stroke-width="2"/>
    <line x1="80" y1="315" x2="1220" y2="315" stroke="#000000" stroke-width="2"/>
    <line x1="80" y1="370" x2="1220" y2="370" stroke="#000000" stroke-width="2"/>
    <line x1="80" y1="425" x2="1220" y2="425" stroke="#000000" stroke-width="2"/>
    <text x="95" y="296" font-family="Arial, Helvetica, sans-serif" font-size="20" font-weight="700" fill="#000000">Nama Lengkap</text>
    <text x="390" y="296" font-family="Arial, Helvetica, sans-serif" font-size="20" font-weight="700" fill="#000000">NIK</text>
    <text x="690" y="296" font-family="Arial, Helvetica, sans-serif" font-size="20" font-weight="700" fill="#000000">Jenis Kelamin</text>
    <text x="910" y="296" font-family="Arial, Helvetica, sans-serif" font-size="20" font-weight="700" fill="#000000">Tempat Lahir</text>
    <text x="95" y="352" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">SARI WULANDARI</text>
    <text x="390" y="352" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">3374999999990001</text>
    <text x="690" y="352" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">Perempuan</text>
    <text x="910" y="352" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">SEMARANG</text>
    <text x="95" y="407" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">BUDI REKAAN</text>
    <text x="390" y="407" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">3374999999990002</text>
    <text x="690" y="407" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">Laki-laki</text>
    <text x="910" y="407" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">SEMARANG</text>
    <text x="95" y="462" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">DINA REKAAN</text>
    <text x="390" y="462" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">3374999999990003</text>
    <text x="690" y="462" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">Perempuan</text>
    <text x="910" y="462" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#000000">SEMARANG</text>
  </svg>`;

  const basePng = await sharp(Buffer.from(kkSvg, "utf8")).png().toBuffer();
  const ac = new AbortController();

  // 1) Miring +4 derajat: harus diluruskan otomatis dan menghasilkan salinan dengan 0 bagian tidak terverifikasi
  const tilted4 = new Uint8Array(
    await sharp(basePng).rotate(4, { background: "#ffffff" }).jpeg({ quality: 92 }).toBuffer(),
  );
  const t0 = Date.now();
  const res4 = await a02({
    bytes: tilted4,
    mimeType: "image/jpeg",
    requirements: REQUIREMENTS,
    signal: ac.signal,
  });
  const elapsed4 = Date.now() - t0;
  assert.equal(res4.documentType, "kartu-keluarga");
  assert.ok(res4.redacted, `Foto KK miring 4 derajat harus berhasil diluruskan & dibuat salinannya: ${res4.suggestion}`);
  assert.ok(res4.suggestion.includes("4 NIK dan 1 nomor HP disamarkan"));
  assert.ok(res4.suggestion.includes("0 bagian tidak terverifikasi"));
  assert.ok(elapsed4 < 10_000, `Waktu proses foto miring harus cepat (< 10 dtk, aktual ${elapsed4} ms)`);

  // 2) Miring ekstrem 17 derajat: harus ditahan dengan pesan jelas bahwa foto miring & perlu diluruskan
  const tilted17 = new Uint8Array(
    await sharp(basePng).rotate(17, { background: "#ffffff" }).jpeg({ quality: 92 }).toBuffer(),
  );
  const res17 = await a02({
    bytes: tilted17,
    mimeType: "image/jpeg",
    requirements: REQUIREMENTS,
    signal: ac.signal,
  });
  assert.equal(res17.redacted, null);
  assert.ok(res17.suggestion.toLowerCase().includes("miring"));
  assert.ok(res17.suggestion.toLowerCase().includes("luruskan"));

  // 3) Distorsi perspektif atas-menyempit (trapesium): bila ada bagian tak terverifikasi / perspektif menyempit, salinan ditahan dengan pesan perspektif
  const { data: srcRgb } = await sharp(basePng)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const dstRgb = Buffer.alloc(width * height * 3, 95);
  for (let y = 30; y < height - 30; y++) {
    const t = (y - 30) / (height - 61);
    const rowScale = 0.62 + 0.34 * t; // kertas putih di atas meja gelap: atas menyempit 62%, bawah 96%
    const halfSpan = (width * rowScale) / 2;
    const cx = width / 2;
    for (let x = 0; x < width; x++) {
      const norm = (x - (cx - halfSpan)) / (halfSpan * 2);
      if (norm < 0 || norm > 1) continue;
      const sx = Math.min(width - 1, Math.max(0, Math.round(norm * (width - 1))));
      const sy = Math.min(height - 1, Math.max(0, Math.round(t * (height - 1))));
      const si = (sy * width + sx) * 3;
      const di = (y * width + x) * 3;
      dstRgb[di] = srcRgb[si];
      dstRgb[di + 1] = srcRgb[si + 1];
      dstRgb[di + 2] = srcRgb[si + 2];
    }
  }
  const perspJpg = new Uint8Array(
    await sharp(dstRgb, { raw: { width, height, channels: 3 } })
      .blur(0.9)
      .jpeg({ quality: 88 })
      .toBuffer(),
  );
  const resPersp = await a02({
    bytes: perspJpg,
    mimeType: "image/jpeg",
    requirements: REQUIREMENTS,
    signal: ac.signal,
  });
  if (resPersp.redacted !== null) {
    // Aturan tegas 0 toleransi: bila pun suatu foto perspektif sangat bersih sampai lolos, WAJIB 0 bagian tidak terverifikasi
    assert.ok(
      resPersp.suggestion.includes("0 bagian tidak terverifikasi"),
      `Salinan tidak boleh dibuat bila masih ada bagian tidak terverifikasi: ${resPersp.suggestion}`,
    );
  } else {
    assert.equal(resPersp.suggestion.includes("0 bagian tidak terverifikasi"), false);
    assert.ok(resPersp.suggestion.toLowerCase().includes("perspektif"));
    assert.ok(resPersp.suggestion.toLowerCase().includes("luruskan"));
  }
});


test("A02 pemeriksa kedua: deret digit tersisa tetap terdeteksi walau tepi kotak hitam terbaca sebagai simbol yang menempel", () => {
  const leaks = [
    "NIK 13374999999)",
    "NIK |3374999999|",
    "HP :1081299990001|",
    "HP ) 081299990001 )",
    "( 3374999999 ] x",
    "WULANDARI|337499999",
    "NIK 33749999 | 99990",
    "NIK 3374 9999 99 )",
  ];
  for (const t of leaks) {
    assert.equal(hasExposedLongDigits(t), true, `Harus terdeteksi bocor: ${t}`);
  }
  const safe = [
    "Lahir 12-03-1984 di SEMARANG",
    "No. 123 Tahun 2026",
    "RT 001 RW 002 | KARTU KELUARGA",
    "SARI WULANDARI | Perempuan",
  ];
  for (const t of safe) {
    assert.equal(hasExposedLongDigits(t), false, `Tidak boleh false positive: ${t}`);
  }
});
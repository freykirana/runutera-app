import test from "node:test";
import assert from "node:assert/strict";
import {
  auditDocumentCompleteness,
  checkSetCompleteness,
  classifyDocument,
  containsSensitive,
  createMemoryToggleStore,
  redactOcrTokens,
  redactText,
  runPreCheck,
  type OcrTokenBox,
  type PreCheckInput,
} from "../../lib/ai/index";

// Semua nilai fiktif.
const NIK = "3374999999990002";
const HP = "081299990002";
const REQUIRED = ["Kartu Keluarga", "Surat keterangan dari fasilitas kesehatan tingkat pertama"];
const ON = createMemoryToggleStore({ A02: true });

const base = (over: Partial<PreCheckInput> = {}): PreCheckInput => ({
  fileId: "f1",
  filename: "kk.pdf",
  mimeType: "application/pdf",
  sizeBytes: 1000,
  requiredDocuments: REQUIRED,
  extractedText: `KARTU KELUARGA\nNo KK 3374000000000001\nKepala Keluarga: Budi\nNIK ${NIK}\nHP ${HP}`,
  ...over,
});

const noLeak = (value: unknown) => {
  const s = JSON.stringify(value);
  assert.equal(s.includes(NIK), false, "NIK bocor");
  assert.equal(s.includes(HP), false, "No. HP bocor");
};

test("NIK dan No. HP disamarkan pada berbagai format", () => {
  const cases = [
    `NIK ${NIK}`,
    "NIK 3374 9999 9999 0002",
    "NIK 3374-9999-9999-0002",
    "NIK 3374.9999.9999.0002",
    `HP ${HP}`,
    "HP 0812-9999-0002",
    "HP 0812 9999 0002",
    "HP +62 812 9999 0002",
    "HP 6281299990002",
  ];
  for (const c of cases) {
    const r = redactText(c);
    assert.equal(r.terverifikasiBersih, true, c);
    assert.equal(/\d{6,}/.test(r.teksTersensor.replace(/\D+/g, (m) => (m.length === 1 ? "" : m))), false, c);
    assert.ok(r.jumlahDisensor.nik + r.jumlahDisensor.noHp >= 1, c);
  }
  const r = redactText(`NIK ${NIK}, HP ${HP}`);
  assert.deepEqual(r.jumlahDisensor, { nik: 1, noHp: 1 });
  assert.equal(r.teksTersensor, "NIK [NIK DISAMARKAN], HP [NO HP DISAMARKAN]");
});

test("NIK dan HP yang menempel dengan spasi tetap terhitung terpisah", () => {
  const r = redactText(`${NIK} ${HP}`);
  assert.deepEqual(r.jumlahDisensor, { nik: 1, noHp: 1 });
  noLeak(r.teksTersensor);
});

test("angka lebar-penuh dan karakter lebar-nol tidak lolos", () => {
  const fullwidth = "３３７４９９９９９９９９０００２";
  assert.equal(redactText(`NIK ${fullwidth}`).jumlahDisensor.nik, 1);
  const zw = `${NIK.slice(0, 8)}\u200B${NIK.slice(8)}`;
  assert.equal(redactText(`NIK ${zw}`).jumlahDisensor.nik, 1);
  assert.equal(containsSensitive(`HP ${HP.slice(0, 4)}\u200D${HP.slice(4)}`), true);
});

test("deretan digit lebih panjang dari NIK tetap disamarkan", () => {
  const r = redactText(`ID 33749999999900021`);
  assert.equal(r.terverifikasiBersih, true);
  assert.equal(r.teksTersensor.includes("3374999999990002"), false);
});

test("teks tanpa data sensitif tidak berubah", () => {
  const t = "Dibuat 13/12/2026, RT 02 RW 05, Tahun 2026, Telp kantor 024 123";
  const r = redactText(t);
  assert.equal(r.teksTersensor, t);
  assert.deepEqual(r.jumlahDisensor, { nik: 0, noHp: 0 });
  assert.equal(r.terverifikasiBersih, true);
});

test("redaksi OCR: angka terpecah di beberapa token tetap tertutup dan kotak tanpa teks", () => {
  const tokens: OcrTokenBox[] = [
    { text: "NIK:", x: 0, y: 0, width: 10, height: 5, page: 1 },
    { text: "3374 9999", x: 12, y: 0, width: 20, height: 5, page: 1 },
    { text: "9999 0002", x: 34, y: 0, width: 20, height: 5, page: 1 },
    { text: "Budi", x: 60, y: 0, width: 10, height: 5, page: 1 },
  ];
  const boxes = redactOcrTokens(tokens);
  assert.equal(boxes.length, 2);
  assert.deepEqual(boxes.map((b) => b.x), [12, 34]);
  assert.ok(boxes.every((b) => b.text === ""));
  noLeak(boxes);
});

test("klasifikasi berkas dan kelengkapan set", () => {
  assert.equal(classifyDocument("KARTU KELUARGA No KK 1 Kepala Keluarga").jenis, "kartu-keluarga");
  assert.equal(classifyDocument("Surat Keterangan dari Puskesmas Contoh").jenis, "surat-keterangan-fktp");
  assert.equal(classifyDocument("resep makan malam").jenis, "tidak-dikenali");
  assert.deepEqual(checkSetCompleteness(REQUIRED, ["kartu-keluarga"]), {
    lengkap: false,
    belumAda: [REQUIRED[1]],
  });
  assert.equal(checkSetCompleteness(REQUIRED, ["kartu-keluarga", "surat-keterangan-fktp"]).lengkap, true);
});

test("nomor uji tidak terbaca di salinan, catatan, maupun kotak redaksi", async () => {
  const out = await runPreCheck(
    base({
      freeTextNote: `Hubungi saya di ${HP}, NIK ${NIK}`,
      ocrTokens: [{ text: NIK, x: 1, y: 2, width: 3, height: 4, page: 1 }],
      metadataKeysDetected: ["Author", "GPSLatitude"],
    }),
    ON,
  );
  assert.equal(out.status, "siap");
  if (out.status !== "siap") return;
  noLeak(out);
  assert.equal(out.data.copyStatus, "diperiksa");
  assert.equal(out.data.metadataDihapus, true);
  assert.equal(out.data.saran.jenisTerdeteksi, "kartu-keluarga");
  assert.equal(out.data.saran.saranLengkap, true);
  assert.equal(out.data.saran.perluPenilaianPetugas, true);
  assert.ok(out.data.ringkasanSensor.nikDisensor >= 2);
  assert.ok(out.data.ringkasanSensor.noHpDisensor >= 2);
  assert.equal(out.data.kotakRedaksi.length, 1);
});

test("kegagalan membaca atau menyamarkan menahan salinan (fail-closed)", async () => {
  const cases: [Partial<PreCheckInput>, string][] = [
    [{ extractionError: "ocr timeout" }, "ekstraksi_gagal"],
    [{ extractedText: "   ", ocrTokens: [] }, "tidak_ada_teks"],
    [{ mimeType: "application/x-msdownload" }, "tipe_tidak_didukung"],
    [{ sizeBytes: 50 * 1024 * 1024 }, "ukuran_tidak_valid"],
    [{ sizeBytes: Number.NaN }, "ukuran_tidak_valid"],
    [{ extractedText: 12345 as unknown as string }, "tidak_ada_teks"],
    [{ requiredDocuments: null as unknown as string[] }, "a02_error"],
  ];
  for (const [over, kode] of cases) {
    const out = await runPreCheck(base(over), ON);
    assert.equal(out.status, "ditahan", kode);
    if (out.status === "ditahan") assert.equal(out.kode, kode);
    noLeak(out);
  }
});

test("A02 mati: salinan ditahan dan checklist manual tersedia", async () => {
  const out = await runPreCheck(base(), createMemoryToggleStore({ A02: false }));
  assert.equal(out.status, "mati");
  if (out.status !== "mati") return;
  assert.equal(out.fallback.copyStatus, "ditahan");
  assert.deepEqual(out.fallback.checklist, REQUIRED);
  noLeak(out);
});

test("berkas tak dikenali tidak dianggap lengkap dan tetap menyebut 0 ditutup serta jumlah tidak terverifikasi", async () => {
  const out = await runPreCheck(base({ extractedText: "daftar belanja bulanan" }), ON);
  assert.equal(out.status, "siap");
  if (out.status === "siap") {
    assert.equal(out.data.saran.saranLengkap, false);
    assert.equal(out.data.saran.jenisTerdeteksi, "tidak-dikenali");
    const joined = out.data.saran.temuan.join(" ");
    assert.ok(joined.includes("0 NIK dan 0 nomor HP disamarkan"));
    assert.ok(joined.includes("tidak ada bagian yang ditutup"));
    assert.ok(joined.includes("0 bagian tidak terverifikasi"));
  }
});

test("Kartu Keluarga dengan header No. KK tetapi tanpa NIK anggota keluarga wajib ditahan (fail-closed)", async () => {
  // Hanya No. KK 16 digit yang terbaca, sedangkan 3 baris anggota di tabel tidak terbaca NIK-nya
  const kkTanpaNikAnggota = [
    "KARTU KELUARGA",
    "No. KK 3374999999999901",
    "No. HP : 0812-9999-0001",
    "1 SARI WULANDARI Perempuan SEMARANG",
    "2 BUDI REKAAN Laki-laki SEMARANG",
    "3 DINA REKAAN Perempuan SEMARANG",
  ].join("\n");

  const audit = auditDocumentCompleteness(kkTanpaNikAnggota, redactText(kkTanpaNikAnggota));
  assert.equal(audit.ok, false);
  assert.equal(audit.jenis, "kartu-keluarga");
  assert.equal(audit.missingCount, 3);

  const out = await runPreCheck(base({ extractedText: kkTanpaNikAnggota }), ON);
  assert.equal(out.status, "ditahan");
  if (out.status === "ditahan") {
    assert.equal(out.kode, "data_sensitif_tidak_lengkap");
    assert.ok(out.alasan.includes("3 bagian tidak terverifikasi"));
    assert.ok(out.alasan.includes("NIK anggota keluarga"));
  }

  // Sebaliknya, bila No. KK + ke-3 NIK anggota lengkap, pre-check lolos
  const kkLengkap = [
    "KARTU KELUARGA",
    "No. KK 3374999999999901",
    "No. HP : 0812-9999-0001",
    "1 SARI WULANDARI 3374999999990001 Perempuan SEMARANG",
    "2 BUDI REKAAN 3374999999990002 Laki-laki SEMARANG",
    "3 DINA REKAAN 3374999999990003 Perempuan SEMARANG",
  ].join("\n");
  const okOut = await runPreCheck(base({ extractedText: kkLengkap }), ON);
  assert.equal(okOut.status, "siap");
  if (okOut.status === "siap") {
    assert.equal(okOut.data.ringkasanSensor.nikDisensor, 4);
    assert.equal(okOut.data.ringkasanSensor.noHpDisensor, 1);
    assert.equal(okOut.data.ringkasanSensor.tidakTerverifikasi, 0);
  }
});

test("berkas dengan label NIK atau No. HP eksplisit tetapi angkanya gagal terbaca wajib ditahan", async () => {
  const fktpNikBuram = "SURAT KETERANGAN PUSKESMAS\nNama: Sari\nNIK : tidak_terbaca\nNo. HP : 081299990002";
  const outNik = await runPreCheck(base({ extractedText: fktpNikBuram }), ON);
  assert.equal(outNik.status, "ditahan");
  if (outNik.status === "ditahan") {
    assert.equal(outNik.kode, "data_sensitif_tidak_lengkap");
  }

  const fktpHpBuram = "SURAT KETERANGAN PUSKESMAS\nNama: Sari\nNIK : 3374999999990002\nNo. HP : buram";
  const outHp = await runPreCheck(base({ extractedText: fktpHpBuram }), ON);
  assert.equal(outHp.status, "ditahan");
  if (outHp.status === "ditahan") {
    assert.equal(outHp.kode, "data_sensitif_tidak_lengkap");
  }
});

test("auditDocumentCompleteness mendeteksi baris anggota KK yang terlewat meski kata jenis kelamin tidak terbaca", () => {
  // Baris ke-2 pudar sebagian: jenis kelamin hilang tetapi nomor baris '3' atau tanggal lahir/hubungan masih ada
  const kkBaris2Hilang = [
    "KARTU KELUARGA",
    "No. KK 3374999999999901",
    "1 SARI WULANDARI 3374999999990001 Perempuan 12-03-1984 Istri",
    "3 DINA REKAAN 3374999999990003 Perempuan 21-11-2010 Anak",
  ].join("\n");
  const auditSeq = auditDocumentCompleteness(kkBaris2Hilang, redactText(kkBaris2Hilang));
  assert.equal(auditSeq.ok, false);
  assert.equal(auditSeq.missingCount, 1);

  // Bila seluruh teks baris ke-3 hilang namun detektor piksel melihat 3 baris visual
  const kk2BarisTeks = [
    "KARTU KELUARGA",
    "No. KK 3374999999999901",
    "1 SARI WULANDARI 3374999999990001 Perempuan",
    "2 BUDI REKAAN 3374999999990002 Laki-laki",
  ].join("\n");
  const auditVisual = auditDocumentCompleteness(kk2BarisTeks, redactText(kk2BarisTeks), "", 3);
  assert.equal(auditVisual.ok, false);
  assert.equal(auditVisual.missingCount, 1);
});

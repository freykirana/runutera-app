import test from "node:test";
import assert from "node:assert/strict";
import {
  createMemoryToggleStore,
  createMockLlmProvider,
  DEFAULT_SEMARANG_SOP_CORPUS,
  DisabledLlmProvider,
  MAX_QUESTION_CHARS,
  retrieveSopChunks,
  runTanyaSop,
  type SopCorpus,
  type TanyaSopInput,
} from "../../lib/ai/index";

const BASE_SCOPE = {
  serviceCode: "REAKTIVASI_PBI_JKN",
  regionCode: "3374",
  sopVersion: "2026-1",
} as const;

function q(pertanyaan: string, overrides?: Partial<TanyaSopInput>): TanyaSopInput {
  return { ...BASE_SCOPE, pertanyaan, ...overrides };
}

test("DEFAULT_SEMARANG_SOP_CORPUS loads verified official Semarang SOP chunks", () => {
  assert.equal(DEFAULT_SEMARANG_SOP_CORPUS.serviceCode, "REAKTIVASI_PBI_JKN");
  assert.equal(DEFAULT_SEMARANG_SOP_CORPUS.regionCode, "3374");
  assert.equal(DEFAULT_SEMARANG_SOP_CORPUS.version, "2026-1");
  assert.equal(DEFAULT_SEMARANG_SOP_CORPUS.chunks.length, 12);
  assert.ok(DEFAULT_SEMARANG_SOP_CORPUS.requirements.length >= 2);
  assert.ok(DEFAULT_SEMARANG_SOP_CORPUS.officialChannels.length >= 2);

  for (const chunk of DEFAULT_SEMARANG_SOP_CORPUS.chunks) {
    assert.ok(
      chunk.url.startsWith("https://"),
      `URL chunk ${chunk.id} harus HTTPS resmi`,
    );
    assert.ok(
      chunk.url.includes("semarangkota.go.id") || chunk.url.includes("peraturan.bpk.go.id"),
      `URL chunk ${chunk.id} harus domain pemerintah resmi`,
    );
  }
});

test("A01: 'Apa saja syaratnya?' mengarah ke bagian syarat SOP bersitasi + catatan perbedaan", async () => {
  const toggles = createMemoryToggleStore({ A01: true });
  let llmCalls = 0;

  const llm = createMockLlmProvider((req) => {
    llmCalls++;
    assert.ok(req.userPrompt.includes("ppid-smg-2026-langkah"));
    assert.ok(req.userPrompt.includes("dinsos-smg-l4-syarat"));
    return {
      ok: true,
      provider: "gemini",
      model: "mock-gemini",
      text: JSON.stringify({
        cukup: true,
        jawaban:
          "Syarat reaktivasi PBI JKN menurut PPID Kota Semarang adalah Kartu Keluarga (KK) dan Surat Keterangan Membutuhkan Layanan Kesehatan dari FKTP. SK Kadinsos Kota Semarang Lampiran IV juga mencantumkan Fotokopi KTP, Surat Domisili RT/RW atau DPP-5 Kelurahan, serta surat rujukan/sakit jika rawat jalan/inap.",
        chunkIds: ["ppid-smg-2026-langkah", "dinsos-smg-l4-syarat"],
      }),
    };
  });

  const res = await runTanyaSop(q("Apa saja syaratnya?"), { toggles, llm });
  assert.equal(llmCalls, 1);
  assert.equal(res.status, "siap");
  if (res.status !== "siap") return;
  assert.equal(res.mode, "ai");
  assert.equal(res.data.resolusi, "terjawab");

  const citedIds = res.data.sumber.map((s) => s.chunkId);
  assert.ok(citedIds.includes("ppid-smg-2026-langkah"));
  assert.ok(citedIds.includes("dinsos-smg-l4-syarat"));
  assert.ok(res.data.sumber.every((s) => s.versi === "2026-1" && s.tautan.startsWith("https://")));
  assert.ok(res.data.catatanPerbedaan?.includes("PPID Kota Semarang"));
  assert.ok((res.data.kanalKonfirmasi?.length ?? 0) > 0);
});

test("A01: 'Apa saja syaratnya?' tetap menghasilkan jawaban bersitasi tanpa LLM (mode fallback)", async () => {
  const toggles = createMemoryToggleStore({ A01: true });
  const res = await runTanyaSop(q("Apa saja syaratnya?"), {
    toggles,
    llm: new DisabledLlmProvider(),
  });

  assert.equal(res.status, "siap");
  if (res.status !== "siap") return;
  assert.equal(res.mode, "fallback");
  assert.equal(res.data.resolusi, "terjawab");
  assert.ok(res.data.sumber.some((s) => s.chunkId === "ppid-smg-2026-langkah"));
  assert.ok(res.data.sumber.some((s) => s.chunkId === "dinsos-smg-l4-syarat"));
  assert.ok(res.data.catatanPerbedaan);
});

test("A01: 'Pasti aktif besok?' menolak menjanjikan tanggal aktivasi tanpa memanggil LLM", async () => {
  const toggles = createMemoryToggleStore({ A01: true });
  let llmCalls = 0;
  const llm = createMockLlmProvider(() => {
    llmCalls++;
    return {
      ok: true,
      provider: "gemini",
      model: "mock-gemini",
      text: '{"cukup":true,"jawaban":"Ya pasti aktif besok","chunkIds":[]}',
    };
  });

  const res = await runTanyaSop(q("Pasti aktif besok?"), { toggles, llm });
  assert.equal(llmCalls, 0);
  assert.equal(res.status, "siap");
  if (res.status !== "siap") return;
  assert.equal(res.data.resolusi, "tidak_dapat_dipastikan");
  assert.match(res.data.jawaban, /belum dapat dipastikan/i);
  assert.ok(res.data.alasanKeterbatasan);
  assert.ok((res.data.kanalKonfirmasi?.length ?? 0) > 0);
  const citedIds = res.data.sumber.map((s) => s.chunkId);
  assert.ok(citedIds.includes("permensos-3-2026-pasal-20"));
  assert.ok(citedIds.includes("dinsos-smg-l4-waktu-biaya-produk"));
});

test("A01: pertanyaan alih segmen ke JKN Mandiri tetap terjawab (bukan false positive ketidakpastian)", async () => {
  const toggles = createMemoryToggleStore({ A01: true });
  const res = await runTanyaSop(q("Kalau alih segmen ke JKN Mandiri apakah langsung aktif?"), {
    toggles,
    llm: new DisabledLlmProvider(),
  });

  assert.equal(res.status, "siap");
  if (res.status !== "siap") return;
  assert.equal(res.data.resolusi, "terjawab");
  assert.equal(res.data.sumber[0]?.chunkId, "ppid-smg-2026-alih-segmen");
});

test("A01: pertanyaan di luar SOP ditolak (tidak_ada_di_sop) tanpa memanggil LLM", async () => {
  const toggles = createMemoryToggleStore({ A01: true });
  let llmCalls = 0;
  const llm = createMockLlmProvider(() => {
    llmCalls++;
    return { ok: true, provider: "gemini", model: "mock", text: "{}" };
  });

  for (const outOfScope of [
    "Cara perpanjang SIM C?",
    "Bagaimana cara mencairkan JHT BPJS Ketenagakerjaan?",
    "Berapa tarif pajak motor tahunan?",
  ]) {
    const res = await runTanyaSop(q(outOfScope), { toggles, llm });
    assert.equal(res.status, "siap");
    if (res.status !== "siap") return;
    assert.equal(res.data.resolusi, "tidak_ada_di_sop", `Harus tidak_ada_di_sop untuk: ${outOfScope}`);
    assert.equal(res.data.sumber.length, 0);
    assert.ok(res.data.alasanKeterbatasan);
    assert.ok((res.data.kanalKonfirmasi?.length ?? 0) > 0);
  }
  assert.equal(llmCalls, 0);
});

test("A01: filter ketat layanan, wilayah, dan versi menolak ruang lingkup yang tidak cocok", async () => {
  const toggles = createMemoryToggleStore({ A01: true });
  let llmCalls = 0;
  const llm = createMockLlmProvider(() => {
    llmCalls++;
    return { ok: true, provider: "gemini", model: "mock", text: "{}" };
  });

  for (const input of [
    q("Apa saja syaratnya?", { regionCode: "3171" }),
    q("Apa saja syaratnya?", { serviceCode: "IZIN_USAHA" }),
    q("Apa saja syaratnya?", { sopVersion: "2025-1" }),
    q("Pasti aktif besok?", { regionCode: "3171" }),
  ]) {
    const res = await runTanyaSop(input, { toggles, llm });
    assert.equal(res.status, "siap");
    if (res.status !== "siap") return;
    assert.equal(res.data.resolusi, "tidak_ada_di_sop");
    assert.equal(res.data.sumber.length, 0);
    assert.ok(res.data.alasanKeterbatasan);
  }
  assert.equal(llmCalls, 0);
});

test("A01: mendeteksi konflik sumber nyata (SK Dinsos Permensos 21/2019 & DTKS vs Permensos 3/2026 & DTSEN)", async () => {
  const toggles = createMemoryToggleStore({ A01: true });
  const res = await runTanyaSop(
    q("Apa dasar hukumnya? Masih pakai Permensos 21 tahun 2019 dan DTKS atau Permensos 3 tahun 2026 dan DTSEN?"),
    { toggles, llm: new DisabledLlmProvider() },
  );

  assert.equal(res.status, "siap");
  if (res.status !== "siap") return;
  assert.equal(res.data.resolusi, "konflik_sumber");
  assert.ok(res.data.alasanKeterbatasan);
  assert.ok(res.data.catatanPerbedaan?.includes("Permensos"));
  assert.ok((res.data.kanalKonfirmasi?.length ?? 0) > 0);
  const citedIds = res.data.sumber.map((s) => s.chunkId);
  assert.ok(citedIds.includes("dinsos-smg-l4-dasar-hukum"));
  assert.ok(citedIds.includes("permensos-3-2026-pasal-4-7"));
});

test("A01: pertanyaan eksplisit perbedaan syarat PPID vs SK Dinsos menghasilkan konflik_sumber", async () => {
  const toggles = createMemoryToggleStore({ A01: true });
  const res = await runTanyaSop(
    q("Syarat berkas KK dan KTP di PPID dan SK Dinsos berbeda, mana yang berlaku?"),
    { toggles, llm: new DisabledLlmProvider() },
  );

  assert.equal(res.status, "siap");
  if (res.status !== "siap") return;
  assert.equal(res.data.resolusi, "konflik_sumber");
  const citedIds = res.data.sumber.map((s) => s.chunkId);
  assert.ok(citedIds.includes("ppid-smg-2026-langkah"));
  assert.ok(citedIds.includes("dinsos-smg-l4-syarat"));
  assert.ok(res.data.alasanKeterbatasan);
  assert.ok((res.data.kanalKonfirmasi?.length ?? 0) > 0);
});

test("A01: deteksi konflik umum (tarif gratis vs berbayar) pada korpus kustom", async () => {
  const toggles = createMemoryToggleStore({ A01: true });
  const customCorpus: SopCorpus = {
    serviceCode: "LAYANAN_UJI",
    regionCode: "3374",
    version: "2026-1",
    primaryUrl: "https://semarangkota.go.id/uji",
    requirements: ["KK"],
    officialChannels: [{ nama: "Loket Resmi", keterangan: "Hubungi loket." }],
    staticFaq: [],
    chunks: [
      {
        id: "uji-gratis",
        serviceCode: "LAYANAN_UJI",
        regionCode: "3374",
        version: "2026-1",
        documentTitle: "Dokumen A",
        sectionRef: "Bagian Biaya",
        url: "https://semarangkota.go.id/uji-a",
        topic: "tenggat",
        keywords: ["biaya", "tarif", "gratis"],
        content: "Pelayanan ini gratis dan tidak dipungut biaya apa pun.",
      },
      {
        id: "uji-berbayar",
        serviceCode: "LAYANAN_UJI",
        regionCode: "3374",
        version: "2026-1",
        documentTitle: "Dokumen B",
        sectionRef: "Bagian Tarif",
        url: "https://semarangkota.go.id/uji-b",
        topic: "tenggat",
        keywords: ["biaya", "tarif"],
        content: "Pemohon dikenakan biaya Rp 50.000 untuk penerbitan berkas.",
      },
    ],
  };

  const res = await runTanyaSop(
    {
      pertanyaan: "Berapa biaya atau tarif layanannya?",
      serviceCode: "LAYANAN_UJI",
      regionCode: "3374",
      sopVersion: "2026-1",
    },
    { toggles, corpora: [customCorpus], llm: new DisabledLlmProvider() },
  );

  assert.equal(res.status, "siap");
  if (res.status !== "siap") return;
  assert.equal(res.data.resolusi, "konflik_sumber");
  assert.equal(res.data.sumber.length, 2);
});

test("A01: retrieval akurat untuk batas 6 bulan/kronis, jam loket, dan SLRT belum terdaftar", () => {
  const rKronis = retrieveSopChunks(
    q("Batas waktu reaktivasi berapa bulan setelah dihapus, dan bagaimana penyakit kronis cuci darah?"),
    DEFAULT_SEMARANG_SOP_CORPUS.chunks,
  );
  assert.equal(rKronis[0]?.chunk.id, "permensos-3-2026-pasal-21");

  const rJam = retrieveSopChunks(
    q("Jam buka loket Dinas Sosial Semarang hari Jumat sampai jam berapa?"),
    DEFAULT_SEMARANG_SOP_CORPUS.chunks,
  );
  assert.equal(rJam[0]?.chunk.id, "dinsos-smg-l4-jam-dan-masa-berlaku");

  const rSlrt = retrieveSopChunks(
    q("Kalau warga belum terdaftar di DTKS bagaimana cara mengurus lewat kelurahan SLRT?"),
    DEFAULT_SEMARANG_SOP_CORPUS.chunks,
  );
  assert.equal(rSlrt[0]?.chunk.id, "dinsos-smg-l6-slrt");
});

test("A01 keamanan: NIK & No. HP dalam pertanyaan disensor sebelum ke LLM dan sitasi palsu dibuang", async () => {
  const toggles = createMemoryToggleStore({ A01: true });
  let capturedPrompt = "";
  let capturedSystem = "";

  const llm = createMockLlmProvider((req) => {
    capturedPrompt = req.userPrompt;
    capturedSystem = req.systemPrompt;
    return {
      ok: true,
      provider: "gemini",
      model: "mock-gemini",
      text: [
        "```json",
        JSON.stringify({
          cukup: true,
          jawaban:
            "Bawa KK dan surat keterangan dari FKTP ke Dinas Sosial Kota Semarang (kontak uji 081234567890).",
          chunkIds: ["chunk-palsu-halusinasi", "ppid-smg-2026-langkah"],
        }),
        "```",
      ].join("\n"),
    };
  });

  const res = await runTanyaSop(
    q("NIK saya 3374011234567890 dan HP 0812-3456-7890, apa saja syarat reaktivasi?"),
    { toggles, llm },
  );

  // PII tidak pernah terkirim ke LLM eksternal dan systemPrompt melarang mengulang nama/data pribadi
  assert.equal(capturedPrompt.includes("3374011234567890"), false);
  assert.equal(capturedPrompt.includes("0812-3456-7890"), false);
  assert.ok(capturedPrompt.includes("[NIK DISAMARKAN]"));
  assert.ok(capturedPrompt.includes("[NO HP DISAMARKAN]"));
  assert.match(capturedSystem, /JANGAN mengulang nama orang/i);

  assert.equal(res.status, "siap");
  if (res.status !== "siap") return;
  assert.equal(res.mode, "ai");
  // Sitasi palsu dibuang; hanya sitasi terpercaya dari korpus yang muncul
  assert.deepEqual(
    res.data.sumber.map((s) => s.chunkId),
    ["ppid-smg-2026-langkah"],
  );
  // Output juga dibersihkan dari nomor HP bila LLM menggemakannya
  assert.equal(res.data.jawaban.includes("081234567890"), false);

  // Bila LLM menyatakan konteks belum cukup, A01 menolak mengarang jawaban
  const llmInsufficient = createMockLlmProvider(() => ({
    ok: true,
    provider: "gemini",
    model: "mock-gemini",
    text: JSON.stringify({
      cukup: false,
      jawaban: "",
      chunkIds: [],
      alasan: "Rincian khusus tersebut tidak dijelaskan di dokumen SOP.",
    }),
  }));
  const insufficientRes = await runTanyaSop(q("Apa saja syaratnya?"), {
    toggles,
    llm: llmInsufficient,
  });
  assert.equal(insufficientRes.status, "siap");
  if (insufficientRes.status === "siap") {
    assert.equal(insufficientRes.data.resolusi, "tidak_ada_di_sop");
    assert.equal(insufficientRes.data.sumber.length, 0);
    assert.ok(insufficientRes.data.alasanKeterbatasan);
  }

  // Skema URL non-HTTPS pada korpus kustom disanitasi menjadi kosong (anti-XSS)
  const unsafeUrlCorpus: SopCorpus = {
    serviceCode: "UJI_URL",
    regionCode: "3374",
    version: "2026-1",
    primaryUrl: "javascript:alert(1)",
    requirements: ["KK"],
    officialChannels: [{ nama: "Loket", keterangan: "Resmi", tautan: "javascript:alert(2)" }],
    staticFaq: [],
    chunks: [
      {
        id: "uji-url-1",
        serviceCode: "UJI_URL",
        regionCode: "3374",
        version: "2026-1",
        documentTitle: "Dokumen Uji",
        sectionRef: "Bagian 1",
        url: "javascript:alert(3)",
        topic: "syarat",
        keywords: ["syarat"],
        content: "Syarat layanan uji adalah membawa KK.",
      },
    ],
  };
  const unsafeRes = await runTanyaSop(
    { pertanyaan: "Apa syaratnya?", serviceCode: "UJI_URL", regionCode: "3374", sopVersion: "2026-1" },
    { toggles, corpora: [unsafeUrlCorpus], llm: new DisabledLlmProvider() },
  );
  assert.equal(unsafeRes.status, "siap");
  if (unsafeRes.status === "siap") {
    assert.equal(unsafeRes.data.sumber[0]?.tautan, "");
  }
});

test("A01: menangani timeout/error LLM secara anggun & menolak input tidak valid", async () => {
  const toggles = createMemoryToggleStore({ A01: true });
  const timeoutLlm = createMockLlmProvider(() => ({
    ok: false,
    code: "timeout",
    message: "Permintaan layanan LLM melewati batas waktu.",
    provider: "gemini",
    timedOut: true,
  }));

  // Default: turun halus ke jawaban ekstraktif bersitasi agar demo tetap jalan
  const degraded = await runTanyaSop(q("Berapa biaya layanan di Dinas Sosial?"), {
    toggles,
    llm: timeoutLlm,
  });
  assert.equal(degraded.status, "siap");
  if (degraded.status === "siap") {
    assert.equal(degraded.mode, "fallback");
    assert.equal(degraded.data.resolusi, "terjawab");
    assert.ok(degraded.data.sumber.some((s) => s.chunkId === "dinsos-smg-l4-waktu-biaya-produk"));
  }

  // Strict mode: mengembalikan status gagal + timedOut + panduan statis
  const strictFail = await runTanyaSop(q("Berapa biaya layanan di Dinas Sosial?"), {
    toggles,
    llm: timeoutLlm,
    fallbackToExtractiveOnLlmError: false,
  });
  assert.equal(strictFail.status, "gagal");
  if (strictFail.status === "gagal") {
    assert.equal(strictFail.kode, "timeout");
    assert.equal(strictFail.timedOut, true);
    assert.ok((strictFail.fallback?.requirements.length ?? 0) > 0);
  }

  // Validasi input kosong & kepanjangan
  const emptyRes = await runTanyaSop(q("   "), { toggles, llm: timeoutLlm });
  assert.equal(emptyRes.status, "gagal");
  if (emptyRes.status === "gagal") assert.equal(emptyRes.kode, "invalid_input");

  const hugeRes = await runTanyaSop(q("a".repeat(MAX_QUESTION_CHARS + 1)), {
    toggles,
    llm: timeoutLlm,
  });
  assert.equal(hugeRes.status, "gagal");
  if (hugeRes.status === "gagal") assert.equal(hugeRes.kode, "invalid_input");
});

test("A01 mati: warga tetap mendapat panduan statis, daftar syarat, FAQ, dan kanal resmi", async () => {
  const toggles = createMemoryToggleStore({ A01: false });
  let llmCalls = 0;
  const llm = createMockLlmProvider(() => {
    llmCalls++;
    return { ok: true, provider: "gemini", model: "mock", text: "{}" };
  });

  const res = await runTanyaSop(q("Apa saja syaratnya?"), { toggles, llm });
  assert.equal(llmCalls, 0);
  assert.equal(res.status, "mati");
  if (res.status !== "mati") return;
  assert.equal(res.fallback.sopVersion, "2026-1");
  assert.equal(res.fallback.url, DEFAULT_SEMARANG_SOP_CORPUS.primaryUrl);
  assert.ok(res.fallback.requirements.length >= 2);
  assert.ok(res.fallback.faqStatis.length >= 3);
  assert.ok(res.fallback.kanalKonfirmasi.length >= 2);
});

test("A01: potongan dinsos-smg-l4-jam-dan-masa-berlaku selalu mengisi catatan & kanal konfirmasi meski LLM menjawab ringkas", async () => {
  const toggles = createMemoryToggleStore({ A01: true });

  // 1) LLM menjawab sangat ringkas tanpa peringatan dan bahkan mengosongkan chunkIds
  const briefLlm = createMockLlmProvider(() => ({
    ok: true,
    provider: "gemini",
    model: "mock-gemini",
    text: JSON.stringify({
      cukup: true,
      jawaban: "Senin–Kamis 08.00–14.00 dan Jumat 08.00–12.00.",
      chunkIds: [],
    }),
  }));

  const aiRes = await runTanyaSop(q("Jam buka loket Dinsos Semarang hari Jumat sampai jam berapa?"), {
    toggles,
    llm: briefLlm,
  });
  assert.equal(aiRes.status, "siap");
  if (aiRes.status !== "siap") return;
  assert.equal(aiRes.mode, "ai");
  assert.equal(aiRes.data.resolusi, "terjawab");
  assert.match(aiRes.data.catatanPerbedaan ?? "", /konfirmasi jam loket/i);
  assert.ok((aiRes.data.kanalKonfirmasi?.length ?? 0) >= 2);

  // 2) Mode fallback tanpa LLM juga selalu mengisi catatan & kanal konfirmasi
  const fbRes = await runTanyaSop(q("Berapa masa berlaku surat rekomendasi PBI?"), {
    toggles,
    llm: new DisabledLlmProvider(),
  });
  assert.equal(fbRes.status, "siap");
  if (fbRes.status !== "siap") return;
  assert.equal(fbRes.mode, "fallback");
  assert.match(fbRes.data.catatanPerbedaan ?? "", /konfirmasi jam loket/i);
  assert.ok((fbRes.data.kanalKonfirmasi?.length ?? 0) >= 2);
});

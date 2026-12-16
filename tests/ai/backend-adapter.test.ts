import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import {
  createBackendAiHandlers,
  createMockLlmProvider,
  DisabledLlmProvider,
  extractPdfText,
  GeminiLlmProvider,
  GroqLlmProvider,
} from "../../lib/ai/index";

/** Helper pembentuk PDF 1.4 identik dengan pola `prisma/seed.ts`. */
function makeSeedStylePdf(
  lines: string[],
  opts?: { compress?: boolean; infoAuthor?: string; encrypted?: boolean; hasImage?: boolean },
): Uint8Array {
  const streamText = `BT /F1 14 Tf 60 780 Td 22 TL ${lines
    .map((l) => `(${l.replace(/[()\\]/g, "\\$&")}) Tj T*`)
    .join(" ")} ET`;

  const rawStream = opts?.compress
    ? deflateSync(Buffer.from(streamText, "latin1"))
    : Buffer.from(streamText, "latin1");
  const filterPart = opts?.compress ? " /Filter /FlateDecode" : "";

  const objects: Buffer[] = [
    Buffer.from("<< /Type /Catalog /Pages 2 0 R >>", "latin1"),
    Buffer.from("<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "latin1"),
    Buffer.from(
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
      "latin1",
    ),
    Buffer.concat([
      Buffer.from(`<< /Length ${rawStream.length}${filterPart} >>\nstream\n`, "latin1"),
      rawStream,
      Buffer.from("\nendstream", "latin1"),
    ]),
    Buffer.from("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", "latin1"),
  ];

  let infoRef = "";
  if (opts?.infoAuthor) {
    objects.push(
      Buffer.from(`<< /Author (${opts.infoAuthor}) /Creator (Scanner) >>`, "latin1"),
    );
    infoRef = ` /Info ${objects.length} 0 R`;
  }
  if (opts?.hasImage) {
    objects.push(
      Buffer.from("<< /Type /XObject /Subtype /Image /Width 10 /Height 10 >>", "latin1"),
    );
  }
  const encryptRef = opts?.encrypted ? " /Encrypt 1 0 R" : "";

  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n", "latin1")];
  let offset = parts[0].length;
  const offsets: number[] = [];

  for (let i = 0; i < objects.length; i++) {
    offsets.push(offset);
    const header = Buffer.from(`${i + 1} 0 obj\n`, "latin1");
    const footer = Buffer.from("\nendobj\n", "latin1");
    parts.push(header, objects[i], footer);
    offset += header.length + objects[i].length + footer.length;
  }

  const xrefOffset = offset;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    xref += `${String(off).padStart(10, "0")} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${infoRef}${encryptRef} >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  parts.push(Buffer.from(xref, "latin1"));

  return new Uint8Array(Buffer.concat(parts));
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

test("Adapter a01 mematuhi kontrak Bagian 3 (terjawab vs null saat konflik/tak pasti/luar SOP)", async () => {
  const { a01 } = createBackendAiHandlers({ llm: new DisabledLlmProvider() });
  const ac = new AbortController();

  const ok = await a01({
    question: "Apa saja syaratnya?",
    serviceCode: "REAKTIVASI_PBI_JKN",
    regionCode: "3374",
    signal: ac.signal,
  });
  assert.ok(ok.answer && ok.answer.length > 0);
  assert.equal(ok.reason, null);
  assert.ok(ok.sources.length >= 2);
  assert.ok(ok.sources.every((s) => s.title && s.section && s.url.startsWith("https://")));
  assert.ok(ok.note?.includes("PPID"));

  const uncertain = await a01({
    question: "Pasti aktif besok?",
    serviceCode: "REAKTIVASI_PBI_JKN",
    regionCode: "3374",
    signal: ac.signal,
  });
  assert.equal(uncertain.answer, null);
  assert.ok(uncertain.reason);
  assert.ok(uncertain.sources.length >= 1);
  assert.ok((uncertain.channels?.length ?? 0) > 0);

  const outOfScope = await a01({
    question: "Cara perpanjang SIM?",
    serviceCode: "REAKTIVASI_PBI_JKN",
    regionCode: "3374",
    signal: ac.signal,
  });
  assert.equal(outOfScope.answer, null);
  assert.equal(outOfScope.sources.length, 0);
  assert.ok(outOfScope.reason);

  // Jam loket (dinsos-smg-l4-jam-dan-masa-berlaku): note & channels wajib selalu terisi meski LLM ringkas
  const { a01: a01Brief } = createBackendAiHandlers({
    llm: createMockLlmProvider(() => ({
      ok: true,
      provider: "gemini",
      model: "mock-gemini",
      text: JSON.stringify({
        cukup: true,
        jawaban: "Loket buka Senin–Kamis 08.00–14.00 dan Jumat 08.00–12.00.",
        chunkIds: ["dinsos-smg-l4-jam-dan-masa-berlaku"],
      }),
    })),
  });
  const jamLoket = await a01Brief({
    question: "Jam buka loket Dinas Sosial Semarang kapan?",
    serviceCode: "REAKTIVASI_PBI_JKN",
    regionCode: "3374",
    signal: ac.signal,
  });
  assert.ok(jamLoket.answer);
  assert.match(jamLoket.note ?? "", /konfirmasi jam loket/i);
  assert.ok((jamLoket.channels?.length ?? 0) >= 2);
});

test("Adapter a02 memproses kedua PDF contoh seed backend & PDF FlateDecode bermetadata tanpa membocorkan NIK/HP", async () => {
  const { a02 } = createBackendAiHandlers();
  const ac = new AbortController();
  const requirements = [
    "Kartu Keluarga",
    "Surat keterangan dari fasilitas kesehatan tingkat pertama",
  ];

  // 1) Seed backend: kartu-keluarga.pdf
  const kkPdf = makeSeedStylePdf([
    "KARTU KELUARGA (REKAAN)",
    "Nama: Sari Wulandari (rekaan)",
    "NIK: 3374999999990001",
  ]);
  const resKk = await a02({
    bytes: kkPdf,
    mimeType: "application/pdf",
    requirements,
    signal: ac.signal,
  });
  assert.equal(resKk.documentType, "kartu-keluarga");
  assert.ok(resKk.redacted);
  assert.equal(resKk.redacted.mimeType, "application/pdf");
  assert.notEqual(sha256(resKk.redacted.bytes), sha256(kkPdf));
  const kkExtracted = extractPdfText(resKk.redacted.bytes);
  assert.equal(kkExtracted.ok, true);
  if (kkExtracted.ok) {
    assert.equal(kkExtracted.text.includes("3374999999990001"), false);
    assert.ok(kkExtracted.text.includes("[NIK DISAMARKAN]"));
  }
  assert.equal(Buffer.from(resKk.redacted.bytes).toString("latin1").includes("3374999999990001"), false);

  // 2) Seed backend: surat-faskes.pdf + FlateDecode + metadata /Info berisi NIK & HP
  const faskesPdf = makeSeedStylePdf(
    [
      "SURAT KETERANGAN FASKES (REKAAN)",
      "Pasien: Sari Wulandari (rekaan)",
      "HP: 081299990001",
    ],
    { compress: true, infoAuthor: "Sari 3374999999990001 081299990001" },
  );
  const resFaskes = await a02({
    bytes: faskesPdf,
    mimeType: "application/pdf",
    requirements,
    signal: ac.signal,
  });
  assert.equal(resFaskes.documentType, "surat-keterangan-fktp");
  assert.ok(resFaskes.redacted);
  const rawCopy = Buffer.from(resFaskes.redacted.bytes).toString("latin1");
  assert.equal(rawCopy.includes("081299990001"), false);
  assert.equal(rawCopy.includes("3374999999990001"), false);
  assert.equal(rawCopy.includes("/Info"), false);
  assert.equal(rawCopy.includes("/Author"), false);
});

test("Adapter a02 fail-closed untuk PDF terenkripsi, PDF bergambar, magic tidak cocok, dan gambar tanpa OCR", async () => {
  const { a02 } = createBackendAiHandlers();
  const ac = new AbortController();

  const encrypted = makeSeedStylePdf(["KARTU KELUARGA", "NIK: 3374999999990001"], {
    encrypted: true,
  });
  const rEnc = await a02({
    bytes: encrypted,
    mimeType: "application/pdf",
    requirements: ["Kartu Keluarga"],
    signal: ac.signal,
  });
  assert.equal(rEnc.redacted, null);

  const withImage = makeSeedStylePdf(["KARTU KELUARGA", "NIK: 3374999999990001"], {
    hasImage: true,
  });
  const rImgPdf = await a02({
    bytes: withImage,
    mimeType: "application/pdf",
    requirements: ["Kartu Keluarga"],
    signal: ac.signal,
  });
  assert.equal(rImgPdf.redacted, null);

  const fakePdf = new Uint8Array(Buffer.from("bukan pdf sama sekali", "utf8"));
  const rFake = await a02({
    bytes: fakePdf,
    mimeType: "application/pdf",
    requirements: ["Kartu Keluarga"],
    signal: ac.signal,
  });
  assert.equal(rFake.redacted, null);

  const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const rJpg = await a02({
    bytes: jpegBytes,
    mimeType: "image/jpeg",
    requirements: ["Kartu Keluarga"],
    signal: ac.signal,
  });
  assert.equal(rJpg.redacted, null);
});

test("Adapter a03 mengembalikan followUp <= 2000 karakter bebas PII (AI & fallback)", async () => {
  const llm = createMockLlmProvider(() => ({
    ok: true,
    provider: "gemini",
    model: "mock-gemini",
    text: JSON.stringify({
      ringkasanNarasi:
        "Pemeriksaan resi RN-ABCD-EFGH-123 melewati target 15 menit (kontak bocor 081234567890).",
      permintaanTindakLanjut:
        "Mohon unit DINSOS_SMG menindaklanjuti pemeriksaan berkas dan memperbarui status resi.",
    }),
  }));

  const { a03 } = createBackendAiHandlers({ llm });
  const ac = new AbortController();

  const res = await a03({
    stage: "PEMERIKSAAN",
    overdueMinutes: 25,
    destination: "DINSOS_SMG",
    receipt: "RN-ABCD-EFGH-123",
    deadlineLabel: "Target internal demo",
    events: [
      {
        occurredAt: new Date("2026-12-08T02:00:00.000Z"),
        actorRole: "warga",
        stage: "DIAJUKAN",
        reasonCode: "DITERIMA_APLIKASI",
        destinationCode: null,
      },
      {
        occurredAt: new Date("2026-12-08T02:05:00.000Z"),
        actorRole: "petugas",
        stage: "PEMERIKSAAN",
        reasonCode: "BERKAS_LENGKAP",
        destinationCode: null,
      },
      {
        occurredAt: new Date("2026-12-08T02:45:00.000Z"),
        actorRole: "sistem",
        stage: "PEMERIKSAAN",
        reasonCode: "TENGGAT_TERLAMPAUI",
        destinationCode: null,
      },
    ],
    signal: ac.signal,
  });

  assert.ok(res.followUp.length > 20 && res.followUp.length <= 2_000);
  assert.equal(res.followUp.includes("081234567890"), false);
  assert.ok(res.followUp.includes("DINSOS_SMG"));
});

test("Adapter a03: membaca 5 field baru tanpa hardcode dan mengosongkan fakta tenggat bila undefined", async () => {
  const capturedPrompts: string[] = [];
  const llm = createMockLlmProvider((req) => {
    capturedPrompts.push(req.userPrompt);
    return { ok: false, code: "ai_disabled", message: "fallback ke templat", provider: "none" };
  });
  const { a03 } = createBackendAiHandlers({ llm });
  const ac = new AbortController();

  const events = [
    {
      occurredAt: new Date("2026-12-01T02:00:00.000Z"), // 09:00 WIB (pengajuan)
      actorRole: "warga",
      stage: "DIAJUKAN",
      reasonCode: "DITERIMA_APLIKASI",
      destinationCode: null,
    },
    {
      occurredAt: new Date("2026-12-01T03:30:00.000Z"), // 10:30 WIB (BERKAS_LENGKAP)
      actorRole: "petugas",
      stage: "PEMERIKSAAN",
      reasonCode: "BERKAS_LENGKAP",
      destinationCode: null,
    },
    {
      occurredAt: new Date("2026-12-01T03:49:00.000Z"), // 10:49 WIB (lewat 4 menit dari target 15 menit)
      actorRole: "sistem",
      stage: "PEMERIKSAAN",
      reasonCode: "TENGGAT_TERLAMPAUI",
      destinationCode: null,
    },
  ];

  // 1) Tenggat aktif untuk layanan lain: tidak mendobel "(4 menit)" dan mulai dari 10:30 WIB, bukan 09:00 WIB
  const active = await a03({
    stage: "PEMERIKSAAN",
    overdueMinutes: 4,
    destination: "UNIT_SURABAYA",
    deadlineLabel: "Target internal demo: 15 menit jam kantor",
    targetMinutes: 15,
    deadlineStartedAt: new Date("2026-12-01T03:30:00.000Z"),
    serviceCode: "LAYANAN_LAIN",
    regionCode: "3578",
    unitCode: "UNIT_SURABAYA",
    events,
    signal: ac.signal,
  });

  assert.ok(active.followUp.includes("LAYANAN_LAIN"));
  assert.ok(active.followUp.includes("3578"));
  assert.ok(active.followUp.includes("Target internal demo: 15 menit jam kantor"));
  assert.equal(active.followUp.includes("15 menit jam kantor (4 menit)"), false);
  assert.equal(active.followUp.includes("15 menit jam kantor (15 menit)"), false);
  assert.ok(active.followUp.includes("dimulai pada 01 Des 2026, 10:30 WIB"));
  assert.equal(active.followUp.includes("dimulai pada 01 Des 2026, 09:00 WIB"), false);
  assert.equal(active.followUp.includes("Reaktivasi PBI"), false);
  assert.equal(active.followUp.includes("Semarang"), false);
  assert.equal(active.followUp.includes("Dinas Sosial"), false);

  assert.ok(capturedPrompts[0].includes("Layanan: LAYANAN_LAIN"));
  assert.ok(capturedPrompts[0].includes("Wilayah: 3578"));
  assert.ok(capturedPrompts[0].includes("Unit Pemeriksa: UNIT_SURABAYA"));
  assert.ok(capturedPrompts[0].includes("Aturan Tenggat: Target internal demo: 15 menit jam kantor"));
  assert.ok(capturedPrompts[0].includes("Mulai Tenggat: 01 Des 2026, 10:30 WIB"));
  assert.equal(capturedPrompts[0].includes("Nomor Resi:"), false);

  // 2) Tenggat tidak aktif (targetMinutes & deadlineStartedAt undefined): kosongkan bagian teks, jangan menebak
  const inactive = await a03({
    stage: "PEMERIKSAAN",
    overdueMinutes: 4,
    destination: "UNIT_SURABAYA",
    deadlineLabel: "Target internal demo: 15 menit jam kantor",
    targetMinutes: undefined,
    deadlineStartedAt: undefined,
    serviceCode: "LAYANAN_LAIN",
    regionCode: "3578",
    unitCode: "UNIT_SURABAYA",
    events,
    signal: ac.signal,
  });

  assert.ok(inactive.followUp.includes("LAYANAN_LAIN"));
  assert.equal(inactive.followUp.includes("dimulai pada"), false);
  assert.equal(inactive.followUp.includes("Tenggat \""), false);
  assert.equal(capturedPrompts[1].includes("Mulai Tenggat:"), false);
  assert.equal(capturedPrompts[1].includes("Aturan Tenggat:"), false);
});

test("Adapter a04 mendeteksi pasangan Budi Santoso dari seed backend tanpa membocorkan PII", async () => {
  const { a04 } = createBackendAiHandlers();
  const ac = new AbortController();

  const res = await a04({
    target: {
      caseId: "case-budi-2",
      submittedAt: new Date("2026-12-08T02:30:00.000Z"),
      formData: {
        nama: "Budi Santoso (rekaan)",
        nik: "3374999999990002",
        noHp: "0812-9999-0002",
        alamat: "Kel. Contoh, Kota Semarang (rekaan)",
        keperluan: "Reaktivasi PBI JKN",
      },
    },
    candidates: [
      {
        caseId: "case-budi-1",
        submittedAt: new Date("2026-12-08T02:00:00.000Z"),
        formData: {
          nama: "Budi Santoso (rekaan)",
          nik: "3374999999990002",
          noHp: "081299990002",
          alamat: "Kel. Contoh, Kota Semarang (rekaan)",
          keperluan: "Reaktivasi PBI JKN",
        },
      },
      {
        caseId: "case-sari-1",
        submittedAt: new Date("2026-12-08T01:00:00.000Z"),
        formData: {
          nama: "Sari Wulandari (rekaan)",
          nik: "3374999999990001",
          noHp: "081299990001",
          alamat: "Kel. Contoh, Kota Semarang (rekaan)",
          keperluan: "Reaktivasi PBI JKN",
        },
      },
    ],
    signal: ac.signal,
  });

  assert.equal(res.length, 1);
  assert.equal(res[0].caseId, "case-budi-1");
  assert.equal(res[0].reason.includes("3374999999990002"), false);
  assert.equal(res[0].reason.includes("081299990002"), false);
  assert.equal(res[0].reason.includes("0812-9999-0002"), false);
});

test("AbortSignal dihormati oleh a01–a04 dan provider LLM (Gemini & Groq)", async () => {
  const { a01, a02, a03, a04 } = createBackendAiHandlers();
  const ac = new AbortController();
  ac.abort();

  await assert.rejects(
    () => a01({ question: "Syarat?", serviceCode: "REAKTIVASI_PBI_JKN", regionCode: "3374", signal: ac.signal }),
    { name: "AbortError" },
  );
  await assert.rejects(
    () => a02({ bytes: new Uint8Array([1]), mimeType: "application/pdf", requirements: [], signal: ac.signal }),
    { name: "AbortError" },
  );
  await assert.rejects(
    () => a03({ stage: "PEMERIKSAAN", overdueMinutes: 10, destination: "DINSOS_SMG", events: [], signal: ac.signal }),
    { name: "AbortError" },
  );
  await assert.rejects(
    () => a04({ target: { caseId: "a", submittedAt: new Date(), formData: {} }, candidates: [], signal: ac.signal }),
    { name: "AbortError" },
  );

  let fetchCalled = false;
  const fakeFetch: typeof fetch = async () => {
    fetchCalled = true;
    return new Response("{}");
  };

  const gemini = new GeminiLlmProvider({
    apiKey: "dummy-key",
    model: "gemini-2.5-flash-lite",
    timeoutMs: 5000,
    fetchImpl: fakeFetch,
  });
  const gRes = await gemini.generate({ systemPrompt: "s", userPrompt: "u", signal: ac.signal });
  assert.equal(gRes.ok, false);
  if (!gRes.ok) {
    assert.equal(gRes.code, "timeout");
    assert.equal(gRes.timedOut, true);
  }

  const groq = new GroqLlmProvider({
    apiKey: "dummy-key",
    model: "llama-3.1-8b-instant",
    timeoutMs: 5000,
    fetchImpl: fakeFetch,
  });
  const qRes = await groq.generate({ systemPrompt: "s", userPrompt: "u", signal: ac.signal });
  assert.equal(qRes.ok, false);
  if (!qRes.ok) {
    assert.equal(qRes.code, "timeout");
    assert.equal(qRes.timedOut, true);
  }
  assert.equal(fetchCalled, false);
});

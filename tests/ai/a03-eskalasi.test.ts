import test from "node:test";
import assert from "node:assert/strict";
import {
  approveEscalationDraft,
  canUseEscalationPdf,
  checkEscalationTransition,
  createMemoryEscalationDraftStore,
  createMemoryToggleStore,
  createMockLlmProvider,
  DisabledLlmProvider,
  formatWib,
  markEscalationSent,
  renderEscalationDocumentText,
  reviseEscalationDraft,
  runSmartEscalation,
  type EscalationInput,
} from "../../lib/ai/index";

function sampleInput(overrides?: Partial<EscalationInput>): EscalationInput {
  return {
    caseId: "case-smg-001",
    receipt: "RNT-3374-2026-0001",
    serviceCode: "REAKTIVASI_PBI_JKN",
    regionCode: "3374",
    unitCode: "DINSOS_SMG",
    deadlineId: "dl-pemeriksaan-001",
    stage: "PEMERIKSAAN",
    deadlineStartedAt: "2026-12-13T01:30:00.000Z", // 08:30 WIB
    deadlineLabel: "Pemeriksaan berkas di loket Dinas Sosial (30 menit)",
    targetMinutes: 30,
    overdueMinutes: 45,
    detectedAt: "2026-12-13T02:45:00.000Z", // 09:45 WIB
    tujuanInstansi: "Kepala Dinas Sosial Kota Semarang",
    verification: {
      status: "utuh",
      reason: null,
      coveredSeq: 3,
    },
    events: [
      {
        seq: 1,
        occurredAt: "2026-12-13T01:00:00.000Z", // 08:00 WIB
        actorRole: "warga",
        stage: "DIAJUKAN",
        reasonCode: "PENGAJUAN_BARU",
        verified: true,
      },
      {
        seq: 2,
        occurredAt: "2026-12-13T01:30:00.000Z", // 08:30 WIB
        actorRole: "petugas",
        stage: "PEMERIKSAAN",
        reasonCode: "MULAI_PEMERIKSAAN",
        verified: true,
      },
      {
        seq: 3,
        occurredAt: "2026-12-13T02:45:00.000Z", // 09:45 WIB
        actorRole: "sistem",
        stage: "PEMERIKSAAN",
        reasonCode: "TENGGAT_TERLAMPAUI",
        verified: true,
      },
    ],
    ...overrides,
  };
}

test("formatWib memformat stempel ISO ke waktu WIB (UTC+7) secara deterministik", () => {
  assert.equal(formatWib("2026-12-13T03:15:00.000Z"), "13 Des 2026, 10:15 WIB");
  assert.equal(formatWib("2026-01-01T17:05:00.000Z"), "02 Jan 2026, 00:05 WIB");
  assert.equal(formatWib("bukan-tanggal"), "Waktu tidak valid");
});

test("A03: dua pemeriksaan tenggat menghasilkan 1 draf (idempoten), lalu petugas koreksi, setujui, dan kirim dengan bukti", async () => {
  const toggles = createMemoryToggleStore({ A03: true });
  const draftStore = createMemoryEscalationDraftStore();
  let llmCalls = 0;

  const llm = createMockLlmProvider((req) => {
    llmCalls++;
    assert.ok(req.userPrompt.includes("RNT-3374-2026-0001"));
    assert.ok(req.userPrompt.includes("08:30 WIB"));
    return {
      ok: true,
      provider: "gemini",
      model: "mock-gemini",
      text: JSON.stringify({
        ringkasanNarasi:
          "Resi RNT-3374-2026-0001 terlambat 45 menit pada tahap Pemeriksaan berdasarkan riwayat terverifikasi.",
        permintaanTindakLanjut:
          "Mohon Kepala Dinas Sosial Kota Semarang segera menindaklanjuti pemeriksaan berkas resi RNT-3374-2026-0001.",
      }),
    };
  });

  // Pemeriksaan tenggat ke-1 dan ke-2 pada deadlineId yang sama -> hanya 1 draf & 1 panggilan LLM
  const first = await runSmartEscalation(sampleInput(), { toggles, llm, draftStore });
  const second = await runSmartEscalation(sampleInput({ overdueMinutes: 60 }), {
    toggles,
    llm,
    draftStore,
  });

  assert.equal(llmCalls, 1);
  assert.equal(first.status, "siap");
  assert.equal(second.status, "siap");
  if (first.status !== "siap" || second.status !== "siap") return;
  assert.equal(first.mode, "ai");
  assert.equal(first.data.idempotencyKey, "dl-pemeriksaan-001");
  assert.deepEqual(second.data, first.data);
  assert.equal(first.data.kronologiTerverifikasi.length, 3);

  const stored = await draftStore.getByDeadlineId("dl-pemeriksaan-001");
  assert.ok(stored);
  assert.equal(stored.status, "draf");
  assert.equal(canUseEscalationPdf(stored.status), false);
  assert.match(renderEscalationDocumentText(stored.content, stored.status), /BELUM DISETUJUI PETUGAS/);

  // Tidak boleh langsung ke status "dikirim" sebelum disetujui petugas
  const skipApprove = markEscalationSent(stored, {
    sentEvidenceId: "ev-kirim-1",
    sentAt: "2026-12-13T03:00:00.000Z",
  });
  assert.equal(skipApprove.ok, false);

  // Petugas mengoreksi draf (kalau tak sengaja menulis NIK/HP, ikut disensor otomatis)
  const revised = reviseEscalationDraft(stored, {
    ringkasanNarasi:
      "Koreksi petugas: resi RNT-3374-2026-0001 tertunda di loket (kontak uji 0812-3456-7890, NIK 3374011234567890).",
    reviewedById: "petugas-01",
    updatedAt: "2026-12-13T02:50:00.000Z",
  });
  assert.equal(revised.ok, true);
  if (!revised.ok) return;
  assert.equal(revised.record.content.ringkasanNarasi.includes("3374011234567890"), false);
  assert.equal(revised.record.content.ringkasanNarasi.includes("0812-3456-7890"), false);
  assert.ok(revised.record.content.ringkasanNarasi.includes("[NIK DISAMARKAN]"));
  assert.ok(revised.record.content.ringkasanNarasi.includes("[NO HP DISAMARKAN]"));

  // Petugas menyetujui draf -> PDF resmi baru boleh digunakan
  const approved = approveEscalationDraft(revised.record, {
    reviewedById: "petugas-01",
    approvedAt: "2026-12-13T02:55:00.000Z",
  });
  assert.equal(approved.ok, true);
  if (!approved.ok) return;
  assert.equal(approved.record.status, "disetujui");
  assert.equal(canUseEscalationPdf(approved.record.status), true);
  const officialDoc = renderEscalationDocumentText(approved.record.content, approved.record.status);
  assert.match(officialDoc, /SURAT PERMINTAAN TINDAK LANJUT/);
  assert.equal(officialDoc.includes("BELUM DISETUJUI PETUGAS"), false);

  // Setelah disetujui, koreksi draf tidak lagi diizinkan
  const lateRevise = reviseEscalationDraft(approved.record, {
    ringkasanNarasi: "Ubah setelah disetujui",
    reviewedById: "petugas-01",
    updatedAt: "2026-12-13T02:56:00.000Z",
  });
  assert.equal(lateRevise.ok, false);

  // Status "dikirim" wajib menyertakan bukti pengiriman
  const sendWithoutEvidence = markEscalationSent(approved.record, {
    sentEvidenceId: "   ",
    sentAt: "2026-12-13T03:00:00.000Z",
  });
  assert.equal(sendWithoutEvidence.ok, false);

  const sent = markEscalationSent(approved.record, {
    sentEvidenceId: "ev-pengiriman-draf-001",
    sentAt: "2026-12-13T03:00:00.000Z",
  });
  assert.equal(sent.ok, true);
  if (!sent.ok) return;
  assert.equal(sent.record.status, "dikirim");
  assert.equal(sent.record.sentEvidenceId, "ev-pengiriman-draf-001");
  assert.equal(checkEscalationTransition("dikirim", "disetujui").bolehTransisi, false);
});

test("A03 mati: draf PDF tetap terisi otomatis dari templat + riwayat terverifikasi (idempoten, 0 token)", async () => {
  const toggles = createMemoryToggleStore({ A03: false });
  const draftStore = createMemoryEscalationDraftStore();
  let llmCalls = 0;
  const llm = createMockLlmProvider(() => {
    llmCalls++;
    return { ok: true, provider: "gemini", model: "mock", text: "{}" };
  });

  const first = await runSmartEscalation(sampleInput(), { toggles, llm, draftStore });
  const second = await runSmartEscalation(sampleInput({ overdueMinutes: 90 }), {
    toggles,
    llm,
    draftStore,
  });

  assert.equal(llmCalls, 0);
  assert.equal(first.status, "mati");
  assert.equal(second.status, "mati");
  if (first.status !== "mati" || second.status !== "mati") return;
  assert.equal(first.fallback.modePenyusunan, "templat_fallback");
  assert.equal(first.fallback.nomorResi, "RNT-3374-2026-0001");
  assert.equal(first.fallback.kronologiTerverifikasi.length, 3);
  assert.equal(first.fallback.waktuMulaiTenggatWib, "13 Des 2026, 08:30 WIB");
  assert.deepEqual(second.fallback, first.fallback);
});

test("A03 fail-closed: jika verifikasi riwayat rusak atau belum diverifikasi, proses ditahan meski AI mati", async () => {
  const draftStore = createMemoryEscalationDraftStore();
  let llmCalls = 0;
  const llm = createMockLlmProvider(() => {
    llmCalls++;
    return { ok: true, provider: "gemini", model: "mock", text: "{}" };
  });

  // Verifikasi rusak saat AI hidup
  const brokenAiOn = await runSmartEscalation(
    sampleInput({
      verification: { status: "rusak", reason: "peristiwa 2 berubah", coveredSeq: 1 },
    }),
    { toggles: createMemoryToggleStore({ A03: true }), llm, draftStore },
  );
  assert.equal(brokenAiOn.status, "ditahan");
  if (brokenAiOn.status === "ditahan") {
    assert.equal(brokenAiOn.kode, "verifikasi_riwayat_rusak");
    assert.match(brokenAiOn.alasan, /peristiwa 2 berubah/);
  }

  // Verifikasi rusak saat AI mati -> TETAP DITAHAN (tidak membuat PDF dari riwayat rusak)
  const brokenAiOff = await runSmartEscalation(
    sampleInput({
      verification: { status: "rusak", reason: "checkpoint 2 tidak sah", coveredSeq: 1 },
    }),
    { toggles: createMemoryToggleStore({ A03: false }), llm, draftStore },
  );
  assert.equal(brokenAiOff.status, "ditahan");
  if (brokenAiOff.status === "ditahan") {
    assert.equal(brokenAiOff.kode, "verifikasi_riwayat_rusak");
  }

  // Belum diverifikasi -> DITAHAN
  const unverified = await runSmartEscalation(
    sampleInput({
      verification: { status: "belum_diverifikasi", reason: null, coveredSeq: 0 },
    }),
    { toggles: createMemoryToggleStore({ A03: true }), llm, draftStore },
  );
  assert.equal(unverified.status, "ditahan");
  if (unverified.status === "ditahan") {
    assert.equal(unverified.kode, "riwayat_belum_diverifikasi");
  }

  assert.equal(llmCalls, 0);
  assert.equal(await draftStore.getByDeadlineId("dl-pemeriksaan-001"), null);
});

test("A03: hanya menyertakan peristiwa terverifikasi dalam coveredSeq & menahan jika kosong", async () => {
  const toggles = createMemoryToggleStore({ A03: true });

  const partial = await runSmartEscalation(
    sampleInput({
      verification: { status: "utuh", reason: null, coveredSeq: 2 },
      events: [
        {
          seq: 1,
          occurredAt: "2026-12-13T01:00:00.000Z",
          actorRole: "warga",
          stage: "DIAJUKAN",
          reasonCode: "PENGAJUAN_BARU",
          verified: true,
        },
        {
          seq: 2,
          occurredAt: "2026-12-13T01:30:00.000Z",
          actorRole: "petugas",
          stage: "PEMERIKSAAN",
          reasonCode: "MULAI_PEMERIKSAAN",
          verified: true,
        },
        {
          seq: 3,
          occurredAt: "2026-12-13T02:45:00.000Z",
          actorRole: "sistem",
          stage: "PEMERIKSAAN",
          reasonCode: "TENGGAT_TERLAMPAUI",
          verified: false, // belum terverifikasi -> tidak boleh ikut kronologi
        },
      ],
    }),
    { toggles, llm: new DisabledLlmProvider() },
  );

  assert.equal(partial.status, "siap");
  if (partial.status === "siap") {
    assert.deepEqual(
      partial.data.kronologiTerverifikasi.map((k) => k.seq),
      [1, 2],
    );
  }

  const noneVerified = await runSmartEscalation(
    sampleInput({
      verification: { status: "utuh", reason: null, coveredSeq: 0 },
    }),
    { toggles, llm: new DisabledLlmProvider() },
  );
  assert.equal(noneVerified.status, "ditahan");
  if (noneVerified.status === "ditahan") {
    assert.equal(noneVerified.kode, "riwayat_tidak_memenuhi");
  }
});

test("A03 keamanan & ketahanan: menyensor PII pada prompt/output LLM serta fallback saat timeout", async () => {
  const toggles = createMemoryToggleStore({ A03: true });
  let seenPrompt = "";

  const leakyLlm = createMockLlmProvider((req) => {
    seenPrompt = req.userPrompt;
    return {
      ok: true,
      provider: "gemini",
      model: "mock-gemini",
      text: [
        "```json",
        JSON.stringify({
          ringkasanNarasi:
            "Resi RNT-3374-2026-0001 terlambat (NIK bocor 3374011234567890, HP 081234567890).",
          permintaanTindakLanjut: "Mohon segera diproses oleh petugas loket.",
        }),
        "```",
      ].join("\n"),
    };
  });

  // Bahkan jika tujuanInstansi tidak sengaja memuat nomor HP, disensor sebelum dikirim ke LLM
  const res = await runSmartEscalation(
    sampleInput({ tujuanInstansi: "Kepala Dinas Sosial (hubungi 0812-9999-8888)" }),
    { toggles, llm: leakyLlm },
  );
  assert.equal(seenPrompt.includes("0812-9999-8888"), false);
  assert.equal(res.status, "siap");
  if (res.status === "siap") {
    assert.equal(res.data.ringkasanNarasi.includes("3374011234567890"), false);
    assert.equal(res.data.ringkasanNarasi.includes("081234567890"), false);
    assert.equal(res.data.tujuanInstansi.includes("0812-9999-8888"), false);
  }

  // Timeout LLM: default turun ke templat; strict mode mengembalikan gagal + fallback
  const timeoutLlm = createMockLlmProvider(() => ({
    ok: false,
    code: "timeout",
    message: "Permintaan layanan LLM melewati batas waktu.",
    provider: "gemini",
    timedOut: true,
  }));

  const degraded = await runSmartEscalation(sampleInput(), { toggles, llm: timeoutLlm });
  assert.equal(degraded.status, "siap");
  if (degraded.status === "siap") {
    assert.equal(degraded.mode, "fallback");
    assert.equal(degraded.data.modePenyusunan, "templat_fallback");
  }

  const strictFail = await runSmartEscalation(sampleInput(), {
    toggles,
    llm: timeoutLlm,
    fallbackToTemplateOnLlmError: false,
  });
  assert.equal(strictFail.status, "gagal");
  if (strictFail.status === "gagal") {
    assert.equal(strictFail.kode, "timeout");
    assert.equal(strictFail.timedOut, true);
    assert.equal(strictFail.fallback?.modePenyusunan, "templat_fallback");
  }

  // Validasi input tidak valid
  const invalid = await runSmartEscalation(sampleInput({ overdueMinutes: 0 }), {
    toggles,
    llm: timeoutLlm,
  });
  assert.equal(invalid.status, "gagal");
  if (invalid.status === "gagal") assert.equal(invalid.kode, "invalid_input");

  // Kode fallback "LAINNYA" dari allowlist backend dirender alami tanpa kata "LAINNYA" mentah
  const lainnyaRes = await runSmartEscalation(
    sampleInput({
      tujuanInstansi: "LAINNYA",
      events: [
        {
          seq: 1,
          occurredAt: "2026-12-13T01:00:00.000Z",
          actorRole: "petugas",
          stage: "DITERUSKAN",
          reasonCode: "LAINNYA",
          destinationCode: "LAINNYA",
          verified: true,
        },
        {
          seq: 2,
          occurredAt: "2026-12-13T01:10:00.000Z",
          actorRole: "petugas",
          stage: "DITERUSKAN",
          reasonCode: "JEDA_LAINNYA",
          destinationCode: null,
          verified: true,
        },
      ],
      verification: { status: "utuh", reason: null, coveredSeq: 2 },
    }),
    { toggles, llm: new DisabledLlmProvider() },
  );
  assert.equal(lainnyaRes.status, "siap");
  if (lainnyaRes.status === "siap") {
    assert.equal(lainnyaRes.data.tujuanInstansi, "instansi tujuan terkait");
    assert.equal(lainnyaRes.data.permintaanTindakLanjut.includes("LAINNYA"), false);
    assert.equal(lainnyaRes.data.kronologiTerverifikasi[0]?.uraian.includes("LAINNYA"), false);
    assert.equal(lainnyaRes.data.kronologiTerverifikasi[1]?.uraian, "Jeda tenggat dimulai oleh petugas");
  }
});

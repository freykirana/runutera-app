import test from "node:test";
import assert from "node:assert/strict";
import {
  createMemoryToggleStore,
  detectDuplicates,
  normalizeNik,
  normalizePhone,
  runDuplicateScan,
  searchQueueManually,
  type DuplicateCandidateCase,
  type DuplicateScanInput,
} from "../../lib/ai/index";

const UNIT = "DINSOS_SMG";

function mk(
  id: string,
  over: Partial<DuplicateCandidateCase> & { formData?: DuplicateCandidateCase["formData"] } = {},
): DuplicateCandidateCase {
  return {
    id,
    receipt: `RSI-${id.toUpperCase()}`,
    ownerId: "owner-" + id,
    serviceCode: "REAKTIVASI_PBI_JKN",
    regionCode: "3374",
    unitCode: UNIT,
    stage: "PEMERIKSAAN",
    createdAt: "2026-12-10T09:00:00+07:00",
    ...over,
    formData: {
      nama: "Budi Santoso (rekaan)",
      nik: "3374999999990002",
      noHp: "081299990002",
      alamat: "Kel. Contoh, Kota Semarang (rekaan)",
      ...over.formData,
    },
  };
}

const budi2 = mk("c2", { ownerId: "warga2" });
const budi3 = mk("c3", { ownerId: "warga2", formData: { noHp: "0812-9999-0002" } });
const sari = mk("c1", {
  ownerId: "warga1",
  formData: { nama: "Sari Wulandari (rekaan)", nik: "3374999999990001", noHp: "081299990001" },
});

const scan = (target: DuplicateCandidateCase, others: DuplicateCandidateCase[], extra: Partial<DuplicateScanInput> = {}) =>
  detectDuplicates({ staffUnitCode: UNIT, targetCase: target, candidateCases: others, ...extra });

test("normalisasi NIK dan No. HP", () => {
  assert.equal(normalizeNik("3374-9999-9999-0002"), "3374999999990002");
  assert.equal(normalizeNik("12345"), null);
  assert.equal(normalizePhone("0812-9999-0002"), "081299990002");
  assert.equal(normalizePhone("+62 812 9999 0002"), "081299990002");
  assert.equal(normalizePhone("62812999900"), "0812999900");
  assert.equal(normalizePhone("021123456"), null);
});

test("dua kiriman untuk kejadian yang sama menghasilkan satu pasangan (pola seed backend)", () => {
  const res = scan(budi3, [sari, budi2]);
  assert.equal(res.length, 1);
  const [s] = res;
  assert.deepEqual([s.caseAId, s.caseBId], ["c2", "c3"]); // urutan kanonik
  assert.equal(s.skorKemiripan, 100);
  assert.equal(s.periodeBerbeda, false);
  assert.equal(s.memblokirPemohon, false);
  for (const sig of ["nik_sama", "no_hp_sama", "nama_mirip", "pemilik_sama", "periode_dekat"] as const) {
    assert.ok(s.sinyal.includes(sig), sig);
  }
  assert.ok(s.reason.length > 0);
});

test("alasan tidak membocorkan NIK atau No. HP mentah", () => {
  const [s] = scan(budi3, [budi2]);
  assert.equal(/\d{6,}/.test(s.reason), false);
});

test("pemohon berbeda dengan alamat sama tidak disarankan", () => {
  assert.deepEqual(scan(sari, [budi2, budi3]), []);
});

test("periode berbeda tetap disarankan tetapi ditandai agar petugas dapat memilih 'berbeda'", () => {
  const lama = mk("c9", { ownerId: "warga2", createdAt: "2026-06-01T09:00:00+07:00" });
  const [s] = scan(budi2, [lama]);
  assert.ok(s);
  assert.equal(s.periodeBerbeda, true);
  assert.ok(s.sinyal.includes("periode_berbeda"));
  assert.equal(s.sinyal.includes("periode_dekat"), false);
  assert.equal(s.memblokirPemohon, false);
  assert.match(s.reason, /periode/i);
});

test("kasus unit lain atau layanan lain tidak pernah muncul", () => {
  const unitLain = mk("c5", { unitCode: "DUKCAPIL_SMG" });
  const layananLain = mk("c6", { serviceCode: "LAYANAN_LAIN" });
  const wilayahLain = mk("c7", { regionCode: "3375" });
  assert.deepEqual(scan(budi2, [unitLain, layananLain, wilayahLain]), []);
});

test("pasangan yang sudah diputuskan, kasus itu sendiri, dan duplikat id dilewati", () => {
  const decided = scan(budi3, [budi2], { decidedPairs: [{ caseAId: "c3", caseBId: "c2" }] });
  assert.deepEqual(decided, []);
  const dup = scan(budi3, [budi3, budi2, budi2]);
  assert.equal(dup.length, 1);
});

test("target di luar unit petugas ditolak", () => {
  assert.throws(
    () => detectDuplicates({ staffUnitCode: "UNIT_LAIN", targetCase: budi2, candidateCases: [] }),
    RangeError,
  );
});

test("data kotor tidak membuat galat", () => {
  const kotor = mk("c8", { formData: { nama: undefined, nik: "abc", noHp: "", alamat: undefined } });
  assert.deepEqual(scan(kotor, [budi2]), []);
  const aneh = mk("c4", { createdAt: "bukan-tanggal" });
  assert.ok(scan(budi2, [aneh]).length <= 1);
});

test("A04 mati: mengembalikan fallback pencarian manual", async () => {
  const out = await runDuplicateScan(
    { staffUnitCode: UNIT, targetCase: budi3, candidateCases: [budi2] },
    createMemoryToggleStore({ A04: false }),
  );
  assert.equal(out.status, "mati");
  if (out.status === "mati") assert.equal(out.fallback.mode, "pencarian_manual");
});

test("A04 aktif: status siap; target luar unit ditahan; galat menjadi gagal", async () => {
  const on = createMemoryToggleStore({ A04: true });
  const ok = await runDuplicateScan({ staffUnitCode: UNIT, targetCase: budi3, candidateCases: [budi2] }, on);
  assert.equal(ok.status, "siap");
  if (ok.status === "siap") assert.equal(ok.data.length, 1);

  const held = await runDuplicateScan({ staffUnitCode: "UNIT_LAIN", targetCase: budi3, candidateCases: [] }, on);
  assert.equal(held.status, "ditahan");

  const broken = await runDuplicateScan(
    { staffUnitCode: UNIT, targetCase: budi3, candidateCases: null as unknown as DuplicateCandidateCase[] },
    on,
  );
  assert.equal(broken.status, "gagal");
  if (broken.status === "gagal") assert.ok(broken.fallback);
});

test("pencarian manual terbatas pada unit petugas dan tanpa data pribadi", () => {
  const unitLain = mk("c5", { unitCode: "DUKCAPIL_SMG" });
  const byName = searchQueueManually(UNIT, "budi", [budi2, sari, unitLain]);
  assert.deepEqual(byName.map((r) => r.id), ["c2"]);
  const byReceipt = searchQueueManually(UNIT, "rsi-c1", [budi2, sari]);
  assert.deepEqual(byReceipt.map((r) => r.id), ["c1"]);
  const byPhone = searchQueueManually(UNIT, "9999 0002", [budi2, budi3, sari]);
  assert.deepEqual(byPhone.map((r) => r.id).sort(), ["c2", "c3"]);
  assert.deepEqual(searchQueueManually(UNIT, "  ", [budi2]), []);
  assert.equal("formData" in byName[0], false);
});

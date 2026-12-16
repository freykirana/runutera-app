import "./setup";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "../lib/prisma";
import { auth } from "../lib/auth";
import { submitCase } from "../lib/cases";
import { addEvidence, transitionCase } from "../lib/history";
import { GET } from "../app/api/dashboard/route";

// Maret 2026 hanya dipakai file ini, jadi angkanya tidak tercampur tes lain yang berjalan bersamaan
const MONTH = "2026-03";
const RUN = Date.now().toString(36);
const A = `DAS_A_${RUN}`, B = `DAS_B_${RUN}`;
const UNIT = `UNITD_${RUN}`;
const people: { id: string; role: string }[] = [];
let staff: { id: string; role: string };

const dash = async (q: Record<string, string>) => {
  const res = await GET(new Request(`http://localhost/api/dashboard?${new URLSearchParams(q)}`)); // publik: tanpa cookie
  return { status: res.status, body: await res.json() };
};
// Semua kombinasi filter, termasuk tanpa filter
const combos = async () => {
  const out: Record<string, Record<string, unknown>> = {};
  for (const region of ["", "R1", "R2"]) for (const service of ["", A, B])
    out[`${region}|${service}`] = (await dash({ month: MONTH, region, service })).body;
  return out;
};

async function makeCase(person: number, service: string, region: string, reviewHours: number, end: "HASIL" | "TUTUP" | "AKTIF" = "HASIL", start = "2026-03-02T08:00:00+07:00") {
  const t = (h: number) => new Date(Date.parse(start) + h * 3_600_000);
  const { receipt } = await submitCase(people[person], { submissionKey: randomUUID(), serviceCode: service, regionCode: region, formData: { x: 1 } }, t(0));
  await transitionCase(staff, receipt, { toStage: "PEMERIKSAAN", reasonCode: "UJI" }, t(1));
  if (end === "AKTIF") return;
  const reviewed = t(1 + reviewHours), done = t(3 + reviewHours);
  if (end === "TUTUP") {
    await transitionCase(staff, receipt, { toStage: "DITUTUP_BERALASAN", reasonCode: "UJI" }, reviewed);
    return;
  }
  const handover = await addEvidence(staff, receipt, { kind: "penyerahan", reference: "x" }, reviewed);
  await transitionCase(staff, receipt, { toStage: "DITERUSKAN", reasonCode: "UJI", destinationCode: "BPJS", evidenceId: handover.id }, reviewed);
  const result = await addEvidence(staff, receipt, { kind: "hasil", reference: "x" }, done);
  await transitionCase(staff, receipt, { toStage: "HASIL_TERKONFIRMASI", reasonCode: "UJI", evidenceId: result.id }, done);
}

before(async () => {
  const create = async (name: string, role: string) =>
    ({ id: (await auth.api.createUser({ body: { email: `${name}-${RUN}@dasbor.test`, name, role: role as "user" } })).user.id, role });
  for (let i = 0; i < 5; i++) people.push(await create(`p${i}`, "warga"));
  staff = await create("petugas", "petugas");
  await prisma.staffUnit.create({ data: { userId: staff.id, unitCode: UNIT } });
  for (const serviceCode of [A, B]) for (const regionCode of ["R1", "R2"])
    await prisma.sopVersion.create({ data: { serviceCode, regionCode, version: "1", url: "https://contoh.test", unitCode: UNIT, requirements: [] } });
});
after(() => prisma.$disconnect());

test("kelompok di bawah 5 pemohon tidak mengubah satu pun angka di semua kombinasi filter", async () => {
  for (let i = 0; i < 5; i++) await makeCase(i, A, "R1", 10 + i); // pemeriksaan rata-rata 12 jam, layanan 15 jam
  const before4 = await combos();
  assert.deepEqual(before4["|"], { month: MONTH, region: null, service: null, activeCases: null, closedAdministratively: null,
    avgServiceHours: 15, divisor: 5, slowestStage: { stage: "PEMERIKSAAN", avgHours: 12, observations: 5 } });

  // 4 pemohon di tiap kelompok lain, durasinya jauh lebih lama, dengan semua jenis akhir
  for (let i = 0; i < 4; i++) {
    await makeCase(i, B, "R1", 200);
    await makeCase(i, A, "R2", 300, "TUTUP");
    await makeCase(i, B, "R2", 0, "AKTIF");
  }
  for (let k = 0; k < 4; k++) await makeCase(0, B, "R1", 200); // 8 kasus, tetap 4 pemohon
  assert.deepEqual(await combos(), before4);

  // pemohon kelima: kelompok B/R1 baru muncul, dan total = jumlah bagian yang tampil (tidak ada sisa untuk ditebak)
  await makeCase(4, B, "R1", 200);
  const now = await combos();
  assert.equal(now[`R1|${B}`].divisor, 9);
  assert.equal(now["|"].divisor, 14);
  assert.deepEqual(now["R2|"], before4["R2|"]);
});

test("kasus aktif dihitung pada akhir bulan; kejadian bulan berikutnya tidak mengubah bulan lalu", async () => {
  const start = "2026-04-28T08:00:00+07:00"; // lewat ke Mei WIB
  for (let i = 0; i < 5; i++) await makeCase(i, A, "R1", 100, "HASIL", start);
  const april = (await dash({ month: "2026-04", service: A })).body;
  const mei = (await dash({ month: "2026-05", service: A })).body;
  assert.deepEqual([april.activeCases, april.divisor, april.avgServiceHours], [5, null, null]);
  assert.deepEqual([mei.activeCases, mei.divisor, mei.avgServiceHours], [null, 5, 103]);
});

test("batas bulan memakai WIB, bukan UTC", async () => {
  // selesai 1 Juli 00.30 WIB = 30 Juni 17.30 UTC
  for (let i = 0; i < 5; i++) await makeCase(i, B, "R1", 1, "HASIL", "2026-06-30T20:30:00+07:00");
  assert.equal((await dash({ month: "2026-06", service: B })).body.divisor, null);
  assert.equal((await dash({ month: "2026-07", service: B })).body.divisor, 5);
});

test("hanya bulan yang sudah berakhir; filter asing sama dengan kelompok kecil; respons hanya agregat", async () => {
  assert.equal((await dash({ month: "2026-13" })).status, 400);
  assert.equal((await dash({})).status, 400);
  assert.equal((await dash({ month: "2099-01" })).status, 422);
  const unknown = (await dash({ month: MONTH, region: "R9" })).body;
  const small = (await dash({ month: MONTH, region: "R2" })).body;
  assert.deepEqual({ ...unknown, region: "R2" }, small);
  assert.deepEqual(Object.keys(small), ["month", "region", "service", "activeCases", "closedAdministratively", "avgServiceHours", "divisor", "slowestStage"]);
});

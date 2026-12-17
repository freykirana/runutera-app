import "./setup";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "../lib/prisma";
import { auth } from "../lib/auth";
import { HOLIDAYS } from "../lib/holidays";
import * as authRoute from "../app/api/auth/[...all]/route";
import * as casesRoute from "../app/api/cases/route";
import * as caseRoute from "../app/api/cases/[receipt]/route";
import * as transitionsRoute from "../app/api/cases/[receipt]/transitions/route";
import * as evidenceRoute from "../app/api/cases/[receipt]/evidence/route";
import * as pauseRoute from "../app/api/cases/[receipt]/pause/route";
import * as resumeRoute from "../app/api/cases/[receipt]/resume/route";
import * as queueRoute from "../app/api/queue/route";
import * as clockRoute from "../app/api/sim-clock/route";

// Lewat Request HTTP mentah dengan sesi asli. Jam simulasi hanya maju; tes berjalan berurutan dalam file ini.
// shortcut: tanggal tetap, kedaluwarsa 23 Des 2027; geser setelah kalender libur 2028 ditambahkan (hari libur tidak bisa relatif)
const BASE = process.env.BETTER_AUTH_URL!;
const RUN = Date.now().toString(36);
const PASS = "kata-sandi-uji-123";
const FIXED = `TENGGAT_${RUN}`; // PEMERIKSAAN 15 menit, tidak boleh dijeda
const PAUSABLE = `JEDA_${RUN}`; // PEMERIKSAAN 15 menit, boleh dijeda
const UNIT = `UNIT5_${RUN}`;
const cookies: Record<string, string> = {};

const http = (path: string, who: string | null, init: RequestInit = {}) =>
  new Request(BASE + path, { ...init, headers: { origin: BASE, "content-type": "application/json", cookie: who ? cookies[who] : "" } });
const send = (method: string, path: string, who: string | null, body: unknown = {}) => http(path, who, { method, body: JSON.stringify(body) });
const ctx = (receipt: string) => ({ params: Promise.resolve({ receipt }) });
const wib = (s: string) => new Date(`${s}+07:00`).toISOString();

const setClock = (s: string, who = "petugas") => clockRoute.PUT(send("PUT", "/api/sim-clock", who, { now: wib(s) }));
const view = async (r: string) => (await caseRoute.GET(http(`/api/cases/${r}`, "warga"), ctx(r))).json();
const move = (r: string, body: object) => transitionsRoute.POST(send("POST", `/api/cases/${r}/transitions`, "petugas", body), ctx(r));
const pause = (r: string, reasonCode: string) => pauseRoute.POST(send("POST", `/api/cases/${r}/pause`, "petugas", { reasonCode }), ctx(r));
const resume = (r: string) => resumeRoute.POST(send("POST", `/api/cases/${r}/resume`, "petugas"), ctx(r));

async function caseInReview(service: string) {
  const res = await casesRoute.POST(send("POST", "/api/cases", "warga",
    { submissionKey: randomUUID(), serviceCode: service, regionCode: "0000", formData: { nama: "Uji" } }));
  const { receipt } = await res.json();
  assert.equal((await move(receipt, { toStage: "PEMERIKSAAN", reasonCode: "BERKAS_LENGKAP" })).status, 201);
  return receipt as string;
}
const counts = async (r: string) => {
  const c = await prisma.case.findUniqueOrThrow({ where: { receipt: r } });
  return {
    markers: await prisma.overdueMarker.count({ where: { deadline: { caseId: c.id } } }),
    drafts: await prisma.escalationDraft.count({ where: { deadline: { caseId: c.id } } }),
    events: await prisma.caseEvent.count({ where: { caseId: c.id, reasonCode: "TENGGAT_TERLAMPAUI" } }),
  };
};

before(async () => {
  for (const [who, role] of Object.entries({ warga: "warga", petugas: "petugas" })) {
    const email = `${who}-${RUN}@uji5.test`;
    const { user } = await auth.api.createUser({ body: { email, name: who, password: PASS, role: role as "user" } });
    if (role === "petugas") await prisma.staffUnit.create({ data: { userId: user.id, unitCode: UNIT } });
    const res = await authRoute.POST(send("POST", "/api/auth/sign-in/email", null, { email, password: PASS }));
    cookies[who] = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  }
  // kalender yang sama dengan seed (aman bila seed tahap 1 berjalan bersamaan)
  await prisma.holidayCalendar.createMany({ data: [{ version: 1, source: "uji", openMinute: 420, closeMinute: 900 }], skipDuplicates: true });
  await prisma.holiday.createMany({
    skipDuplicates: true,
    data: Object.entries(HOLIDAYS).flatMap(([y, k]) => Object.entries(k).flatMap(([kind, ds]) =>
      ds.map((md) => ({ calendarVersion: 1, date: new Date(`${y}-${md}T00:00:00Z`), kind })))),
  });
  for (const [service, pausable] of [[FIXED, false], [PAUSABLE, true]] as const) {
    await prisma.sopVersion.create({ data: { serviceCode: service, regionCode: "0000", version: "1", url: "https://contoh.test", unitCode: UNIT, requirements: [] } });
    await prisma.deadlineRule.create({ data: { serviceCode: service, stage: "PEMERIKSAAN", version: "uji", minutes: 15, label: "Target internal demo", pausable } });
  }
});
after(() => prisma.$disconnect());

test("jam simulasi: hanya petugas, tidak boleh mundur", async () => {
  assert.equal((await setClock("2027-12-23T08:00", "warga")).status, 403);
  assert.equal((await setClock("2027-12-23T08:00")).status, 200);
  assert.equal((await setClock("2027-12-23T07:00")).status, 409);
});

test("contoh demo: 09.16 = 'Lewat 1 menit', tahap tetap PEMERIKSAAN; refresh dan serentak = satu penanda, satu draf", async () => {
  await setClock("2027-12-23T09:00");
  const r = await caseInReview(FIXED);
  let page = await view(r);
  assert.equal(page.deadline.status, "berjalan");
  assert.equal(page.deadline.label, "Target internal demo");
  assert.equal(page.deadline.timezone, "Asia/Jakarta");
  assert.ok(Math.abs(new Date(page.deadline.dueAt).getTime() - new Date(wib("2027-12-23T09:15")).getTime()) < 5000);
  assert.deepEqual(await counts(r), { markers: 0, drafts: 0, events: 0 });

  await setClock("2027-12-23T09:16");
  page = await view(r);
  assert.equal(page.stage, "PEMERIKSAAN");
  assert.equal(page.deadline.status, "lewat");
  assert.equal(page.deadline.overdueMinutes, 1);

  for (let i = 0; i < 3; i++) await view(r); // refresh
  await Promise.all([...Array.from({ length: 5 }, () => view(r)), queueRoute.GET(http("/api/queue", "petugas"))]); // serentak
  assert.deepEqual(await counts(r), { markers: 1, drafts: 1, events: 1 });
  // checkpoint ditulis sebelum eskalasi: peristiwa keterlambatan ikut terverifikasi
  page = await view(r);
  assert.ok(page.events.every((e: { verified: boolean }) => e.verified));

  const queue = await (await queueRoute.GET(http("/api/queue", "petugas"))).json();
  assert.equal(queue.find((c: { receipt: string }) => c.receipt === r).deadline.status, "lewat");
});

test("jeda tidak diizinkan oleh aturan tahap ditolak", async () => {
  await setClock("2027-12-23T09:30");
  const r = await caseInReview(FIXED);
  const res = await pause(r, "MENUNGGU_DATA");
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { error: "jeda_tidak_diizinkan" });
  assert.equal((await view(r)).deadline.status, "berjalan");
});

test("jeda sah: tenggat berhenti, alasan dan waktu tampil, lalu bergeser setelah dilanjutkan", async () => {
  await setClock("2027-12-23T10:00");
  const r = await caseInReview(PAUSABLE);
  await setClock("2027-12-23T10:05");
  assert.equal((await pause(r, "MENUNGGU_DATA_INSTANSI")).status, 201);
  assert.equal((await pause(r, "LAGI")).status, 409); // sudah dijeda
  await setClock("2027-12-23T10:40"); // lewat tenggat asli 10.15, tetapi sedang dijeda
  let page = await view(r);
  assert.equal(page.deadline.status, "dijeda");
  assert.equal(page.deadline.pauses[0].reason, "MENUNGGU_DATA_INSTANSI");
  assert.equal(page.deadline.pauses[0].resumedAt, null);
  assert.equal((await counts(r)).markers, 0);

  assert.equal((await resume(r)).status, 200);
  assert.equal((await resume(r)).status, 409);
  await setClock("2027-12-23T10:49"); // sisa 10 menit sejak 10.40 -> tenggat 10.50
  assert.equal((await view(r)).deadline.status, "berjalan");
  await setClock("2027-12-23T10:52");
  page = await view(r);
  assert.equal(page.deadline.status, "lewat");
  assert.ok(page.deadline.pauses[0].resumedAt);
  assert.ok(page.events.some((e: { reasonCode: string }) => e.reasonCode === "JEDA_MENUNGGU_DATA_INSTANSI"));
  assert.ok(page.events.some((e: { reasonCode: string }) => e.reasonCode === "JEDA_SELESAI"));
});

test("tenggat lewat jam kantor lewat endpoint: tidak terlambat semalam, terlambat saat kantor buka", async () => {
  await setClock("2027-12-23T14:50");
  const r = await caseInReview(FIXED); // tenggat Senin 27 Des 07.05 (24 Des cuti bersama, lalu akhir pekan)
  await setClock("2027-12-24T20:00");
  assert.equal((await view(r)).deadline.status, "berjalan");
  await setClock("2027-12-27T07:06");
  const page = await view(r);
  assert.equal(page.deadline.status, "lewat");
  assert.equal(page.deadline.overdueMinutes, 1);
});

test("perlu perbaikan: label menyebut pemohon, bukan instansi, di halaman kasus dan antrean", async () => {
  await setClock("2027-12-27T07:30");
  const r = await caseInReview(FIXED);
  assert.equal((await move(r, { toStage: "PERLU_PERBAIKAN", reasonCode: "BERKAS_KURANG" })).status, 201);
  const expected = { label: "Menunggu perbaikan dari pemohon", status: "menunggu_informasi" };
  assert.deepEqual((await view(r)).deadline, expected);
  const queue = await (await queueRoute.GET(http("/api/queue", "petugas"))).json();
  assert.deepEqual(queue.find((c: { receipt: string }) => c.receipt === r).deadline, expected);
});

test("tahap tanpa aturan (diteruskan ke instansi) tidak memakai target 30 menit: menunggu informasi", async () => {
  await setClock("2027-12-27T08:00");
  const r = await caseInReview(FIXED);
  const ev = await (await evidenceRoute.POST(send("POST", `/api/cases/${r}/evidence`, "petugas", { kind: "penyerahan", reference: "x" }), ctx(r))).json();
  assert.equal((await move(r, { toStage: "DITERUSKAN", reasonCode: "DITERUSKAN", destinationCode: "BPJS", evidenceId: ev.id })).status, 201);
  const page = await view(r);
  assert.equal(page.deadline.status, "menunggu_informasi");
  assert.equal(page.deadline.label, "Menunggu informasi tenggat instansi");
  assert.equal(await prisma.deadlineRule.count({ where: { serviceCode: FIXED, stage: { in: ["DITERUSKAN", "HASIL_TERKONFIRMASI"] } } }), 0);
});

test("hasil terkonfirmasi: status selesai, label Selesai, tanpa sisa atau lewat, di halaman kasus dan antrean", async () => {
  await setClock("2027-12-27T08:10");
  const r = await caseInReview(FIXED);
  const kirim = (kind: string) => evidenceRoute.POST(send("POST", `/api/cases/${r}/evidence`, "petugas", { kind, reference: "x" }), ctx(r)).then((x) => x.json());
  assert.equal((await move(r, { toStage: "DITERUSKAN", reasonCode: "DITERUSKAN", destinationCode: "BPJS", evidenceId: (await kirim("penyerahan")).id })).status, 201);
  assert.equal((await move(r, { toStage: "HASIL_TERKONFIRMASI", reasonCode: "HASIL", evidenceId: (await kirim("hasil")).id })).status, 201);
  await setClock("2027-12-27T09:00"); // jauh melewati target 15 menit (jam diatur maju saja: tes terakhir memakai 14.50)
  const expected = { label: "Selesai", status: "selesai" };
  assert.deepEqual((await view(r)).deadline, expected);
  const queue = await (await queueRoute.GET(http("/api/queue", "petugas"))).json();
  const row = queue.find((c: { receipt: string }) => c.receipt === r);
  if (row) assert.deepEqual(row.deadline, expected);
});

test("ditutup beralasan dari pemeriksaan: status selesai, label Ditutup, tenggat tidak menjadi lewat", async () => {
  await setClock("2027-12-27T09:10");
  const r = await caseInReview(FIXED);
  assert.equal((await move(r, { toStage: "DITUTUP_BERALASAN", reasonCode: "DITUTUP" })).status, 201);
  await setClock("2027-12-27T10:00");
  assert.deepEqual((await view(r)).deadline, { label: "Ditutup", status: "selesai" });
  const kasus = await prisma.case.findUniqueOrThrow({ where: { receipt: r }, select: { id: true } });
  assert.equal(await prisma.stageDeadline.count({ where: { caseId: kasus.id, endedAt: null } }), 0);
  assert.equal(await prisma.caseEvent.count({ where: { caseId: kasus.id, reasonCode: "TENGGAT_TERLAMPAUI" } }), 0);
});

// Terakhir di file ini: versi kalender baru langsung dipakai semua tahap yang dimulai sesudahnya
test("jam kantor diubah lewat versi kalender baru: tenggat lama tetap, tahap baru memakai jam baru", async () => {
  await setClock("2027-12-27T14:50"); // Senin; sisa 5 menit pindah ke Selasa pagi
  const old = await caseInReview(FIXED);
  const before = (await view(old)).deadline;
  assert.ok(Math.abs(new Date(before.dueAt).getTime() - new Date(wib("2027-12-28T07:05")).getTime()) < 5000);

  const version = 1000; // jauh dari versi seed
  const holidays = await prisma.holiday.findMany({ where: { calendarVersion: 1 }, select: { date: true, kind: true } });
  // satu transaksi: file tes lain berjalan bersamaan dan ikut memakai versi terbaru
  await prisma.holidayCalendar.create({ data: { version, source: "uji jam baru", openMinute: 480, closeMinute: 960, holidays: { create: holidays } } }); // 08.00-16.00

  assert.deepEqual((await view(old)).deadline.dueAt, before.dueAt);
  assert.equal((await view(old)).deadline.calendarVersion, 1);
  const fresh = (await view(await caseInReview(FIXED))).deadline;
  assert.equal(fresh.calendarVersion, version);
  assert.ok(Math.abs(new Date(fresh.dueAt).getTime() - new Date(wib("2027-12-27T15:05")).getTime()) < 5000);
});

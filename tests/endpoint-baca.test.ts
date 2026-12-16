import "./setup";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "../lib/prisma";
import { auth } from "../lib/auth";
import { newReceipt } from "../lib/receipt";
import { HOLIDAYS } from "../lib/holidays";
import { appendEvent } from "../lib/events";
import { ensureOverdue } from "../lib/history";
import * as authRoute from "../app/api/auth/[...all]/route";
import * as casesRoute from "../app/api/cases/route";
import * as grantsRoute from "../app/api/cases/[receipt]/grants/route";
import * as clockRoute from "../app/api/sim-clock/route";

// Endpoint baca: daftar kasus sendiri, daftar izin, jam simulasi; plus perilaku rute kata sandi Better Auth.
const BASE = process.env.BETTER_AUTH_URL!;
const RUN = Date.now().toString(36);
const PASS = "kata-sandi-uji-123";
const UNIT = `UNIT_BACA_${RUN}`;
const NIK = "3374012345678901";
const HP = "081234567890";
const U: Record<string, { id: string; email: string; cookie: string }> = {};
const R: Record<string, string> = {};
const G: Record<string, string> = {};

const http = (path: string, cookie = "", init: RequestInit = {}) =>
  new Request(BASE + path, { ...init, headers: { origin: BASE, "content-type": "application/json", cookie } });
const ctx = <T>(params: T) => ({ params: Promise.resolve(params) });
const listCases = (who?: string) => casesRoute.GET(http("/api/cases", who ? U[who].cookie : ""));
const listGrants = (receipt: string, who: string) =>
  grantsRoute.GET(http(`/api/cases/${receipt}/grants`, U[who].cookie), ctx({ receipt }));

async function signIn(email: string, password = PASS) {
  const res = await authRoute.POST(http("/api/auth/sign-in/email", "", { method: "POST", body: JSON.stringify({ email, password }) }));
  assert.equal(res.status, 200, `masuk sebagai ${email}`);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}

before(async () => {
  const people = { wargaA: "warga", wargaB: "warga", companion: "pendamping", staff: "petugas", staffOther: "petugas", pwd: "warga",
    tenggat: "warga", banyak: "warga" };
  for (const [key, role] of Object.entries(people)) {
    const email = `baca-${key}-${RUN}@uji.test`;
    const { user } = await auth.api.createUser({ body: { email, name: key, password: PASS, role: role as "user" } });
    U[key] = { id: user.id, email, cookie: await signIn(email) };
  }
  await prisma.staffUnit.create({ data: { userId: U.staff.id, unitCode: UNIT } });
  await prisma.staffUnit.create({ data: { userId: U.staffOther.id, unitCode: `${UNIT}_LAIN` } });
  const sop = await prisma.sopVersion.create({
    data: { serviceCode: "UJI_BACA", regionCode: "0000", version: RUN, url: "https://contoh.test", unitCode: UNIT, requirements: [] },
  });
  // a1 paling lama ... a3 paling baru; b1 milik warga B. Semua memuat NIK dan HP di isian.
  const owners = { a1: "wargaA", a2: "wargaA", a3: "wargaA", b1: "wargaB" };
  let i = 0;
  for (const [key, owner] of Object.entries(owners)) {
    R[key] = newReceipt();
    await prisma.case.create({
      data: { receipt: R[key], ownerId: U[owner].id, submissionKey: randomUUID(), contentHash: "uji", regionCode: "0000",
        serviceCode: "UJI_BACA", sopVersionId: sop.id, unitCode: UNIT, stage: "PEMERIKSAAN",
        createdAt: new Date(Date.UTC(2026, 10, 1 + i++)),
        detail: { create: { formData: { nama: "Uji", nik: NIK, hp: HP }, note: null } } },
    });
  }
  const caseId = async (key: string) => (await prisma.case.findUniqueOrThrow({ where: { receipt: R[key] } })).id;
  const hour = 3600_000;
  const grant = async (key: string, caseKey: string, data: { expiresAt: Date; revokedAt?: Date }) =>
    (G[key] = (await prisma.caseGrant.create({ data: { caseId: await caseId(caseKey), userId: U.companion.id, createdAt: new Date(), ...data } })).id);
  await grant("aktif", "a1", { expiresAt: new Date(Date.now() + hour) });
  await grant("kedaluwarsa", "a2", { expiresAt: new Date(Date.now() - hour) });
  await grant("dicabut", "a3", { expiresAt: new Date(Date.now() + hour), revokedAt: new Date() });

  // Tenggat: kalender yang sama dengan seed (aman bila tes lain membuatnya bersamaan)
  await prisma.holidayCalendar.createMany({ data: [{ version: 1, source: "uji", openMinute: 420, closeMinute: 900 }], skipDuplicates: true });
  await prisma.holiday.createMany({
    skipDuplicates: true,
    data: Object.entries(HOLIDAYS).flatMap(([y, k]) => Object.entries(k).flatMap(([kind, ds]) =>
      ds.map((md) => ({ calendarVersion: 1, date: new Date(`${y}-${md}T00:00:00Z`), kind })))),
  });
  const rule = await prisma.deadlineRule.create({
    data: { serviceCode: "UJI_BACA", stage: "PEMERIKSAAN", version: RUN, minutes: 15, label: "Target internal demo" },
  });
  // Jam simulasi dipakai bersama tes lain yang memajukannya sampai 27 Des 2027 (tahap5) dan tidak pernah mundur.
  // Jadi "lewat" dimulai 1 Des 2026 (sebelum jam asli hari ini), "berjalan" dimulai 30 Des 2027 08.00 WIB:
  // keduanya tetap benar berapa pun jam simulasinya saat ini, selama masih dalam kalender 2026-2027.
  const starts = { lewat: "2026-12-01T01:00:00Z", berjalan: "2027-12-30T01:00:00Z" };
  for (const [key, startedAt] of Object.entries(starts)) {
    R[key] = newReceipt();
    const c = await prisma.case.create({
      data: { receipt: R[key], ownerId: U.tenggat.id, submissionKey: randomUUID(), contentHash: "uji", regionCode: "0000",
        serviceCode: "UJI_BACA", sopVersionId: sop.id, unitCode: UNIT, stage: "PEMERIKSAAN", createdAt: new Date(startedAt) },
    });
    // Riwayat sungguhan "masuk PEMERIKSAAN" (aturannya berlaku mulai sekarang, jadi appendEvent tidak membuka tenggat
    // sendiri); tanpa ini peristiwa keterlambatan dianggap masuk tahap baru dan membuka tenggat baru.
    // Kasus "berjalan" tanpa riwayat: waktunya di masa depan dan tidak pernah melewati ensureOverdue.
    if (key === "lewat") await prisma.$transaction((tx) => appendEvent(tx, c.id,
      { actorRole: "petugas", actorId: U.staff.id, stage: "PEMERIKSAAN", reasonCode: "MULAI_PERIKSA" }, new Date(startedAt)));
    await prisma.stageDeadline.create({ data: { caseId: c.id, stage: "PEMERIKSAAN", ruleId: rule.id, calendarVersion: 1, startedAt: new Date(startedAt) } });
  }

  // 51 kasus untuk satu warga, satu hari terpisah: yang tertua (indeks 0) harus terpotong
  await prisma.case.createMany({
    data: Array.from({ length: 51 }, (_, n) => ({
      receipt: newReceipt(), ownerId: U.banyak.id, submissionKey: randomUUID(), contentHash: "uji", regionCode: "0000",
      serviceCode: "UJI_BACA", sopVersionId: sop.id, unitCode: UNIT, stage: "DIAJUKAN" as const,
      createdAt: new Date(Date.UTC(2026, 0, 1 + n)),
    })),
  });
});

// Seperti tahap 5: data ber-RUN dibiarkan. Peristiwa tidak bisa dihapus peran app (REVOKE), dan globalSetup
// mengosongkan database tes di awal setiap npm test.
after(() => prisma.$disconnect());

test("GET /api/cases: warga hanya melihat kasusnya sendiri, terbaru dulu, tanpa isian", async () => {
  const res = await listCases("wargaA");
  assert.equal(res.status, 200);
  const text = await res.clone().text();
  const list = await res.json();
  assert.deepEqual(list.map((c: { receipt: string }) => c.receipt), [R.a3, R.a2, R.a1]);
  assert.ok(!list.some((c: { receipt: string }) => c.receipt === R.b1), "kasus warga B bocor");
  assert.deepEqual(Object.keys(list[0]).sort(), ["createdAt", "deadline", "receipt", "serviceCode", "stage"]);
  assert.deepEqual(list[0].deadline, { label: "Menunggu informasi tenggat instansi", status: "menunggu_informasi" });
  assert.equal(list[0].serviceCode, "UJI_BACA");
  for (const secret of [NIK, HP, "formData", "nik"]) assert.ok(!text.includes(secret), `daftar memuat ${secret}`);

  const b = await (await listCases("wargaB")).json();
  assert.deepEqual(b.map((c: { receipt: string }) => c.receipt), [R.b1]);
});

test("GET /api/cases: pendamping hanya kasus berizin aktif, bukan yang kedaluwarsa atau dicabut", async () => {
  const res = await listCases("companion");
  assert.equal(res.status, 200);
  const text = await res.clone().text();
  assert.deepEqual((await res.json()).map((c: { receipt: string }) => c.receipt), [R.a1]);
  for (const secret of [NIK, HP]) assert.ok(!text.includes(secret));
});

test("GET /api/cases: petugas 403, tanpa login 401", async () => {
  const res = await listCases("staff");
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { error: "peran_tidak_berhak" });
  assert.equal((await listCases()).status, 401);
});

test("GET /api/cases: tenggat lewat tampil 'lewat' tanpa menulis peristiwa, penanda, atau draf", async () => {
  const mine = { case: { ownerId: U.tenggat.id } };
  const counts = async () => ({
    events: await prisma.caseEvent.count({ where: mine }),
    drafts: await prisma.escalationDraft.count({ where: { deadline: mine } }),
    markers: await prisma.overdueMarker.count({ where: { deadline: mine } }),
  });
  const before = await counts();
  assert.deepEqual(before, { events: 1, drafts: 0, markers: 0 }); // hanya peristiwa masuk PEMERIKSAAN

  const list = async () => {
    const res = await listCases("tenggat");
    assert.equal(res.status, 200);
    return Object.fromEntries((await res.json()).map((c: { receipt: string; deadline: unknown }) => [c.receipt, c.deadline]));
  };
  const first = await list();
  assert.deepEqual(first[R.lewat], { label: "Target internal demo", status: "lewat" });
  await list(); // dua kali: tetap tidak menulis
  assert.deepEqual(await counts(), before);

  // Pembanding: membuka detail kasus (ensureOverdue) memang mencatat keterlambatan, dan status di daftar tidak bergantung padanya
  const id = (await prisma.case.findUniqueOrThrow({ where: { receipt: R.lewat } })).id;
  await ensureOverdue(id);
  assert.deepEqual(await counts(), { events: 2, drafts: 1, markers: 1 });
  assert.deepEqual((await list())[R.lewat], first[R.lewat]);
});

test("GET /api/cases: tenggat berjalan tampil dengan label dan status yang benar", async () => {
  const res = await listCases("tenggat");
  const byReceipt = Object.fromEntries((await res.json()).map((c: { receipt: string; deadline: unknown }) => [c.receipt, c.deadline]));
  assert.deepEqual(byReceipt[R.berjalan], { label: "Target internal demo", status: "berjalan" });
});

test("GET /api/cases: 51 kasus, yang dikembalikan tepat 50 terbaru", async () => {
  const res = await listCases("banyak");
  assert.equal(res.status, 200);
  const list: { receipt: string; createdAt: string }[] = await res.json();
  assert.equal(list.length, 50);
  const expected = await prisma.case.findMany({ where: { ownerId: U.banyak.id }, orderBy: { createdAt: "desc" }, take: 50, select: { receipt: true } });
  assert.deepEqual(list.map((c) => c.receipt), expected.map((c) => c.receipt));
  assert.equal(list.at(-1)!.createdAt, new Date(Date.UTC(2026, 0, 2)).toISOString()); // yang tertua (1 Jan) terpotong
});

test("GET /api/cases/{resi}/grants: pemilik melihat semua izin dengan statusnya", async () => {
  for (const [caseKey, status] of [["a1", "aktif"], ["a2", "kedaluwarsa"], ["a3", "dicabut"]] as const) {
    const res = await listGrants(R[caseKey], "wargaA");
    assert.equal(res.status, 200);
    const [g, ...rest] = await res.json();
    assert.equal(rest.length, 0);
    assert.deepEqual(Object.keys(g).sort(), ["email", "expiresAt", "grantId", "revokedAt", "status"]);
    assert.equal(g.grantId, G[status]);
    assert.equal(g.email, U.companion.email);
    assert.equal(g.status, status);
    assert.equal(g.revokedAt === null, status !== "dicabut");
  }
});

test("GET /api/cases/{resi}/grants: selain pemilik ditolak", async () => {
  // berhak membuka kasus tetapi bukan pemilik: 403
  for (const who of ["companion", "staff"]) {
    const res = await listGrants(R.a1, who);
    assert.equal(res.status, 403, who);
    assert.deepEqual(await res.json(), { error: "bukan_pemilik" });
  }
  // tidak berhak membuka sama sekali: 404 seperti aturan yang ada
  assert.equal((await listGrants(R.a1, "wargaB")).status, 404);
  assert.equal((await listGrants(R.a1, "staffOther")).status, 404);
  assert.equal((await listGrants(R.a2, "companion")).status, 404); // izin kedaluwarsa
  assert.equal((await grantsRoute.GET(http(`/api/cases/${R.a1}/grants`), ctx({ receipt: R.a1 }))).status, 401);
});

test("GET /api/sim-clock: semua yang masuk boleh, tanpa login 401; PUT tetap hanya petugas", async () => {
  assert.equal((await clockRoute.GET(http("/api/sim-clock"))).status, 401);
  for (const who of ["wargaA", "companion", "staff"]) {
    const before = Date.now();
    const res = await clockRoute.GET(http("/api/sim-clock", U[who].cookie));
    assert.equal(res.status, 200);
    const { now, ...rest } = await res.json();
    assert.deepEqual(rest, {});
    assert.ok(Date.parse(now) >= before - 1000, `jam simulasi tidak pernah di belakang jam asli: ${now}`); // hanya bisa maju
  }
  const put = await clockRoute.PUT(http("/api/sim-clock", U.wargaA.cookie, { method: "PUT", body: JSON.stringify({ now: new Date().toISOString() }) }));
  assert.equal(put.status, 403);
});

test("change-password: kata sandi lama salah ditolak, yang benar berhasil", async () => {
  const change = (currentPassword: string, newPassword: string) => authRoute.POST(http("/api/auth/change-password", U.pwd.cookie, {
    method: "POST", body: JSON.stringify({ currentPassword, newPassword }) }));
  const NEW = "kata-sandi-baru-456";

  const wrong = await change("salah-salah-123", NEW);
  assert.equal(wrong.status, 400);
  assert.equal((await wrong.json()).code, "INVALID_PASSWORD");
  await signIn(U.pwd.email); // kata sandi lama masih berlaku

  const ok = await change(PASS, NEW);
  assert.equal(ok.status, 200);
  await signIn(U.pwd.email, NEW);
  const old = await authRoute.POST(http("/api/auth/sign-in/email", "", { method: "POST", body: JSON.stringify({ email: U.pwd.email, password: PASS }) }));
  assert.equal(old.status, 401);
});

test("request-password-reset: tidak aktif, 400 RESET_PASSWORD_DISABLED", async () => {
  const res = await authRoute.POST(http("/api/auth/request-password-reset", "", { method: "POST", body: JSON.stringify({ email: U.wargaA.email }) }));
  assert.equal(res.status, 400);
  assert.equal((await res.json()).code, "RESET_PASSWORD_DISABLED");
});

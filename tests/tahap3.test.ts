import "./setup";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { prisma } from "../lib/prisma";
import { auth } from "../lib/auth";
import * as authRoute from "../app/api/auth/[...all]/route";
import * as casesRoute from "../app/api/cases/route";
import * as caseRoute from "../app/api/cases/[receipt]/route";
import * as panduanRoute from "../app/api/panduan/route";

// Lewat Request HTTP mentah ke Route Handler dengan sesi asli. Kasus uji tertinggal di database tes
// karena peran app memang tidak boleh menghapus peristiwa.
const BASE = process.env.BETTER_AUTH_URL!;
const RUN = Date.now().toString(36);
const PASS = "kata-sandi-uji-123";
const SERVICE = `UJI_${RUN}`;
const REGION = "0000";
const cookies: Record<string, string> = {};

const http = (path: string, cookie = "", init: RequestInit = {}) =>
  new Request(BASE + path, { ...init, headers: { origin: BASE, "content-type": "application/json", cookie } });
const submit = (who: string | null, body: unknown) =>
  casesRoute.POST(http("/api/cases", who ? cookies[who] : "", { method: "POST", body: JSON.stringify(body) }));
const draft = (formData: object = { nama: "Uji", nik: "3374999999999999" }) =>
  ({ submissionKey: randomUUID(), serviceCode: SERVICE, regionCode: REGION, formData });
const casesForKey = (key: string) => prisma.case.findMany({ where: { submissionKey: key }, include: { events: true } });

before(async () => {
  for (const [who, role] of Object.entries({ warga: "warga", pendamping: "pendamping", petugas: "petugas" })) {
    const email = `${who}-${RUN}@uji.test`;
    await auth.api.createUser({ body: { email, name: who, password: PASS, role: role as "user" } });
    const res = await authRoute.POST(http("/api/auth/sign-in/email", "", { method: "POST", body: JSON.stringify({ email, password: PASS }) }));
    cookies[who] = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  }
  await prisma.sopVersion.create({
    data: { serviceCode: SERVICE, regionCode: REGION, version: "1", url: "https://contoh.test", unitCode: "UNIT_UJI", requirements: ["KK"] },
  });
});
after(() => prisma.$disconnect());

test("kirim dua kali = satu kasus, satu resi", async () => {
  const body = draft();
  const first = await submit("warga", body);
  const second = await submit("warga", body);
  assert.equal(first.status, 201);
  assert.equal(second.status, 200);
  assert.equal((await first.json()).receipt, (await second.json()).receipt);
  const cases = await casesForKey(body.submissionKey);
  assert.equal(cases.length, 1);
  assert.equal(cases[0].events.length, 1);
});

test("urutan kunci isian berbeda tetap dianggap isi sama", async () => {
  const body = draft({ a: 1, b: { c: 2, d: 3 } });
  const r1 = await (await submit("warga", body)).json();
  const res = await submit("warga", { ...body, formData: { b: { d: 3, c: 2 }, a: 1 } });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).receipt, r1.receipt);
});

test("lima permintaan serentak = satu kasus, satu resi", async () => {
  const body = draft();
  const results = await Promise.all(Array.from({ length: 5 }, () => submit("warga", body)));
  const statuses = results.map((r) => r.status).sort();
  assert.deepEqual(statuses, [200, 200, 200, 200, 201]);
  const receipts = new Set(await Promise.all(results.map(async (r) => (await r.json()).receipt)));
  assert.equal(receipts.size, 1);
  const cases = await casesForKey(body.submissionKey);
  assert.equal(cases.length, 1);
  assert.equal(cases[0].events.length, 1);
});

test("kunci sama, isi beda = 422, kasus lama tidak berubah", async () => {
  const body = draft();
  const { receipt } = await (await submit("warga", body)).json();
  const res = await submit("warga", { ...body, formData: { nama: "Lain" } });
  assert.equal(res.status, 422);
  assert.deepEqual(await res.json(), { error: "kunci_dipakai_isi_berbeda" });
  const cases = await casesForKey(body.submissionKey);
  assert.equal(cases.length, 1);
  assert.equal(cases[0].receipt, receipt);
});

test("draf baru dengan isi sama = kasus baru", async () => {
  const a = draft();
  const b = { ...a, submissionKey: randomUUID() };
  const ra = await submit("warga", a);
  const rb = await submit("warga", b);
  assert.equal(ra.status, 201);
  assert.equal(rb.status, 201);
  assert.notEqual((await ra.json()).receipt, (await rb.json()).receipt);
});

test("hanya warga yang boleh mengirim pengajuan", async () => {
  assert.equal((await submit(null, draft())).status, 401);
  assert.equal((await submit("pendamping", draft())).status, 403);
  assert.equal((await submit("petugas", draft())).status, 403);
});

test("data tidak valid ditolak", async () => {
  assert.equal((await submit("warga", { ...draft(), submissionKey: "bukan-uuid" })).status, 400);
  assert.equal((await submit("warga", { ...draft(), formData: "teks" })).status, 400);
  assert.equal((await submit("warga", { ...draft(), formData: { x: "a".repeat(20_000) } })).status, 400);
  assert.equal((await submit("warga", { ...draft(), serviceCode: "TIDAK_ADA" })).status, 422);
});

test("peristiwa pertama: seq 1, prevHash nol, hash sesuai format README, satu transaksi dengan kasus", async () => {
  const body = draft();
  const { receipt } = await (await submit("warga", body)).json();
  const [c] = await casesForKey(body.submissionKey);
  const [e] = c.events;
  assert.equal(c.stage, "DIAJUKAN");
  assert.equal(e.seq, 1);
  assert.equal(e.prevHash, "0".repeat(64));
  assert.equal(e.stage, "DIAJUKAN");
  assert.equal(e.actorRole, "warga");
  assert.equal(e.actorId, c.ownerId);
  // dihitung ulang di sini, terpisah dari lib/events.ts
  const expected = createHash("sha256").update(JSON.stringify(["runutera.event.v1", c.id, 1, e.occurredAt.toISOString(),
    "warga", c.ownerId, "DIAJUKAN", e.reasonCode, null, null, "0".repeat(64)])).digest("hex");
  assert.equal(e.hash, expected);
  assert.equal(await prisma.caseDetail.count({ where: { caseId: c.id } }), 1);

  const res = await caseRoute.GET(http(`/api/cases/${receipt}`, cookies.warga), { params: Promise.resolve({ receipt }) });
  const json = await res.json();
  assert.equal(json.events.length, 1);
  assert.equal(json.events[0].reasonCode, "DITERIMA_APLIKASI");
  assert.equal(json.events[0].actorId, undefined); // ID pelaku tidak dikirim ke layar
});

test("panduan publik: cocok memberi daftar berkas, tidak cocok menawarkan bantuan manual", async () => {
  const hit = await (await panduanRoute.GET(new Request(`${BASE}/api/panduan?service=${SERVICE}&region=${REGION}`))).json();
  assert.deepEqual(hit.requirements, ["KK"]);
  assert.equal(hit.url, "https://contoh.test");
  const miss = await (await panduanRoute.GET(new Request(`${BASE}/api/panduan?service=X&region=${REGION}`))).json();
  assert.deepEqual(miss, { manual: true });
});

test("seed online tanpa SEED_PASSWORD gagal sebelum menyambung", () => {
  const r = spawnSync(process.execPath, ["--import", "tsx", "prisma/seed.ts"], {
    env: { ...process.env, DATABASE_URL: "postgresql://app:app@db.example.com:5432/runutera", ALLOW_REMOTE_SEED: "yes", SEED_PASSWORD: "" },
    encoding: "utf8",
  });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /SEED_PASSWORD wajib/);
});

test("versi SOP dipilih dari tanggal berlaku, bukan urutan teks; versi masa depan diabaikan", async () => {
  const service = `SOP_${RUN}`;
  const day = (d: number) => new Date(Date.now() + d * 86_400_000);
  await prisma.sopVersion.createMany({
    data: [
      { version: "2026-9", effectiveFrom: day(-30) },
      { version: "2026-10", effectiveFrom: day(-1) }, // teks "2026-10" < "2026-9", tetapi berlaku lebih baru
      { version: "2027-1", effectiveFrom: day(30) },
    ].map((v) => ({ ...v, serviceCode: service, regionCode: REGION, url: "https://contoh.test", unitCode: "UNIT_UJI", requirements: [] })),
  });
  const res = await (await panduanRoute.GET(new Request(`${BASE}/api/panduan?service=${service}&region=${REGION}`))).json();
  assert.equal(res.sopVersion, "2026-10");
});

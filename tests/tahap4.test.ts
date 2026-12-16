import "./setup";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { prisma } from "../lib/prisma";
import { auth } from "../lib/auth";
import { verifyAll } from "../lib/history";
import * as authRoute from "../app/api/auth/[...all]/route";
import * as casesRoute from "../app/api/cases/route";
import * as caseRoute from "../app/api/cases/[receipt]/route";
import * as transitionsRoute from "../app/api/cases/[receipt]/transitions/route";
import * as evidenceRoute from "../app/api/cases/[receipt]/evidence/route";
import * as verifyRoute from "../app/api/cases/[receipt]/verify/route";
import * as checkpointRoute from "../app/api/cases/[receipt]/checkpoint/route";
import * as queueRoute from "../app/api/queue/route";

// Request HTTP mentah ke Route Handler dengan sesi asli. Perusakan hanya di database tes (setup.ts memastikan _test).
const BASE = process.env.BETTER_AUTH_URL!;
const RUN = Date.now().toString(36);
const PASS = "kata-sandi-uji-123";
const SERVICE = `UJI4_${RUN}`;
const UNIT = `UNIT4_${RUN}`;
const cookies: Record<string, string> = {};

const http = (path: string, who: string | null, init: RequestInit = {}) =>
  new Request(BASE + path, { ...init, headers: { origin: BASE, "content-type": "application/json", cookie: who ? cookies[who] : "" } });
const post = (path: string, who: string | null, body: unknown = {}) => http(path, who, { method: "POST", body: JSON.stringify(body) });
const ctx = (receipt: string) => ({ params: Promise.resolve({ receipt }) });

const move = (r: string, who: string | null, body: object) =>
  transitionsRoute.POST(post(`/api/cases/${r}/transitions`, who, body), ctx(r));
const evidence = async (r: string, kind: string) =>
  (await (await evidenceRoute.POST(post(`/api/cases/${r}/evidence`, "petugas", { kind, reference: `Bukti ${kind} uji` }), ctx(r))).json()).id as string;
const view = async (r: string) => (await caseRoute.GET(http(`/api/cases/${r}`, "warga"), ctx(r))).json();
const verifyNow = async (r: string) => (await verifyRoute.POST(post(`/api/cases/${r}/verify`, "warga"), ctx(r))).json();
const caseId = async (r: string) => (await prisma.case.findUniqueOrThrow({ where: { receipt: r } })).id;

async function newCase() {
  const res = await casesRoute.POST(post("/api/cases", "warga",
    { submissionKey: randomUUID(), serviceCode: SERVICE, regionCode: "0000", formData: { nama: "Uji" } }));
  return (await res.json()).receipt as string;
}

// Kasus dengan 3 peristiwa: DIAJUKAN, PEMERIKSAAN, DITERUSKAN (checkpoint di seq 2 dan 3)
async function forwardedCase() {
  const r = await newCase();
  assert.equal((await move(r, "petugas", { toStage: "PEMERIKSAAN", reasonCode: "BERKAS_LENGKAP" })).status, 201);
  const ev = await evidence(r, "penyerahan");
  assert.equal((await move(r, "petugas", { toStage: "DITERUSKAN", reasonCode: "DITERUSKAN", destinationCode: "BPJS", evidenceId: ev })).status, 201);
  return r;
}

async function asOwner(url: string, sql: string, params: unknown[]) {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    return (await c.query(sql, params)).rowCount;
  } finally {
    await c.end();
  }
}
const tamper = (sql: string, params: unknown[]) => asOwner(process.env.MIGRATE_URL!, sql, params);
async function asOwnerCount(id: string) {
  const c = new Client({ connectionString: process.env.CHECKPOINT_MIGRATE_URL });
  await c.connect();
  try {
    return Number((await c.query("SELECT count(*) FROM checkpoint WHERE case_id = $1", [id])).rows[0].count);
  } finally {
    await c.end();
  }
}

before(async () => {
  const people = { warga: "warga", petugas: "petugas", petugasLain: "petugas" };
  for (const [who, role] of Object.entries(people)) {
    const email = `${who}-${RUN}@uji4.test`;
    const { user } = await auth.api.createUser({ body: { email, name: who, password: PASS, role: role as "user" } });
    if (role === "petugas")
      await prisma.staffUnit.create({ data: { userId: user.id, unitCode: who === "petugas" ? UNIT : `LAIN_${RUN}` } });
    const res = await authRoute.POST(post("/api/auth/sign-in/email", null, { email, password: PASS }));
    cookies[who] = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  }
  await prisma.sopVersion.create({
    data: { serviceCode: SERVICE, regionCode: "0000", version: "1", url: "https://contoh.test", unitCode: UNIT, requirements: [] },
  });
});
after(() => prisma.$disconnect());

test("hanya petugas unit yang berwenang mengubah tahap", async () => {
  const r = await newCase();
  const body = { toStage: "PEMERIKSAAN", reasonCode: "BERKAS_LENGKAP" };
  assert.equal((await move(r, null, body)).status, 401);
  assert.equal((await move(r, "warga", body)).status, 403);
  assert.equal((await move(r, "petugasLain", body)).status, 404);
  assert.equal((await move(r, "petugas", body)).status, 201);
});

test("alur lengkap: bukti wajib, transisi tidak sah ditolak, rantai dan checkpoint utuh", async () => {
  const r = await newCase();
  assert.equal((await move(r, "petugas", { toStage: "HASIL_TERKONFIRMASI", reasonCode: "X1" })).status, 409);
  assert.equal((await move(r, "petugas", { toStage: "PEMERIKSAAN", reasonCode: "teks bebas" })).status, 400);
  const res = await move(r, "petugas", { toStage: "PEMERIKSAAN", reasonCode: "BERKAS_LENGKAP" });
  assert.equal((await res.json()).checkpoint, "tersimpan");

  assert.equal((await move(r, "petugas", { toStage: "DITERUSKAN", reasonCode: "DITERUSKAN" })).status, 422); // tanpa tujuan
  assert.equal((await move(r, "petugas", { toStage: "DITERUSKAN", reasonCode: "DITERUSKAN", destinationCode: "BPJS" })).status, 422); // tanpa bukti
  const handover = await evidence(r, "penyerahan");
  assert.equal((await move(r, "petugas", { toStage: "DITERUSKAN", reasonCode: "DITERUSKAN", destinationCode: "BPJS", evidenceId: handover })).status, 201);
  // status hasil butuh bukti jenis "hasil", bukti penyerahan tidak cukup
  assert.equal((await move(r, "petugas", { toStage: "HASIL_TERKONFIRMASI", reasonCode: "AKTIF", evidenceId: handover })).status, 422);
  const result = await evidence(r, "hasil");
  assert.equal((await move(r, "petugas", { toStage: "HASIL_TERKONFIRMASI", reasonCode: "AKTIF", evidenceId: result })).status, 201);
  // koreksi = peristiwa baru
  assert.equal((await move(r, "petugas", { toStage: "DITERUSKAN", reasonCode: "KOREKSI_HASIL", destinationCode: "BPJS", evidenceId: handover })).status, 201);

  const events = await prisma.caseEvent.findMany({ where: { caseId: await caseId(r) }, orderBy: { seq: "asc" } });
  assert.deepEqual(events.map((e) => e.seq), [1, 2, 3, 4, 5]);
  events.slice(1).forEach((e, i) => assert.equal(e.prevHash, events[i].hash));
  const ev = await prisma.evidence.findUniqueOrThrow({ where: { id: result } });
  assert.equal(events[3].evidenceSha256, ev.sha256);

  const v = await verifyNow(r);
  assert.equal(v.status, "utuh");
  assert.equal(v.coveredSeq, 5);
  const page = await view(r);
  assert.equal(page.stage, "DITERUSKAN");
  assert.ok(page.events.every((e: { verified: boolean }) => e.verified));
});

test("dua perubahan tahap serentak: satu berhasil, satu ditolak, seq tidak ganda", async () => {
  const r = await newCase();
  const body = { toStage: "PEMERIKSAAN", reasonCode: "BERKAS_LENGKAP" };
  const statuses = (await Promise.all([move(r, "petugas", body), move(r, "petugas", body)])).map((x) => x.status).sort();
  assert.deepEqual(statuses, [201, 409]);
  assert.equal(await prisma.caseEvent.count({ where: { caseId: await caseId(r) } }), 2);
});

test("checkpoint gagal: tahap tetap tersimpan, peristiwa 'Belum diverifikasi', lalu bisa dicoba lagi", async () => {
  const r = await newCase();
  await move(r, "petugas", { toStage: "PEMERIKSAAN", reasonCode: "BERKAS_LENGKAP" });
  const good = process.env.CHECKPOINT_URL!;
  process.env.CHECKPOINT_URL = "postgresql://cp:cp@127.0.0.1:1/checkpoint_test"; // database checkpoint tidak terjangkau
  let res: Response;
  try {
    res = await move(r, "petugas", { toStage: "PERLU_PERBAIKAN", reasonCode: "KK_BURAM" });
  } finally {
    process.env.CHECKPOINT_URL = good;
  }
  assert.equal(res.status, 201);
  assert.equal((await res.json()).checkpoint, "gagal");
  let page = await view(r);
  assert.equal(page.stage, "PERLU_PERBAIKAN");
  assert.deepEqual(page.events.map((e: { verified: boolean }) => e.verified), [true, true, false]);

  assert.equal((await checkpointRoute.POST(post(`/api/cases/${r}/checkpoint`, "warga"), ctx(r))).status, 403);
  const retry = await checkpointRoute.POST(post(`/api/cases/${r}/checkpoint`, "petugas"), ctx(r));
  assert.deepEqual(await retry.json(), { checkpoint: "tersimpan" });
  page = await view(r);
  assert.ok(page.events.every((e: { verified: boolean }) => e.verified));
});

test("perusakan: mengubah satu peristiwa memunculkan peringatan", async () => {
  const r = await forwardedCase();
  assert.equal((await verifyNow(r)).status, "utuh");
  await tamper(`UPDATE "CaseEvent" SET "reasonCode" = 'DIUBAH' WHERE "caseId" = $1 AND seq = 2`, [await caseId(r)]);
  const v = await verifyNow(r);
  assert.equal(v.status, "rusak");
  assert.match(v.reason, /peristiwa 2/);
  assert.equal((await view(r)).events.some((e: { verified: boolean }) => e.verified), false);
});

test("perusakan: mengubah peristiwa lalu menghitung ulang semua hash tetap ketahuan lewat checkpoint", async () => {
  const r = await forwardedCase();
  const id = await caseId(r);
  const { eventHash } = await import("../lib/events");
  const events = await prisma.caseEvent.findMany({ where: { caseId: id }, orderBy: { seq: "asc" } });
  let prev = "0".repeat(64);
  for (const e of events) {
    const forged = { ...e, reasonCode: e.seq === 2 ? "DIUBAH" : e.reasonCode, prevHash: prev };
    const hash = eventHash(forged);
    await tamper(`UPDATE "CaseEvent" SET "reasonCode" = $3, "prevHash" = $4, hash = $5 WHERE "caseId" = $1 AND seq = $2`,
      [id, e.seq, forged.reasonCode, prev, hash]);
    prev = hash;
  }
  const v = await verifyNow(r);
  assert.equal(v.status, "rusak");
  assert.match(v.reason, /checkpoint/);
});

test("perusakan: menghapus ujung riwayat yang sudah dicakup checkpoint memunculkan peringatan", async () => {
  const r = await forwardedCase();
  await tamper(`DELETE FROM "CaseEvent" WHERE "caseId" = $1 AND seq = 3`, [await caseId(r)]);
  const v = await verifyNow(r);
  assert.equal(v.status, "rusak");
  assert.match(v.reason, /peristiwa 3 yang sudah diverifikasi hilang/);
});

test("riwayat rusak: checkpoint baru tidak ditulis", async () => {
  const r = await forwardedCase();
  const id = await caseId(r);
  await tamper(`UPDATE "CaseEvent" SET "reasonCode" = 'DIUBAH' WHERE "caseId" = $1 AND seq = 1`, [id]);
  const before = await asOwnerCount(id);
  const res = await move(r, "petugas", { toStage: "DITUTUP_BERALASAN", reasonCode: "DITUTUP" });
  assert.equal((await res.json()).checkpoint, "rusak");
  assert.equal(await asOwnerCount(id), before);
});

test("perusakan: checkpoint palsu (tanda tangan salah) ditolak", async () => {
  const r = await forwardedCase();
  const id = await caseId(r);
  await asOwner(process.env.CHECKPOINT_MIGRATE_URL!, "INSERT INTO checkpoint (case_id, seq, body, signature) VALUES ($1, 9, $2, $3)",
    [id, JSON.stringify(["runutera.checkpoint.v1", "x", id, 9, "0".repeat(64)]), Buffer.alloc(64).toString("base64")]);
  const v = await verifyNow(r);
  assert.equal(v.status, "rusak");
  assert.match(v.reason, /checkpoint 9 tidak sah/);
});

test("perusakan: menghapus satu kasus penuh ketahuan dari database checkpoint", async () => {
  const r = await forwardedCase();
  const id = await caseId(r);
  for (const table of ["CaseEvent", "CaseDetail", "Evidence", "VerificationResult"])
    await tamper(`DELETE FROM "${table}" WHERE "caseId" = $1`, [id]);
  assert.equal(await tamper(`DELETE FROM "Case" WHERE id = $1`, [id]), 1);
  const { missingCases } = await verifyAll();
  assert.ok(missingCases.includes(id));
});

test("antrean petugas hanya unitnya", async () => {
  const r = await newCase();
  const mine = await (await queueRoute.GET(http("/api/queue", "petugas"))).json();
  const other = await (await queueRoute.GET(http("/api/queue", "petugasLain"))).json();
  assert.ok(mine.some((c: { receipt: string }) => c.receipt === r));
  assert.ok(!other.some((c: { receipt: string }) => c.receipt === r));
  assert.equal((await queueRoute.GET(http("/api/queue", "warga"))).status, 403);
});

test("'AKTIF' hanya bila petugas mencatat bukti instansi mengonfirmasi aktif", async () => {
  const toResult = async (confirmsActive: boolean) => {
    const r = await forwardedCase();
    const res = await evidenceRoute.POST(post(`/api/cases/${r}/evidence`, "petugas",
      { kind: "hasil", reference: "Jawaban instansi", confirmsActive }), ctx(r));
    const { id } = await res.json();
    assert.equal((await move(r, "petugas", { toStage: "HASIL_TERKONFIRMASI", reasonCode: "HASIL_DITERIMA", evidenceId: id })).status, 201);
    return view(r);
  };
  const notConfirmed = await toResult(false);
  assert.equal(notConfirmed.stage, "HASIL_TERKONFIRMASI");
  assert.equal(notConfirmed.outcome, null); // HASIL_TERKONFIRMASI saja tidak cukup
  const confirmed = await toResult(true);
  assert.equal(confirmed.outcome, "AKTIF");

  // tanda konfirmasi hanya untuk bukti jenis "hasil"
  const r = await newCase();
  await move(r, "petugas", { toStage: "PEMERIKSAAN", reasonCode: "BERKAS_LENGKAP" });
  const bad = await evidenceRoute.POST(post(`/api/cases/${r}/evidence`, "petugas", { kind: "penyerahan", reference: "x", confirmsActive: true }), ctx(r));
  assert.equal(bad.status, 400);
});

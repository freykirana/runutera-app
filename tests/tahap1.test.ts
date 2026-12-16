import "./setup";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, execSync, spawnSync } from "node:child_process";
import { Client } from "pg";
import { prisma } from "../lib/prisma";
import { dashboard } from "../lib/dashboard";

after(() => prisma.$disconnect());

const psql = (db: string, sql: string) =>
  execFileSync("docker", ["compose", "exec", "-T", "db", "psql", "-U", "owner", "-d", db, "-Atc", sql]).toString().trim();
const dbName = (k: string) => new URL(process.env[k]!).pathname.slice(1);

test("pengaman tes menolak database tanpa akhiran _test", () => {
  const r = spawnSync(process.execPath, ["--import", "tsx", "tests/setup.ts"], {
    env: { ...process.env, DATABASE_URL: "postgresql://app:app@localhost:5433/runutera" },
    encoding: "utf8",
  });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /Tes diblokir/);
});

test("pengaman seed menolak database online", () => {
  const r = spawnSync(process.execPath, ["--import", "tsx", "prisma/seed.ts"], {
    env: { ...process.env, DATABASE_URL: "postgresql://app:app@db.example.com:5432/runutera" },
    encoding: "utf8",
  });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /Seed ke database online diblokir/);
});

test("db seed jalan dan bisa diulang", () => {
  for (let i = 0; i < 2; i++) execSync("npx prisma db seed", { stdio: "ignore" });
  assert.equal(psql(dbName("DATABASE_URL"), 'SELECT count(*) FROM "Holiday" WHERE "calendarVersion" = 1'), "51");
  assert.equal(psql(dbName("DATABASE_URL"), `SELECT minutes FROM "DeadlineRule" WHERE "serviceCode" = 'REAKTIVASI_PBI_JKN'`), "15");
});

test("data dasbor seed: pemeriksaan 42 jam (8), penerusan 9 jam (6), 5 aktif; kelompok kecil tersembunyi", async () => {
  const all = await dashboard("2026-11", null, null);
  assert.equal(all.activeCases, 5);
  assert.equal(all.divisor, 6);
  assert.deepEqual(all.slowestStage, { stage: "PEMERIKSAAN", avgHours: 42, observations: 8 });
  // total sama persis dengan layanan yang tampil: kelompok kecil tidak terlihat dari selisihnya
  assert.deepEqual({ ...(await dashboard("2026-11", null, "REAKTIVASI_PBI_JKN")), service: null }, all);
  const small = await dashboard("2026-11", null, "LAYANAN_CONTOH_REKAAN");
  assert.deepEqual(Object.values(small).slice(3), [null, null, null, null, null]);
  assert.equal(await prisma.case.count({ where: { serviceCode: "LAYANAN_CONTOH_REKAAN" } }), 3); // datanya memang ada
  const [forward] = await prisma.$queryRaw<{ n: number; hours: number }[]>`
    SELECT count(*)::int AS n, avg(extract(epoch FROM b."occurredAt" - a."occurredAt") / 3600)::float8 AS hours
    FROM "CaseEvent" a JOIN "CaseEvent" b ON b."caseId" = a."caseId" AND b.seq = a.seq + 1
    WHERE a.stage = 'DITERUSKAN' AND a."occurredAt" >= '2026-11-01T00:00:00+07:00' AND b."occurredAt" < '2026-12-01T00:00:00+07:00'`;
  assert.deepEqual(forward, { n: 6, hours: 9 });
});

test("berkas contoh seed: 2 PDF di bawah 200 KB, tidak tergandakan", async () => {
  const files = await prisma.fileAttachment.findMany({ where: { case: { serviceCode: "REAKTIVASI_PBI_JKN" } }, select: { size: true, mimeType: true } });
  assert.equal(files.length, 2);
  assert.ok(files.every((f) => f.size < 200 * 1024 && f.mimeType === "application/pdf"));
});

test("waktu tersimpan benar di database ber-zona Asia/Jakarta", async () => {
  const db = dbName("DATABASE_URL");
  assert.equal(psql(db, "SHOW timezone"), "Asia/Jakarta");
  const written = new Date("2026-12-08T02:00:00.123Z"); // 09.00 WIB
  const job = await prisma.aiJob.create({
    data: { module: "A03", subjectId: `uji-waktu-${Date.now()}`, inputVersion: 1, status: "antre",
      deadlineAt: written, createdAt: written, updatedAt: written },
  });
  try {
    assert.equal(Number(psql(db, `SELECT extract(epoch from "deadlineAt") FROM ai_job WHERE id='${job.id}'`)), written.getTime() / 1000);
    const read = await prisma.aiJob.findUniqueOrThrow({ where: { id: job.id } });
    assert.equal(read.deadlineAt!.getTime(), written.getTime());
  } finally {
    await prisma.aiJob.delete({ where: { id: job.id } });
  }
});

async function assertDenied(url: string, sqls: string[]) {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    for (const sql of sqls) await assert.rejects(c.query(sql), { code: "42501" }, sql);
  } finally {
    await c.end();
  }
}

test("peran app tidak bisa mengubah atau menghapus peristiwa", () =>
  assertDenied(process.env.DATABASE_URL!, [
    'UPDATE "CaseEvent" SET "reasonCode" = \'x\' WHERE false',
    'DELETE FROM "CaseEvent" WHERE false',
    'TRUNCATE "CaseEvent"',
  ]));

test("peran cp tidak bisa mengubah atau menghapus checkpoint", () =>
  assertDenied(process.env.CHECKPOINT_URL!, [
    "UPDATE checkpoint SET body = 'x' WHERE false",
    "DELETE FROM checkpoint WHERE false",
    "TRUNCATE checkpoint",
  ]));

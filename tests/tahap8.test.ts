import "./setup";
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Socket } from "node:net";
import { Client } from "pg";
import { prisma } from "../lib/prisma";
import { auth } from "../lib/auth";
import { HOLIDAYS } from "../lib/holidays";
import { maskForLlm, maskText } from "../lib/mask";
import { newReceipt } from "../lib/receipt";
import { submitCase } from "../lib/cases";
import { uploadDraft } from "../lib/files";
import { escalationContent, escalationForAi } from "../lib/escalation";
import { appendEvent, RESUBMITTED } from "../lib/events";
import { pauseDeadline, transitionCase } from "../lib/history";
import { ai, enqueue, LIMITS, runJobs, type AiModule } from "../lib/ai-runner";
import * as stubModules from "../lib/ai/stub";
import * as authRoute from "../app/api/auth/[...all]/route";
import * as casesRoute from "../app/api/cases/route";
import * as caseRoute from "../app/api/cases/[receipt]/route";
import * as filesRoute from "../app/api/cases/[receipt]/files/route";
import * as fileRoute from "../app/api/files/[id]/route";
import * as reviewRoute from "../app/api/files/[id]/review/route";
import * as grantsRoute from "../app/api/cases/[receipt]/grants/route";
import * as transitionsRoute from "../app/api/cases/[receipt]/transitions/route";
import * as resubmitRoute from "../app/api/cases/[receipt]/resubmit/route";
import * as pdfRoute from "../app/api/cases/[receipt]/pdf/route";
import * as approveRoute from "../app/api/escalations/[id]/approve/route";
import * as jobRoute from "../app/api/ai-jobs/[id]/route";
import * as decisionRoute from "../app/api/duplicates/[id]/decision/route";
import * as searchRoute from "../app/api/queue/search/route";
import * as askRoute from "../app/api/tanya-sop/route";

// Pemanggil modul AI dengan modul tiruan, lalu dengan adapter asli di dua tes terakhir. Tidak ada jaringan selain PostgreSQL lokal (dijaga di bawah).
const realFetch = globalThis.fetch;
globalThis.fetch = (url, init) => { // data: hanya memuat WASM milik pustaka PDF, tidak keluar jaringan
  assert.match(String(url), /^data:/, "tes tidak boleh memakai jaringan");
  return realFetch(url, init);
};
const connect = Socket.prototype.connect;
Socket.prototype.connect = function (this: Socket, ...args: unknown[]) {
  const flat = JSON.stringify(args);
  assert.match(flat, /localhost|127\.0\.0\.1|::1/, `koneksi keluar diblokir: ${flat}`);
  return (connect as (...a: unknown[]) => Socket).apply(this, args);
} as typeof connect;

const BASE = process.env.BETTER_AUTH_URL!;
const RUN = Date.now().toString(36);
const SERVICE = `UJI8_${RUN}`, UNIT = `UNIT8_${RUN}`;
const OTHER_SERVICE = `LAIN8_${RUN}`, OTHER_UNIT = `UNIT8B_${RUN}`;
const PASS = "kata-sandi-uji-123";
const NIK = "3374999999990001", HP = "081299990001";
const cookies: Record<string, string> = {};
const users: Record<string, { id: string; role: string }> = {};
const defaults = structuredClone(LIMITS);
const { stub } = stubModules;
const realLoad = ai.load;

const http = (who: string | null, body?: unknown) => new Request(`${BASE}/api/uji`, {
  method: body === undefined ? "GET" : "POST", body: body === undefined || body instanceof FormData ? body : JSON.stringify(body),
  headers: { origin: BASE, cookie: who ? cookies[who] : "" },
});
const ctx = (receipt: string) => ({ params: Promise.resolve({ receipt }) });
const idCtx = (id: string) => ({ params: Promise.resolve({ id }) });

const setModule = (mod: AiModule, enabled: boolean) => prisma.aiModule.update({ where: { module: mod }, data: { enabled } });
const pdfFile = (text: string = randomUUID()) => new File([`%PDF-1.4\n${text}\n%%EOF`], "kk.pdf");
async function newCase(formData: object = { nama: randomUUID() }, files = 0, serviceCode = SERVICE) {
  const fileIds = [];
  for (let i = 0; i < files; i++) fileIds.push((await uploadDraft(users.warga, pdfFile(`NIK ${NIK}`))).id);
  const res = await casesRoute.POST(http("warga", { submissionKey: randomUUID(), serviceCode, regionCode: "0000", formData, fileIds }));
  assert.equal(res.status, 201);
  const { receipt } = await res.json();
  const { id } = await prisma.case.findUniqueOrThrow({ where: { receipt } });
  return { receipt: receipt as string, id, fileIds };
}
// Terlambat sejak 1 Des 2026, tanpa menyentuh jam simulasi
async function overdueCase() {
  const { receipt } = await submitCase(users.warga, { submissionKey: randomUUID(), serviceCode: SERVICE, regionCode: "0000",
    formData: { nama: "Sari Wulandari", nik: NIK }, note: `HP ${HP}` }, new Date("2026-12-01T09:00:00+07:00"));
  await transitionCase(users.petugas, receipt, { toStage: "PEMERIKSAAN", reasonCode: `KODE_${NIK}` }, new Date("2026-12-01T09:05:00+07:00"));
  const draft = (await view("petugas", receipt)).escalations[0];
  return { receipt, draftId: draft.id as string };
}
const view = async (who: string, r: string) => (await caseRoute.GET(http(who), ctx(r))).json();
const move = async (r: string, toStage: string, reasonCode = "UJI") =>
  assert.equal((await transitionsRoute.POST(http("petugas", { toStage, reasonCode }), ctx(r))).status, 201);
const resubmit = async (r: string, body: object) => assert.equal((await resubmitRoute.POST(http("warga", body), ctx(r))).status, 201);
const jobsOf = (mod: AiModule, subjectIds: string[]) => prisma.aiJob.findMany({ where: { module: mod, subjectId: { in: subjectIds } }, orderBy: [{ inputVersion: "asc" }, { id: "asc" }] });
const run = async (mod: AiModule, subjectIds: string[]) => {
  await runJobs((await jobsOf(mod, subjectIds)).map((j) => j.id));
  return jobsOf(mod, subjectIds);
};
const copiesOf = (sourceId: string) => prisma.fileAttachment.findMany({ where: { sourceId, kind: "salinan" } });
const readJob = async (who: string | null, id: string) => jobRoute.GET(http(who), idCtx(id));
const ask = async (body: object = {}, who: string | null = "warga") => {
  const res = await askRoute.POST(http(who, { question: "Apa syaratnya?", serviceCode: SERVICE, regionCode: "0000", ...body }));
  return { status: res.status, body: await res.json() };
};
const until = async (done: () => boolean) => { for (let i = 0; !done(); i++) { assert.ok(i < 500); await new Promise((r) => setTimeout(r, 10)); } };

before(async () => {
  for (const [who, role, unit] of [["warga", "warga"], ["lain", "warga"], ["pendamping", "pendamping"], ["petugas", "petugas", UNIT], ["petugasLain", "petugas", OTHER_UNIT]]) {
    const email = `${who}-${RUN}@uji8.test`.toLowerCase();
    const { user } = await auth.api.createUser({ body: { email, name: who, password: PASS, role: role as "user" } });
    users[who] = { id: user.id, role };
    if (unit) await prisma.staffUnit.create({ data: { userId: user.id, unitCode: unit } });
    const res = await authRoute.POST(new Request(`${BASE}/api/auth/sign-in/email`, {
      method: "POST", headers: { origin: BASE, "content-type": "application/json" }, body: JSON.stringify({ email, password: PASS }) }));
    cookies[who] = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  }
  for (const [serviceCode, unitCode] of [[SERVICE, UNIT], [OTHER_SERVICE, OTHER_UNIT]])
    await prisma.sopVersion.create({ data: { serviceCode, regionCode: "0000", version: "v9", url: "https://contoh.test/sop", unitCode, requirements: ["Kartu Keluarga"] } });
  await prisma.holidayCalendar.createMany({ data: [{ version: 1, source: "uji", openMinute: 420, closeMinute: 900 }], skipDuplicates: true });
  await prisma.holiday.createMany({ skipDuplicates: true, data: Object.entries(HOLIDAYS).flatMap(([y, k]) => Object.entries(k).flatMap(([kind, ds]) =>
    ds.map((md) => ({ calendarVersion: 1, date: new Date(`${y}-${md}T00:00:00Z`), kind })))) });
  await prisma.deadlineRule.create({ data: { serviceCode: SERVICE, stage: "PEMERIKSAAN", version: "uji", minutes: 15, label: "Target internal demo", pausable: true, effectiveFrom: new Date("2026-11-01") } });
  await prisma.aiModule.createMany({ data: ["A01", "A02", "A03", "A04"].map((m) => ({ module: m })), skipDuplicates: true });
});
beforeEach(async () => {
  ai.load = async () => stubModules;
  Object.assign(stub, { mode: { A01: "sukses", A02: "sukses", A03: "sukses", A04: "sukses" }, slowMs: 400, onCall: undefined, output: {} });
  Object.assign(LIMITS, structuredClone(defaults));
  for (const mod of ["A01", "A02", "A03", "A04"] as const) await setModule(mod, true);
});
after(async () => {
  await prisma.aiModule.updateMany({ data: { enabled: false } });
  await prisma.$disconnect();
});

test("penyamaran: karakter lebar-nol sebanyak apa pun dan angka lebar-penuh tertangkap (usulan tim AI)", () => {
  const zero = "​‌‍⁠﻿­";
  for (const raw of [[...NIK].join(zero), [...HP].join("​".repeat(9)), "０８１２９９９９０００１", "０８１２​​​​​９９９９‮⁦⁩‎0001"])
    assert.equal(maskText(`WA ${raw} ya`), "WA [disamarkan] ya");
  assert.equal(maskText("Datang 12 Desember 2026, RT 02"), "Datang 12 Desember 2026, RT 02");
});

const wide = (s: string) => s.replace(/[!-~]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0)); // bentuk lebar penuh
const CUID = "cmxlp23me0004rgugn01p215q", USER_ID = "aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY", LETTERS_ID = "aBcDeFgHiJkLmNoPqRsTuVwXyZaBcDeF";
const ID_UUID = "3f2b8c1e-9d4a-4c7b-8e21-a1b2c3d4e5f6";

test("teks untuk LLM: email, nomor tanda terima, dan ID tersamar dalam berbagai penulisan", () => {
  const receipts = ["RN-MPR4-9N0P-5YE", "RN-HTAV-76NN-YHG", ...Array.from({ length: 50 }, newReceipt)];
  const raws = [
    "budi.santoso+pbi@contoh.test", "BUDI@Contoh.co.id", "budi @ contoh.test", "budi@contoh . test", "budi@contoh",
    ...receipts.flatMap((r) => [r, r.toLowerCase(), r.replaceAll("-", ""), r.replaceAll("-", " ").toLowerCase(), r.replaceAll("-", " - "),
      r.replaceAll("-", "–"), r.replaceAll("-", "‑"), r.replaceAll("-", "").split("").join(" ")]),
    "RN-MPR4-9N0P-5YF", // salah ketik: cek digit tidak cocok
    "MPR4-9N0P-5YE", "mpr4 9n0p 5ye", "mpr49n0p5ye", "nomorRN7K3M9QXT2AB",
    CUID, CUID.toUpperCase(), USER_ID, LETTERS_ID, ID_UUID, ID_UUID.toUpperCase(), ID_UUID.replaceAll("-", ""), ID_UUID.replaceAll("-", " "), "a1".repeat(32),
  ];
  for (const raw of raws)
    for (const form of [raw, wide(raw), [...raw].join("​"), [...raw].join("͏")]) // lebar nol dan karakter tak terlihat di luar \p{Cf}
      assert.equal(maskForLlm(`Cek ${form} ya`), "Cek [disamarkan] ya", JSON.stringify(form));
  assert.equal(maskForLlm(`HP ${HP}, NIK ${NIK}`), "HP [disamarkan], NIK [disamarkan]");
  for (const plain of [
    "Apa saja persyaratan pendaftaran dan pemeriksaan kepesertaan PBI JKN?", "Datang 12 Desember 2026, RT 02 RW 05, jam 08.00-14.00",
    "Apakah Permensos Nomor 3 Tahun 2026 dan SIKS-NG berlaku di 3374?", "Kami mana dan siapa yang mempertanggungjawabkannya?", "Modern kantor dinsos, intern juga?",
    "Untuk anak saya 123 hari?", "Syarat dari bayi apa?", // bentuk 4-4-3 tanpa "RN": yang pertama gagal cek digit, yang kedua lolos tetapi tanpa angka
  ]) assert.equal(maskForLlm(plain), plain);
});

test("batas waktu dan percobaan sesuai tabel README", () => {
  assert.deepEqual(Object.values(defaults).map((l) => [l.attemptMs / 1000, l.attempts, l.totalMs / 1000]), [[20, 1, 20], [60, 2, 150], [30, 2, 75], [15, 2, 45]]);
});

test("semua modul mati: tidak ada pekerjaan, modul tidak dipanggil, jalur manual utuh", async () => {
  for (const mod of ["A01", "A02", "A03", "A04"] as const) await setModule(mod, false);
  stub.onCall = () => assert.fail("modul mati tidak boleh dipanggil");
  const a = await newCase({ nama: "Kembar Mati" }, 1);
  await newCase({ nama: "Kembar Mati" });
  const o = await overdueCase();
  const page = await view("petugas", a.receipt);
  assert.deepEqual([page.aiJobs, page.duplicates], [[], []]);
  assert.equal(await prisma.aiJob.count({ where: { subjectId: { in: [a.id, a.fileIds[0], o.draftId] } } }), 0);
  assert.equal((await pdfRoute.GET(http("petugas"), ctx(o.receipt))).status, 200);
  assert.match((await escalationContent(users.petugas, o.receipt)).followUp, /^Mohon memeriksa penyebab/);
  const found = await (await searchRoute.POST(http("petugas", { query: "kembar mati" }))).json();
  assert.equal(found.length, 2);
  const answer = (await ask()).body;
  assert.deepEqual([answer.status, answer.answer, answer.guide.requirements], ["mati", null, ["Kartu Keluarga"]]);
});

test("sakelar dimatikan setelah antre: pekerjaan tidak dijalankan", async () => {
  const c = await newCase({}, 1);
  await setModule("A02", false);
  stub.onCall = () => assert.fail("tidak boleh dipanggil");
  assert.deepEqual((await run("A02", c.fileIds)).map((j) => [j.status, j.attempts]), [["antre", 0]]);
});

test("ai_job satu transaksi dengan kasus; kiriman serentak tidak menggandakan pekerjaan", async () => {
  const subject = randomUUID();
  await assert.rejects(prisma.$transaction(async (tx) => { assert.equal((await enqueue(tx, "A04", [subject])).length, 1); throw new Error("batal"); }), /batal/);
  assert.equal(await prisma.aiJob.count({ where: { subjectId: subject } }), 0);

  const fileIds = [(await uploadDraft(users.warga, pdfFile())).id, (await uploadDraft(users.warga, pdfFile())).id];
  const body = { submissionKey: randomUUID(), serviceCode: SERVICE, regionCode: "0000", formData: { nama: "x" }, fileIds };
  const receipts = await Promise.all([1, 2, 3, 4].map(async () => (await (await casesRoute.POST(http("warga", body))).json()).receipt));
  assert.equal(new Set(receipts).size, 1);
  const { id } = await prisma.case.findUniqueOrThrow({ where: { receipt: receipts[0] } });
  assert.equal((await jobsOf("A02", fileIds)).length, 2); // satu per berkas asli
  assert.equal((await jobsOf("A04", [id])).length, 1);
});

test("A02: salinan selalu ditahan sampai petugas menyetujui; masukannya hanya berkas dan syarat", async () => {
  const c = await newCase({ nama: "Uji", nik: NIK }, 1);
  let input: Record<string, unknown> = {};
  stub.onCall = (_, i) => { input = i as typeof input; };
  stub.output.A02 = { documentType: "Kartu Keluarga", suggestion: `NIK ${NIK} terbaca`, redacted: { bytes: Buffer.from("%PDF-1.4 aman"), mimeType: "application/pdf" } };
  const [job] = await run("A02", c.fileIds);
  assert.deepEqual(Object.keys(input).sort(), ["bytes", "mimeType", "requirements", "signal"]);
  assert.deepEqual(input.requirements, ["Kartu Keluarga"]);
  assert.deepEqual([job.status, job.attempts], ["selesai", 1]);
  assert.equal((job.result as { suggestion: string }).suggestion, "NIK [disamarkan] terbaca");
  const [copy] = await copiesOf(c.fileIds[0]);
  assert.deepEqual([copy.copyStatus, (job.result as { copyId: string }).copyId], ["ditahan", copy.id]);

  assert.equal((await grantsRoute.POST(http("warga", { email: `pendamping-${RUN}@uji8.test`, expiresAt: new Date(Date.now() + 3_600_000) }), ctx(c.receipt))).status, 201);
  const open = async (who: string) => (await fileRoute.GET(http(who), idCtx(copy.id))).status;
  assert.deepEqual([await open("warga"), await open("pendamping"), await open("petugas")], [404, 404, 200]);
  assert.equal((await reviewRoute.POST(http("petugas", { approved: true }), idCtx(copy.id))).status, 200);
  assert.equal(await open("pendamping"), 200);
  await run("A02", c.fileIds); // dijalankan lagi: tidak ada yang berubah
  assert.deepEqual((await copiesOf(c.fileIds[0])).map((x) => [x.id, x.copyStatus]), [[copy.id, "diperiksa"]]);
});

test("pekerjaan selesai tepat saat halaman petugas dibaca: salinan dan pasangannya ikut di respons yang sama", async (t) => {
  const nama = randomUUID();
  const other = await newCase({ nama });
  const c = await newCase({ nama }, 1);
  const findMany = prisma.aiJob.findMany;
  let finished = false;
  t.after(() => { prisma.aiJob.findMany = findMany; });
  prisma.aiJob.findMany = (async (args: Parameters<typeof findMany>[0]) => {
    if (!finished) { // modul selesai sesaat sebelum statusnya dibaca
      finished = true;
      await Promise.all([run("A02", c.fileIds), run("A04", [c.id])]);
    }
    return findMany(args);
  }) as unknown as typeof findMany;
  const body = await view("petugas", c.receipt);
  const job = body.aiJobs.find((j: { module: string }) => j.module === "A02");
  assert.ok(finished);
  assert.equal(job.status, "selesai");
  assert.ok(body.files.some((f: { id: string }) => f.id === job.result.copyId), "copyId harus ada di files[]");
  assert.deepEqual(body.duplicates.map((d: { receipt: string }) => d.receipt), [other.receipt]);
});

test("A02 gagal, ragu, atau keluarannya salah: tidak ada salinan, petugas tetap bisa mengunggah sendiri", async () => {
  const original = `%PDF-1.4\nNIK ${NIK}\n%%EOF`;
  const cases: [string, unknown, string, number][] = [
    ["gagal", undefined, "gagal", 2],
    ["sukses", { documentType: null, suggestion: "Tidak terbaca", redacted: null }, "selesai", 1], // fail-closed modul
    ["sukses", { documentType: null, suggestion: "x", redacted: { bytes: Buffer.from("<script>"), mimeType: "application/pdf" } }, "gagal", 2],
    ["sukses", { documentType: null, suggestion: "x", redacted: { bytes: Buffer.from("%PDF-1.4"), mimeType: "text/html" } }, "gagal", 2],
    ["sukses", { documentType: null, suggestion: "x", redacted: { bytes: Buffer.from(original), mimeType: "application/pdf" } }, "gagal", 2], // sama dengan asli
    ["sukses", "bukan objek", "gagal", 2],
  ];
  for (const [mode, output, status, attempts] of cases) {
    stub.mode.A02 = mode as "gagal";
    stub.output.A02 = output;
    const c = await newCase({}, 1);
    const [job] = await run("A02", c.fileIds);
    assert.deepEqual([job.status, job.attempts], [status, attempts], JSON.stringify(output));
    assert.equal((await copiesOf(c.fileIds[0])).length, 0);
    const f = new FormData();
    f.set("file", pdfFile()); f.set("kind", "salinan"); f.set("sourceId", c.fileIds[0]);
    assert.equal((await filesRoute.POST(http("petugas", f), ctx(c.receipt))).status, 201);
    assert.equal((await view("petugas", c.receipt)).aiJobs.find((j: { module: string }) => j.module === "A02").manualPath, "Petugas memeriksa berkas asli dan mengunggah salinan aman sendiri");
  }
});

test("A02 tidak menimpa salinan buatan petugas dan melewati berkas yang sudah diganti", async () => {
  const c = await newCase({}, 2);
  const f = new FormData();
  f.set("file", pdfFile()); f.set("kind", "salinan"); f.set("sourceId", c.fileIds[0]);
  const manual = await (await filesRoute.POST(http("petugas", f), ctx(c.receipt))).json();
  await move(c.receipt, "PEMERIKSAAN");
  await move(c.receipt, "PERLU_PERBAIKAN");
  const fresh = (await uploadDraft(users.warga, pdfFile())).id;
  await resubmit(c.receipt, { fileIds: [fresh], replacedFileIds: [c.fileIds[1]] });
  assert.equal((await jobsOf("A02", [fresh])).length, 1); // berkas baru mendapat pekerjaan sendiri
  await run("A02", [...c.fileIds, fresh]);
  assert.deepEqual((await copiesOf(c.fileIds[0])).map((x) => x.id), [manual.id]);
  assert.equal((await copiesOf(c.fileIds[1])).length, 0);
  assert.equal((await copiesOf(fresh)).length, 1);
});

test("modul lambat yang mengabaikan signal: dihentikan di batas waktu, dua percobaan, lalu timed_out", async () => {
  stub.mode.A04 = "lambat";
  LIMITS.A04 = { attemptMs: 60, attempts: 2, totalMs: 10_000 };
  let calls = 0;
  stub.onCall = () => { calls++; };
  const c = await newCase();
  const start = Date.now();
  const [job] = await run("A04", [c.id]);
  assert.deepEqual([job.status, job.attempts, job.error, calls], ["timed_out", 2, "waktu_habis", 2]);
  assert.ok(Date.now() - start < stub.slowMs);
  const seen = await (await readJob("petugas", job.id)).json();
  assert.deepEqual([seen.status, seen.willRetry, seen.result], ["timed_out", false, null]);

  // batas total menang atas jatah percobaan
  LIMITS.A04 = { attemptMs: 60, attempts: 99, totalMs: 200 };
  const [second] = await run("A04", [(await newCase()).id]);
  assert.equal(second.status, "timed_out");
  assert.ok(second.attempts < 6);
});

test("server mati di tengah jalan: timed_out saat dibaca, lalu dijalankan lagi sekali", async () => {
  const c = await newCase();
  const [queued] = await jobsOf("A04", [c.id]);
  await prisma.aiJob.update({ where: { id: queued.id }, data: { status: "berjalan", attempts: 1, deadlineAt: new Date(Date.now() - 1) } });
  const seen = await (await readJob("petugas", queued.id)).json();
  assert.deepEqual([seen.status, seen.willRetry], ["timed_out", true]);
  let calls = 0;
  stub.onCall = () => { calls++; };
  await Promise.all([1, 2, 3, 4].map(() => runJobs([queued.id]))); // beberapa pembaca serentak
  const [done] = await jobsOf("A04", [c.id]);
  assert.deepEqual([done.status, done.attempts, calls], ["selesai", 2, 1]);

  // tidak pernah sempat dijalankan dan batas totalnya lewat
  const late = await newCase();
  await prisma.aiJob.updateMany({ where: { subjectId: late.id }, data: { createdAt: new Date(Date.now() - 60_000) } });
  const [old] = (await view("petugas", late.receipt)).aiJobs;
  assert.deepEqual([old.status, old.willRetry], ["timed_out", false]);
});

test("hasil percobaan lama yang terlambat tidak menimpa percobaan baru", async () => {
  const c = await newCase({}, 1);
  const [job] = await jobsOf("A02", c.fileIds);
  const output = (text: string) => ({ documentType: text, suggestion: text, redacted: { bytes: Buffer.from(`%PDF-1.4 ${text}`), mimeType: "application/pdf" } });
  let started = false;
  stub.onCall = () => { started = true; };
  stub.mode.A02 = "lambat";
  stub.output.A02 = output("lama");
  const first = runJobs([job.id]); // pelaksana pertama, masih merasa punya waktu
  await until(() => started);
  await prisma.aiJob.update({ where: { id: job.id }, data: { deadlineAt: new Date(Date.now() - 1) } }); // jam server lain sudah lewat batas
  assert.equal((await (await readJob("petugas", job.id)).json()).status, "timed_out");
  // percobaan kedua selesai lebih dulu, baru hasil lama datang
  stub.mode.A02 = "sukses";
  stub.output.A02 = output("baru");
  await runJobs([job.id]);
  await first;
  const [done] = await jobsOf("A02", c.fileIds);
  assert.deepEqual([done.status, done.attempts, (done.result as { documentType: string }).documentType], ["selesai", 2, "baru"]);
  assert.equal((await copiesOf(c.fileIds[0])).length, 1);
});

test("A03: hanya peristiwa terverifikasi tanpa ID pelaku dan resi; resi dicetak backend", async () => {
  const { receipt, draftId } = await overdueCase();
  let input: { events: object[]; signal?: unknown } = { events: [] };
  stub.onCall = (_, i) => { input = i as typeof input; };
  stub.output.A03 = { followUp: `Mohon ditindaklanjuti. HP ${HP}` };
  const [job] = await run("A03", [draftId]);
  assert.equal(job.status, "selesai");
  const { signal, ...sent } = input;
  assert.ok(signal instanceof AbortSignal);
  assert.deepEqual(Object.keys(sent).sort(), ["deadlineLabel", "deadlineStartedAt", "destination", "events", "overdueMinutes", "regionCode", "serviceCode", "stage", "targetMinutes", "unitCode"]);
  for (const e of sent.events) assert.deepEqual(Object.keys(e).sort(), ["actorRole", "destinationCode", "occurredAt", "reasonCode", "stage"]);
  const raw = JSON.stringify(sent);
  for (const secret of [receipt, users.warga.id, users.petugas.id, NIK, HP, "Sari"]) assert.ok(!raw.includes(secret), secret);
  assert.match(raw, /"reasonCode":"LAINNYA"/); // KODE_<NIK>

  const c = await escalationContent(users.petugas, receipt);
  assert.deepEqual([c.receipt, c.followUp, c.approved], [receipt, "Mohon ditindaklanjuti. HP [disamarkan]", false]); // tetap draf
  assert.equal((await pdfRoute.GET(http("petugas"), ctx(receipt))).status, 200);
});

test("A03: target dan awal tenggat dari StageDeadline; setelah kirim ulang dihitung dari BERKAS_LENGKAP", async () => {
  type Input = { targetMinutes?: number; deadlineStartedAt?: Date; serviceCode: string; regionCode: string; unitCode: string };
  const inputs: Input[] = [];
  stub.onCall = (_, i) => { inputs.push(i as Input); };
  const codes = { serviceCode: SERVICE, regionCode: "0000", unitCode: UNIT };
  const facts = ({ targetMinutes, deadlineStartedAt, serviceCode, regionCode, unitCode }: Input) => ({ targetMinutes, deadlineStartedAt, serviceCode, regionCode, unitCode });

  // pemeriksaan pertama: mulai saat tahap dimulai (09.05), bukan saat pengajuan (09.00)
  const first = await overdueCase();
  await run("A03", [first.draftId]);
  assert.deepEqual(facts(inputs[0]), { targetMinutes: 15, deadlineStartedAt: new Date("2026-12-01T09:05:00+07:00"), ...codes });

  // kirim ulang 10.00, petugas mencatat berkas lengkap 10.30. Jalur resubmitCase yang sesungguhnya diuji di alur-penuh.e2e.ts
  const on = (hhmm: string) => new Date(`2026-12-01T${hhmm}:00+07:00`);
  const { receipt } = await submitCase(users.warga, { submissionKey: randomUUID(), serviceCode: SERVICE, regionCode: "0000", formData: { nama: "x" } }, on("09:00"));
  const { id } = await prisma.case.findUniqueOrThrow({ where: { receipt } });
  await transitionCase(users.petugas, receipt, { toStage: "PEMERIKSAAN", reasonCode: "UJI" }, on("09:05"));
  await transitionCase(users.petugas, receipt, { toStage: "PERLU_PERBAIKAN", reasonCode: "UJI" }, on("09:10"));
  await prisma.$transaction((tx) => appendEvent(tx, id, { actorRole: "warga", actorId: users.warga.id, stage: "PEMERIKSAAN", reasonCode: RESUBMITTED }, on("10:00")));
  await transitionCase(users.petugas, receipt, { toStage: "PEMERIKSAAN", reasonCode: "BERKAS_LENGKAP" }, on("10:30"));
  const [draft] = (await view("petugas", receipt)).escalations;
  await run("A03", [draft.id]);
  assert.deepEqual(facts(inputs[1]), { targetMinutes: 15, deadlineStartedAt: on("10:30"), ...codes });
});

test("A03: tahap sudah berpindah sebelum modul jalan = tidak ada tenggat aktif, dikirim kosong", async () => {
  const { receipt, draftId } = await overdueCase();
  await move(receipt, "PERLU_PERBAIKAN");
  let input: Record<string, unknown> = {};
  stub.onCall = (_, i) => { input = i as typeof input; };
  await run("A03", [draftId]);
  assert.deepEqual([input.targetMinutes, input.deadlineStartedAt], [undefined, undefined]);
  assert.deepEqual([input.serviceCode, input.regionCode, input.unitCode], [SERVICE, "0000", UNIT]); // kode kasus tetap diketahui
});

test("A03: kasus yang sudah terlambat lalu dijeda tetap mengirim target dan waktu mulai", async () => {
  const { receipt, draftId } = await overdueCase();
  await pauseDeadline(users.petugas, receipt, { reasonCode: "MENUNGGU_DATA" });
  let input: Record<string, unknown> = {};
  stub.onCall = (_, i) => { input = i as typeof input; };
  await run("A03", [draftId]);
  assert.deepEqual([input.targetMinutes, input.deadlineStartedAt], [15, new Date("2026-12-01T09:05:00+07:00")]);
  assert.ok((input.overdueMinutes as number) > 0);
});

test("A03: nama orang di kode alasan atau tujuan tidak sampai ke LLM; kode yang dikenal terkirim sebagai nama", async () => {
  ai.load = realLoad;
  const serviceCode = `PUTIH8_${RUN}`;
  await prisma.sopVersion.create({ data: { serviceCode, regionCode: "0000", version: "v1", url: "https://contoh.test/sop", unitCode: UNIT, requirements: [] } });
  await prisma.deadlineRule.create({ data: { serviceCode, stage: "DITERUSKAN", version: "uji", minutes: 15, label: "Target uji", pausable: true, effectiveFrom: new Date("2026-11-01") } });
  const on = (minute: number) => new Date(Date.parse("2026-12-01T09:00:00+07:00") + minute * 60_000);
  const { receipt } = await submitCase(users.warga, { submissionKey: randomUUID(), serviceCode, regionCode: "0000", formData: { nama: "Budi Santoso" } }, on(0));
  const { id } = await prisma.case.findUniqueOrThrow({ where: { receipt } });
  // langsung ke appendEvent: API menolak huruf kecil, tetapi daftar putih tidak boleh bergantung pada itu
  const add = (minute: number, stage: "PEMERIKSAAN" | "DITERUSKAN", reasonCode: string, destinationCode?: string) =>
    prisma.$transaction((tx) => appendEvent(tx, id, { actorRole: "petugas", actorId: users.petugas.id, stage, reasonCode, destinationCode }, on(minute)));
  const names = ["BUDI_SANTOSO", "budi santoso", "BUDI7SANTOSO", "BU4DI_SAN9TOSO", "BERKAS_LENGKAP_BUDI"];
  for (const [i, name] of names.entries()) await add(i + 1, "PEMERIKSAAN", name, name);
  await add(10, "PEMERIKSAAN", "BERKAS_KURANG");
  await add(11, "PEMERIKSAAN", "DITERUSKAN_KE_INSTANSI", "BPJS_KESEHATAN");
  await add(12, "DITERUSKAN", "DITERUSKAN_KE_INSTANSI", "BUDI_SANTOSO"); // juga menjadi tujuan surat
  const [draft] = (await view("petugas", receipt)).escalations;
  await pauseDeadline(users.petugas, receipt, { reasonCode: "BUDI_SANTOSO" });

  const guard = globalThis.fetch;
  const sent: string[] = [];
  Object.assign(process.env, { AI_PROVIDER: "gemini", GEMINI_API_KEY: "kunci-palsu" });
  globalThis.fetch = async (_url, init) => { sent.push(String(init?.body)); return new Response("{}", { status: 500 }); };
  try {
    const [job] = await run("A03", [draft.id]);
    assert.equal(job.status, "selesai");
  } finally {
    globalThis.fetch = guard;
    process.env.AI_PROVIDER = "none";
    delete process.env.GEMINI_API_KEY;
  }
  assert.equal(sent.length, 1);
  for (const text of [sent[0], (await escalationContent(users.petugas, receipt)).followUp])
    assert.doesNotMatch(text, /budi|santoso|bu4di|san9toso/i);
  // daftar putih diperiksa di masukan modul (milik backend), bukan di kalimatnya (milik tim AI)
  const input = await escalationForAi(draft.id);
  assert.deepEqual(input.events.map((e) => [e.reasonCode, e.destinationCode]), [
    ["DITERIMA_APLIKASI", null], ...names.map(() => ["LAINNYA", "LAINNYA"]), ["BERKAS_KURANG", null], ["DITERUSKAN_KE_INSTANSI", "BPJS_KESEHATAN"],
    ["DITERUSKAN_KE_INSTANSI", "LAINNYA"], ["TENGGAT_TERLAMPAUI", null], ["JEDA_LAINNYA", null]]);
  assert.equal(input.destination, "LAINNYA");
  assert.equal(sent[0].match(/- #\d+ \|/g)?.length, input.events.length); // tidak ada peristiwa yang hilang di payload
  for (const known of ["Pengajuan diterima di aplikasi", "Petugas meminta perbaikan", "untuk tindak lanjut (BPJS_KESEHATAN)", "Tenggat waktu (SLA) tahap aktif terlampaui"])
    assert.ok(sent[0].includes(known), known);
});

test("A03 gagal, keluarannya kosong, atau riwayat rusak: templat tetap dipakai", async () => {
  for (const [mode, output] of [["gagal", undefined], ["sukses", { followUp: " " }], ["sukses", { followUp: "x".repeat(2_001) }]] as const) {
    stub.mode.A03 = mode;
    stub.output.A03 = output;
    const { receipt, draftId } = await overdueCase();
    const [job] = await run("A03", [draftId]);
    assert.deepEqual([job.status, job.attempts], ["gagal", 2]);
    assert.match((await escalationContent(users.petugas, receipt)).followUp, /^Mohon memeriksa penyebab/);
    assert.equal((await pdfRoute.GET(http("petugas"), ctx(receipt))).status, 200);
  }
  const { receipt, draftId } = await overdueCase();
  const c = new Client({ connectionString: process.env.MIGRATE_URL }); // setup.ts memastikan _test
  await c.connect();
  await c.query(`UPDATE "CaseEvent" SET "reasonCode" = 'DIUBAH' WHERE seq = 2 AND "caseId" = (SELECT id FROM "Case" WHERE receipt = $1)`, [receipt]);
  await c.end();
  stub.onCall = () => assert.fail("riwayat rusak tidak boleh sampai ke modul");
  assert.deepEqual((await run("A03", [draftId])).map((j) => [j.status, j.error]), [["gagal", "riwayat_rusak"]]);
});

test("A03 yang datang setelah petugas menyetujui tidak mengubah draf", async () => {
  const { receipt, draftId } = await overdueCase();
  assert.equal((await approveRoute.POST(http("petugas", { content: "Teks petugas" }), idCtx(draftId))).status, 200);
  const [job] = await run("A03", [draftId]);
  assert.equal((job.result as { applied: boolean }).applied, false);
  assert.equal((await escalationContent(users.petugas, receipt)).followUp, "Teks petugas");
});

test("A04: satu pasang kandidat di unit yang sama; keputusan petugas tidak mengubah kedua kasus", async () => {
  const nama = `Budi ${RUN}`;
  const a = await newCase({ nama, nik: NIK });
  const foreign = await newCase({ nama }, 0, OTHER_SERVICE); // unit lain
  const b = await newCase({ nama, nik: NIK });
  let input = { candidates: [] as { caseId: string }[] };
  stub.onCall = (_, i) => { input = i as typeof input; };
  await Promise.all([run("A04", [a.id]), run("A04", [b.id])]); // dua arah sekaligus
  assert.ok(!input.candidates.some((c) => c.caseId === foreign.id));
  assert.equal(await prisma.duplicatePair.count({ where: { OR: [{ caseAId: a.id }, { caseBId: a.id }] } }), 1);
  const [pair] = (await view("petugas", a.receipt)).duplicates;
  assert.deepEqual([pair.receipt, pair.decision], [b.receipt, null]);
  assert.equal((await view("petugas", b.receipt)).duplicates[0].receipt, a.receipt);

  const decide = async (who: string | null, body: object) => (await decisionRoute.POST(http(who, body), idCtx(pair.id))).status;
  assert.deepEqual([await decide(null, {}), await decide("warga", { decision: "berbeda" }), await decide("petugasLain", { decision: "berbeda" }), await decide("petugas", { decision: "mungkin" })], [401, 403, 404, 400]);
  assert.equal((await decisionRoute.POST(http("petugas", { decision: "berkaitan" }), idCtx(randomUUID()))).status, 404);
  const events = (await view("petugas", a.receipt)).events.length;
  assert.equal(await decide("petugas", { decision: "berkaitan" }), 200);
  assert.equal(await decide("petugas", { decision: "berbeda" }), 200); // boleh dikoreksi
  for (const c of [a, b]) {
    const own = await view("warga", c.receipt);
    assert.equal(own.stage, "DIAJUKAN");
    assert.ok(!("duplicates" in own) && !("aiJobs" in own)); // saran tidak sampai ke pemohon
  }
  assert.equal((await view("petugas", a.receipt)).events.length, events);

  // isian berubah: versi masukan baru, keputusan lama tetap; catatan saja tidak memicu pekerjaan
  await move(a.receipt, "PEMERIKSAAN");
  await move(a.receipt, "PERLU_PERBAIKAN");
  await resubmit(a.receipt, { formData: { alamat: "baru" } });
  await move(a.receipt, "PERLU_PERBAIKAN");
  await resubmit(a.receipt, { note: "catatan saja" });
  assert.deepEqual((await run("A04", [a.id])).map((j) => [j.inputVersion, j.status]), [[1, "selesai"], [2, "selesai"]]);
  assert.deepEqual((await view("petugas", a.receipt)).duplicates.map((d: { decision: string }) => d.decision), ["berbeda"]);
});

test("A04: kasus yang tidak dikirim sebagai kandidat ditolak; alasan disamarkan", async () => {
  const foreign = await newCase({ nama: "asing" }, 0, OTHER_SERVICE);
  const a = await newCase();
  stub.output.A04 = [{ caseId: foreign.id, reason: "sama" }];
  assert.deepEqual((await run("A04", [a.id])).map((j) => [j.status, j.error]), [["gagal", "keluaran_modul_tidak_valid"]]);
  const b = await newCase();
  stub.output.A04 = [{ caseId: a.id, reason: `NIK ${NIK} sama` }];
  await run("A04", [b.id]);
  assert.equal((await view("petugas", b.receipt)).duplicates[0].reason, "NIK [disamarkan] sama");
});

test("status ai_job: hanya petugas unit kasus, untuk ketiga jenis subjek", async () => {
  const c = await newCase({}, 1);
  const o = await overdueCase();
  const jobs = [...await jobsOf("A02", c.fileIds), ...await jobsOf("A03", [o.draftId]), ...await jobsOf("A04", [c.id])];
  assert.equal(jobs.length, 3);
  for (const j of jobs) {
    const got = await Promise.all([null, "warga", "lain", "pendamping", "petugasLain", "petugas"].map(async (w) => (await readJob(w, j.id)).status));
    assert.deepEqual(got, [401, 403, 403, 403, 404, 200], j.module);
  }
  assert.equal((await readJob("petugas", randomUUID())).status, 404);
  const body = await (await readJob("petugas", jobs[0].id)).json();
  assert.deepEqual(Object.keys(body), ["id", "module", "subjectId", "status", "willRetry", "result", "manualPath"]);
});

test("galat modul yang memuat data pribadi tidak tersimpan", async () => {
  const c = await newCase({}, 1);
  stub.onCall = () => { throw new Error(`gagal membaca NIK ${NIK}`); };
  const [job] = await run("A02", c.fileIds);
  assert.deepEqual([job.status, job.error], ["gagal", "modul_gagal"]);
});

test("pencarian manual: resi, nama, NIK, atau HP dengan format bebas; hanya unit sendiri", async () => {
  const c = await newCase({ nama: `Sari Cari ${RUN}`, noHp: "0812-7777-0009", kontak: { nik: 3374888888880009 } });
  const find = async (query: unknown, who = "petugas") => {
    const res = await searchRoute.POST(http(who, { query }));
    return res.status === 200 ? (await res.json()).map((x: { receipt: string }) => x.receipt) : res.status;
  };
  for (const q of [c.receipt.toLowerCase(), `sari cari ${RUN}`, "081277770009", "0812 7777 0009", "3374888888880009"]) assert.deepEqual(await find(q), [c.receipt], q);
  assert.deepEqual(await find("081277770009", "petugasLain"), []);
  assert.equal(await find("081277770009", "warga"), 403);
  assert.deepEqual([await find("a-"), await find(null)], [400, 400]);
  assert.doesNotMatch(await (await searchRoute.POST(http("petugas", { query: "081277770009" }))).text(), /7777|8888/);
});

test("TanyaSOP: pertanyaan disamarkan, jawaban wajib bersumber, panduan selalu ikut", async () => {
  let input: Record<string, unknown> = {};
  stub.onCall = (_, i) => { input = i as typeof input; };
  const ok = (await ask({ question: `NIK saya ${NIK}, apa syaratnya?` })).body;
  assert.deepEqual([ok.status, ok.sources.length, ok.guide.url], ["selesai", 1, "https://contoh.test/sop"]);
  assert.ok(ok.answer);
  const { signal, ...sent } = input;
  assert.ok(signal instanceof AbortSignal);
  assert.deepEqual(sent, { question: "NIK saya [disamarkan], apa syaratnya?", serviceCode: SERVICE, regionCode: "0000", sopVersion: "v9" });

  // jawaban tanpa sumber sah tidak ditampilkan; tautan non-https dibuang
  stub.output.A01 = { answer: "Pasti aktif besok", sources: [{ title: "x", url: "javascript:alert(1)", section: "" }], reason: null, channels: [{ nama: "WA", keterangan: "x", tautan: "javascript:1" }] };
  const bad = (await ask()).body;
  assert.deepEqual([bad.answer, bad.sources, bad.channels], [null, [], [{ nama: "WA", keterangan: "x" }]]);
  assert.match(bad.reason, /Konfirmasi/);

  stub.output = {};
  stub.mode.A01 = "gagal";
  assert.deepEqual([(await ask()).body.status, (await ask()).body.guide.sopVersion], ["gagal", "v9"]);
  stub.mode.A01 = "lambat";
  LIMITS.A01.attemptMs = 50;
  assert.equal((await ask()).body.status, "timed_out");
  stub.onCall = () => assert.fail("di luar cakupan tidak boleh sampai ke modul");
  assert.deepEqual((await ask({ regionCode: "9999" })).body.guide, { manual: true });
  assert.deepEqual([(await ask({}, null)).status, (await ask({ question: "" })).status, (await ask({ question: "x".repeat(501) })).status], [401, 400, 400]);
});

// Adapter asli. Layanan dan versinya harus cocok dengan korpus data/sop/ milik tim AI.
const REAL = { serviceCode: "REAKTIVASI_PBI_JKN", regionCode: "3374" };
const textPdf = (...lines: string[]) => {
  const stream = `BT /F1 14 Tf 60 780 Td 22 TL ${lines.map((l) => `(${l}) Tj T*`).join(" ")} ET`;
  return new File([`%PDF-1.4\n1 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n%%EOF\n`], "kk.pdf");
};
// Menjalankan keempat modul asli atas satu kasus berisi NIK dan HP
async function runRealModules() {
  ai.load = realLoad;
  await prisma.sopVersion.createMany({ skipDuplicates: true, data: [{ ...REAL, version: "2026-1", url: "https://contoh.test/sop", unitCode: UNIT, requirements: ["Kartu Keluarga"] }] });
  const form = { nama: `Sari ${randomUUID()}`, nik: NIK, noHp: HP };
  const twin = await newCase(form);
  const fileIds = [(await uploadDraft(users.warga, textPdf("KARTU KELUARGA", `NIK: ${NIK}`, `HP: ${HP}`))).id];
  const { receipt } = await submitCase(users.warga, { submissionKey: randomUUID(), serviceCode: SERVICE, regionCode: "0000", formData: form, fileIds });
  const { id } = await prisma.case.findUniqueOrThrow({ where: { receipt } });
  const late = await overdueCase();
  const jobs = [...await run("A02", fileIds), ...await run("A04", [id]), ...await run("A03", [late.draftId])];
  assert.deepEqual(jobs.map((j) => [j.module, j.status, j.error]), [["A02", "selesai", null], ["A04", "selesai", null], ["A03", "selesai", null]]);
  const answer = (await ask({ ...REAL, question: `NIK saya ${NIK} dan HP ${HP}, apa saja syaratnya?` })).body;
  return { twin, receipt, fileId: fileIds[0], late, answer };
}

test("A01 dan A03 dengan kunci palsu: email, resi, ID, NIK, dan HP tidak ada di payload yang dikirim ke LLM", async () => {
  const guard = globalThis.fetch;
  const sent: string[] = [];
  const late = await overdueCase();
  const { id: ruleId, label } = await prisma.deadlineRule.findFirstOrThrow({ where: { deadlines: { some: { draft: { id: late.draftId } } } } });
  const { id: caseId } = await prisma.case.findUniqueOrThrow({ where: { receipt: late.receipt } });
  const secrets = ["budi@contoh.test", late.receipt, late.receipt.toLowerCase().replaceAll("-", " "), caseId, users.warga.id, ID_UUID, NIK, HP];
  Object.assign(process.env, { AI_PROVIDER: "gemini", GEMINI_API_KEY: "kunci-palsu" });
  try {
    await prisma.sopVersion.createMany({ skipDuplicates: true, data: [{ ...REAL, version: "2026-1", url: "https://contoh.test/sop", unitCode: UNIT, requirements: ["Kartu Keluarga"] }] });
    ai.load = realLoad;
    globalThis.fetch = async (url, init) => {
      if (String(url).startsWith("data:")) return guard(url, init);
      sent.push(String(init?.body));
      return new Response("{}", { status: 500 });
    };
    for (const form of [(s: string) => s, wide])
      for (const secret of secrets) {
        const { status } = (await ask({ ...REAL, question: `Data saya ${form(secret)}. Apa saja syarat reaktivasi?` })).body;
        assert.equal(status, "selesai");
      }
    await prisma.deadlineRule.update({ where: { id: ruleId }, data: { label: `Target ${secrets.join(" dan ")}` } });
    assert.equal((await run("A03", [late.draftId]))[0].status, "selesai");
  } finally {
    globalThis.fetch = guard;
    process.env.AI_PROVIDER = "none";
    delete process.env.GEMINI_API_KEY;
    await prisma.deadlineRule.update({ where: { id: ruleId }, data: { label } });
  }
  assert.equal(sent.length, secrets.length * 2 + 1); // 0 panggilan = lolos palsu
  assert.match(sent.at(-1)!, /fakta_terverifikasi/);
  for (const [i, body] of sent.entries()) {
    if (i < sent.length - 1) assert.match(body, /Data saya \[disamarkan\][\s\S]*syarat reaktivasi/);
    for (const secret of secrets)
      for (const raw of [secret, wide(secret)]) assert.ok(!body.toLowerCase().includes(raw.toLowerCase()), raw);
  }
});

test("adapter asli tanpa kunci API: keempat modul tetap memberi hasil tanpa jaringan", async () => {
  const r = await runRealModules(); // penjaga fetch dan soket di atas menggagalkan panggilan apa pun
  assert.equal(r.answer.status, "selesai");
  assert.ok(r.answer.answer && r.answer.sources.length);
  const uncertain = (await ask({ ...REAL, question: "Pasti aktif besok?" })).body;
  assert.equal(uncertain.answer, null);
  assert.ok(uncertain.reason);

  const [copy] = await prisma.fileAttachment.findMany({ where: { sourceId: r.fileId }, include: { data: true } });
  assert.equal(copy.copyStatus, "ditahan");
  const bytes = Buffer.from(copy.data!.bytes).toString("latin1");
  assert.match(bytes, /KARTU KELUARGA/);
  for (const secret of [NIK, HP]) assert.ok(!bytes.includes(secret));

  const page = await view("petugas", r.receipt);
  const pair = page.duplicates.find((d: { receipt: string }) => d.receipt === r.twin.receipt);
  assert.ok(pair);
  assert.doesNotMatch(pair.reason, /\d{9}/);

  const draft = await escalationContent(users.petugas, r.late.receipt);
  assert.match(draft.followUp, /Pemeriksaan/);
  assert.doesNotMatch(draft.followUp, /disamarkan/i); // tanggal di teks tidak ikut tersamar
  assert.equal((await pdfRoute.GET(http("petugas"), ctx(r.late.receipt))).status, 200);
});

test("adapter asli dengan kunci API: hanya A01 dan A03 memanggil LLM, dengan teks tersamar; LLM gagal = fallback", async () => {
  const guard = globalThis.fetch;
  const sent: string[] = [];
  let status = 200;
  Object.assign(process.env, { AI_PROVIDER: "gemini", GEMINI_API_KEY: "kunci-palsu" });
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith("data:")) return guard(url, init);
    assert.match(String(url), /^https:\/\/generativelanguage\.googleapis\.com\//);
    const body = String(init?.body);
    sent.push(body);
    const reply = body.includes("fakta_terverifikasi") ? { ringkasanNarasi: "Narasi LLM.", permintaanTindakLanjut: "Mohon diperiksa." } : { cukup: true, jawaban: "Jawaban LLM", chunkIds: [] };
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(reply) }] } }] }, { status });
  };
  try {
    const r = await runRealModules();
    assert.equal(sent.length, 2); // satu A03, satu A01; A02 dan A04 tidak pernah
    assert.match(sent[0], /fakta_terverifikasi/);
    assert.match(sent[1], /apa saja syaratnya/);
    assert.equal((await escalationContent(users.petugas, r.late.receipt)).followUp, "Narasi LLM. Mohon diperiksa.");
    assert.equal(r.answer.answer, "Jawaban LLM");

    status = 500;
    const failed = await runRealModules();
    assert.equal(sent.length, 4);
    assert.ok(failed.answer.answer && failed.answer.answer !== "Jawaban LLM");
    assert.match((await escalationContent(users.petugas, failed.late.receipt)).followUp, /Pemeriksaan/);

    for (const body of sent)
      for (const secret of [NIK, HP, "Sari", "Wulandari", users.warga.id, users.petugas.id, r.late.receipt, failed.late.receipt, r.receipt, failed.receipt]) assert.ok(!body.includes(secret), secret);
  } finally {
    globalThis.fetch = guard;
    process.env.AI_PROVIDER = "none";
    delete process.env.GEMINI_API_KEY;
  }
});

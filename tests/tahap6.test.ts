import "./setup";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { prisma } from "../lib/prisma";
import { auth } from "../lib/auth";
import { HOLIDAYS } from "../lib/holidays";
import { maskText } from "../lib/mask";
import { submitCase } from "../lib/cases";
import { uploadDraft, uploadForCase } from "../lib/files";
import { transitionCase, verifyCase } from "../lib/history";
import { escalationContent } from "../lib/escalation";
import * as authRoute from "../app/api/auth/[...all]/route";
import * as casesRoute from "../app/api/cases/route";
import * as caseRoute from "../app/api/cases/[receipt]/route";
import * as transitionsRoute from "../app/api/cases/[receipt]/transitions/route";
import * as evidenceRoute from "../app/api/cases/[receipt]/evidence/route";
import * as grantsRoute from "../app/api/cases/[receipt]/grants/route";
import * as grantRoute from "../app/api/cases/[receipt]/grants/[grantId]/route";
import * as resubmitRoute from "../app/api/cases/[receipt]/resubmit/route";
import * as caseFilesRoute from "../app/api/cases/[receipt]/files/route";
import * as pdfRoute from "../app/api/cases/[receipt]/pdf/route";
import * as filesRoute from "../app/api/files/route";
import * as fileRoute from "../app/api/files/[id]/route";
import * as reviewRoute from "../app/api/files/[id]/review/route";
import * as approveRoute from "../app/api/escalations/[id]/approve/route";
import * as sentRoute from "../app/api/escalations/[id]/sent/route";
import * as queueRoute from "../app/api/queue/route";

// Berkas, kirim ulang, PDF, eskalasi. Dasbor ada di dasbor.test.ts.
const BASE = process.env.BETTER_AUTH_URL!;
const RUN = Date.now().toString(36);
const PASS = "kata-sandi-uji-123";
const SERVICE = `UJI6_${RUN}`; // PEMERIKSAAN bertenggat 15 menit
const UNIT = `UNIT6_${RUN}`;
const cookies: Record<string, string> = {};
const users: Record<string, { id: string; role: string }> = {};

const http = (path: string, who: string | null, init: RequestInit = {}) =>
  new Request(BASE + path, { ...init, headers: { origin: BASE, cookie: who ? cookies[who] : "", ...(init.body instanceof FormData ? {} : { "content-type": "application/json" }) } });
const post = (path: string, who: string | null, body: unknown = {}) => http(path, who, { method: "POST", body: JSON.stringify(body) });
const ctx = (receipt: string) => ({ params: Promise.resolve({ receipt }) });
const idCtx = (id: string) => ({ params: Promise.resolve({ id }) });

const pdfBytes = (text: string) => Buffer.from(`%PDF-1.4\n${text}\n%%EOF`);
const form = (bytes: Uint8Array, name: string, extra: Record<string, string> = {}) => {
  const f = new FormData();
  f.set("file", new File([new Uint8Array(bytes)], name));
  for (const [k, v] of Object.entries(extra)) f.set(k, v);
  return f;
};
const upload = (who: string | null, bytes: Uint8Array, name: string) =>
  filesRoute.POST(http("/api/files", who, { method: "POST", body: form(bytes, name) }));
const draft = async (who: string, text: string = randomUUID(), name = "kk.pdf") => {
  const res = await upload(who, pdfBytes(text), name);
  assert.equal(res.status, 201);
  return (await res.json()).id as string;
};
const uploadToCase = (who: string, r: string, text: string, extra: Record<string, string>) =>
  caseFilesRoute.POST(http(`/api/cases/${r}/files`, who, { method: "POST", body: form(pdfBytes(text), "salinan.pdf", extra) }), ctx(r));
const openFile = (who: string | null, id: string) => fileRoute.GET(http(`/api/files/${id}`, who), idCtx(id));
const statuses = async (id: string) =>
  Object.fromEntries(await Promise.all(["warga", "pendamping", "petugas", "lain", "petugasLain"].map(async (w) => [w, (await openFile(w, id)).status])));
const review = (who: string, id: string, approved: boolean) => reviewRoute.POST(post(`/api/files/${id}/review`, who, { approved }), idCtx(id));
const submit = (body: object) => casesRoute.POST(post("/api/cases", "warga", { submissionKey: randomUUID(), serviceCode: SERVICE, regionCode: "0000", formData: { nama: "Uji" }, ...body }));
const newCase = async (body: object = {}) => {
  const res = await submit(body);
  assert.equal(res.status, 201);
  return (await res.json()).receipt as string;
};
const view = async (who: string, r: string) => (await caseRoute.GET(http(`/api/cases/${r}`, who), ctx(r))).json();
const move = async (r: string, toStage: string) =>
  assert.equal((await transitionsRoute.POST(post(`/api/cases/${r}/transitions`, "petugas", { toStage, reasonCode: "UJI_PINDAH" }), ctx(r))).status, 201);
const resubmit = (who: string | null, r: string, body: object) => resubmitRoute.POST(post(`/api/cases/${r}/resubmit`, who, body), ctx(r));
const grant = async (r: string) => {
  const res = await grantsRoute.POST(post(`/api/cases/${r}/grants`, "warga", { email: `pendamping-${RUN}@uji6.test`, expiresAt: new Date(Date.now() + 3_600_000) }), ctx(r));
  assert.equal(res.status, 201);
  return (await res.json()).grantId as string;
};
const revoke = (r: string, grantId: string) =>
  grantRoute.DELETE(http(`/api/cases/${r}/grants/${grantId}`, "warga", { method: "DELETE" }), { params: Promise.resolve({ receipt: r, grantId }) });
const pdf = (who: string | null, r: string) => pdfRoute.GET(http(`/api/cases/${r}/pdf`, who), ctx(r));

// Kasus yang sudah lewat tenggat: dimulai 1 Des 2026 lewat parameter waktu, tanpa menyentuh jam simulasi
async function overdueCase() {
  const { receipt } = await submitCase(users.warga, { submissionKey: randomUUID(), serviceCode: SERVICE, regionCode: "0000",
    formData: { nama: "Sari Wulandari", nik: "3374999999990001" }, note: "Catatan rahasia 081299990001" }, new Date("2026-12-01T09:00:00+07:00"));
  await transitionCase(users.petugas, receipt, { toStage: "PEMERIKSAAN", reasonCode: "BERKAS_LENGKAP" }, new Date("2026-12-01T09:05:00+07:00"));
  return receipt;
}
async function tamper(sql: string, params: unknown[]) {
  const c = new Client({ connectionString: process.env.MIGRATE_URL }); // setup.ts memastikan _test
  await c.connect();
  try {
    assert.equal((await c.query(sql, params)).rowCount, 1);
  } finally {
    await c.end();
  }
}

before(async () => {
  for (const [who, role, unit] of [["warga", "warga"], ["lain", "warga"], ["pendamping", "pendamping"], ["petugas", "petugas", UNIT], ["petugasLain", "petugas", "UNIT_LAIN"]]) {
    const email = `${who}-${RUN}@uji6.test`.toLowerCase();
    const { user } = await auth.api.createUser({ body: { email, name: who, password: PASS, role: role as "user" } });
    users[who] = { id: user.id, role };
    if (unit) await prisma.staffUnit.create({ data: { userId: user.id, unitCode: unit } });
    const res = await authRoute.POST(post("/api/auth/sign-in/email", null, { email, password: PASS }));
    cookies[who] = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  }
  await prisma.holidayCalendar.createMany({ data: [{ version: 1, source: "uji", openMinute: 420, closeMinute: 900 }], skipDuplicates: true });
  await prisma.holiday.createMany({
    skipDuplicates: true,
    data: Object.entries(HOLIDAYS).flatMap(([y, k]) => Object.entries(k).flatMap(([kind, ds]) =>
      ds.map((md) => ({ calendarVersion: 1, date: new Date(`${y}-${md}T00:00:00Z`), kind })))),
  });
  await prisma.sopVersion.create({ data: { serviceCode: SERVICE, regionCode: "0000", version: "1", url: "https://contoh.test", unitCode: UNIT, requirements: [] } });
  await prisma.deadlineRule.create({ data: { serviceCode: SERVICE, stage: "PEMERIKSAAN", version: "uji", minutes: 15, label: "Target internal demo", effectiveFrom: new Date("2026-11-01") } });
});
after(() => prisma.$disconnect());

test("penyamaran NIK dan nomor HP di teks bebas", () => {
  for (const raw of ["3374999999990001", "3374 9999 9999 0001", "0812-9999-0001", "+62 812 9999 0001", "(0812) 9999 0001", "0812​9999​0001",
    "0.8.1.2.9.9.9.9.0.0.0.1", "٠٨١٢٩٩٩٩٠٠٠١", "0812\n9999\n0001"])
    assert.doesNotMatch(maskText(`Hubungi ${raw} ya`), /\p{Nd}/u, raw);
  const plain = "RT 02 RW 05, datang 12 Desember 2026 pukul 09.00";
  assert.equal(maskText(plain), plain);
});

test("unggah: jenis dicek dari isi, ukuran dan peran dibatasi", async () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
  const jpg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1]);
  assert.equal((await (await upload("warga", png, "a.PNG")).json()).mimeType, "image/png");
  assert.equal((await (await upload("warga", jpg, "a.jpeg")).json()).mimeType, "image/jpeg");
  assert.equal((await upload("warga", Buffer.from("MZ bukan pdf"), "kk.pdf")).status, 415);
  assert.equal((await upload("warga", Buffer.from("<html><script>"), "kk.png")).status, 415);
  assert.equal((await upload("warga", png, "kk.pdf")).status, 415); // isi PNG, ekstensi PDF
  assert.equal((await upload("warga", pdfBytes("x"), "kk.exe")).status, 415);
  const limit = 4 * 1024 * 1024;
  assert.equal((await upload("warga", Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(limit - 4)]), "besar.pdf")).status, 413); // lebih 1 byte
  assert.equal((await upload("warga", Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(limit - 5)]), "pas.pdf")).status, 201);
  assert.equal((await upload("petugas", pdfBytes("x"), "a.pdf")).status, 403);
  assert.equal((await upload(null, pdfBytes("x"), "a.pdf")).status, 401);
  assert.equal((await filesRoute.POST(post("/api/files", "warga", {}))).status, 400);
  await assert.rejects(uploadDraft(users.warga, new File([pdfBytes("x")], "a.pdf"), 10), { status: 507, code: "penyimpanan_penuh" });
  await prisma.fileAttachment.deleteMany({ where: { caseId: null, uploadedById: users.warga.id } });
});

test("batas total: unggahan serentak dari warga, pendamping, dan petugas tidak melewatinya", async () => {
  const r = await newCase();
  const MB = 1024 * 1024;
  const total = async () => (await prisma.fileAttachment.aggregate({ _sum: { size: true } }))._sum.size ?? 0;
  const max = await total() + 2.5 * MB; // cukup untuk dua berkas 1 MB; tes lain hanya menambah beberapa KB
  const big = () => new File([Buffer.concat([pdfBytes(randomUUID()), Buffer.alloc(MB)])], "a.pdf");
  const results = await Promise.allSettled([
    ...[1, 2, 3].map(() => uploadDraft(users.warga, big(), max)), ...[1, 2].map(() => uploadDraft(users.pendamping, big(), max)),
    ...[1, 2, 3].map(() => uploadForCase(users.petugas, r, { file: big(), kind: "bukti", sourceId: null }, max)),
  ]);
  assert.equal(results.filter((x) => x.status === "fulfilled").length, 2);
  for (const x of results) if (x.status === "rejected") assert.equal(x.reason.code, "penyimpanan_penuh");
  assert.ok(await total() <= max);
  await prisma.fileAttachment.deleteMany({ where: { size: { gt: MB }, uploadedById: { in: [users.warga.id, users.pendamping.id, users.petugas.id] } } });
});

test("isian formulir: pemilik dan petugas unit melihatnya, pendamping berizin tidak menerimanya", async () => {
  const formData = { nama: "Sari", nik: 3374999999990001, kontak: { hp: ["0812", "9999", "0001"] }, alamat: "Jl. Rahasia 1" };
  const r = await newCase({ formData });
  await grant(r);
  assert.deepEqual((await view("warga", r)).formData, formData);
  assert.deepEqual((await view("petugas", r)).formData, formData);
  const seen = await view("pendamping", r);
  assert.equal(seen.receipt, r);
  assert.ok(!("formData" in seen));
  assert.doesNotMatch(JSON.stringify(seen), /3374|0812|Sari|Rahasia/);
  assert.equal((await view("petugasLain", r)).error, "tidak_ditemukan");
});

test("draf berkas dibatasi 10 per pengguna; draf lewat 24 jam dibersihkan saat unggah berikutnya", async () => {
  for (let i = 0; i < 10; i++) await draft("lain");
  assert.equal((await upload("lain", pdfBytes("x"), "a.pdf")).status, 422);
  await prisma.fileAttachment.updateMany({ where: { uploadedById: users.lain.id }, data: { createdAt: new Date(Date.now() - 25 * 3_600_000) } });
  await draft("lain");
  assert.equal(await prisma.fileAttachment.count({ where: { uploadedById: users.lain.id } }), 1);
});

test("pengajuan dengan berkas: kirim ulang = resi lama; berkas beda = 422; berkas orang lain atau kasus lain ditolak", async () => {
  const a = await draft("warga"), b = await draft("warga");
  const cases = await prisma.case.count({ where: { ownerId: users.warga.id } });
  const body = { submissionKey: randomUUID(), fileIds: [a, b], note: "Tolong cepat" };
  const r = await newCase(body);
  const again = await submit({ ...body, fileIds: [b, a] });
  assert.equal(again.status, 200);
  assert.equal((await again.json()).receipt, r);
  assert.equal((await submit({ ...body, fileIds: [a] })).status, 422);
  assert.equal((await submit({ ...body, note: "lain" })).status, 422);
  assert.equal((await submit({ fileIds: [a] })).status, 422); // sudah dipakai kasus lain
  assert.equal((await submit({ fileIds: [await draft("lain")] })).status, 422);
  assert.equal((await submit({ fileIds: [a, a] })).status, 400);
  assert.equal((await submit({ fileIds: Array(6).fill(0).map(() => randomUUID()) })).status, 422);
  assert.equal(await prisma.case.count({ where: { ownerId: users.warga.id } }), cases + 1); // penolakan tidak meninggalkan kasus
  assert.equal((await view("warga", r)).files.length, 2);
});

test("hak buka berkas: asli untuk pemilik dan petugas; salinan setelah diperiksa; izin dicabut = ditolak", async () => {
  const original = await draft("warga", "NIK asli");
  const r = await newCase({ fileIds: [original] });
  const grantId = await grant(r);
  assert.deepEqual(await statuses(original), { warga: 200, pendamping: 404, petugas: 200, lain: 404, petugasLain: 404 });
  assert.equal((await openFile(null, original)).status, 401);

  const copyAs = (who: string, extra: Record<string, string>, text = "tersamar") => uploadToCase(who, r, text, { kind: "salinan", ...extra });
  assert.equal((await copyAs("warga", { sourceId: original })).status, 403);
  assert.equal((await copyAs("petugasLain", { sourceId: original })).status, 404);
  assert.equal((await copyAs("petugas", {})).status, 422);
  assert.equal((await copyAs("petugas", { sourceId: original }, "NIK asli")).status, 422); // isi sama dengan asli
  const res = await copyAs("petugas", { sourceId: original });
  assert.equal(res.status, 201);
  const copy = await res.json();
  assert.equal(copy.copyStatus, "ditahan");

  assert.deepEqual(await statuses(copy.id), { warga: 404, pendamping: 404, petugas: 200, lain: 404, petugasLain: 404 });
  assert.equal((await view("pendamping", r)).files.some((f: { id: string }) => f.id === copy.id), false);
  assert.equal((await review("warga", copy.id, true)).status, 403);
  assert.equal((await review("petugasLain", copy.id, true)).status, 404);
  assert.equal((await review("petugas", original, true)).status, 422);
  assert.equal((await review("petugas", copy.id, true)).status, 200);
  assert.deepEqual(await statuses(copy.id), { warga: 200, pendamping: 200, petugas: 200, lain: 404, petugasLain: 404 });
  const seen = (await view("pendamping", r)).files;
  assert.deepEqual(seen.map((f: { kind: string; canOpen: boolean }) => [f.kind, f.canOpen]), [["asli", false], ["salinan", true]]);

  const opened = await openFile("pendamping", copy.id);
  assert.match(await opened.text(), /tersamar/);
  assert.equal(opened.headers.get("x-content-type-options"), "nosniff");
  assert.match(opened.headers.get("cache-control")!, /private, no-store/);

  assert.equal((await review("petugas", copy.id, false)).status, 200); // ditahan kembali
  assert.equal((await openFile("pendamping", copy.id)).status, 404);
  await review("petugas", copy.id, true);
  assert.equal((await revoke(r, grantId)).status, 204);
  assert.equal((await openFile("pendamping", copy.id)).status, 404);
});

test("tampilan pendamping: nama berkas asli generik, tanpa catatan dan isian; pemilik dan petugas tetap lengkap", async () => {
  const files = [await draft("warga", "isi kk", "kk-sari-wulandari.pdf"), await draft("warga", "isi faskes", "faskes-sari.pdf")];
  const r = await newCase({ fileIds: files, note: "Catatan pribadi Sari Wulandari, Jl. Contoh 1",
    formData: { nama: "Sari Wulandari", nik: "3374999999990001", noHp: "081299990001", alamat: "Jl. Contoh 1" } });
  await grant(r);

  const seen = await view("pendamping", r);
  assert.deepEqual(seen.files.map((f: { id: string; kind: string; filename: string; canOpen: boolean; replacedAt: null }) =>
    [f.id, f.kind, f.filename, f.canOpen, f.replacedAt]), [[files[0], "asli", "Berkas asli 1", false, null], [files[1], "asli", "Berkas asli 2", false, null]]);
  assert.equal("note" in seen, false);
  assert.equal("formData" in seen, false);
  const json = JSON.stringify(seen).toLowerCase();
  for (const secret of ["sari", "wulandari", "kk-", "faskes", "3374999999990001", "081299990001", "jl. contoh"]) assert.equal(json.includes(secret), false, secret);

  for (const who of ["warga", "petugas"]) {
    const full = await view(who, r);
    assert.deepEqual(full.files.map((f: { filename: string }) => f.filename), ["kk-sari-wulandari.pdf", "faskes-sari.pdf"], who);
    assert.equal(full.note, "Catatan pribadi Sari Wulandari, Jl. Contoh 1", who);
    assert.equal(full.formData.nik, "3374999999990001", who);
  }
});

test("berkas bukti: petugas dan pemilik, bukan pendamping; hash berkas ikut dalam hash bukti", async () => {
  const r = await newCase();
  await grant(r);
  const { id } = await (await uploadToCase("petugas", r, "bukti", { kind: "bukti" })).json();
  const listed = async (who: string) => (await view(who, r)).files.map((f: { id: string; canOpen: boolean }) => [f.id, f.canOpen]);
  assert.deepEqual([await listed("warga"), await listed("petugas"), await listed("pendamping")], [[[id, true]], [[id, true]], []]);
  assert.deepEqual(await statuses(id), { warga: 200, pendamping: 404, petugas: 200, lain: 404, petugasLain: 404 });
  const ev = (fileId?: string) => evidenceRoute.POST(post(`/api/cases/${r}/evidence`, "petugas", { kind: "penyerahan", reference: "sama", fileId }), ctx(r));
  const withFile = await (await ev(id)).json(), without = await (await ev()).json();
  assert.notEqual(withFile.sha256, without.sha256);
  assert.equal((await ev(await draft("warga"))).status, 422);
});

test("daftar dan halaman resi tidak memuat isi berkas, NIK, atau nomor HP", async () => {
  const secret = `ISI-RAHASIA-${randomUUID()}`;
  const id = await draft("warga", secret, "KK 3374999999990001.pdf");
  const r = await newCase({ fileIds: [id], note: "WA saya 0812-9999-0001, NIK 3374 9999 9999 0001" });
  await grant(r);
  // catat semua SQL: tabel isi berkas tidak boleh disentuh saat daftar dan resi dibuka
  const queries: string[] = [];
  const original = Client.prototype.query;
  Client.prototype.query = function (this: Client, ...args: unknown[]) {
    const q = args[0] as string | { text: string };
    queries.push(typeof q === "string" ? q : q.text);
    return (original as (...a: unknown[]) => unknown).apply(this, args);
  } as typeof original;
  try {
    for (const who of ["warga", "pendamping", "petugas"]) {
      const body = JSON.stringify(await view(who, r));
      assert.ok(!body.includes(secret));
      assert.doesNotMatch(body, /3374|0812|"bytes"|"data"/);
      // pendamping tidak menerima nama berkas asli maupun catatan, jadi tak ada yang perlu disamarkan
      if (who !== "pendamping") assert.match(body, /\[disamarkan\]/);
    }
    assert.equal((await queueRoute.GET(http("/api/queue", "petugas"))).status, 200);
  } finally {
    Client.prototype.query = original;
  }
  assert.ok(queries.some((q) => q.includes("FileAttachment"))); // pencatatnya memang bekerja
  assert.ok(!queries.some((q) => q.includes("FileData")));
});

test("kirim ulang oleh pemilik: berkas lama ditandai diganti, salinannya dihapus, kembali ke pemeriksaan", async () => {
  const old = await draft("warga");
  const r = await newCase({ fileIds: [old] });
  assert.equal((await resubmit("warga", r, { note: "x" })).status, 409); // belum diminta perbaikan
  await move(r, "PEMERIKSAAN");
  const copy = await (await uploadToCase("petugas", r, "tersamar", { kind: "salinan", sourceId: old })).json();
  await review("petugas", copy.id, true);
  await move(r, "PERLU_PERBAIKAN");

  assert.equal((await resubmit("warga", r, {})).status, 422);
  assert.equal((await resubmit("petugas", r, { note: "x" })).status, 403);
  assert.equal((await resubmit("lain", r, { note: "x" })).status, 404);
  assert.equal((await resubmit(null, r, { note: "x" })).status, 401);
  assert.equal((await resubmit("warga", r, { replacedFileIds: [randomUUID()] })).status, 422);
  const five = [];
  for (let i = 0; i < 5; i++) five.push(await draft("warga"));
  assert.equal((await resubmit("warga", r, { fileIds: five })).status, 422); // 1 lama + 5 baru
  assert.equal((await view("warga", r)).files.length, 2); // penolakan tidak mengubah apa pun (asli + salinan)

  const body = { formData: { nama: "Uji Benar" }, fileIds: [five[0]], replacedFileIds: [old] };
  const both = await Promise.all([resubmit("warga", r, body), resubmit("warga", r, body)]); // klik ganda
  assert.deepEqual(both.map((x) => x.status).sort(), [201, 409]);
  const page = await view("warga", r);
  assert.equal(page.stage, "PEMERIKSAAN");
  assert.deepEqual(page.files.map((f: { id: string }) => f.id), [five[0]]);
  const last = page.events.at(-1);
  assert.deepEqual([last.actorRole, last.stage, last.reasonCode, last.verified], ["warga", "PEMERIKSAAN", "PERBAIKAN_DIKIRIM", true]);
  assert.equal((await openFile("petugas", copy.id)).status, 404);
  assert.ok((await view("petugas", r)).files.find((f: { id: string }) => f.id === old).replacedAt); // petugas tetap melihat yang lama
  const { formData } = await prisma.caseDetail.findFirstOrThrow({ where: { case: { receipt: r } } });
  assert.deepEqual(formData, { nama: "Uji Benar" });
});

test("kirim ulang sebagian: kolom lain tetap, termasuk saat dikirim pendamping yang tidak melihat isian", async () => {
  const formData = { nama: "Sari", nik: "3374999999990001", alamat: "Jl. Lama", kontak: { hp: "081299990001" } };
  const r = await newCase({ formData });
  await grant(r);
  const formOf = async () => (await view("petugas", r)).formData;
  const askFix = async () => { if ((await view("petugas", r)).stage === "DIAJUKAN") await move(r, "PEMERIKSAAN"); await move(r, "PERLU_PERBAIKAN"); };
  await askFix();
  const res = await resubmit("pendamping", r, { formData: { alamat: "Jl. Baru" } });
  assert.equal(res.status, 201);
  assert.doesNotMatch(await res.text(), /3374|0812|Sari/);
  assert.deepEqual(await formOf(), { ...formData, alamat: "Jl. Baru" });

  await askFix();
  assert.equal((await resubmit("pendamping", r, { formData: {} })).status, 422); // tidak ada kolom = tidak ada perubahan
  const half = "x".repeat(9_000); // masing-masing sah, gabungannya melewati 16.000 karakter
  assert.equal((await resubmit("warga", r, { formData: { a: half } })).status, 201);
  await askFix();
  assert.equal((await resubmit("warga", r, { formData: { b: half } })).status, 400);
  assert.equal((await view("warga", r)).stage, "PERLU_PERBAIKAN");
  assert.equal((await resubmit("warga", r, { note: "hanya catatan" })).status, 201);
  assert.deepEqual(await formOf(), { ...formData, alamat: "Jl. Baru", a: half });
});

test("penerusan ditolak selama menunggu konfirmasi berkas lengkap; langkah lain tetap bisa", async () => {
  const r = await newCase();
  await move(r, "PEMERIKSAAN");
  await move(r, "PERLU_PERBAIKAN");
  assert.equal((await resubmit("warga", r, { note: "perbaikan 1" })).status, 201);
  const ev = await (await evidenceRoute.POST(post("", "petugas", { kind: "penyerahan", reference: "x" }), ctx(r))).json();
  const forward = () => transitionsRoute.POST(post("", "petugas", { toStage: "DITERUSKAN", reasonCode: "DITERUSKAN", destinationCode: "BPJS", evidenceId: ev.id }), ctx(r));
  const events = async () => (await view("petugas", r)).events.length;

  const before = await events();
  const res = await forward();
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { error: "berkas_belum_lengkap" });
  assert.deepEqual([(await view("petugas", r)).stage, await events()], ["PEMERIKSAAN", before]); // tidak ada jejak penerusan

  await move(r, "PERLU_PERBAIKAN"); // masih kurang: boleh minta perbaikan lagi tanpa menyatakan lengkap
  assert.equal((await resubmit("warga", r, { note: "perbaikan 2" })).status, 201);
  assert.equal((await forward()).status, 409);
  assert.equal((await transitionsRoute.POST(post("", "petugas", { toStage: "PEMERIKSAAN", reasonCode: "BERKAS_LENGKAP" }), ctx(r))).status, 201);
  assert.equal((await forward()).status, 201);
  assert.equal((await view("warga", r)).stage, "DITERUSKAN");
});

test("setelah kirim ulang, tenggat baru mulai saat petugas mencatat berkas lengkap, sekali per kiriman", async () => {
  const r = await newCase();
  const id = (await prisma.case.findUniqueOrThrow({ where: { receipt: r } })).id;
  const complete = (who = "petugas") => transitionsRoute.POST(post(`/api/cases/${r}/transitions`, who, { toStage: "PEMERIKSAAN", reasonCode: "BERKAS_LENGKAP" }), ctx(r));
  const deadlines = () => prisma.stageDeadline.count({ where: { caseId: id } });
  assert.equal((await complete()).status, 201); // pemeriksaan pertama: langsung bertenggat seperti sebelumnya
  assert.equal(await deadlines(), 1);
  assert.equal((await complete()).status, 409); // tidak bisa dipakai untuk mengulang tenggat yang berjalan
  await move(r, "PERLU_PERBAIKAN");
  assert.equal((await resubmit("warga", r, { note: "sudah diperbaiki" })).status, 201);

  const waiting = await view("warga", r);
  assert.deepEqual([waiting.stage, waiting.deadline.status, waiting.deadline.label], ["PEMERIKSAAN", "menunggu_konfirmasi", "Menunggu petugas menyatakan berkas lengkap"]);
  const queue = await (await queueRoute.GET(http("/api/queue", "petugas"))).json();
  assert.equal(queue.find((c: { receipt: string }) => c.receipt === r).deadline.status, "menunggu_konfirmasi");
  assert.equal(await deadlines(), 1);

  assert.equal((await complete("warga")).status, 403);
  assert.equal((await complete("petugasLain")).status, 404);
  assert.deepEqual((await Promise.all([complete(), complete()])).map((x) => x.status).sort(), [201, 409]); // klik ganda
  const page = await view("warga", r);
  const last = page.events.at(-1);
  assert.deepEqual([last.actorRole, last.stage, last.reasonCode, last.verified], ["petugas", "PEMERIKSAAN", "BERKAS_LENGKAP", true]);
  assert.equal(page.deadline.status, "berjalan");
  assert.equal(page.deadline.startedAt, last.occurredAt);

  // dikembalikan manual oleh petugas (bukan kirim ulang): tenggat langsung mulai, kode kirim ulang tidak bisa dipalsukan
  await move(r, "PERLU_PERBAIKAN");
  const fake = await transitionsRoute.POST(post(`/api/cases/${r}/transitions`, "petugas", { toStage: "PEMERIKSAAN", reasonCode: "PERBAIKAN_DIKIRIM" }), ctx(r));
  assert.equal(fake.status, 400);
  await move(r, "PEMERIKSAAN");
  assert.equal((await view("warga", r)).deadline.status, "berjalan");
  assert.equal((await complete()).status, 409);

  // peristiwanya ikut rantai hash: mengubahnya terdeteksi
  await tamper(`UPDATE "CaseEvent" SET "occurredAt" = "occurredAt" + interval '1 hour' WHERE "caseId" = $1 AND "reasonCode" = 'BERKAS_LENGKAP' AND seq > 2`, [id]);
  assert.equal((await verifyCase(id)).status, "rusak");
});

test("kirim ulang oleh pendamping: hanya dengan izin aktif, tercatat sebagai pendamping", async () => {
  const r = await newCase();
  await move(r, "PEMERIKSAAN");
  await move(r, "PERLU_PERBAIKAN");
  const fileIds = [await draft("pendamping")];
  assert.equal((await resubmit("pendamping", r, { fileIds })).status, 404);
  await revoke(r, await grant(r));
  assert.equal((await resubmit("pendamping", r, { fileIds })).status, 404); // dicabut
  await grant(r);
  assert.equal((await resubmit("pendamping", r, { fileIds })).status, 201);
  assert.equal((await view("warga", r)).events.at(-1).actorRole, "pendamping");
  assert.equal((await openFile("warga", fileIds[0])).status, 200);
  assert.equal((await openFile("pendamping", fileIds[0])).status, 404); // sudah menjadi berkas asli kasus
});

test("PDF manual: hanya petugas unit; tanpa keterlambatan 409; isi bersih dari identitas", async () => {
  const r = await overdueCase();
  assert.equal((await pdf("warga", r)).status, 403);
  assert.equal((await pdf("petugasLain", r)).status, 404);
  assert.equal((await pdf(null, r)).status, 401);
  const res = await pdf("petugas", r);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/pdf");
  assert.equal(Buffer.from(await res.arrayBuffer()).subarray(0, 5).toString(), "%PDF-");
  const c = await escalationContent(users.petugas, r);
  assert.equal(c.stage, "PEMERIKSAAN");
  assert.equal(c.destination, UNIT);
  assert.equal(c.approved, false);
  assert.ok(c.overdueMinutes! > 0);
  assert.equal(c.events.at(-1)!.reasonCode, "TENGGAT_TERLAMPAUI");
  assert.doesNotMatch(JSON.stringify(c), /Sari|3374|0812|rahasia/);
  assert.ok(!JSON.stringify(c).includes(users.warga.id));

  const none = await pdf("petugas", await newCase());
  assert.equal(none.status, 409);
  assert.deepEqual(await none.json(), { error: "tidak_ada_draf" });
});

test("riwayat rusak: PDF dan persetujuan ditolak 409", async () => {
  const idOf = async (r: string) => (await prisma.case.findUniqueOrThrow({ where: { receipt: r } })).id;
  const r = await overdueCase();
  assert.equal((await pdf("petugas", r)).status, 200);
  await tamper(`UPDATE "CaseEvent" SET "reasonCode" = 'DIUBAH' WHERE "caseId" = $1 AND seq = 2`, [await idOf(r)]);
  const res = await pdf("petugas", r);
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { error: "riwayat_rusak" });
  const { id } = await prisma.escalationDraft.findFirstOrThrow({ where: { deadline: { case: { receipt: r } } } });
  assert.equal((await approveRoute.POST(post("", "petugas"), idCtx(id))).status, 409);

  const r2 = await overdueCase(); // ujung riwayat dihapus
  assert.equal((await pdf("petugas", r2)).status, 200);
  await tamper(`DELETE FROM "CaseEvent" WHERE "caseId" = $1 AND seq = 3`, [await idOf(r2)]);
  assert.equal((await pdf("petugas", r2)).status, 409);
});

test("eskalasi: setujui dengan koreksi, lalu dikirim hanya dengan bukti; semuanya tercatat di riwayat", async () => {
  const r = await overdueCase();
  const [d] = (await view("petugas", r)).escalations;
  assert.equal(d.status, "draf");
  assert.equal((await view("warga", r)).escalations, undefined);
  const approve = (who: string, body: object = {}) => approveRoute.POST(post("", who, body), idCtx(d.id));
  const sent = (body: object) => sentRoute.POST(post("", "petugas", body), idCtx(d.id));
  const proof = async (kind: string) =>
    (await (await evidenceRoute.POST(post("", "petugas", { kind, reference: "Email terkirim" }), ctx(r))).json()).id as string;
  const evidenceId = await proof("pengiriman_draf");

  assert.equal((await approve("warga")).status, 403);
  assert.equal((await approve("petugasLain")).status, 404);
  assert.equal((await approve("petugas", { content: " " })).status, 400);
  assert.equal((await sent({ evidenceId })).status, 409); // belum disetujui
  const content = "Mohon selesaikan. HP 081299990001";
  const both = await Promise.all([approve("petugas", { content }), approve("petugas", { content })]);
  assert.deepEqual(both.map((x) => x.status).sort(), [200, 409]);
  const c = await escalationContent(users.petugas, r);
  assert.equal(c.approved, true);
  assert.equal(c.followUp, "Mohon selesaikan. HP [disamarkan]");
  assert.equal((await sent({})).status, 422);
  assert.equal((await sent({ evidenceId: await proof("hasil") })).status, 422);
  assert.equal((await sent({ evidenceId })).status, 200);
  const page = await view("petugas", r);
  assert.deepEqual(page.events.slice(-2).map((e: { reasonCode: string }) => e.reasonCode), ["ESKALASI_DISETUJUI", "ESKALASI_DIKIRIM"]);
  assert.equal(page.escalations[0].status, "dikirim");
  assert.equal(page.stage, "PEMERIKSAAN");
});

test("waktu lampau: harus urut, tidak di masa depan, dan tidak bisa dikirim lewat HTTP", async () => {
  const r = await overdueCase();
  const go = (at: Date) => transitionCase(users.petugas, r, { toStage: "PERLU_PERBAIKAN", reasonCode: "UJI_WAKTU" }, at);
  await assert.rejects(go(new Date("2026-11-30T09:00:00+07:00")), /urut/);
  await assert.rejects(go(new Date("2030-01-01")), /urut/);
  const viaHttp = await newCase({ at: "2026-01-01T00:00:00Z", createdAt: "2026-01-01T00:00:00Z" });
  assert.ok(new Date((await view("warga", viaHttp)).createdAt) > new Date(Date.now() - 60_000));
});

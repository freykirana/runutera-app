import "./setup"; // pengaman: hanya database lokal berakhiran _test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createServer, type AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { prisma } from "../lib/prisma";
import { auth } from "../lib/auth";
import { escalationForAi } from "../lib/escalation";

// Tahap 7: satu kasus dari panduan sampai dasbor, semua AI mati, lewat HTTP ke server hasil `next build`.
// Jalan sendiri (npm run test:alur) karena memajukan jam simulasi bersama.
// shortcut: tanggal tetap, kedaluwarsa 4 Okt 2027 pukul 08.00 WIB. Jam simulasi tidak boleh mundur, jadi setelah jam asli
// melewatinya setiap clock() dijawab 409. Geser semua tanggal ke hari kerja berikutnya yang kalender liburnya sudah ada.
const SERVICE = "REAKTIVASI_PBI_JKN", REGION = "3374";
const PASSWORD = process.env.SEED_PASSWORD || "runutera-demo";
const NIK = "3374999999990001", HP = "0812-9999-0001";
const cookies: Record<string, string> = {};
const log: string[] = [];
let base: string;
let server: ChildProcess;

// Satu pintu untuk semua permintaan: status wajib cocok
async function call(who: string | null, method: string, path: string, expected: number, body?: object) {
  const isForm = body instanceof FormData;
  const res = await fetch(base + path, {
    method, body: isForm ? body : body && JSON.stringify(body),
    headers: { origin: base, ...(who ? { cookie: cookies[who] } : {}), ...(body && !isForm ? { "content-type": "application/json" } : {}) },
  });
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.equal(res.status, expected, `${method} ${path} (${who}): ${res.status} ${bytes.subarray(0, 300)}`);
  const type = res.headers.get("content-type") ?? "";
  return { res, bytes, json: type.includes("json") ? JSON.parse(bytes.toString()) : null };
}
const get = async (who: string | null, path: string) => (await call(who, "GET", path, 200)).json;
const post = async (who: string, path: string, body: object = {}, expected = 201) => (await call(who, "POST", path, expected, body)).json;
const pdfForm = (text: string, name: string, extra: Record<string, string> = {}) => {
  const f = new FormData();
  f.set("file", new File([`%PDF-1.4\n${text}\n%%EOF`], name));
  for (const [k, v] of Object.entries(extra)) f.set(k, v);
  return f;
};
const clock = (wib: string) => call("petugas", "PUT", "/api/sim-clock", 200, { now: new Date(`${wib}+07:00`).toISOString() });

before(async () => {
  execFileSync(process.execPath, ["--import", "tsx", "prisma/seed.ts"], { stdio: "ignore" });
  execFileSync(process.execPath, ["--import", "tsx", "scripts/ai.ts", "all", "off"], { stdio: "ignore" });
  execFileSync(process.execPath, ["node_modules/next/dist/bin/next", "build"], { stdio: "ignore" });

  const probe = createServer().listen(0);
  await new Promise((r) => probe.once("listening", r));
  const { port } = probe.address() as AddressInfo;
  await new Promise((r) => probe.close(r));
  base = `http://localhost:${port}`;
  server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(port)], {
    env: { ...process.env, BETTER_AUTH_URL: base }, stdio: ["ignore", "pipe", "pipe"],
  });
  for (const s of [server.stdout!, server.stderr!]) s.on("data", (d) => log.push(String(d)));
  for (let i = 0; ; i++) {
    if (await fetch(`${base}/api/panduan`).then((r) => r.ok, () => false)) break;
    if (i > 100) throw new Error(`Server tidak hidup:\n${log.join("")}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}, { timeout: 180_000 });
after(async () => {
  server?.kill();
  await prisma.$disconnect();
});

test("satu kasus selesai dari awal sampai akhir dengan semua AI mati", { timeout: 120_000 }, async (t) => {
  let r = "";
  const view = (who: string) => get(who, `/api/cases/${r}`);
  const move = (body: object) => post("petugas", `/api/cases/${r}/transitions`, body);
  const uploaded: string[] = [];
  let escalationId = "";

  await t.test("AI mati, tiga peran masuk", async () => {
    assert.deepEqual((await prisma.aiModule.findMany({ orderBy: { module: "asc" } })).map((m) => [m.module, m.enabled]),
      [["A01", false], ["A02", false], ["A03", false], ["A04", false]]);
    for (const [who, email] of [["warga", "warga1"], ["pendamping", "pendamping"], ["petugas", "petugas.dinsos"]]) {
      const { res } = await call(null, "POST", "/api/auth/sign-in/email", 200, { email: `${email}@runutera.test`, password: PASSWORD });
      cookies[who] = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    }
    await clock("2027-10-04T08:00"); // Senin, hari kerja
  });

  await t.test("pilih jalur lewat panduan", async () => {
    const guide = await get(null, `/api/panduan?region=${REGION}&service=${SERVICE}`);
    assert.equal(guide.requirements.length, 2);
    assert.match(guide.url, /^https:\/\/ppid\.semarangkota\.go\.id\//);
    assert.deepEqual(await get(null, `/api/panduan?region=9999&service=${SERVICE}`), { manual: true });
  });

  await t.test("warga mengunggah berkas dan mengirim pengajuan; kirim dua kali = satu resi", async () => {
    uploaded.push((await post("warga", "/api/files", pdfForm(`KK NIK ${NIK}`, "kk.pdf"))).id);
    uploaded.push((await post("warga", "/api/files", pdfForm("surat faskes buram", "surat.pdf"))).id);
    const body = { submissionKey: randomUUID(), serviceCode: SERVICE, regionCode: REGION, fileIds: uploaded,
      formData: { nama: "Sari (rekaan)", nik: NIK, noHp: HP }, note: `Hubungi ${HP}` };
    r = (await post("warga", "/api/cases", body)).receipt;
    assert.equal((await post("warga", "/api/cases", body, 200)).receipt, r);
    const page = await view("warga");
    assert.deepEqual([page.stage, page.files.length, page.formData.nik, page.note], ["DIAJUKAN", 2, NIK, "Hubungi [disamarkan]"]);
    await call("pendamping", "GET", `/api/cases/${r}`, 404); // belum berizin
  });

  await t.test("petugas memeriksa berkas, menyiapkan salinan aman, lalu meminta perbaikan", async () => {
    assert.ok((await get("petugas", "/api/queue")).some((c: { receipt: string }) => c.receipt === r));
    assert.equal((await view("petugas")).formData.nik, NIK);
    assert.match((await call("petugas", "GET", `/api/files/${uploaded[0]}`, 200)).bytes.toString(), new RegExp(NIK));
    await move({ toStage: "PEMERIKSAAN", reasonCode: "MULAI_DIPERIKSA" });
    const copy = await post("petugas", `/api/cases/${r}/files`, pdfForm("KK NIK [disamarkan]", "kk-aman.pdf", { kind: "salinan", sourceId: uploaded[0] }));
    assert.equal(copy.copyStatus, "ditahan");

    await post("warga", `/api/cases/${r}/grants`, { email: "pendamping@runutera.test", expiresAt: new Date(Date.now() + 3_600_000) });
    await call("pendamping", "GET", `/api/files/${copy.id}`, 404);
    await post("petugas", `/api/files/${copy.id}/review`, { approved: true }, 200);
    assert.doesNotMatch((await call("pendamping", "GET", `/api/files/${copy.id}`, 200)).bytes.toString(), new RegExp(NIK));
    await call("pendamping", "GET", `/api/files/${uploaded[0]}`, 404);

    await clock("2027-10-04T08:10"); // masih dalam target 15 menit
    await move({ toStage: "PERLU_PERBAIKAN", reasonCode: "SURAT_TIDAK_TERBACA" });
  });

  await t.test("pendamping berizin mengirim perbaikan sebagian; tenggat mulai saat petugas mencatat berkas lengkap", async () => {
    const seen = JSON.stringify(await view("pendamping"));
    assert.doesNotMatch(seen, /3374999|0812|formData/);
    const fresh = (await post("pendamping", "/api/files", pdfForm("surat faskes jelas", "surat-baru.pdf"))).id;
    await clock("2027-10-04T08:40");
    const sent = await post("pendamping", `/api/cases/${r}/resubmit`, { fileIds: [fresh], replacedFileIds: [uploaded[1]], formData: { alamat: "Jl. Baru (rekaan)" } });
    assert.deepEqual([sent.stage, sent.checkpoint], ["PEMERIKSAAN", "tersimpan"]);
    const page = await view("petugas");
    assert.equal(page.events.at(-1).actorRole, "pendamping");
    assert.deepEqual(page.formData, { nama: "Sari (rekaan)", nik: NIK, noHp: HP, alamat: "Jl. Baru (rekaan)" }); // kolom lain tetap
    assert.ok(page.files.find((f: { id: string }) => f.id === uploaded[1]).replacedAt);
    assert.match((await call("petugas", "GET", `/api/files/${fresh}`, 200)).bytes.toString(), /jelas/);
    const copy = await post("petugas", `/api/cases/${r}/files`, pdfForm("surat aman", "surat-aman.pdf", { kind: "salinan", sourceId: fresh }));
    await post("petugas", `/api/files/${copy.id}/review`, { approved: true }, 200);

    await clock("2027-10-04T09:00"); // 20 menit setelah kirim ulang: belum terlambat karena tenggat belum mulai
    assert.equal((await view("warga")).deadline.status, "menunggu_konfirmasi");
    await move({ toStage: "PEMERIKSAAN", reasonCode: "BERKAS_LENGKAP" });
    assert.equal((await view("warga")).deadline.status, "berjalan");
  });

  await t.test("09.16 = lewat 1 menit; dibuka berkali-kali tetap satu draf", async () => {
    await call("petugas", "GET", `/api/cases/${r}/pdf`, 409); // belum terlambat
    await clock("2027-10-04T09:16");
    const pages = await Promise.all([1, 2, 3, 4].map(() => view("warga")));
    assert.deepEqual([pages[0].stage, pages[0].deadline.status, pages[0].deadline.label], ["PEMERIKSAAN", "lewat", "Target internal demo"]);
    const page = await view("petugas");
    assert.equal(page.deadline.overdueMinutes, 1);
    assert.equal(page.events.filter((e: { reasonCode: string }) => e.reasonCode === "TENGGAT_TERLAMPAUI").length, 1);
    assert.deepEqual(page.escalations.map((e: { status: string }) => e.status), ["draf"]);
    escalationId = page.escalations[0].id;
    // masukan A03: tenggat dihitung dari BERKAS_LENGKAP pukul 09.00, bukan dari pengajuan (08.00) atau kirim ulang (08.40)
    const complete = page.events.find((e: { reasonCode: string }) => e.reasonCode === "BERKAS_LENGKAP");
    const { targetMinutes, deadlineStartedAt, overdueMinutes } = await escalationForAi(escalationId);
    assert.deepEqual({ targetMinutes, deadlineStartedAt, overdueMinutes }, { targetMinutes: 15, deadlineStartedAt: new Date(complete.occurredAt), overdueMinutes: 1 });
    assert.match(complete.occurredAt, /^2027-10-04T02:00:/); // 09.00 WIB
  });

  await t.test("draf PDF tanpa AI: ditinjau, disetujui, lalu dikirim dengan bukti", async () => {
    const pdf = await call("petugas", "GET", `/api/cases/${r}/pdf`, 200);
    assert.equal(pdf.res.headers.get("content-type"), "application/pdf");
    assert.equal(pdf.bytes.subarray(0, 5).toString(), "%PDF-");
    await call("warga", "GET", `/api/cases/${r}/pdf`, 403);
    const proofFile = await post("petugas", `/api/cases/${r}/files`, pdfForm("tanda terima email", "terkirim.pdf", { kind: "bukti" }));
    const proof = await post("petugas", `/api/cases/${r}/evidence`, { kind: "pengiriman_draf", reference: "Email terkirim (rekaan)", fileId: proofFile.id });
    await post("petugas", `/api/escalations/${escalationId}/sent`, { evidenceId: proof.id }, 409); // belum disetujui
    assert.equal((await post("petugas", `/api/escalations/${escalationId}/approve`, { content: "Mohon diselesaikan hari ini." }, 200)).status, "disetujui");
    assert.notEqual((await call("petugas", "GET", `/api/cases/${r}/pdf`, 200)).bytes.length, pdf.bytes.length); // isi koreksi dan status baru
    assert.equal((await post("petugas", `/api/escalations/${escalationId}/sent`, { evidenceId: proof.id }, 200)).status, "dikirim");
    await call("warga", "GET", `/api/files/${proofFile.id}`, 200); // bukti: pemilik ya, pendamping tidak
    await call("pendamping", "GET", `/api/files/${proofFile.id}`, 404);
  });

  await t.test("penerusan ke instansi dengan bukti: tenggat menunggu informasi", async () => {
    await clock("2027-10-04T09:30");
    const to = { toStage: "DITERUSKAN", reasonCode: "DITERUSKAN_KE_INSTANSI", destinationCode: "BPJS_KESEHATAN" };
    await post("petugas", `/api/cases/${r}/transitions`, to, 422); // tanpa bukti
    const ev = await post("petugas", `/api/cases/${r}/evidence`, { kind: "penyerahan", reference: "Surat pengantar (rekaan)" });
    await move({ ...to, evidenceId: ev.id });
    const page = await view("warga");
    assert.deepEqual([page.stage, page.deadline.status, page.outcome], ["DITERUSKAN", "menunggu_informasi", null]);
  });

  await t.test("hasil terkonfirmasi dengan bukti: AKTIF", async () => {
    await clock("2027-10-06T10:00");
    const to = { toStage: "HASIL_TERKONFIRMASI", reasonCode: "KEPESERTAAN_AKTIF" };
    await post("petugas", `/api/cases/${r}/transitions`, to, 422);
    const ev = await post("petugas", `/api/cases/${r}/evidence`, { kind: "hasil", reference: "Konfirmasi aktif (rekaan)", confirmsActive: true });
    await move({ ...to, evidenceId: ev.id });
    const page = await view("warga");
    assert.deepEqual([page.stage, page.outcome], ["HASIL_TERKONFIRMASI", "AKTIF"]);
  });

  await t.test("verifikasi riwayat: utuh dan seluruhnya tercakup checkpoint", async () => {
    const v = await post("warga", `/api/cases/${r}/verify`, {}, 200);
    const page = await view("warga");
    assert.deepEqual(page.events.map((e: { actorRole: string; reasonCode: string }) => `${e.actorRole}:${e.reasonCode}`), [
      "warga:DITERIMA_APLIKASI", "petugas:MULAI_DIPERIKSA", "petugas:SURAT_TIDAK_TERBACA", "pendamping:PERBAIKAN_DIKIRIM", "petugas:BERKAS_LENGKAP",
      "sistem:TENGGAT_TERLAMPAUI", "petugas:ESKALASI_DISETUJUI", "petugas:ESKALASI_DIKIRIM",
      "petugas:DITERUSKAN_KE_INSTANSI", "petugas:KEPESERTAAN_AKTIF",
    ]);
    assert.deepEqual([v.status, v.coveredSeq], ["utuh", 10]);
    assert.ok(page.events.every((e: { verified: boolean }) => e.verified));
  });

  await t.test("dasbor: bulan berjalan 422; setelah bulan berakhir kasus ini ikut terhitung", async () => {
    // empat pemohon lain agar kelompoknya mencapai ambang 5
    for (let i = 0; i < 4; i++) {
      const email = `alur${i}-${randomUUID()}@runutera.test`;
      await auth.api.createUser({ body: { email, name: "x", password: PASSWORD, role: "warga" as "user" } });
      const res = await auth.api.signInEmail({ body: { email, password: PASSWORD }, asResponse: true });
      cookies[email] = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
      const other = (await post(email, "/api/cases", { submissionKey: randomUUID(), serviceCode: SERVICE, regionCode: REGION, formData: { nama: "x" } })).receipt;
      const step = async (toStage: string, kind?: string) => post("petugas", `/api/cases/${other}/transitions`, { toStage, reasonCode: "UJI_ALUR", destinationCode: "BPJS_KESEHATAN",
        evidenceId: kind && (await post("petugas", `/api/cases/${other}/evidence`, { kind, reference: "x" })).id });
      await step("PEMERIKSAAN");
      await step("DITERUSKAN", "penyerahan");
      await step("HASIL_TERKONFIRMASI", "hasil");
    }
    const path = `/api/dashboard?month=2027-10&region=${REGION}&service=${SERVICE}`;
    assert.deepEqual((await call(null, "GET", path, 422)).json, { error: "bulan_belum_berakhir" });
    await clock("2027-11-01T08:00");
    const d = await get(null, path);
    assert.equal(d.divisor, 5); // 4 pemohon lain + kasus ini
    assert.equal(d.avgServiceHours, 10); // 50 jam (4 Okt 08.00 - 6 Okt 10.00) / 5
    assert.equal(d.closedAdministratively, null);
    assert.equal((await get(null, "/api/dashboard?month=2026-11")).slowestStage.avgHours, 42);
  });

  await t.test("30 kali buka resi: persentil ke-95 di bawah 2 detik", async (t) => {
    const ms: number[] = [];
    for (let i = 0; i < 30; i++) {
      const start = performance.now();
      await view("warga");
      ms.push(performance.now() - start);
    }
    ms.sort((a, b) => a - b);
    const p95 = ms[Math.ceil(30 * 0.95) - 1];
    t.diagnostic(`buka resi 30x di lokal: median ${ms[15].toFixed(1)} ms, p95 ${p95.toFixed(1)} ms, maks ${ms[29].toFixed(1)} ms`);
    assert.ok(p95 <= 2000);
  });

  await t.test("tidak ada pekerjaan AI yang dibuat dan server tidak mencatat galat", async () => {
    assert.equal(await prisma.aiJob.count(), 0);
    assert.doesNotMatch(log.join(""), /error|gagal/i);
  });

  // Tahap 8: setelah jalur manual terbukti, adapter asli dinyalakan tanpa LLM (AI_PROVIDER=none dari setup.ts) di server hasil build
  await t.test("AI menyala: after() menjalankan A02, A04, dan A03 tanpa menunggu status dibaca", async () => {
    execFileSync(process.execPath, ["--import", "tsx", "scripts/ai.ts", "all", "on"], { stdio: "ignore" });
    const finished = async (n: number) => {
      for (let i = 0; i < 600; i++) { // OCR butuh beberapa detik
        const jobs = await prisma.aiJob.findMany({ orderBy: { module: "asc" } }); // langsung dari database: membaca lewat API ikut memicu pekerjaan
        if (jobs.length === n && jobs.every((j) => j.status === "selesai")) return jobs.map((j) => `${j.module}:${j.attempts}`);
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.fail(`pekerjaan AI tidak selesai: ${JSON.stringify(await prisma.aiJob.findMany())}\n${log.join("")}`);
    };
    const first = r;
    const seeded = await prisma.fileAttachment.findFirstOrThrow({ where: { filename: "kartu-keluarga.pdf" }, include: { data: true } });
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="400"><rect width="100%" height="100%" fill="#fff"/><g font-family="Arial" font-size="48"><text x="60" y="120">KARTU KELUARGA</text><text x="60" y="240">NIK: ${NIK}</text></g></svg>`;
    const upload = async (bytes: Uint8Array, name: string) => {
      const f = new FormData();
      f.set("file", new File([new Uint8Array(bytes)], name));
      return (await post("warga", "/api/files", f)).id as string;
    };
    const sources = [await upload(seeded.data!.bytes, "kk.pdf"), await upload(await sharp(Buffer.from(svg)).png().toBuffer(), "kk.png")];
    r = (await post("warga", "/api/cases", { submissionKey: randomUUID(), serviceCode: SERVICE, regionCode: REGION, fileIds: sources, formData: { nama: "Sari (rekaan)", nik: NIK } })).receipt;
    assert.deepEqual(await finished(3), ["A02:1", "A02:1", "A04:1"]);

    const page = await view("petugas");
    for (const id of sources) // PDF dan gambar (OCR) sama-sama menghasilkan salinan
      assert.equal(page.files.find((f: { sourceId: string }) => f.sourceId === id)?.copyStatus, "ditahan", JSON.stringify(page.aiJobs));
    const pair = page.duplicates.find((d: { receipt: string }) => d.receipt === first);
    assert.equal((await post("petugas", `/api/duplicates/${pair.id}/decision`, { decision: "berbeda" }, 200)).decision, "berbeda");
    assert.equal((await get("petugas", `/api/ai-jobs/${page.aiJobs[0].id}`)).status, "selesai");
    await call("warga", "GET", `/api/ai-jobs/${page.aiJobs[0].id}`, 403);
    assert.ok(!("aiJobs" in await view("warga")));
    assert.ok((await post("petugas", "/api/queue/search", { query: NIK }, 200)).some((c: { receipt: string }) => c.receipt === r));

    await move({ toStage: "PEMERIKSAAN", reasonCode: "MULAI_DIPERIKSA" });
    await clock("2027-11-01T08:20");
    await view("warga"); // menandai keterlambatan
    assert.deepEqual(await finished(4), ["A02:1", "A02:1", "A03:1", "A04:1"]);
    assert.match((await view("petugas")).escalations[0].content, /tahap Pemeriksaan/);
    await call("petugas", "GET", `/api/cases/${r}/pdf`, 200);
  });

  await t.test("TanyaSOP: menjawab dengan sumber saat menyala, panduan saja saat mati", async () => {
    const question = { question: `NIK saya ${NIK}, apa syaratnya?`, serviceCode: SERVICE, regionCode: REGION };
    const on = await post("warga", "/api/tanya-sop", question, 200);
    assert.equal(on.status, "selesai");
    assert.ok(on.answer && on.sources.length);
    await call(null, "POST", "/api/tanya-sop", 401, question);
    execFileSync(process.execPath, ["--import", "tsx", "scripts/ai.ts", "all", "off"], { stdio: "ignore" });
    const off = await post("warga", "/api/tanya-sop", question, 200);
    assert.deepEqual([off.status, off.answer, off.guide.requirements.length], ["mati", null, 2]);
    assert.doesNotMatch(log.join(""), /error|gagal|3374999/i);
  });
});

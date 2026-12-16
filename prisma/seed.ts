// guard
import "dotenv/config";
import { HOLIDAYS } from "../lib/holidays";
const remote = [process.env.DATABASE_URL, process.env.CHECKPOINT_URL]
  .some((u) => !["localhost", "127.0.0.1"].includes(new URL(u!).hostname));
if (remote && process.env.ALLOW_REMOTE_SEED !== "yes")
  throw new Error("Seed ke database online diblokir.");
if (remote && !process.env.SEED_PASSWORD)
  throw new Error("SEED_PASSWORD wajib diisi untuk seed ke database online.");

// Data acuan, akun, lalu pengajuan, berkas, dan perubahan tahap lewat fungsi aplikasi yang sama.

const SERVICE = "REAKTIVASI_PBI_JKN";
const REGION = "3374"; // Kota Semarang (kode wilayah Kemendagri)
const UNIT = "DINSOS_SMG";
// Panduan PPID Kota Semarang
const REQUIREMENTS = ["Kartu Keluarga", "Surat keterangan dari fasilitas kesehatan tingkat pertama"];
const SOP_EFFECTIVE = new Date("2026-01-01T00:00:00+07:00"); // (usulan) cek tanggal berlaku panduan resmi
const RULE_EFFECTIVE = new Date("2026-12-01T00:00:00+07:00"); // setelah data dasbor November, agar kasus lampau tidak bertenggat
const DEMO_TARGET_MINUTES = 15; // (usulan) target simulasi demo, bukan standar instansi; dihitung dalam jam kantor
// Standar Dinsos 30 menit hanya untuk keluaran SURAT setelah berkas lengkap. Jangan dijadikan aturan
// tahap DITERUSKAN/HASIL_TERKONFIRMASI: waktu aktivasi kepesertaan butuh konfirmasi instansi tersendiri.

// Semua rekaan. Default kata sandi hanya untuk localhost (lihat pengaman di atas).
const DEMO_PASSWORD = process.env.SEED_PASSWORD || "runutera-demo";
const ACCOUNTS = [
  { email: "warga1@runutera.test", name: "Sari Wulandari (rekaan)", role: "warga" },
  { email: "warga2@runutera.test", name: "Budi Santoso (rekaan)", role: "warga" },
  { email: "pendamping@runutera.test", name: "Rina Kusuma (rekaan)", role: "pendamping" },
  { email: "petugas.dinsos@runutera.test", name: "Petugas Dinsos (rekaan)", role: "petugas", unit: UNIT },
  { email: "petugas.dukcapil@runutera.test", name: "Petugas Dukcapil (rekaan)", role: "petugas", unit: "DUKCAPIL_SMG" },
];

// Kunci draf tetap agar seed bisa diulang tanpa menggandakan kasus. Isi contoh: usulan, sepakati dengan tim.
const SAMPLE_FORM = {
  nama: "Sari Wulandari (rekaan)", nik: "3374999999990001", noHp: "081299990001",
  alamat: "Kel. Contoh, Kota Semarang (rekaan)", keperluan: "Reaktivasi PBI JKN",
};
const SUBMISSIONS = [
  { email: "warga1@runutera.test", key: "00000000-0000-4000-8000-000000000001", formData: SAMPLE_FORM,
    note: "Mohon dibantu, nomor saya 0812-9999-0001 (rekaan).",
    files: [
      { name: "kartu-keluarga.pdf", lines: ["KARTU KELUARGA (REKAAN)", "Nama: Sari Wulandari (rekaan)", "NIK: 3374999999990001"] },
      { name: "surat-faskes.pdf", lines: ["SURAT KETERANGAN FASKES (REKAAN)", "Pasien: Sari Wulandari (rekaan)", "HP: 081299990001"] },
    ] },
  // pasangan mirip untuk A04: dua draf berbeda dari warga yang sama untuk kejadian yang sama
  { email: "warga2@runutera.test", key: "00000000-0000-4000-8000-000000000002",
    formData: { ...SAMPLE_FORM, nama: "Budi Santoso (rekaan)", nik: "3374999999990002", noHp: "081299990002" } },
  { email: "warga2@runutera.test", key: "00000000-0000-4000-8000-000000000003",
    formData: { ...SAMPLE_FORM, nama: "Budi Santoso (rekaan)", nik: "3374999999990002", noHp: "0812-9999-0002" } },
];
// Kasus kedua: sampai hasil terkonfirmasi dengan bukti sintetis
const SECOND_CASE = { email: "warga1@runutera.test", key: "00000000-0000-4000-8000-000000000004",
  formData: { ...SAMPLE_FORM, keperluan: "Reaktivasi PBI JKN (kasus kedua, rekaan)" } };

// Dasbor November 2026 (rekaan): pemeriksaan rata-rata 42 jam dari 8 pemohon, penerusan 9 jam dari 6 pemohon
const REVIEW_HOURS = [36, 38, 40, 42, 42, 44, 46, 48];
const FORWARD_HOURS = [6, 8, 9, 9, 10, 12]; // dua pemohon lain masih menunggu instansi
const STILL_IN_REVIEW = 3; // + 2 di atas = 5 kasus aktif
// Kelompok kecil yang harus tersembunyi: 3 pemohon di layanan lain, ditutup administratif
const SMALL_SERVICE = "LAYANAN_CONTOH_REKAAN";
const SMALL_GROUP = 3;

// PDF satu halaman sederhana untuk berkas rekaan (< 1 KB)
function samplePdf(lines: string[]) {
  const text = `BT /F1 14 Tf 60 780 Td 22 TL ${lines.map((l) => `(${l.replace(/[()\\]/g, "\\$&")}) Tj T*`).join(" ")} ET`;
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((o, i) => { const at = pdf.length; pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const xref = pdf.length;
  return pdf + `xref\n0 6\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`
    + `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}

async function main() {
const { prisma } = await import("../lib/prisma");

await prisma.sopVersion.upsert({
  where: { serviceCode_regionCode_version: { serviceCode: SERVICE, regionCode: REGION, version: "2026-1" } },
  update: { requirements: REQUIREMENTS, effectiveFrom: SOP_EFFECTIVE },
  create: {
    serviceCode: SERVICE, regionCode: REGION, version: "2026-1", unitCode: UNIT, requirements: REQUIREMENTS,
    effectiveFrom: SOP_EFFECTIVE,
    url: "https://ppid.semarangkota.go.id/cara-reaktivasi-kepesertaan-bpjs-kesehatan-pbi-yang-tidak-aktif/",
  },
});

await prisma.deadlineRule.upsert({
  where: { serviceCode_stage_version: { serviceCode: SERVICE, stage: "PEMERIKSAAN", version: "demo-1" } },
  update: { effectiveFrom: RULE_EFFECTIVE },
  create: { serviceCode: SERVICE, stage: "PEMERIKSAAN", version: "demo-1", minutes: DEMO_TARGET_MINUTES, label: "Target internal demo",
    effectiveFrom: RULE_EFFECTIVE },
});

await prisma.holidayCalendar.upsert({
  where: { version: 1 },
  update: {},
  create: { version: 1, source: "SKB 3 Menteri 2026 dan 2027 (setneg.go.id)", openMinute: 7 * 60, closeMinute: 15 * 60 }, // Senin-Jumat 07.00-15.00 WIB
});
await prisma.holiday.createMany({
  skipDuplicates: true,
  data: Object.entries(HOLIDAYS).flatMap(([year, kinds]) =>
    Object.entries(kinds).flatMap(([kind, days]) =>
      days.map((md) => ({ calendarVersion: 1, date: new Date(`${year}-${md}T00:00:00Z`), kind })))),
});

await prisma.simClock.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });

await prisma.aiModule.createMany({
  skipDuplicates: true,
  data: ["A01", "A02", "A03", "A04"].map((module) => ({ module, enabled: false })),
});

const { auth } = await import("../lib/auth");
for (const { unit, ...a } of ACCOUNTS) {
  const user = (await prisma.user.findUnique({ where: { email: a.email } }))
    // shortcut: tipe Better Auth hanya mengenal peran admin|user tanpa opsi `roles`; runtime menerima string apa pun. Ganti jika access control dipasang.
    ?? (await auth.api.createUser({ body: { ...a, role: a.role as "user", password: DEMO_PASSWORD } })).user;
  if (unit) await prisma.staffUnit.upsert({ where: { userId: user.id }, update: { unitCode: unit }, create: { userId: user.id, unitCode: unit } });
}

const { submitCase } = await import("../lib/cases");
const { uploadDraft } = await import("../lib/files");
const caseOf = (ownerId: string, submissionKey: string) => prisma.case.findUnique({ where: { ownerId_submissionKey: { ownerId, submissionKey } } });
for (const s of SUBMISSIONS) {
  const u = await prisma.user.findUniqueOrThrow({ where: { email: s.email } });
  if (await caseOf(u.id, s.key)) continue; // jangan mengunggah ulang
  const user = { id: u.id, role: u.role ?? "" };
  const fileIds: string[] = [];
  for (const f of s.files ?? []) fileIds.push((await uploadDraft(user, new File([samplePdf(f.lines)], f.name))).id);
  await submitCase(user, { submissionKey: s.key, serviceCode: SERVICE, regionCode: REGION, formData: s.formData, note: s.note, fileIds });
}

const { transitionCase, addEvidence } = await import("../lib/history");
const owner = await prisma.user.findUniqueOrThrow({ where: { email: SECOND_CASE.email } });
const { receipt } = await submitCase({ id: owner.id, role: "warga" },
  { submissionKey: SECOND_CASE.key, serviceCode: SERVICE, regionCode: REGION, formData: SECOND_CASE.formData });
const staffUser = await prisma.user.findUniqueOrThrow({ where: { email: "petugas.dinsos@runutera.test" } });
const staff = { id: staffUser.id, role: "petugas" };
if ((await prisma.case.findUniqueOrThrow({ where: { receipt } })).stage === "DIAJUKAN") {
  await transitionCase(staff, receipt, { toStage: "PEMERIKSAAN", reasonCode: "BERKAS_LENGKAP" });
  const handover = await addEvidence(staff, receipt, { kind: "penyerahan", reference: "Surat pengantar 400/REKAAN-001/2026" });
  await transitionCase(staff, receipt, { toStage: "DITERUSKAN", reasonCode: "DITERUSKAN_KE_INSTANSI",
    destinationCode: "BPJS_KESEHATAN", evidenceId: handover.id });
  const result = await addEvidence(staff, receipt, { kind: "hasil", reference: "Konfirmasi kepesertaan aktif REKAAN-0001", confirmsActive: true });
  await transitionCase(staff, receipt, { toStage: "HASIL_TERKONFIRMASI", reasonCode: "KEPESERTAAN_AKTIF", evidenceId: result.id });
}

// Data dasbor: waktu lampau lewat parameter `at`, jam simulasi tidak disentuh
await prisma.sopVersion.upsert({
  where: { serviceCode_regionCode_version: { serviceCode: SMALL_SERVICE, regionCode: REGION, version: "rekaan-1" } },
  update: {},
  create: { serviceCode: SMALL_SERVICE, regionCode: REGION, version: "rekaan-1", unitCode: UNIT, requirements: [],
    effectiveFrom: SOP_EFFECTIVE, url: "https://contoh.test/rekaan" },
});
const total = REVIEW_HOURS.length + STILL_IN_REVIEW + SMALL_GROUP;
for (let i = 0; i < total; i++) {
  const email = `pemohon${i + 1}@runutera.test`; // tanpa kata sandi: tidak bisa dipakai masuk
  const u = (await prisma.user.findUnique({ where: { email } }))
    ?? (await auth.api.createUser({ body: { email, name: `Pemohon ${i + 1} (rekaan)`, role: "warga" as "user" } })).user;
  const key = `00000000-0000-4000-8000-0000000001${String(i).padStart(2, "0")}`;
  const small = i >= total - SMALL_GROUP;
  const at = (hours: number) => new Date(Date.parse("2026-11-02T08:00:00+07:00") + (i * 24 + hours) * 3_600_000);
  const { receipt } = await submitCase({ id: u.id, role: "warga" }, { submissionKey: key, serviceCode: small ? SMALL_SERVICE : SERVICE,
    regionCode: REGION, formData: { nama: `Pemohon ${i + 1} (rekaan)` } }, at(0));
  if ((await caseOf(u.id, key))!.stage !== "DIAJUKAN") continue;
  await transitionCase(staff, receipt, { toStage: "PEMERIKSAAN", reasonCode: "BERKAS_LENGKAP" }, at(1));
  if (small) await transitionCase(staff, receipt, { toStage: "DITUTUP_BERALASAN", reasonCode: "DITUTUP_ADMINISTRATIF" }, at(5));
  if (i >= REVIEW_HOURS.length) continue;
  const sent = at(1 + REVIEW_HOURS[i]);
  const handover = await addEvidence(staff, receipt, { kind: "penyerahan", reference: `Surat pengantar REKAAN-${i + 1}` }, sent);
  await transitionCase(staff, receipt, { toStage: "DITERUSKAN", reasonCode: "DITERUSKAN_KE_INSTANSI", destinationCode: "BPJS_KESEHATAN", evidenceId: handover.id }, sent);
  if (i >= FORWARD_HOURS.length) continue;
  const finished = at(1 + REVIEW_HOURS[i] + FORWARD_HOURS[i]);
  const result = await addEvidence(staff, receipt, { kind: "hasil", reference: `Konfirmasi REKAAN-${i + 1}`, confirmsActive: true }, finished);
  await transitionCase(staff, receipt, { toStage: "HASIL_TERKONFIRMASI", reasonCode: "KEPESERTAAN_AKTIF", evidenceId: result.id }, finished);
}

await prisma.$disconnect();
console.log("Seed selesai.");
}

main().catch((e) => { console.error(e); process.exit(1); });

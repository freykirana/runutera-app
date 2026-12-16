// Pemanggil modul AI: sakelar, antrean ai_job, batas waktu, percobaan ulang, dan penyimpanan hasil.
// Modul hanya fungsi murni. Semua keluarannya dianggap tidak tepercaya: diperiksa dan disamarkan sebelum disimpan.
import { after } from "next/server";
import type { AiJob, Prisma } from "../generated/prisma/client";
import { getAiJobCase, HttpError, requireRole, type SessionUser } from "./access";
import { findSop } from "./cases";
import { saveRedactedCopy, UPLOAD_TX } from "./files";
import { maskForLlm, maskText } from "./mask";
import { prisma } from "./prisma";

export type AiModule = "A01" | "A02" | "A03" | "A04";
type CaseForm = { caseId: string; submittedAt: Date; formData: Prisma.JsonObject };

// Kesepakatan dengan tim AI (docs/AI_BALASAN_BACKEND.md bagian 3)
export type AiModules = {
  a01(input: { question: string; serviceCode: string; regionCode: string; sopVersion?: string; signal: AbortSignal }): Promise<{
    answer: string | null; sources: { title: string; url: string; section: string }[]; reason: string | null;
    note?: string | null; channels?: { nama: string; keterangan: string; tautan?: string }[];
  }>;
  a02(input: { bytes: Uint8Array; mimeType: string; requirements: string[]; signal: AbortSignal }): Promise<{
    documentType: string | null; suggestion: string; redacted: { bytes: Uint8Array; mimeType: string } | null;
  }>;
  a03(input: {
    stage: string; overdueMinutes: number; destination: string; deadlineLabel?: string;
    targetMinutes?: number; deadlineStartedAt?: Date; // kosong = tidak ada tenggat aktif; modul tidak boleh menebaknya
    serviceCode?: string; regionCode?: string; unitCode?: string;
    events: { occurredAt: Date; actorRole: string; stage: string; reasonCode: string; destinationCode: string | null }[];
    signal: AbortSignal;
  }): Promise<{ followUp: string }>;
  a04(input: { target: CaseForm; candidates: CaseForm[]; signal: AbortSignal }): Promise<{ caseId: string; reason: string }[]>;
};

// SATU-SATUNYA titik impor modul AI. Dimuat saat dipakai: OCR dan sharp yang gagal dimuat tidak boleh menjatuhkan alur kasus.
// Objek, bukan konstanta, agar tes bisa memasang lib/ai/stub.ts.
export const ai = { load: (): Promise<AiModules> => import("./ai/backend-adapter") };

// (usulan) README "Antrean AI"; ukur 20-30 percobaan lalu sesuaikan
export const LIMITS: Record<AiModule, { attemptMs: number; attempts: number; totalMs: number }> = {
  A01: { attemptMs: 20_000, attempts: 1, totalMs: 20_000 },
  A02: { attemptMs: 60_000, attempts: 2, totalMs: 150_000 },
  A03: { attemptMs: 30_000, attempts: 2, totalMs: 75_000 },
  A04: { attemptMs: 15_000, attempts: 2, totalMs: 45_000 },
};
const MANUAL: Record<AiModule, string> = {
  A01: "Buka panduan dan daftar syarat",
  A02: "Petugas memeriksa berkas asli dan mengunggah salinan aman sendiri",
  A03: "PDF memakai teks templat; petugas bisa mengoreksinya saat menyetujui",
  A04: "Petugas mencari pengajuan serupa di antrean",
};
const MAX_CANDIDATES = 500; // (usulan)

const isEnabled = async (db: Prisma.TransactionClient, module: AiModule) =>
  (await db.aiModule.findUnique({ where: { module } }))?.enabled ?? false;

// Panggil di dalam transaksi yang mencatat kasusnya. Modul mati = tidak ada pekerjaan.
export async function enqueue(tx: Prisma.TransactionClient, module: AiModule, subjectIds: string[], inputVersion = 1) {
  if (!subjectIds.length || !(await isEnabled(tx, module))) return [];
  const now = new Date();
  const jobs = await tx.aiJob.createManyAndReturn({
    data: subjectIds.map((subjectId) => ({ module, subjectId, inputVersion, status: "antre", createdAt: now, updatedAt: now })),
    skipDuplicates: true, select: { id: true },
  });
  return jobs.map((j) => j.id);
}

// Isian berubah lewat kirim ulang = versi masukan berikutnya. Kasus harus sudah dikunci.
export async function nextVersion(tx: Prisma.TransactionClient, module: AiModule, subjectId: string) {
  const { _max } = await tx.aiJob.aggregate({ where: { module, subjectId }, _max: { inputVersion: true } });
  return (_max.inputVersion ?? 0) + 1;
}

// Setelah transaksi selesai dan respons terkirim
export function runLater(ids: string[]) {
  if (!ids.length) return;
  try {
    after(() => runJobs(ids));
  } catch {
    // di luar permintaan Next (seed, tes): pekerjaan tetap antre dan dijalankan saat statusnya dibaca
  }
}

export const runJobs = (ids: string[]) => Promise.allSettled(ids.map(runJob));

const hasQuota = (job: AiJob) => {
  const limit = LIMITS[job.module as AiModule];
  return job.status !== "selesai" && job.attempts < limit.attempts && Date.now() < job.createdAt.getTime() + limit.totalMs;
};

async function runJob(id: string) {
  for (;;) {
    const job = await prisma.aiJob.findUnique({ where: { id } });
    const mod = job?.module as AiModule;
    if (!job || !hasQuota(job) || !(await isEnabled(prisma, mod))) return;
    const now = Date.now();
    const limit = LIMITS[mod];
    const ms = Math.min(limit.attemptMs, job.createdAt.getTime() + limit.totalMs - now);
    const attempt = job.attempts + 1;
    // hanya satu pelaksana yang menang; percobaan yang masih dalam batas waktunya tidak diambil alih
    const { count } = await prisma.aiJob.updateMany({
      where: { id, attempts: job.attempts, OR: [{ status: { in: ["antre", "gagal", "timed_out"] } }, { status: "berjalan", deadlineAt: { lte: new Date(now) } }] },
      data: { status: "berjalan", attempts: attempt, deadlineAt: new Date(now + ms), error: null, updatedAt: new Date(now) },
    });
    if (!count) return;
    await tryOnce(job, attempt, ms);
  }
}

class Timeout extends Error {}

// Modul yang mengabaikan `signal` pun tidak bisa menahan kita
async function withLimit<T>(ms: number, fn: (signal: AbortSignal) => Promise<T>) {
  const stop = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { reject(new Timeout("waktu_habis")); stop.abort(); }, ms);
  });
  try {
    return await Promise.race([fn(stop.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function tryOnce(job: AiJob, attempt: number, ms: number) {
  // milik percobaan ini saja: percobaan lebih baru, atau yang sudah ditandai timed_out, tidak tertimpa
  const mine = { id: job.id, attempts: attempt, status: "berjalan" };
  try {
    const save = await withLimit(ms, (signal) => HANDLERS[job.module as keyof typeof HANDLERS](job.subjectId, signal));
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.aiJob.updateMany({ where: { ...mine, deadlineAt: { gt: new Date() } }, data: { status: "selesai", updatedAt: new Date() } });
      if (count) await tx.aiJob.update({ where: { id: job.id }, data: { result: await save(tx) } });
    }, UPLOAD_TX);
  } catch (e) {
    // pesan galat modul bisa memuat data pribadi: hanya kode milik kita yang disimpan
    const error = e instanceof Timeout ? "waktu_habis" : e instanceof HttpError ? e.code : "modul_gagal";
    console.warn(`ai_job ${job.module} percobaan ${attempt}: ${error}`);
    await prisma.aiJob.updateMany({ where: mine, data: { status: e instanceof Timeout ? "timed_out" : "gagal", error, updatedAt: new Date() } });
  }
}

const badOutput = () => new HttpError(502, "keluaran_modul_tidak_valid");
function text(v: unknown, max: number) {
  if (typeof v !== "string" || !v.trim() || v.length > max) throw badOutput();
  return maskText(v);
}

type Save = (tx: Prisma.TransactionClient) => Promise<Prisma.InputJsonObject>;
// Panggil modul dan periksa keluarannya; fungsi yang dikembalikan menyimpan hasil di transaksi penutup pekerjaan
const HANDLERS: Record<"A02" | "A03" | "A04", (subjectId: string, signal: AbortSignal) => Promise<Save>> = {
  async A02(fileId, signal) {
    const f = await prisma.fileAttachment.findFirst({
      where: { id: fileId, kind: "asli", replacedAt: null }, include: { data: true, case: { include: { sopVersion: true } } },
    });
    if (!f?.data || !f.case) return async () => ({ skipped: "berkas_sudah_diganti" });
    const out = await (await ai.load()).a02({ bytes: new Uint8Array(f.data.bytes), mimeType: f.mimeType, requirements: f.case.sopVersion.requirements, signal });
    const documentType = out.documentType === null ? null : text(out.documentType, 200);
    const suggestion = text(out.suggestion, 2_000);
    return async (tx) => ({
      documentType, suggestion,
      // null: penyamaran tidak yakin berhasil, atau petugas sudah menyiapkan salinannya sendiri
      copyId: out.redacted && (await saveRedactedCopy(tx, f.id, out.redacted)),
    });
  },
  async A03(draftId, signal) {
    const { escalationForAi } = await import("./escalation"); // memuat react-pdf: hanya saat dipakai
    const input = await escalationForAi(draftId);
    // label aturan tenggat satu-satunya teks bebas di masukan A03; sisanya kode dari daftar tetap
    const followUp = text((await (await ai.load()).a03({ ...input, deadlineLabel: maskForLlm(input.deadlineLabel), signal })).followUp, 2_000);
    return async (tx) => {
      // draf yang sudah disetujui atau dikoreksi petugas tidak disentuh
      const count = await tx.$executeRaw`UPDATE "EscalationDraft" SET content = ${JSON.stringify(followUp)}::jsonb
        WHERE id = ${draftId} AND status = 'draf' AND content IS NULL`;
      return { followUp, applied: count === 1 };
    };
  },
  async A04(caseId, signal) {
    const select = { id: true, createdAt: true, unitCode: true, detail: { select: { formData: true } } };
    const { unitCode, ...target } = await prisma.case.findUniqueOrThrow({ where: { id: caseId }, select });
    // shortcut: 500 pengajuan terbaru di unit yang sama; perlu penyaringan di database jika antrean lebih besar
    const others = await prisma.case.findMany({ where: { unitCode, id: { not: caseId } }, orderBy: { createdAt: "desc" }, take: MAX_CANDIDATES, select });
    const toForm = (c: Omit<(typeof others)[number], "unitCode">): CaseForm =>
      ({ caseId: c.id, submittedAt: c.createdAt, formData: (c.detail?.formData ?? {}) as Prisma.JsonObject });
    const found = await (await ai.load()).a04({ target: toForm(target), candidates: others.map(toForm), signal });
    const allowed = new Set(others.map((c) => c.id));
    if (!Array.isArray(found) || found.some((p) => !allowed.has(p?.caseId))) throw badOutput();
    const pairs = found.map((p) => {
      const [caseAId, caseBId] = [caseId, p.caseId].sort();
      return { caseAId, caseBId, reason: text(p.reason, 500) };
    });
    // pasangan yang sudah ada (dan keputusannya) dibiarkan
    return async (tx) => ({ newPairs: (await tx.duplicatePair.createMany({ data: pairs, skipDuplicates: true })).count });
  },
};

// Dipanggil saat status dibaca: tandai yang lewat batas waktu, lalu jalankan lagi jika masih ada jatah
export async function readJobs(where: Prisma.AiJobWhereInput) {
  await prisma.aiJob.updateMany({
    where: { AND: [where, { status: "berjalan", deadlineAt: { lte: new Date() } }] },
    data: { status: "timed_out", error: "waktu_habis", updatedAt: new Date() },
  });
  const waiting = await prisma.aiJob.findMany({ where: { AND: [where, { status: "antre" }] } });
  const expired = waiting.filter((j) => !hasQuota(j)).map((j) => j.id); // tidak pernah sempat dijalankan
  if (expired.length) await prisma.aiJob.updateMany({ where: { id: { in: expired }, status: "antre" }, data: { status: "timed_out", error: "waktu_habis", updatedAt: new Date() } });
  const jobs = await prisma.aiJob.findMany({ where, orderBy: [{ createdAt: "asc" }, { module: "asc" }] });
  const runnable = jobs.filter(hasQuota);
  runLater(runnable.filter((j) => j.status !== "berjalan").map((j) => j.id));
  return jobs.map((j) => ({
    id: j.id, module: j.module, subjectId: j.subjectId, status: j.status, willRetry: runnable.includes(j),
    result: j.result, manualPath: MANUAL[j.module as AiModule],
  }));
}

export async function readJob(user: SessionUser, id: string) {
  requireRole(user, "petugas");
  await getAiJobCase(user, id);
  return (await readJobs({ id }))[0];
}

// A01 langsung, tanpa antrean. Apa pun yang terjadi, panduan statis selalu ikut dikirim.
export async function askSop(body: unknown) {
  const { question, serviceCode, regionCode } = (body ?? {}) as Record<string, unknown>;
  if (typeof question !== "string" || !question.trim() || question.length > 500 || typeof serviceCode !== "string" || typeof regionCode !== "string")
    throw new HttpError(400, "data_tidak_valid");
  const sop = await findSop(serviceCode, regionCode);
  const guide = sop ? { sopVersion: sop.version, url: sop.url, unitCode: sop.unitCode, requirements: sop.requirements } : { manual: true };
  const empty = { answer: null, sources: [], reason: null, note: null, channels: [], guide, manualPath: MANUAL.A01 };
  if (!sop) return { status: "di_luar_cakupan", ...empty };
  if (!(await isEnabled(prisma, "A01"))) return { status: "mati", ...empty };
  try {
    const out = await withLimit(LIMITS.A01.attemptMs, async (signal) =>
      (await ai.load()).a01({ question: maskForLlm(question), serviceCode, regionCode, sopVersion: sop.version, signal }));
    const https = (url: unknown) => typeof url === "string" && url.startsWith("https://"); // tautan dari model tidak boleh menjadi javascript: dan sejenisnya
    const sources = out.sources.filter((s) => https(s.url)).map(({ title, url, section }) => ({ title, url, section }));
    const grounded = typeof out.answer === "string" && out.answer.trim() !== "" && sources.length > 0; // tanpa sumber = bukan jawaban
    return {
      ...empty, status: "selesai", answer: grounded ? out.answer : null, sources,
      reason: out.reason ?? (grounded ? null : "Belum ada dasar di SOP resmi. Konfirmasi ke petugas."),
      note: out.note ?? null,
      channels: (out.channels ?? []).map(({ nama, keterangan, tautan }) => ({ nama, keterangan, ...(https(tautan) ? { tautan } : {}) })),
    };
  } catch (e) {
    console.warn(`A01: ${e instanceof Timeout ? "waktu_habis" : "modul_gagal"}`);
    return { status: e instanceof Timeout ? "timed_out" : "gagal", ...empty };
  }
}

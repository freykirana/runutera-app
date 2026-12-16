import { createHash } from "node:crypto";
import { Prisma } from "../generated/prisma/client";
import { enqueue, nextVersion, runLater } from "./ai-runner";
import { getCaseAsApplicant, HttpError, requireRole, type SessionUser } from "./access";
import { simNow } from "./clock";
import { appendEvent, lockCase, RESUBMITTED } from "./events";
import { attachFiles, draftFiles, MAX_FILES_PER_CASE } from "./files";
import { ensureOverdue, sealCase } from "./history";
import { prisma } from "./prisma";
import { newReceipt } from "./receipt";

const MAX_FORM_CHARS = 16_000; // (usulan) batas isian formulir
const MAX_NOTE_CHARS = 2_000; // (usulan)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Urutan kunci objek tidak memengaruhi hash; urutan isi array tetap
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === "object")
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical((v as Record<string, unknown>)[k])]));
  return v;
}

const isForm = (v: unknown): v is Prisma.InputJsonObject =>
  !!v && typeof v === "object" && !Array.isArray(v) && JSON.stringify(v).length <= MAX_FORM_CHARS;
const isNote = (v: unknown): v is string | null | undefined => v == null || (typeof v === "string" && v.length <= MAX_NOTE_CHARS);

// Hash berkas diurutkan. Tanpa berkas memakai [] dan tanpa catatan tidak menambah unsur, jadi hash kasus lama tetap sama.
export function contentHash(serviceCode: string, regionCode: string, formData: unknown, fileSha256: string[] = [], note?: string | null) {
  return createHash("sha256").update(JSON.stringify(
    ["runutera.submission.v1", serviceCode, regionCode, canonical(formData), [...fileSha256].sort(), ...(note ? [note] : [])])).digest("hex");
}

// Versi yang sedang berlaku: tanggal berlaku paling akhir yang sudah lewat
export function findSop(serviceCode: string, regionCode: string) {
  return prisma.sopVersion.findFirst({
    where: { serviceCode, regionCode, effectiveFrom: { lte: new Date() } },
    orderBy: { effectiveFrom: "desc" },
  });
}

// Pemilik sama + kunci draf sama + hash isi sama = resi lama
export async function submitCase(user: SessionUser, body: unknown, at?: Date): Promise<{ receipt: string; created: boolean }> {
  requireRole(user, "warga");
  const { submissionKey, serviceCode, regionCode, formData, note, fileIds } = (body ?? {}) as Record<string, unknown>;
  if (typeof submissionKey !== "string" || !UUID.test(submissionKey)
    || typeof serviceCode !== "string" || typeof regionCode !== "string"
    || !isForm(formData) || !isNote(note))
    throw new HttpError(400, "data_tidak_valid");

  const files = await draftFiles(user.id, fileIds);
  const hash = contentHash(serviceCode, regionCode, formData, files.map((f) => f.sha256), note);
  const key = { ownerId: user.id, submissionKey: submissionKey.toLowerCase() };

  for (let attempt = 0; attempt < 3; attempt++) {
    const existing = await prisma.case.findUnique({
      where: { ownerId_submissionKey: key }, select: { receipt: true, contentHash: true },
    });
    if (existing) {
      if (existing.contentHash !== hash) throw new HttpError(422, "kunci_dipakai_isi_berbeda");
      return { receipt: existing.receipt, created: false };
    }
    const sop = await findSop(serviceCode, regionCode);
    if (!sop) throw new HttpError(422, "layanan_tidak_tersedia");
    let jobs: string[] = [];
    try {
      const receipt = await prisma.$transaction(async (tx) => {
        const c = await tx.case.create({
          data: { ...key, receipt: newReceipt(), contentHash: hash, serviceCode, regionCode, sopVersionId: sop.id,
            unitCode: sop.unitCode, stage: "DIAJUKAN", createdAt: at ?? await simNow(tx) },
        });
        await tx.caseDetail.create({ data: { caseId: c.id, formData, note } });
        await attachFiles(tx, c.id, files);
        await appendEvent(tx, c.id, { actorRole: "warga", actorId: user.id, stage: "DIAJUKAN", reasonCode: "DITERIMA_APLIKASI" }, at);
        jobs = [...await enqueue(tx, "A02", files.map((f) => f.id)), ...await enqueue(tx, "A04", [c.id])];
        return c.receipt;
      });
      runLater(jobs);
      return { receipt, created: true };
    } catch (e) {
      // kiriman serentak dengan kunci sama (atau resi bentrok): ulangi dari pengecekan
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
    }
  }
  throw new Error("Gagal membuat kasus setelah 3 percobaan");
}

// Warga pemilik atau pendamping berizin mengirim perbaikan. Kolom formData yang dikirim menimpa kolom lama, sisanya tetap;
// berkas yang diganti tetap tersimpan (ditandai replacedAt), salinan tersensornya dihapus.
export async function resubmitCase(user: SessionUser, receipt: string, body: unknown) {
  const c = await getCaseAsApplicant(user, receipt);
  const { formData, note, fileIds, replacedFileIds = [] } = (body ?? {}) as Record<string, unknown>;
  if ((formData != null && !isForm(formData)) || !isNote(note)
    || !Array.isArray(replacedFileIds) || replacedFileIds.some((x) => typeof x !== "string"))
    throw new HttpError(400, "data_tidak_valid");
  const files = await draftFiles(user.id, fileIds);
  const changed = formData != null && Object.keys(formData).length > 0;
  if (!changed && note == null && !files.length && !replacedFileIds.length) throw new HttpError(422, "tidak_ada_perubahan");
  await ensureOverdue(c.id);

  let jobs: string[] = [];
  const event = await prisma.$transaction(async (tx) => {
    await lockCase(tx, c.id);
    const { stage } = await tx.case.findUniqueOrThrow({ where: { id: c.id }, select: { stage: true } });
    if (stage !== "PERLU_PERBAIKAN") throw new HttpError(409, "transisi_tidak_sah");
    const active = { caseId: c.id, kind: "asli", replacedAt: null };
    const replaced = await tx.fileAttachment.updateMany({ where: { ...active, id: { in: replacedFileIds } }, data: { replacedAt: new Date() } });
    if (replaced.count !== new Set(replacedFileIds).size) throw new HttpError(422, "berkas_tidak_valid");
    await tx.fileAttachment.deleteMany({ where: { caseId: c.id, kind: "salinan", sourceId: { in: replacedFileIds } } });
    await attachFiles(tx, c.id, files);
    if (await tx.fileAttachment.count({ where: active }) > MAX_FILES_PER_CASE) throw new HttpError(422, "terlalu_banyak_berkas");
    const old = await tx.caseDetail.findUniqueOrThrow({ where: { caseId: c.id }, select: { formData: true } });
    const merged = { ...(old.formData as Prisma.InputJsonObject), ...(formData ?? {}) };
    if (changed && !isForm(merged)) throw new HttpError(400, "data_tidak_valid"); // gabungannya melewati batas ukuran
    await tx.caseDetail.update({ where: { caseId: c.id }, data: { formData: merged, note: note ?? undefined } });
    jobs = [
      ...await enqueue(tx, "A02", files.map((f) => f.id)),
      ...(changed ? await enqueue(tx, "A04", [c.id], await nextVersion(tx, "A04", c.id)) : []),
    ];
    return appendEvent(tx, c.id, { actorRole: user.role, actorId: user.id, stage: "PEMERIKSAAN", reasonCode: RESUBMITTED });
  });
  const checkpoint = await sealCase(c.id);
  runLater(jobs);
  return { seq: event.seq, stage: event.stage, occurredAt: event.occurredAt, checkpoint };
}

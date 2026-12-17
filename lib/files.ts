// Berkas privat di PostgreSQL. Isi hanya dibaca di readFile; semua daftar memakai kolom keterangan saja.
import { createHash } from "node:crypto";
import type { Prisma } from "../generated/prisma/client";
import { canOpenFile, getCase, getFile, HttpError, requireRole, type SessionUser } from "./access";
import { lockCase } from "./events";
import { maskText } from "./mask";
import { prisma } from "./prisma";

const MAX_FILE_BYTES = 4 * 1024 * 1024; // di bawah batas badan permintaan Vercel (4,5 MB)
export const MAX_FILES_PER_CASE = 5;
const MAX_DRAFT_FILES = 10; // (usulan) berkas yang belum dilampirkan, per pengguna
const DRAFT_TTL_MS = 24 * 3_600_000; // (usulan)
const MAX_TOTAL_BYTES = 500 * 1024 * 1024; // (usulan)

// Jenis ditentukan isi berkas; ekstensi harus cocok dengan isinya
const TYPES = [
  { mime: "application/pdf", ext: /\.pdf$/i, magic: [0x25, 0x50, 0x44, 0x46, 0x2d] },
  { mime: "image/jpeg", ext: /\.jpe?g$/i, magic: [0xff, 0xd8, 0xff] },
  { mime: "image/png", ext: /\.png$/i, magic: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
];

export async function readUpload(req: Request) {
  // tolak sebelum badan permintaan dibaca; 64 KB untuk pembungkus multipart
  if (Number(req.headers.get("content-length")) > MAX_FILE_BYTES + 65_536) throw new HttpError(413, "berkas_terlalu_besar");
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!form || !(file instanceof File)) throw new HttpError(400, "data_tidak_valid");
  return { file, kind: form.get("kind"), sourceId: form.get("sourceId") };
}

async function inspect(file: File) {
  if (file.size > MAX_FILE_BYTES) throw new HttpError(413, "berkas_terlalu_besar");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = TYPES.find((t) => t.ext.test(file.name) && t.magic.every((b, i) => bytes[i] === b));
  if (!type) throw new HttpError(415, "jenis_berkas_tidak_didukung");
  return {
    filename: file.name.replace(/[\p{C}/\\]/gu, "").slice(-120), mimeType: type.mime, size: file.size,
    sha256: createHash("sha256").update(bytes).digest("hex"), createdAt: new Date(), data: { create: { bytes } },
  };
}

// Unggahan mengantre di satu kunci sampai transaksinya selesai, jadi jumlah yang dibaca selalu termasuk unggahan sebelumnya.
// Panggil tepat sebelum menyimpan; kunci kasus (jika ada) diambil lebih dulu.
async function reserveSpace(tx: Prisma.TransactionClient, size: number, maxTotal: number) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('runutera.kuota_berkas'))`;
  const { _sum } = await tx.fileAttachment.aggregate({ _sum: { size: true } });
  if ((_sum.size ?? 0) + size > maxTotal) throw new HttpError(507, "penyimpanan_penuh");
}
export const UPLOAD_TX = { maxWait: 10_000, timeout: 30_000 }; // cukup untuk mengantre beberapa unggahan 4 MB

const RECEIPT_OF_UPLOAD = { id: true, kind: true, size: true, sha256: true, mimeType: true, copyStatus: true } as const;

// Warga atau pendamping mengunggah dulu; berkas belum terikat kasus sampai submitCase atau resubmitCase
export async function uploadDraft(user: SessionUser, file: File, maxTotal = MAX_TOTAL_BYTES) {
  if (user.role !== "warga" && user.role !== "pendamping") throw new HttpError(403, "peran_tidak_berhak");
  // tanpa cron: draf yang ditinggalkan dibersihkan saat ada unggahan baru
  await prisma.fileAttachment.deleteMany({ where: { caseId: null, createdAt: { lt: new Date(Date.now() - DRAFT_TTL_MS) } } });
  const data = await inspect(file);
  return prisma.$transaction(async (tx) => {
    await reserveSpace(tx, file.size, maxTotal);
    if (await tx.fileAttachment.count({ where: { caseId: null, uploadedById: user.id } }) >= MAX_DRAFT_FILES)
      throw new HttpError(422, "terlalu_banyak_berkas");
    return tx.fileAttachment.create({ data: { ...data, kind: "asli", uploadedById: user.id }, select: RECEIPT_OF_UPLOAD });
  }, UPLOAD_TX);
}

// Petugas: salinan aman yang disiapkan manual (ditahan sampai diperiksa), atau berkas bukti
export async function uploadForCase(user: SessionUser, receipt: string, upload: { file: File; kind: unknown; sourceId: unknown }, maxTotal = MAX_TOTAL_BYTES) {
  requireRole(user, "petugas");
  const c = await getCase(user, receipt);
  const { file, kind, sourceId } = upload;
  if (kind !== "salinan" && kind !== "bukti") throw new HttpError(400, "data_tidak_valid");
  const data = await inspect(file);
  return prisma.$transaction(async (tx) => {
    await lockCase(tx, c.id);
    if (kind === "bukti") {
      if (await tx.fileAttachment.count({ where: { caseId: c.id, kind } }) >= MAX_FILES_PER_CASE)
        throw new HttpError(422, "terlalu_banyak_berkas");
      await reserveSpace(tx, file.size, maxTotal);
      return tx.fileAttachment.create({ data: { ...data, kind, caseId: c.id, uploadedById: user.id }, select: RECEIPT_OF_UPLOAD });
    }
    const source = await tx.fileAttachment.findFirst({
      where: { id: String(sourceId), caseId: c.id, kind: "asli", replacedAt: null }, select: { id: true, sha256: true },
    });
    if (!source) throw new HttpError(422, "berkas_tidak_valid");
    if (source.sha256 === data.sha256) throw new HttpError(422, "salinan_sama_dengan_asli");
    await tx.fileAttachment.deleteMany({ where: { sourceId: source.id } }); // satu salinan per berkas asli
    await reserveSpace(tx, file.size, maxTotal);
    return tx.fileAttachment.create({
      data: { ...data, kind, caseId: c.id, uploadedById: user.id, sourceId: source.id, copyStatus: "ditahan" }, select: RECEIPT_OF_UPLOAD,
    });
  }, UPLOAD_TX);
}

// Salinan dari A02: aturan yang sama dengan unggahan petugas dan selalu mulai ditahan.
// null = tidak disimpan karena aslinya sudah diganti, atau petugas lebih dulu menyiapkan salinan.
export async function saveRedactedCopy(tx: Prisma.TransactionClient, sourceId: string, redacted: { bytes: Uint8Array; mimeType: string }) {
  const ext = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" }[redacted.mimeType];
  const data = await inspect(new File([new Uint8Array(redacted.bytes)], `salinan-aman.${ext}`));
  const { caseId } = await tx.fileAttachment.findUniqueOrThrow({ where: { id: sourceId }, select: { caseId: true } });
  await lockCase(tx, caseId!);
  const source = await tx.fileAttachment.findFirst({ where: { id: sourceId, replacedAt: null }, select: { sha256: true } });
  if (!source || await tx.fileAttachment.count({ where: { sourceId } })) return null;
  if (source.sha256 === data.sha256) throw new HttpError(422, "salinan_sama_dengan_asli");
  await reserveSpace(tx, data.size, MAX_TOTAL_BYTES);
  const copy = await tx.fileAttachment.create({
    data: { ...data, kind: "salinan", caseId, uploadedById: "A02", sourceId, copyStatus: "ditahan" }, select: { id: true },
  });
  return copy.id;
}

// approved=false menahan kembali salinan yang ternyata belum aman
export async function reviewCopy(user: SessionUser, fileId: string, body: unknown) {
  requireRole(user, "petugas");
  const approved = (body as { approved?: unknown } | null)?.approved;
  if (typeof approved !== "boolean") throw new HttpError(400, "data_tidak_valid");
  const f = await getFile(user, fileId);
  if (f.kind !== "salinan") throw new HttpError(422, "berkas_tidak_valid");
  return prisma.fileAttachment.update({
    where: { id: f.id },
    data: { copyStatus: approved ? "diperiksa" : "ditahan", reviewedById: user.id, reviewedAt: new Date() },
    select: { id: true, copyStatus: true, reviewedAt: true },
  });
}

export async function readFile(user: SessionUser, fileId: string) {
  const f = await getFile(user, fileId);
  const { bytes } = await prisma.fileData.findUniqueOrThrow({ where: { fileId: f.id } });
  return { bytes, mimeType: f.mimeType, filename: maskText(f.filename) };
}

export async function listFiles(user: SessionUser, c: { id: string; ownerId: string }) {
  const visible = [{ kind: "asli", replacedAt: null }, { kind: "salinan", copyStatus: "diperiksa" }, ...(c.ownerId === user.id ? [{ kind: "bukti" }] : [])];
  const files = await prisma.fileAttachment.findMany({
    where: {
      caseId: c.id,
      ...(user.role === "petugas" ? {} : { OR: visible }),
    },
    orderBy: { createdAt: "asc" },
    select: { id: true, kind: true, sourceId: true, filename: true, mimeType: true, size: true, copyStatus: true, replacedAt: true, createdAt: true },
  });
  // Pendamping: nama berkas asli bisa memuat nama atau NIK pemohon, jadi diganti nama generik berurutan (urut waktu unggah)
  let asli = 0;
  return files.map((f) => ({
    ...f, filename: user.role === "pendamping" && f.kind === "asli" ? `Berkas asli ${++asli}` : maskText(f.filename),
    canOpen: canOpenFile(user, c.ownerId, f),
  }));
}

// Berkas draf milik pengunggah ini; ID asing atau ganda ditolak
export async function draftFiles(userId: string, fileIds: unknown) {
  if (fileIds == null) return [];
  if (!Array.isArray(fileIds) || fileIds.some((x) => typeof x !== "string") || new Set(fileIds).size !== fileIds.length)
    throw new HttpError(400, "data_tidak_valid");
  if (fileIds.length > MAX_FILES_PER_CASE) throw new HttpError(422, "terlalu_banyak_berkas");
  const files = await prisma.fileAttachment.findMany({
    where: { id: { in: fileIds }, uploadedById: userId, kind: "asli" }, select: { id: true, sha256: true },
  });
  if (files.length !== fileIds.length) throw new HttpError(422, "berkas_tidak_valid");
  return files;
}

export async function attachFiles(tx: Prisma.TransactionClient, caseId: string, files: { id: string }[]) {
  const { count } = await tx.fileAttachment.updateMany({ where: { id: { in: files.map((f) => f.id) }, caseId: null }, data: { caseId } });
  if (count !== files.length) throw new HttpError(422, "berkas_tidak_valid"); // sudah dipakai kasus lain
}

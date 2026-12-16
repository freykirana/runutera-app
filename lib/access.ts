// Lapisan akses data: SEMUA pemeriksaan hak akses ada di sini.
// Dipakai halaman, Server Action, dan Route Handler. Masa izin memakai jam asli, bukan jam simulasi.
import type { Prisma } from "../generated/prisma/client";
import { auth } from "./auth";
import { prisma } from "./prisma";
import { parseReceipt } from "./receipt";

export type SessionUser = { id: string; role: string };

export class HttpError extends Error {
  constructor(public status: number, public code: string) {
    super(code);
  }
}
const notFound = () => new HttpError(404, "tidak_ditemukan");

export async function getUser(headers: Headers): Promise<SessionUser | null> {
  const s = await auth.api.getSession({ headers });
  return s ? { id: s.user.id, role: s.user.role ?? "" } : null;
}

// Route Handler: wajib login, HttpError menjadi respons JSON
export async function withUser(req: Request, fn: (user: SessionUser) => Promise<Response>) {
  const user = await getUser(req.headers);
  if (!user) return Response.json({ error: "belum_masuk" }, { status: 401 });
  try {
    return await fn(user);
  } catch (e) {
    if (e instanceof HttpError) return Response.json({ error: e.code }, { status: e.status });
    throw e;
  }
}

export function requireRole(user: SessionUser, role: string) {
  if (user.role !== role) throw new HttpError(403, "peran_tidak_berhak");
}

const activeGrant = (userId: string): Prisma.CaseWhereInput =>
  ({ grants: { some: { userId, revokedAt: null, expiresAt: { gt: new Date() } } } });

async function readableBy(user: SessionUser): Promise<Prisma.CaseWhereInput> {
  const or: Prisma.CaseWhereInput[] = [{ ownerId: user.id }];
  if (user.role === "pendamping") or.push(activeGrant(user.id));
  if (user.role === "petugas") {
    const staff = await prisma.staffUnit.findUnique({ where: { userId: user.id } });
    if (staff) or.push({ unitCode: staff.unitCode });
  }
  return { OR: or };
}

// Resi tidak ada dan resi tanpa hak sama-sama "tidak ditemukan"
export async function getCase(user: SessionUser, receiptInput: string) {
  const receipt = parseReceipt(receiptInput);
  const found = receipt && (await prisma.case.findFirst({ where: { receipt, ...(await readableBy(user)) } }));
  if (!found) throw notFound();
  return found;
}

async function getOwnCase(user: SessionUser, receiptInput: string) {
  const c = await getCase(user, receiptInput);
  if (c.ownerId !== user.id) throw new HttpError(403, "bukan_pemilik");
  return c;
}

// Pemilik atau pendamping berizin aktif (bukan petugas), misalnya untuk kirim ulang perbaikan
export async function getCaseAsApplicant(user: SessionUser, receiptInput: string) {
  const c = await getCase(user, receiptInput);
  if (c.ownerId !== user.id && user.role !== "pendamping") throw new HttpError(403, "peran_tidak_berhak");
  return c;
}

// Asli dan bukti: pemilik dan petugas unit. Salinan: juga pendamping, setelah diperiksa petugas.
// Hak atas kasusnya sudah disaring readableBy.
export function canOpenFile(user: SessionUser, ownerId: string, f: { kind: string; copyStatus: string | null }) {
  if (user.role === "petugas") return true;
  if (f.kind === "salinan") return f.copyStatus === "diperiksa";
  return ownerId === user.id;
}

// Keterangan saja; isi berkas diambil terpisah setelah lolos pemeriksaan
export async function getFile(user: SessionUser, fileId: string) {
  const f = await prisma.fileAttachment.findFirst({
    where: { id: fileId, case: await readableBy(user) }, include: { case: { select: { ownerId: true } } },
  });
  if (!f?.case || !canOpenFile(user, f.case.ownerId, f)) throw notFound();
  return f;
}

// Draf eskalasi hanya untuk petugas unit kasus
export async function getEscalation(user: SessionUser, id: string) {
  requireRole(user, "petugas");
  const d = await prisma.escalationDraft.findFirst({
    where: { id, deadline: { case: await readableBy(user) } }, include: { deadline: { select: { caseId: true } } },
  });
  if (!d) throw notFound();
  return d;
}

export async function grantCompanion(user: SessionUser, receipt: string, email: unknown, expiresAt: unknown) {
  const c = await getOwnCase(user, receipt);
  const until = new Date(typeof expiresAt === "string" ? expiresAt : NaN);
  if (typeof email !== "string" || isNaN(until.getTime()) || until <= new Date())
    throw new HttpError(400, "data_tidak_valid");
  const companion = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
  if (companion?.role !== "pendamping") throw new HttpError(422, "bukan_pendamping");
  return prisma.caseGrant.create({
    data: { caseId: c.id, userId: companion.id, expiresAt: until, createdAt: new Date() },
  });
}

// Pemilik saja; status dihitung dengan jam asli seperti saat izin dipakai
export async function listGrants(user: SessionUser, receipt: string) {
  const c = await getOwnCase(user, receipt);
  const now = new Date();
  const grants = await prisma.caseGrant.findMany({
    where: { caseId: c.id }, orderBy: { createdAt: "asc" },
    select: { id: true, expiresAt: true, revokedAt: true, user: { select: { email: true } } },
  });
  return grants.map((g) => ({
    grantId: g.id, email: g.user.email, expiresAt: g.expiresAt, revokedAt: g.revokedAt,
    status: g.revokedAt ? "dicabut" : g.expiresAt > now ? "aktif" : "kedaluwarsa",
  }));
}

// Kasus milik warga sendiri, atau dampingan berizin aktif untuk pendamping. Tanpa isian formulir.
export async function listMyCases(user: SessionUser) {
  const where = user.role === "warga" ? { ownerId: user.id } : user.role === "pendamping" ? activeGrant(user.id) : null;
  if (!where) throw new HttpError(403, "peran_tidak_berhak");
  return prisma.case.findMany({
    where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50,
    select: { id: true, receipt: true, serviceCode: true, stage: true, createdAt: true },
  });
}

export async function revokeGrant(user: SessionUser, receipt: string, grantId: string) {
  const c = await getOwnCase(user, receipt);
  const { count } = await prisma.caseGrant.updateMany({
    where: { id: grantId, caseId: c.id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (!count && !(await prisma.caseGrant.findFirst({ where: { id: grantId, caseId: c.id } }))) throw notFound();
}

// Antrean petugas: aturan yang sama dengan membuka kasus (unit penugasan)
export async function listQueue(user: SessionUser) {
  requireRole(user, "petugas");
  return prisma.case.findMany({
    where: await readableBy(user), orderBy: { createdAt: "asc" },
    select: { id: true, receipt: true, stage: true, createdAt: true },
  });
}

// Pencarian manual (pengganti A04): resi atau isian apa pun, tanpa peduli spasi, tanda baca, dan huruf besar.
// shortcut: membaca semua isian di unit itu; cukup untuk demo, perlu indeks jika antrean ribuan
export async function searchQueue(user: SessionUser, query: unknown) {
  requireRole(user, "petugas");
  const plain = (v: unknown) => JSON.stringify(v).normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  if (typeof query !== "string" || query.length > 100 || plain(query).length < 3) throw new HttpError(400, "data_tidak_valid");
  const cases = await prisma.case.findMany({
    where: await readableBy(user), orderBy: { createdAt: "asc" },
    select: { receipt: true, stage: true, createdAt: true, detail: { select: { formData: true } } },
  });
  const values = (v: unknown): unknown[] => (v && typeof v === "object" ? Object.values(v).flatMap(values) : [v]);
  return cases.filter((c) => [c.receipt, ...values(c.detail?.formData)].some((v) => v != null && plain(v).includes(plain(query))))
    .map((c) => ({ receipt: c.receipt, stage: c.stage, createdAt: c.createdAt }));
}

// Pasangan duplikat: petugas harus berhak atas KEDUA kasus
export async function getDuplicatePair(user: SessionUser, id: string) {
  requireRole(user, "petugas");
  const readable = await readableBy(user);
  const pair = await prisma.duplicatePair.findFirst({ where: { id, caseA: readable, caseB: readable } });
  if (!pair) throw notFound();
  return pair;
}

export async function listDuplicatePairs(user: SessionUser, caseId: string) {
  const readable = await readableBy(user);
  const other = { select: { id: true, receipt: true } };
  const pairs = await prisma.duplicatePair.findMany({
    where: { OR: [{ caseAId: caseId }, { caseBId: caseId }], caseA: readable, caseB: readable }, include: { caseA: other, caseB: other }, orderBy: { id: "asc" },
  });
  return pairs.map((p) => ({ id: p.id, receipt: (p.caseAId === caseId ? p.caseB : p.caseA).receipt, reason: p.reason, decision: p.decision, decidedAt: p.decidedAt }));
}

// Pekerjaan AI menunjuk berkas (A02), draf eskalasi (A03), atau kasus (A04); haknya mengikuti kasusnya
export async function getAiJobCase(user: SessionUser, jobId: string) {
  const job = await prisma.aiJob.findUnique({ where: { id: jobId }, select: { subjectId: true } });
  const subject = job?.subjectId;
  const found = subject && (await prisma.case.findFirst({
    where: { AND: [await readableBy(user), { OR: [{ id: subject }, { files: { some: { id: subject } } }, { deadlines: { some: { draft: { id: subject } } } }] }] },
    select: { id: true },
  }));
  if (!found) throw notFound();
  return found;
}

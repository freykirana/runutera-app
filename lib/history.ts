// Tahap, bukti, riwayat terverifikasi, dan checkpoint (F03, F05)
import { createHash } from "node:crypto";
import type { Stage } from "../generated/prisma/client";
import { Stage as STAGES } from "../generated/prisma/enums";
import { enqueue, runLater } from "./ai-runner";
import { getCase, HttpError, requireRole, type SessionUser } from "./access";
import { checkpointCaseIds, insertCheckpoint, readCheckpoints } from "./checkpoint";
import { openDeadline, stateOf } from "./deadlines";
import { simNow } from "./clock";
import { appendEvent, awaitingComplete, COMPLETE, eventHash, GENESIS_HASH, lockCase, RESUBMITTED } from "./events";
import { prisma } from "./prisma";

// Koreksi = peristiwa baru ke tahap sebelumnya; riwayat lama tidak pernah diubah
const TRANSITIONS: Record<Stage, Stage[]> = {
  DIAJUKAN: ["PEMERIKSAAN"],
  PEMERIKSAAN: ["PERLU_PERBAIKAN", "DITERUSKAN", "DITUTUP_BERALASAN"],
  PERLU_PERBAIKAN: ["PEMERIKSAAN", "DITUTUP_BERALASAN"],
  DITERUSKAN: ["HASIL_TERKONFIRMASI", "DITUTUP_BERALASAN", "PEMERIKSAAN"],
  HASIL_TERKONFIRMASI: ["DITERUSKAN"],
  DITUTUP_BERALASAN: ["PEMERIKSAAN"],
};
const REQUIRED_EVIDENCE: Partial<Record<Stage, string>> = { DITERUSKAN: "penyerahan", HASIL_TERKONFIRMASI: "hasil" };
const EVIDENCE_KINDS = ["penyerahan", "hasil", "pengiriman_draf"];
const CODE = /^[A-Z0-9_]{2,64}$/; // isi peristiwa hanya kode, bukan teks bebas

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

export async function addEvidence(user: SessionUser, receipt: string, body: unknown, at?: Date) {
  requireRole(user, "petugas");
  const c = await getCase(user, receipt);
  const { kind, reference, confirmsActive = false, fileId } = (body ?? {}) as Record<string, unknown>;
  if (!EVIDENCE_KINDS.includes(str(kind) ?? "") || !str(reference) || (reference as string).length > 500
    || typeof confirmsActive !== "boolean" || (confirmsActive && kind !== "hasil") || (fileId != null && !str(fileId)))
    throw new HttpError(400, "data_tidak_valid");
  const file = fileId ? await prisma.fileAttachment.findFirst({ where: { id: fileId as string, caseId: c.id, kind: "bukti" }, select: { id: true, sha256: true } }) : null;
  if (fileId && !file) throw new HttpError(422, "berkas_tidak_valid");
  const sha256 = createHash("sha256").update(JSON.stringify(["runutera.evidence.v1", kind, reference, file?.sha256 ?? null, confirmsActive])).digest("hex");
  return prisma.evidence.create({
    data: { caseId: c.id, kind: kind as string, reference: reference as string, confirmsActive, fileId: file?.id, sha256, createdAt: at ?? await simNow(prisma) },
    select: { id: true, kind: true, sha256: true, confirmsActive: true },
  });
}

export async function transitionCase(user: SessionUser, receipt: string, body: unknown, at?: Date) {
  requireRole(user, "petugas");
  const c = await getCase(user, receipt);
  const { toStage, reasonCode, destinationCode, evidenceId } = (body ?? {}) as Record<string, unknown>;
  if (!Object.values(STAGES).includes(toStage as Stage) || !CODE.test(str(reasonCode) ?? "") || reasonCode === RESUBMITTED // hanya dari kirim ulang
    || (destinationCode != null && !CODE.test(str(destinationCode) ?? ""))
    || (evidenceId != null && !str(evidenceId)))
    throw new HttpError(400, "data_tidak_valid");
  const to = toStage as Stage;
  if (to === "DITERUSKAN" && !destinationCode) throw new HttpError(422, "tujuan_wajib");
  await ensureOverdue(c.id, at); // keterlambatan tahap lama dicatat sebelum tahap ditutup

  const event = await prisma.$transaction(async (tx) => {
    await lockCase(tx, c.id);
    const { stage } = await tx.case.findUniqueOrThrow({ where: { id: c.id }, select: { stage: true } });
    // "Berkas lengkap" setelah kirim ulang: peristiwa tanpa ganti tahap, sekali per kiriman
    const confirming = stage === "PEMERIKSAAN" && to === stage && reasonCode === COMPLETE && await awaitingComplete(tx, c.id);
    if (!confirming && !TRANSITIONS[stage].includes(to)) throw new HttpError(409, "transisi_tidak_sah");
    if (to === "DITERUSKAN" && await awaitingComplete(tx, c.id)) throw new HttpError(409, "berkas_belum_lengkap");
    const needed = REQUIRED_EVIDENCE[to];
    let evidenceSha256: string | null = null;
    if (needed || evidenceId) {
      const ev = evidenceId ? await tx.evidence.findFirst({ where: { id: evidenceId as string, caseId: c.id } }) : null;
      if (!ev || (needed && ev.kind !== needed)) throw new HttpError(422, "bukti_wajib");
      evidenceSha256 = ev.sha256;
    }
    return appendEvent(tx, c.id, {
      actorRole: "petugas", actorId: user.id, stage: to, reasonCode: reasonCode as string,
      destinationCode: (destinationCode as string | undefined) ?? null, evidenceSha256,
    }, at);
  });
  // Tahap lama ditutup: buat checkpoint. Gagal tidak membatalkan perubahan tahap (beda database).
  const checkpoint = await sealCase(c.id);
  return { seq: event.seq, stage: event.stage, occurredAt: event.occurredAt, checkpoint };
}

type Verification = { status: "utuh" | "rusak"; reason: string | null; coveredSeq: number; latestSeq: number; latestHash: string };

// Cocokkan rantai hash dan SEMUA checkpoint. Melempar galat jika database checkpoint tidak terjangkau.
export async function verifyCase(caseId: string): Promise<Verification> {
  const events = await prisma.caseEvent.findMany({ where: { caseId }, orderBy: { seq: "asc" } });
  let reason: string | null = null;
  let prev = GENESIS_HASH;
  events.forEach((e, i) => {
    if (reason) return;
    if (e.seq !== i + 1) reason = `peristiwa ${i + 1} hilang`;
    else if (e.prevHash !== prev || eventHash(e) !== e.hash) reason = `peristiwa ${e.seq} berubah`;
    prev = e.hash;
  });
  let coveredSeq = 0;
  for (const cp of await readCheckpoints(caseId)) {
    const e = events.find((x) => x.seq === cp.seq);
    if (!cp.valid) reason ??= `checkpoint ${cp.seq} tidak sah`;
    else if (!e) reason ??= `peristiwa ${cp.seq} yang sudah diverifikasi hilang`;
    else if (e.hash !== cp.hash) reason ??= `peristiwa ${cp.seq} tidak cocok dengan checkpoint`;
    else coveredSeq = Math.max(coveredSeq, cp.seq);
  }
  const result: Verification = {
    status: reason ? "rusak" : "utuh", reason, coveredSeq,
    latestSeq: events.at(-1)?.seq ?? 0, latestHash: events.at(-1)?.hash ?? GENESIS_HASH,
  };
  await saveResult(caseId, result);
  return result;
}

async function saveResult(caseId: string, v: Pick<Verification, "status" | "reason" | "coveredSeq">) {
  const data = { status: v.status, reason: v.reason, checkedSeq: v.coveredSeq, verifiedAt: new Date() };
  await prisma.verificationResult.upsert({ where: { caseId }, create: { caseId, ...data }, update: data });
}

// Verifikasi dulu terhadap checkpoint lama, baru tambah yang baru. Aman diulang.
export async function sealCase(caseId: string): Promise<"tersimpan" | "rusak" | "gagal"> {
  try {
    const v = await verifyCase(caseId);
    if (v.status === "rusak") return "rusak";
    if (v.latestSeq > v.coveredSeq) {
      await insertCheckpoint(caseId, v.latestSeq, v.latestHash);
      await saveResult(caseId, { ...v, coveredSeq: v.latestSeq });
    }
    return "tersimpan";
  } catch (e) {
    console.error(`checkpoint gagal untuk kasus ${caseId}:`, (e as Error).message);
    return "gagal";
  }
}

// Coba lagi dari layar petugas jika checkpoint sebelumnya gagal
export async function retrySeal(user: SessionUser, receipt: string) {
  requireRole(user, "petugas");
  return sealCase((await getCase(user, receipt)).id);
}

export async function verifyForUser(user: SessionUser, receipt: string) {
  const c = await getCase(user, receipt);
  try {
    const { status, reason, coveredSeq } = await verifyCase(c.id);
    return { status, reason, coveredSeq, verifiedAt: new Date() };
  } catch {
    throw new HttpError(503, "checkpoint_tidak_tersedia");
  }
}

// Kasus yang hilang dari database utama tetapi punya checkpoint, dan kasus yang rusak.
// shortcut: memeriksa semua kasus satu per satu; cukup untuk demo, perlu batch jika kasus ribuan
export async function verifyAll() {
  const ids = await checkpointCaseIds();
  const present = new Set((await prisma.case.findMany({ where: { id: { in: ids } }, select: { id: true } })).map((c) => c.id));
  const missingCases = ids.filter((id) => !present.has(id));
  const broken: { caseId: string; reason: string | null }[] = [];
  for (const { id } of await prisma.case.findMany({ select: { id: true } })) {
    const v = await verifyCase(id);
    if (v.status === "rusak") broken.push({ caseId: id, reason: v.reason });
  }
  return { missingCases, broken };
}

// Penanda terlambat: satu per instans tahap (ON CONFLICT DO NOTHING). Hanya jika benar-benar masuk:
// peristiwa, satu draf eskalasi, lalu checkpoint (sebelum eskalasi). Aman untuk refresh dan permintaan serentak.
export async function ensureOverdue(caseId: string, at?: Date) {
  const d = await openDeadline(caseId);
  if (!d || d.overdue) return;
  const now = at ?? await simNow(prisma);
  if ((await stateOf(d, now)).status !== "lewat") return;
  const jobs = await prisma.$transaction(async (tx) => {
    await lockCase(tx, caseId);
    const inserted = await tx.$executeRaw`INSERT INTO "OverdueMarker" ("deadlineId", "markedAt") VALUES (${d.id}, ${now}) ON CONFLICT DO NOTHING`;
    if (!inserted) return null;
    await appendEvent(tx, caseId, { actorRole: "sistem", actorId: "sistem", stage: d.stage, reasonCode: "TENGGAT_TERLAMPAUI" }, at);
    const draft = await tx.escalationDraft.create({ data: { deadlineId: d.id, status: "draf", createdAt: now } });
    return enqueue(tx, "A03", [draft.id]);
  });
  if (!jobs) return;
  await sealCase(caseId);
  runLater(jobs);
}

const PAUSE_REASON = /^[A-Z0-9_]{2,58}$/;

// Jeda hanya bila aturan tahap mengizinkan; jeda dan lanjut dicatat sebagai peristiwa (tahap tetap)
export async function pauseDeadline(user: SessionUser, receipt: string, body: unknown) {
  requireRole(user, "petugas");
  const c = await getCase(user, receipt);
  const reason = str((body as { reasonCode?: unknown } | null)?.reasonCode) ?? "";
  if (!PAUSE_REASON.test(reason)) throw new HttpError(400, "data_tidak_valid");
  await ensureOverdue(c.id);
  return prisma.$transaction(async (tx) => {
    await lockCase(tx, c.id);
    const d = await tx.stageDeadline.findFirst({ where: { caseId: c.id, endedAt: null }, include: { rule: true, pauses: { where: { resumedAt: null } } } });
    if (!d) throw new HttpError(409, "tidak_ada_tenggat");
    if (!d.rule.pausable) throw new HttpError(409, "jeda_tidak_diizinkan");
    if (d.pauses.length) throw new HttpError(409, "sudah_dijeda");
    const e = await appendEvent(tx, c.id, { actorRole: "petugas", actorId: user.id, stage: d.stage, reasonCode: `JEDA_${reason}` });
    await tx.stagePause.create({ data: { deadlineId: d.id, reason, pausedAt: e.occurredAt } });
    return { pausedAt: e.occurredAt, reason };
  });
}

export async function resumeDeadline(user: SessionUser, receipt: string) {
  requireRole(user, "petugas");
  const c = await getCase(user, receipt);
  return prisma.$transaction(async (tx) => {
    await lockCase(tx, c.id);
    const pause = await tx.stagePause.findFirst({ where: { resumedAt: null, deadline: { caseId: c.id, endedAt: null } }, include: { deadline: true } });
    if (!pause) throw new HttpError(409, "tidak_sedang_dijeda");
    const e = await appendEvent(tx, c.id, { actorRole: "petugas", actorId: user.id, stage: pause.deadline.stage, reasonCode: "JEDA_SELESAI" });
    await tx.stagePause.update({ where: { id: pause.id }, data: { resumedAt: e.occurredAt } });
    return { resumedAt: e.occurredAt };
  });
}

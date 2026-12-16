// Draf eskalasi: PDF templat dari peristiwa terverifikasi, persetujuan, dan tanda kirim. Jalan tanpa AI.
import type { Prisma } from "../generated/prisma/client";
import { getCase, getEscalation, HttpError, requireRole, type SessionUser } from "./access";
import { simNow } from "./clock";
import { NO_DEADLINE_LABEL, stateOf } from "./deadlines";
import { renderEscalationPdf } from "./escalation-pdf";
import { appendEvent, lockCase } from "./events";
import { ensureOverdue, sealCase } from "./history";
import { maskText } from "./mask";
import { prisma } from "./prisma";

const DEFAULT_FOLLOW_UP = "Mohon memeriksa penyebab keterlambatan pada tahap di atas, menyelesaikan tahap tersebut, dan menyampaikan perkiraan waktu penyelesaiannya kepada petugas Runutera.";

// Riwayat harus utuh dan tercakup checkpoint sebelum draf dicetak atau disetujui
async function requireIntact(caseId: string) {
  const sealed = await sealCase(caseId);
  if (sealed === "rusak") throw new HttpError(409, "riwayat_rusak");
  if (sealed === "gagal") throw new HttpError(503, "checkpoint_tidak_tersedia");
}

// Isi dokumen, tanpa identitas pemohon. Tanpa escalationId: draf terbaru.
export async function escalationContent(user: SessionUser, receipt: string, escalationId?: string) {
  requireRole(user, "petugas");
  const c = await getCase(user, receipt);
  await ensureOverdue(c.id);
  return buildContent(c, escalationId);
}

async function buildContent(c: { id: string; receipt: string; serviceCode: string; regionCode: string; unitCode: string }, escalationId?: string) {
  await requireIntact(c.id);
  const draft = await prisma.escalationDraft.findFirst({
    where: { id: escalationId, deadline: { caseId: c.id } }, orderBy: { createdAt: "desc" },
    include: { deadline: { include: { rule: true, pauses: { orderBy: { pausedAt: "asc" } }, overdue: true } } },
  });
  if (!draft) throw new HttpError(409, "tidak_ada_draf");
  const { checkedSeq } = await prisma.verificationResult.findUniqueOrThrow({ where: { caseId: c.id } });
  const events = await prisma.caseEvent.findMany({
    where: { caseId: c.id, seq: { lte: checkedSeq } }, orderBy: { seq: "asc" },
    select: { seq: true, occurredAt: true, actorRole: true, stage: true, reasonCode: true, destinationCode: true },
  });
  const d = draft.deadline;
  const printedAt = await simNow(prisma);
  const state = await stateOf(d, d.endedAt ?? printedAt);
  return {
    receipt: c.receipt, serviceCode: c.serviceCode, regionCode: c.regionCode, unitCode: c.unitCode, printedAt, approved: draft.status !== "draf",
    stage: d.stage, startedAt: d.startedAt, endedAt: d.endedAt, targetMinutes: d.rule.minutes,
    target: state.dueAt ? `${d.rule.label}: ${d.rule.minutes} menit jam kantor` : NO_DEADLINE_LABEL,
    dueAt: state.dueAt, overdueMinutes: state.overdueMinutes,
    // tahap penerusan ditagih ke instansi tujuan; tahap lain ke unit yang memegang kasus
    destination: (d.stage === "DITERUSKAN" && events.findLast((e) => e.destinationCode)?.destinationCode) || c.unitCode,
    followUp: maskText(typeof draft.content === "string" ? draft.content : DEFAULT_FOLLOW_UP),
    events,
  };
}

// Kode diketik bebas oleh petugas dan bisa memuat nama orang, jadi hanya kode di daftar ini yang sampai ke LLM.
// shortcut: daftar tetap di kode; pindahkan ke database jika instansi bisa menambah kode sendiri.
const REASONS = new Set([
  "DITERIMA_APLIKASI", "PENGAJUAN_BARU", "MULAI_PEMERIKSAAN", "BERKAS_LENGKAP", "BERKAS_KURANG", "PERBAIKAN_DIKIRIM",
  "DITERUSKAN_INSTANSI", "DITERUSKAN_KE_INSTANSI", "TENGGAT_TERLAMPAUI", "JEDA_SELESAI", "ESKALASI_DISETUJUI", "ESKALASI_DIKIRIM",
  "HASIL_AKTIF", "KEPESERTAAN_AKTIF", "DITUTUP_TIDAK_LAYAK", "DITUTUP_ADMINISTRATIF",
]);
const DESTINATIONS = new Set(["BPJS_KESEHATAN", "DINSOS_SMG", "DUKCAPIL_SMG"]);
const knownReason = (code: string) =>
  REASONS.has(code) ? code : code.startsWith("JEDA_") ? "JEDA_LAINNYA" : "LAINNYA"; // awalan JEDA_ ditulis sistem, sisanya petugas

// Untuk A03: hanya riwayat terverifikasi. Tanpa nomor resi, ID pelaku, atau nomor urut; resi dicetak backend di PDF.
export async function escalationForAi(draftId: string) {
  const { deadline } = await prisma.escalationDraft.findUniqueOrThrow({ where: { id: draftId }, include: { deadline: { include: { case: true } } } });
  const c = await buildContent(deadline.case, draftId);
  const knownDestination = (code: string) => (code === c.unitCode || DESTINATIONS.has(code) ? code : "LAINNYA");
  // Tahap sudah berpindah atau kalendernya belum ada = tidak ada tenggat aktif. Dijeda setelah terlambat tetap aktif:
  // jatuh temponya sudah lewat sebelum jeda, jadi target dan waktu mulai tetap dikirim.
  const active = !c.endedAt && c.dueAt;
  return {
    targetMinutes: active ? c.targetMinutes : undefined, deadlineStartedAt: active ? c.startedAt : undefined,
    serviceCode: c.serviceCode, regionCode: c.regionCode, unitCode: c.unitCode,
    stage: c.stage, overdueMinutes: c.overdueMinutes, destination: knownDestination(c.destination), deadlineLabel: c.target,
    events: c.events.map((e) => ({
      occurredAt: e.occurredAt, actorRole: e.actorRole, stage: e.stage, reasonCode: knownReason(e.reasonCode),
      destinationCode: e.destinationCode && knownDestination(e.destinationCode),
    })),
  };
}

export async function escalationPdf(user: SessionUser, receipt: string, escalationId?: string) {
  const content = await escalationContent(user, receipt, escalationId);
  return { receipt: content.receipt, pdf: await renderEscalationPdf(content) };
}

async function changeDraft(user: SessionUser, d: { id: string; deadline: { caseId: string } }, from: string, error: string,
  change: (tx: Prisma.TransactionClient) => Promise<{ data: Prisma.EscalationDraftUncheckedUpdateInput; reasonCode: string; evidenceSha256?: string }>) {
  const caseId = d.deadline.caseId;
  await requireIntact(caseId);
  const updated = await prisma.$transaction(async (tx) => {
    await lockCase(tx, caseId);
    const { status } = await tx.escalationDraft.findUniqueOrThrow({ where: { id: d.id } });
    if (status !== from) throw new HttpError(409, error);
    const { data, ...event } = await change(tx);
    const { stage } = await tx.case.findUniqueOrThrow({ where: { id: caseId }, select: { stage: true } });
    await appendEvent(tx, caseId, { actorRole: "petugas", actorId: user.id, stage, ...event });
    return tx.escalationDraft.update({ where: { id: d.id }, data, select: { id: true, status: true, content: true, approvedAt: true, sentEvidenceId: true } });
  });
  return { ...updated, checkpoint: await sealCase(caseId) };
}

// content: permintaan tindak lanjut yang sudah dikoreksi petugas
export async function approveDraft(user: SessionUser, id: string, body: unknown) {
  const d = await getEscalation(user, id);
  const content = (body as { content?: unknown } | null)?.content;
  if (content != null && (typeof content !== "string" || !content.trim() || content.length > 2_000)) throw new HttpError(400, "data_tidak_valid");
  return changeDraft(user, d, "draf", "draf_sudah_disetujui", async (tx) => ({
    data: { status: "disetujui", reviewedById: user.id, approvedAt: await simNow(tx), ...(typeof content === "string" ? { content } : {}) },
    reasonCode: "ESKALASI_DISETUJUI",
  }));
}

export async function markSent(user: SessionUser, id: string, body: unknown) {
  const d = await getEscalation(user, id);
  const evidenceId = (body as { evidenceId?: unknown } | null)?.evidenceId;
  return changeDraft(user, d, "disetujui", "draf_belum_disetujui", async (tx) => {
    const ev = typeof evidenceId === "string"
      ? await tx.evidence.findFirst({ where: { id: evidenceId, caseId: d.deadline.caseId, kind: "pengiriman_draf" } }) : null;
    if (!ev) throw new HttpError(422, "bukti_wajib");
    return { data: { status: "dikirim", sentEvidenceId: ev.id }, reasonCode: "ESKALASI_DIKIRIM", evidenceSha256: ev.sha256 };
  });
}
